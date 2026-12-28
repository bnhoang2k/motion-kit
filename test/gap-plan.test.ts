import { describe, expect, it } from "vitest";
import { gapPlan } from "../src/gate/gap-plan.ts";

/**
 * Where the gate puts its clock gap (gap-plan.ts). Each move below is played at 60 frames a second with a fault in its time
 * step, and the planned gap must show it: the value moves more than 4 of its largest steps in one frame. With an honest cap
 * the same gap shows nothing.
 */

const FRAME = 1 / 60;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const inOut = (x: number) => (clamp(x) < 0.5 ? 4 * clamp(x) ** 3 : 1 - (-2 * clamp(x) + 2) ** 3 / 2);
const out = (x: number) => 1 - (1 - clamp(x)) ** 3;

/** A value by the page's own time in s, from its first move. */
const MOVES: [string, (t: number) => number][] = [
  ...[1, 1.3, 1.6, 2, 2.4, 3, 4, 6].map((s): [string, (t: number) => number] => [`a bob of period ${s} s`, (t) => 20 * Math.sin((2 * Math.PI * t) / s)]),
  ...[0.4, 0.8, 1.2].map((s): [string, (t: number) => number] => [`a hop of ${s} s that comes home`, (t) => 200 * 4 * clamp(t / s) * (1 - clamp(t / s))]),
  ["a pulse out and back in 0.32 s", (t) => (t < 0.32 ? 0.3 * Math.sin((Math.PI * t) / 0.32) ** 2 : 0)],
  ...[0.3, 0.6, 1.2, 2].flatMap((s): [string, (t: number) => number][] => [[`a slide of ${s} s, eased in and out`, (t) => 300 * inOut(t / s)], [`a slide of ${s} s, eased out`, (t) => 300 * out(t / s)]]),
  ["a marquee at 60 px/s", (t) => 60 * t],
  ["a spring chase", (t) => 400 * (1 - Math.exp(-t / 0.15))],
];

/** What the page adds to its clock for a frame `dt` s long. */
const STEPS: Record<string, (dt: number) => number> = {
  "no cap": (dt) => dt,
  "a cap of 150 ms": (dt) => Math.min(dt, 0.15),
  "a cap of 100 ms": (dt) => Math.min(dt, 0.1),
  "a guard for gaps over 500 ms only": (dt) => (dt > 0.5 ? 0.033 : dt),
  "a cap of 67 ms": (dt) => Math.min(dt, 0.067),
  "a cap of 50 ms": (dt) => Math.min(dt, 0.05),
};

function shown(at: (t: number) => number, step: (dt: number) => number): number {
  // Two still frames, then the move: its first step is from frame 2 to frame 3.
  const v = Array.from({ length: 480 }, (_, i) => at(Math.max(0, i - 2) * FRAME));
  const allowed = 4.05 * Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]!)));
  const plan = gapPlan(v, 3, allowed);
  const t = (1 + plan.frames) * FRAME;
  return Math.abs(at(t + step(plan.ms / 1000 + FRAME)) - at(t)) / allowed;
}

describe("the clock gap is put where it shows most", () => {
  // 4 frames of these cover most of the move, so a cap of 6 or 9 shows little more.
  const short = /0\.[34] s|pulse/;
  it.each(MOVES)("%s: shows a page with no cap", (_, at) => {
    expect(shown(at, STEPS["no cap"]!)).toBeGreaterThan(1.2);
    expect(shown(at, STEPS["a guard for gaps over 500 ms only"]!)).toBeGreaterThan(1);
  });
  it.each(MOVES.filter(([n]) => !short.test(n)))("%s: shows a cap of 150 ms, and of 100 ms", (_, at) => {
    expect(shown(at, STEPS["a cap of 150 ms"]!)).toBeGreaterThan(1);
    expect(shown(at, STEPS["a cap of 100 ms"]!)).toBeGreaterThan(1);
  });
  it.each(MOVES)("%s: a cap of 50 or 67 ms passes", (_, at) => {
    expect(shown(at, STEPS["a cap of 67 ms"]!)).toBeLessThanOrEqual(1);
    expect(shown(at, STEPS["a cap of 50 ms"]!)).toBeLessThanOrEqual(1);
  });
  it("a move that is over within 4 of its fastest steps shows nothing", () => {
    const v = Array.from({ length: 60 }, (_, i) => out((i - 2) / 6));
    expect(gapPlan(v, 3, 4.05 * Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]!)))).shows).toBeLessThanOrEqual(1);
  });
});
