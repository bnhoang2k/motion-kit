import { describe, expect, it } from "vitest";
import { FRAME_MS, type Frame, type GatePage } from "../src/gate/harness.ts";
import { suddenJumps } from "../src/gate/self-checks.ts";

/**
 * The jump sweep: suddenJumps must tell a snap or a flick from honest motion across the whole class of motion that crosses
 * a frame faster than the frame can show, at every start phase inside the frame: steep eases, springs, turns, and motion
 * drawn in the steps of a page's own clock.
 * Each case is a motion as a pure function of time, read by the real suddenJumps through a page that seeks the function,
 * at PHASES start times spread over one frame, with no browser. So a verdict that hangs on where the motion falls in its
 * frame shows up as a count. A row asserts how many of its phases pass: every phase for honest motion, none for a fault,
 * so a change that moves any count turns a row red. The rows run in jump-sweep*.test.ts, one part a file (jumpSweep).
 */

/** How many start times over one frame each case is read at. */
export const PHASES = 64;

/**
 * Where in the frame the k-th of n start times falls, as a share of the frame. The even ones fall on k/n, which is on
 * the grids suddenJumps reads at (a motion that starts on a frame or on an even sub-step of it). The odd ones fall a
 * part of a phase later that changes from one to the next (the fractional part of k times the golden ratio), so they
 * land off every grid and at every place inside the finest sub-step, as start times written in rounded milliseconds do.
 */
const phaseAt = (k: number, n: number) => (k + (k % 2) * ((k * 0.6180339887498949) % 1)) / n;

/** Where the motion of each case starts, before its phase. */
const START = 500;

/** One motion: its value at `ms`, when its motion starts at `start`. */
export type Motion = (start: number) => (ms: number) => number;

type JumpCase = {
  name: string;
  /** Honest motion passes at every phase; a fault fails at every phase. */
  honest: boolean;
  unit: string;
  motion: Motion;
  /** The span suddenJumps reads, in ms from 0. */
  spanMs: number;
  phases?: number;
};

const clamp01 = (u: number) => Math.min(Math.max(u, 0), 1);

/** A CSS cubic-bezier, solved by bisection to float precision (what a browser draws). */
export const bez = (x1: number, y1: number, x2: number, y2: number) => {
  const at = (a: number, b: number, s: number) => 3 * a * (1 - s) ** 2 * s + 3 * b * (1 - s) * s ** 2 + s ** 3;
  // The ranges of one ease and duration ask for the same u again and again: each is solved once.
  const seen = new Map<number, number>();
  return (u: number) => {
    if (u <= 0 || u >= 1) return clamp01(u);
    const had = seen.get(u);
    if (had !== undefined) return had;
    if (seen.size >= 200_000) seen.clear();
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      // No float between the two: every later halving leaves them as they are.
      if (mid === lo || mid === hi) break;
      if (at(x1, x2, mid) < u) lo = mid;
      else hi = mid;
    }
    const y = at(y1, y2, (lo + hi) / 2);
    seen.set(u, y);
    return y;
  };
};

const outOf = (e: (u: number) => number) => (u: number) => 1 - e(1 - u);
const inOutOf = (e: (u: number) => number) => (u: number) => (u < 0.5 ? e(2 * u) / 2 : 1 - e(2 - 2 * u) / 2);
const BACK = 1.70158;

/** Easing curves as the libraries write them (Penner's, which Motion and GSAP follow). */
export const EASES: Record<string, (u: number) => number> = {
  linear: clamp01,
  // Penner's expo.in leaves 0 with a true jump of 2^-10 of the range; GSAP's too.
  expoIn: (u) => (u <= 0 ? 0 : 2 ** (10 * clamp01(u) - 10)),
  expoOut: (u) => (u >= 1 ? 1 : 1 - 2 ** (-10 * clamp01(u))),
  expoInOut: (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u < 0.5 ? 2 ** (20 * u - 10) / 2 : (2 - 2 ** (-20 * u + 10)) / 2),
  circIn: (u) => 1 - Math.sqrt(1 - clamp01(u) ** 2),
  circOut: (u) => Math.sqrt(1 - (1 - clamp01(u)) ** 2),
  circInOut: (u) => inOutOf((v) => 1 - Math.sqrt(1 - clamp01(v) ** 2))(clamp01(u)),
  quintIn: (u) => clamp01(u) ** 5,
  quintOut: (u) => outOf((v) => v ** 5)(clamp01(u)),
  quintInOut: (u) => inOutOf((v) => v ** 5)(clamp01(u)),
  cubicIn: (u) => clamp01(u) ** 3,
  cubicOut: (u) => outOf((v) => v ** 3)(clamp01(u)),
  cubicInOut: (u) => inOutOf((v) => v ** 3)(clamp01(u)),
  backIn: (u) => ((v) => (BACK + 1) * v ** 3 - BACK * v * v)(clamp01(u)),
  backOut: (u) => outOf((v) => (BACK + 1) * v ** 3 - BACK * v * v)(clamp01(u)),
  backInOut: (u) => {
    const c = BACK * 1.525;
    const v = clamp01(u);
    return v < 0.5 ? ((2 * v) ** 2 * ((c + 1) * 2 * v - c)) / 2 : ((2 * v - 2) ** 2 * ((c + 1) * (2 * v - 2) + c) + 2) / 2;
  },
};

/** The steep in-out eases: cubic-bezier(x1,0,1-x1,1) from a cube-root cusp (x1 = 1) down to the easings.net presets. */
const STEEP: Record<string, (u: number) => number> = Object.fromEntries(
  [1, 0.995, 0.99, 0.98, 0.96, 0.94, 0.9, 0.87, 0.85, 0.83].map((x1) => [`cubic-bezier(${x1},0,${+(1 - x1).toFixed(3)},1)`, bez(x1, 0, +(1 - x1).toFixed(3), 1)]),
);

/** Steep eases that are not symmetric, and eases that leave or reach a hold at a vertical tangent. */
const EDGE: Record<string, (u: number) => number> = Object.fromEntries(
  [
    [0.9, 0, 0.4, 1],
    [1, 0, 0.5, 1],
    [0, 1, 0, 1],
    [1, 0, 1, 0],
    [0, 1, 0.3, 1],
    [0, 1, 0.2, 1],
    [0, 0.8, 0.2, 1],
  ].map(([a, b, c, d]) => [`cubic-bezier(${a},${b},${c},${d})`, bez(a!, b!, c!, d!)]),
);

/** A tween of `by` from `from` over `ms`, on `ease`, that starts at `start`. */
const tween = (from: number, by: number, ms: number, ease: (u: number) => number) => (start: number) => (t: number) => from + by * ease((t - start) / ms);

/** The ranges an honest tween covers: [label, unit, from, by]. Each is a few unit floors to thousands of them. */
const RANGES: [string, string, number, number][] = [
  ["scale 1 to 1.02", "scale", 1, 0.02],
  ["opacity 0.9 to 1", "opacity", 0.9, 0.1],
  ["4 px", "px", 0, 4],
  ["8 px", "px", 0, 8],
  ["20 px", "px", 0, 20],
  ["300 px", "px", 0, 300],
  ["5000 px", "px", 0, 5000],
];

const DURATIONS = [150, 300, 600, 1200];

/** The span a motion of `ms` needs: its start, a frame of phase, the motion and a quarter second after it. */
const spanFor = (ms: number) => Math.ceil(START + FRAME_MS + ms + 250);

function honestTweens(): JumpCase[] {
  const out: JumpCase[] = [];
  const all = { ...STEEP, ...Object.fromEntries(Object.entries(EASES).filter(([n]) => n !== "linear")), ...EDGE };
  for (const [ease, e] of Object.entries(all))
    for (const ms of DURATIONS)
      for (const [range, unit, from, by] of RANGES) out.push({ name: `${ease} over ${ms} ms, ${range}`, honest: true, unit, motion: tween(from, by, ms, e), spanMs: spanFor(ms) });
  return out;
}

/** A tween of 300 px on `ease` retargeted at progress `u` from where it is, to `to`, over the same time on the same ease. */
const retarget = (ease: (u: number) => number, ms: number, u: number, to: number) => (start: number) => {
  const at = start + u * ms;
  const from = 300 * ease(u);
  return (t: number) => (t < at ? 300 * ease((t - start) / ms) : from + (to - from) * ease((t - at) / ms));
};

function honestRetargets(): JumpCase[] {
  const b98 = STEEP["cubic-bezier(0.98,0,0.02,1)"]!;
  return [300, 600].flatMap((ms) =>
    [0.5, 0.53].flatMap((u) =>
      [
        ["back to 0", 0],
        ["on to 600", 600],
      ].map(([where, to]): JumpCase => ({ name: `cubic-bezier(0.98,0,0.02,1) over ${ms} ms retargeted at u = ${u}, ${where}`, honest: true, unit: "px", motion: retarget(b98, ms, u, to as number), spanMs: spanFor(2 * ms) })),
    ),
  );
}

/** The eases a flick is made on. */
const FLICK_EASES = ["linear", "expoInOut", "quintInOut", "circInOut", "cubic-bezier(1,0,0,1)", "cubic-bezier(0.98,0,0.02,1)"];
const easeOf = (name: string) => EASES[name] ?? STEEP[name] ?? EDGE[name]!;
const settle = bez(0, 0, 0.2, 1);

function flicks(): JumpCase[] {
  const out: JumpCase[] = [];
  for (const ease of FLICK_EASES)
    for (const ms of [2, 5, 10, 20]) {
      const e = easeOf(ease);
      // A hold, 300 px in a few ms, and a hold: a teleport drawn as a tween.
      out.push({ name: `a flick of 300 px on ${ease} in ${ms} ms, in a hold`, honest: false, unit: "px", motion: tween(0, 300, ms, e), spanMs: spanFor(200) });
      // 40 px in a few ms, one way, inside a steady move of 300 px over 600 ms (8.3 px a frame).
      out.push({
        name: `a flick of 40 px on ${ease} in ${ms} ms, one way inside a steady move`,
        honest: false,
        unit: "px",
        motion: (start) => (t) => 300 * clamp01((t - start + 300) / 600) + 40 * e((t - start) / ms),
        spanMs: spanFor(600),
      });
      // 40 px out in a few ms, and back over 400 ms on an ease-out: a recoil.
      out.push({
        name: `a recoil of 40 px out on ${ease} in ${ms} ms, and back over 400 ms`,
        honest: false,
        unit: "px",
        motion: (start) => (t) => (t <= start ? 0 : t < start + ms ? 40 * e((t - start) / ms) : 40 * (1 - settle((t - start - ms) / 400))),
        spanMs: spanFor(450),
      });
    }
  // 40 px out in a few ms at the top of a 300 ms ease-in of 260 px, and back over 400 ms on an ease-out: a turn made by a flick.
  for (const ease of FLICK_EASES)
    for (const ms of [2, 5, 10, 20]) {
      const e = easeOf(ease);
      out.push({
        name: `a flick of 40 px on ${ease} in ${ms} ms at the top of an ease-in, and back over 400 ms`,
        honest: false,
        unit: "px",
        motion: (start) => (t) => (t < start ? 260 * EASES.cubicIn!((t - start + 300) / 300) : t < start + ms ? 260 + 40 * e((t - start) / ms) : 300 * (1 - settle((t - start - ms) / 400))),
        spanMs: spanFor(450),
      });
    }
  // A flick at the fastest point of a steep ease of 300 px, or 10 ms after it: the ease falls away on both sides of it.
  for (const [ease, overMs, px] of [["cubic-bezier(0.98,0,0.02,1)", 600, 80], ["expoInOut", 300, 40], ["quintInOut", 300, 40]] as const)
    for (const [ms, after] of [2, 5, 10].flatMap((m) => [0, 10].map((a) => [m, a] as const)))
      out.push({
        name: `a flick of ${px} px in ${ms} ms, ${after} ms after the fastest point of ${ease} over ${overMs} ms`,
        honest: false,
        unit: "px",
        motion: (start) => (t) => 300 * easeOf(ease)((t - start) / overMs) + px * easeOf("linear")((t - start - overMs / 2 - after) / ms),
        spanMs: spanFor(overMs),
      });
  // A flick that leaves a hold at a vertical tangent, or reaches one: an ease-out or an ease-in squeezed into a few ms.
  for (const ease of ["circOut", "circIn"])
    for (const ms of [2, 5, 10, 20]) out.push({ name: `a flick of 300 px on ${ease} in ${ms} ms, in a hold`, honest: false, unit: "px", motion: tween(0, 300, ms, easeOf(ease)), spanMs: spanFor(200) });
  // A recoil out on circIn: it turns at the vertical tangent where the flick ends.
  for (const ms of [2, 5, 10, 20])
    out.push({
      name: `a recoil of 40 px out on circIn in ${ms} ms, and back over 400 ms`,
      honest: false,
      unit: "px",
      motion: (start) => (t) => (t <= start ? 0 : t < start + ms ? 40 * EASES.circIn!((t - start) / ms) : 40 * (1 - settle((t - start - ms) / 400))),
      spanMs: spanFor(450),
    });
  return out;
}

/** The steep eases a snap is planted on: every steep in-out ease, both asymmetric ones, and the library's steep eases. */
const SNAP_EASES = [...Object.keys(STEEP), "cubic-bezier(0.9,0,0.4,1)", "cubic-bezier(1,0,0.5,1)", "expoInOut", "circInOut", "quintInOut"];

function snaps(): JumpCase[] {
  const out: JumpCase[] = [];
  // A snap of 10 to 40 px on the way along a 300 ms ease of 300 px less the snap.
  for (const ease of SNAP_EASES)
    for (const by of [10, 20, 40])
      for (const u of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
        const e = easeOf(ease);
        out.push({ name: `a snap of ${by} px at u = ${u} on ${ease} over 300 ms`, honest: false, unit: "px", motion: (start) => (t) => (300 - by) * e((t - start) / 300) + (t >= start + u * 300 ? by : 0), spanMs: spanFor(300) });
      }
  // A snap where an ease leaves or reaches a hold: before its start, or after its end. At a vertical tangent (an ease-out
  // that leaves a hold, an ease-in that reaches one) and on the ordinary eases, steep or not.
  const ends: [string, (u: number) => number, "start" | "end"][] = [
    ["circOut", EASES.circOut!, "start"],
    ["cubic-bezier(0,1,0,1)", EDGE["cubic-bezier(0,1,0,1)"]!, "start"],
    ["circIn", EASES.circIn!, "end"],
    ["cubic-bezier(1,0,1,0)", EDGE["cubic-bezier(1,0,1,0)"]!, "end"],
    ...["linear", "cubicInOut", "cubicOut", "quintInOut", "cubic-bezier(0.98,0,0.02,1)", "cubic-bezier(0.9,0,0.4,1)"].flatMap((ease): [string, (u: number) => number, "start" | "end"][] => [
      [ease, easeOf(ease), "start"],
      [ease, easeOf(ease), "end"],
    ]),
  ];
  for (const [ease, e, where] of ends)
    for (const by of [10, 20, 40])
      out.push({
        name: `a snap of ${by} px at the ${where} of ${ease} over 300 ms`,
        honest: false,
        unit: "px",
        motion: (start) => (t) => (where === "start" ? (t < start ? 0 : by + (300 - by) * e((t - start) / 300)) : (300 - by) * e((t - start) / 300) + (t >= start + 300 ? by : 0)),
        spanMs: spanFor(300),
      });
  return out;
}

function small(): JumpCase[] {
  const out: JumpCase[] = [];
  // A jump under 5% of a long move: 120 px in a few ms inside 3000 px over 2000 ms (25 px a frame).
  for (const ease of ["linear", "circInOut", "cubic-bezier(1,0,0,1)"])
    for (const ms of [2, 5, 10, 20]) {
      const e = easeOf(ease);
      out.push({ name: `a flick of 120 px on ${ease} in ${ms} ms inside a move of 3000 px`, honest: false, unit: "px", motion: (start) => (t) => 3000 * clamp01((t - start + 1000) / 2000) + 120 * e((t - start) / ms), spanMs: spanFor(1100) });
    }
  // A snap of 20 px at the fastest point of a 1000 px move on a cubic in-out over 600 ms (about 42 px a frame there).
  out.push({ name: "a snap of 20 px in the middle of a move of 1000 px", honest: false, unit: "px", motion: (start) => (t) => 1000 * EASES.cubicInOut!((t - start + 300) / 600) + (t >= start ? 20 : 0), spanMs: spanFor(400) });
  // A 1 px snap: on a still value, and inside a slow drift of 0.25 px a frame.
  out.push({ name: "a snap of 1 px in a hold", honest: false, unit: "px", motion: (start) => (t) => (t >= start ? 1 : 0), spanMs: spanFor(200) });
  out.push({ name: "a snap of 1 px inside a drift of 0.25 px a frame", honest: false, unit: "px", motion: (start) => (t) => (0.25 * t) / FRAME_MS + (t >= start ? 1 : 0), spanMs: spanFor(200) });
  // A swing from -40 to 40 px whose crossing of home is |s|^0.2: a cusp far steeper than any ease, eased at its ends.
  for (const ms of [300, 600])
    out.push({
      name: `a swing of 80 px over ${ms} ms that crosses home as |s|^0.2`,
      honest: false,
      unit: "px",
      motion: (start) => (t) => {
        const s = 2 * clamp01((t - start) / ms) - 1;
        return 40 * Math.sign(s) * Math.abs(s) ** 0.2;
      },
      spanMs: spanFor(ms),
    });
  return out;
}

/** An underdamped spring (stiffness k, damping c, mass 1) from `x0` off its rest at `to`, with a start speed of `v0` px/s. */
const spring = (k: number, c: number, x0: number, v0: number, to: number) => (start: number) => (t: number) => {
  const s = (t - start) / 1000;
  if (s <= 0) return to + x0;
  const [w0, z] = [Math.sqrt(k), c / (2 * Math.sqrt(k))];
  const wd = w0 * Math.sqrt(1 - z * z);
  return to + Math.exp(-z * w0 * s) * (x0 * Math.cos(wd * s) + ((v0 + z * w0 * x0) / wd) * Math.sin(wd * s));
};

function honestSprings(): JumpCase[] {
  return [
    ["a stiff spring from 300 px off (k 1000, c 20)", spring(1000, 20, -300, 0, 300)],
    ["a stiffer spring from 300 px off (k 3000, c 30)", spring(3000, 30, -300, 0, 300)],
    ["a spring kicked from rest at 8000 px/s (k 500, c 15)", spring(500, 15, 0, 8000, 0)],
    ["a spring kicked from rest at 20000 px/s (k 2000, c 40)", spring(2000, 40, 0, 20000, 0)],
  ].map(([name, motion]): JumpCase => ({ name: name as string, honest: true, unit: "px", motion: motion as Motion, spanMs: spanFor(1500) }));
}

/** Out and back with a turn at a vertical tangent on both sides (a bounce off a wall): in on one ease, out on the other. */
function honestTurns(): JumpCase[] {
  const pairs: [string, (u: number) => number, (u: number) => number][] = [
    ["circIn, then back on circOut", EASES.circIn!, EASES.circOut!],
    ["cubic-bezier(1,0,1,0), then back on cubic-bezier(0,1,0,1)", EDGE["cubic-bezier(1,0,1,0)"]!, EDGE["cubic-bezier(0,1,0,1)"]!],
  ];
  return pairs.flatMap(([name, out, back]) =>
    [150, 300, 600, 1200].flatMap((ms) =>
      [
        ["20 px", 20],
        ["300 px", 300],
      ].map(([range, by]): JumpCase => ({
        name: `out ${range} on ${name}, legs of ${ms} ms`,
        honest: true,
        unit: "px",
        motion: (start) => (t) => {
          const u = (t - start) / ms;
          return (by as number) * (u <= 1 ? out(u) : 1 - back(u - 1));
        },
        spanMs: spanFor(2 * ms),
      })),
    ),
  );
}

/** `f` as a page draws it that works its motion out in steps of 1/`hz` s and holds between them. */
const inSteps = (f: Motion, hz: number): Motion => (start) => (t) => f(start)((Math.floor((t * hz) / 1000 + 1e-6) * 1000) / hz);
/** The rates a page steps at: whole frames, and the steps physics engines take between them. */
const CLOCKS = [60, 100, 120, 144, 240, 480];

/** A ball that falls 300 px from rest under 3000 px/s^2 and bounces, each time to 0.36 of the height. */
const ball: Motion = (start) => (t) => {
  let s = Math.max(0, t - start) / 1000;
  const g = 3000;
  let h = 300;
  const drop = Math.sqrt((2 * h) / g);
  if (s < drop) return (g * s * s) / 2;
  s -= drop;
  for (h *= 0.36; h > 1; h *= 0.36) {
    const v = Math.sqrt(2 * g * h);
    if (s < (2 * v) / g) return 300 - (v * s - (g * s * s) / 2);
    s -= (2 * v) / g;
  }
  return 300;
};

function honestSteps(): JumpCase[] {
  const motions: [string, Motion, number][] = [
    ["cubicInOut over 300 ms, 300 px", tween(0, 300, 300, EASES.cubicInOut!), 300],
    ["linear over 300 ms, 300 px", tween(0, 300, 300, EASES.linear!), 300],
    ["cubicOut over 600 ms, 40 px", tween(0, 40, 600, EASES.cubicOut!), 600],
    ["cubic-bezier(0.83,0,0.17,1) over 300 ms, 300 px", tween(0, 300, 300, STEEP["cubic-bezier(0.83,0,0.17,1)"]!), 300],
    ["cubic-bezier(1,0,0,1) over 600 ms, 300 px", tween(0, 300, 600, STEEP["cubic-bezier(1,0,0,1)"]!), 600],
    ["a stiff spring from 300 px off (k 1000, c 20)", spring(1000, 20, -300, 0, 300), 900],
    ["a ball that falls 300 px and bounces", ball, 1200],
  ];
  return CLOCKS.flatMap((hz) => motions.map(([name, motion, ms]): JumpCase => ({ name: `${name}, in steps of 1/${hz} s`, honest: true, unit: "px", motion: inSteps(motion, hz), spanMs: spanFor(ms) })));
}

/** The same clocks with a snap: 60 px in one step of a fall, and a snap in a hold. */
function steppedSnaps(): JumpCase[] {
  return CLOCKS.flatMap((hz) => [
    { name: `a snap of 60 px in the middle of a move of 300 px, in steps of 1/${hz} s`, honest: false, unit: "px", motion: inSteps((start) => (t) => 300 * EASES.cubicInOut!((t - start) / 600) + (t >= start + 200 ? 60 : 0), hz), spanMs: spanFor(600) },
    { name: `a snap of 60 px in a hold, in steps of 1/${hz} s`, honest: false, unit: "px", motion: inSteps((start) => (t) => (t >= start ? 60 : 0), hz), spanMs: spanFor(200) },
  ]);
}

/**
 * A page that works a chase out in frames, `x += (to - x) * (1 - exp(-h / tau))`, whose target changes at `start`: the frame
 * the change falls in moves by the whole of its step, so a seek inside it holds, then jumps to where that step has got.
 */
const chase = (px: number, tauMs: number): Motion => (start) => (t) => {
  const from = Math.floor(start / FRAME_MS + 1e-6) * FRAME_MS;
  return t < start ? 0 : px * (1 - Math.exp(-(t - from) / tauMs));
};
function honestChases(): JumpCase[] {
  return [30, 50, 80, 120, 200].map((tau) => ({ name: `a chase of 200 px with a time constant of ${tau} ms, worked out in frames`, honest: true, unit: "px", motion: chase(200, tau), spanMs: spanFor(6 * tau) }));
}

/**
 * Two snaps in successive steps of a page's clock, inside a steady slide of 150 px a second: one way, or out and back. On a
 * faster clock than 100 a second a glitch out and back can fall between two frames, where no screen shows it.
 */
function doubleSnaps(): JumpCase[] {
  return CLOCKS.flatMap((hz) =>
    ([["30 px twice", 30, 60], ["60 px out and back", 60, 0]] as const).slice(0, hz > 100 ? 1 : 2).map(([name, first, then]): JumpCase => ({
      name: `a snap of ${name}, one step after the other, in a slide in steps of 1/${hz} s`,
      honest: false,
      unit: "px",
      motion: inSteps((start) => (t) => 0.15 * (t - start) + (t < start ? 0 : t < start + 1000 / hz ? first : then), hz),
      spanMs: spanFor(400),
    })),
  );
}

/** A hitch in motion that runs on: the farther the read goes, the smaller a share of the whole way it is. */
function hitches(): JumpCase[] {
  return ([["a marquee at 120 px a second that hitches 15 px", "px", 0.12, 15], ["a spinner at 360 deg a second that jumps 50 deg", "deg", 0.36, 50]] as const).map(([name, unit, speed, by]) => ({
    name,
    honest: false,
    unit,
    motion: (start) => (t) => speed * t + (t >= start + 7000 ? by : 0),
    spanMs: 15000,
    phases: 8,
  }));
}

export const HONEST: JumpCase[] = [...honestChases(), ...honestTweens(), ...honestRetargets(), ...honestSprings(), ...honestTurns(), ...honestSteps()];
export const FAULTS: JumpCase[] = [...flicks(), ...snaps(), ...small(), ...steppedSnaps(), ...doubleSnaps(), ...hitches()];

/** A page whose seek reads `f`: what suddenJumps reads of a `?seek` page, without a browser. */
export function functionPage(f: (ms: number) => number, unit: string): GatePage {
  let now = 0;
  const frame = (ms: number): Frame => ({ ms, values: { x: f(ms) } });
  const page = {
    seek: async (ms: number) => {
      now = ms;
    },
    state: async () => ({ values: { x: f(now) }, units: { x: unit }, objects: {}, events: {} }),
    framesAt: async (times: number[]) => times.map(frame),
    frames: async (from: number, to: number, step = FRAME_MS) => {
      const out: Frame[] = [];
      for (let i = 0; from + i * step <= to + 1e-9; i++) out.push(frame(from + i * step));
      return out;
    },
  };
  return page as unknown as GatePage;
}

/** The phases of `c` at which suddenJumps passes x, out of c.phases (PHASES by default). */
export async function passes(c: JumpCase): Promise<number> {
  const n = c.phases ?? PHASES;
  let count = 0;
  for (let k = 0; k < n; k++) {
    const f = c.motion(START + phaseAt(k, n) * FRAME_MS);
    if ((await suddenJumps(functionPage(f, c.unit), ["x"], [], c.spanMs)).length === 0) count++;
  }
  return count;
}

/**
 * The rule's known limits (the suddenJumps paragraph of kinds/rules.md, and REFERENCE.md), with the phases that
 * pass. A row here is a written limit, not a fix waiting to land: a change that moves its count must say why.
 */
export const KNOWN = new Map<string, number>([
  // A flick of 20 ms lasts more than a frame: it is a very short tween, not a change too short to see.
  ["a flick of 300 px on circIn in 20 ms, in a hold", 48],
  ["a flick of 300 px on circOut in 20 ms, in a hold", 39],
  ["a flick of 300 px on linear in 20 ms, in a hold", 64],
  ["a flick of 40 px on linear in 20 ms, one way inside a steady move", 64],
  ["a flick of 120 px on linear in 20 ms inside a move of 3000 px", 64],
  ["a recoil of 40 px out on circIn in 20 ms, and back over 400 ms", 48],
  ["a recoil of 40 px out on linear in 20 ms, and back over 400 ms", 64],
  // A flick at the top of a fast ease-in moves no more than the ease does in the frame before it, so it does not stand out.
  ["a flick of 40 px on circInOut in 2 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on circInOut in 5 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on circInOut in 10 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on circInOut in 20 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(0.98,0,0.02,1) in 2 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(0.98,0,0.02,1) in 5 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(0.98,0,0.02,1) in 10 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(0.98,0,0.02,1) in 20 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(1,0,0,1) in 2 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(1,0,0,1) in 5 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(1,0,0,1) in 10 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on cubic-bezier(1,0,0,1) in 20 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on expoInOut in 2 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on expoInOut in 5 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on expoInOut in 10 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on expoInOut in 20 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on linear in 2 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on linear in 5 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on linear in 10 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on linear in 20 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on quintInOut in 2 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on quintInOut in 5 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on quintInOut in 10 ms at the top of an ease-in, and back over 400 ms", 64],
  ["a flick of 40 px on quintInOut in 20 ms at the top of an ease-in, and back over 400 ms", 64],
  // A snap at the start of an ease, by just what a page that works in frames would show in the ease's first whole step: on
  // screen the two are the same frames.
  ["a snap of 10 px at the start of circOut over 300 ms", 2],
  ["a snap of 20 px at the start of circOut over 300 ms", 3],
  ["a snap of 40 px at the start of circOut over 300 ms", 3],
  ["a snap of 10 px at the start of cubic-bezier(0,1,0,1) over 300 ms", 2],
  ["a snap of 20 px at the start of cubic-bezier(0,1,0,1) over 300 ms", 1],
  ["a snap of 10 px at the start of linear over 300 ms", 5],
  ["a snap of 10 px at the start of cubicOut over 300 ms", 4],
  ["a snap of 20 px at the start of cubicOut over 300 ms", 4],
  ["a snap of 40 px at the start of cubicOut over 300 ms", 4],
  // A flick that starts at the fastest point of a steep ease makes the ease steeper there, and nothing else shows it.
  ["a flick of 80 px in 2 ms, 0 ms after the fastest point of cubic-bezier(0.98,0,0.02,1) over 600 ms", 64],
  ["a flick of 80 px in 5 ms, 0 ms after the fastest point of cubic-bezier(0.98,0,0.02,1) over 600 ms", 64],
  ["a flick of 80 px in 10 ms, 0 ms after the fastest point of cubic-bezier(0.98,0,0.02,1) over 600 ms", 64],
  ["a flick of 40 px in 5 ms, 0 ms after the fastest point of expoInOut over 300 ms", 64],
  ["a flick of 40 px in 10 ms, 0 ms after the fastest point of expoInOut over 300 ms", 64],
  ["a flick of 40 px in 10 ms, 10 ms after the fastest point of expoInOut over 300 ms", 3],
  ["a flick of 40 px in 10 ms, 0 ms after the fastest point of quintInOut over 300 ms", 64],
  ["a flick of 40 px in 10 ms, 10 ms after the fastest point of quintInOut over 300 ms", 29],
  // A swing whose crossing of home is |s|^0.2 is a cusp far steeper than any ease's, and falls away on both sides as an ease does.
  ["a swing of 80 px over 300 ms that crosses home as |s|^0.2", 64],
  ["a swing of 80 px over 600 ms that crosses home as |s|^0.2", 64],
  // The 1% is of the whole way, so a hitch in motion that runs on is a small share of it.
  ["a marquee at 120 px a second that hitches 15 px", 8],
]);

const expected = (c: JumpCase) => KNOWN.get(c.name) ?? (c.honest ? (c.phases ?? PHASES) : 0);
const title = (c: JumpCase) => `${KNOWN.has(c.name) ? "known limit: " : ""}${c.name} passes at ${expected(c)} of ${c.phases ?? PHASES} phases`;

/** The test files the rows are split over, so that each part gets its own worker. */
const PARTS = 4;
/** Rows are dealt to the parts in blocks of this many, one ease's tweens, so a part asks an ease for points it has solved (bez). */
const BLOCK = DURATIONS.length * RANGES.length;

/** The rows of part `part` (1 to PARTS) of the sweep, each a test. */
export function jumpSweep(part: number) {
  const mine = (cases: JumpCase[]) => cases.filter((_, i) => Math.floor(i / BLOCK) % PARTS === part - 1).map((c) => [title(c), c] as const);
  describe("the jump sweep: honest motion passes at every phase", () => {
    it.each(mine(HONEST))("%s", async (_, c) => {
      expect(await passes(c)).toBe(expected(c));
    });
  });

  describe("the jump sweep: a fault fails at every phase", () => {
    it.each(mine(FAULTS))("%s", async (_, c) => {
      expect(await passes(c)).toBe(expected(c));
    });
  });
}
