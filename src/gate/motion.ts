import { cutAt } from "./cuts.ts";
import { openPage, type Frame, type GatePage } from "./harness.ts";
import { FRAME_MS } from "./numbers.ts";
import { firstMoveMs, LOOP_LEAD_MS, LOOP_PERIOD_MS, periodicOf, PERIODIC_SCAN_MS, type Periodic } from "./periodic.ts";
import type { Cause } from "./causes.ts";
import { HOLD_MS, lastMoveMs, movedAtSpeedBefore, rangeOf, sameSteadyStep, series, STEADY_SHARE, steadyStep, stillEps, stillTol, unitFloor, valueNames } from "./series.ts";

/**
 * What each value on a page does: it loops, it never comes to rest, or it settles. motionOf reads it once per page, and every
 * rule and every span asks it. A rule may choose what a loop is allowed to do; it may not work out for itself what loops.
 */

/** How far the gate reads a page to sort its values, at least. 15 s holds 3 starts of a 5 s loop. */
const LOOP_SCAN_MS = 15000;
/** How far past the last cause's stop the gate looks for the end of a choreo or sim sequence. The rules read SETTLE_MS past that end. */
export const SEQUENCE_SCAN_MS = 15000;
/** A value is a loop when it starts the same way 3 or more times, evenly spaced (within 1 frame). */
const LOOP_STARTS = 3;

/**
 * How far the gate reads a choreo or sim page to sort its loops from its sequences: LOOP_SCAN_MS, or SEQUENCE_SCAN_MS
 * past the last cause's stop, the later. The plan finds where the sequence ends and loopSet sorts the loops, both over
 * this one read, so they agree on what loops.
 */
export const loopScanEnd = (causes: Cause[]) => Math.max(LOOP_SCAN_MS, Math.max(0, ...causes.map((c) => c.stopMs)) + SEQUENCE_SCAN_MS);

/** When the first of `causes` starts. */
const firstCauseMs = (causes: Cause[]) => Math.min(...causes.map((c) => c.startMs));

/** The page read with no input, one page for each page that asks, over the longest read asked for. */
const quietReads = new WeakMap<GatePage, { toMs: number; frames: Promise<Frame[]> }>();

/** `page`'s frames from 0 to `toMs`, or further, read with no input. */
export function quietRead(page: GatePage, toMs: number): Promise<Frame[]> {
  const had = quietReads.get(page);
  const upTo = (frames: Promise<Frame[]>) => frames.then((fs) => fs.filter((f) => f.ms <= toMs + 1e-6));
  if (had && had.toMs >= toMs) return upTo(had.frames);
  const { input: _input, steppedInputRaw: _raw, ...rest } = page.options;
  const frames = openPage(page.file, { ...rest, input: [] }).then(async (quiet) => {
    try {
      return await quiet.everyFrame(0, toMs);
    } finally {
      await quiet.close();
    }
  });
  quietReads.set(page, { toMs, frames });
  return upTo(frames);
}

/** `eps`, when set, is the still tolerance the onset was found by and is judged by (onsets' `wide`). */
export type Onset = { name: string; i: number; ms: number; rising: boolean; eps?: number };

/**
 * The still tolerance a value's starts are found by (`eps`), and, for an idle value that never rests (driftOf), the
 * tolerance of its whole range (`wide`): a move after a hold of HOLD_MS or more by `wide` starts too, judged by `wide`.
 */
export type StillRead = { eps: number; wide?: number };

/**
 * Every place a value starts to move after holding still for 2 frame steps (the page counts as
 * still before its first frame), outside the windows (motion the input drives) and away from a cut. With a `wide`
 * tolerance (StillRead), a place it starts to move after holding still by `wide` for HOLD_MS or more starts too: a
 * pause that creeps too slowly to see, which the tight tolerance of a drift reads as motion.
 */
export function onsets(frames: Frame[], windows: [number, number][], cuts: number[], tolOf: (name: string, v: number[]) => StillRead = (_, v) => ({ eps: stillTol(v) })): Onset[] {
  const out: Onset[] = [];
  const inWindow = (ms: number) => windows.some((w) => ms + FRAME_MS >= w[0] - 1e-6 && ms <= w[1] + 1e-6);
  for (const name of valueNames(frames)) {
    const v = series(frames, name);
    const { eps, wide } = tolOf(name, v);
    const movingBy = (i: number, e: number) => i >= 0 && Math.abs(v[i + 1]! - v[i]!) > e;
    const moving = (i: number) => movingBy(i, eps);
    const holdSteps = Math.ceil(HOLD_MS / FRAME_MS - 1e-6);
    const heldWide = (i: number) => wide !== undefined && movingBy(i, wide) && Array.from({ length: holdSteps }, (_, k) => i - 1 - k).every((j) => !movingBy(j, wide));
    for (let i = 0; i + 1 < frames.length; i++) {
      // A start, or, while the value moves, the first frame step past the frames a cut leaves out (below): what
      // follows a cut is new motion.
      const afterCut = i > 0 && cutAt(cuts, frames[i - 1]!.ms) && !cutAt(cuts, frames[i]!.ms);
      const long = heldWide(i);
      if (!long && (!moving(i) || (!afterCut && (moving(i - 1) || moving(i - 2))))) continue;
      const ms = frames[i]!.ms;
      if (inWindow(ms)) continue;
      if (cutAt(cuts, ms)) continue;
      out.push({ name, i, ms, rising: v[i + 1]! > v[i]!, ...(long ? { eps: wide } : {}) });
    }
  }
  return out;
}

/**
 * How a value loops. `leadMs`: from here on it is the loop; before, it is a move like any other. `periodMs`: null for a value
 * that moves at one steady speed, whose frame step is `steadyStep`. `stillEachCycle`: each cycle holds still for REST_FRAMES
 * frame steps or more.
 */
export type Loop = { leadMs: number; periodMs: number | null; stillEachCycle: boolean; steadyStep: number | null };

/** Where `name`, a value that ends at one steady speed (steadyStep), came to that speed. */
function steadyFromMs(frames: Frame[], name: string): number {
  const v = series(frames, name);
  const step = v[v.length - 1]! - v[v.length - 2]!;
  const tol = Math.max(stillEps(Math.abs(step) * v.length), 2 * STEADY_SHARE * Math.abs(step));
  let i = v.length - 1;
  while (i > 0 && Math.abs(v[i]! - v[i - 1]! - step) <= tol) i--;
  return frames[i]!.ms;
}

/** A loop is a value whose starts repeat at a fixed period: LOOP_STARTS times or more. */
const evenly = (times: number[]) => {
  if (times.length < LOOP_STARTS) return false;
  const gaps = times.slice(1).map((t, k) => t - times[k]!);
  return Math.max(...gaps) - Math.min(...gaps) <= FRAME_MS + 1e-6;
};

/** The last of `times` is within one period (the last gap), plus a frame, of `endMs`: the repeats run to the end of the frames read. */
const repeatsTo = (times: number[], endMs: number) => times.length > 1 && endMs - times[times.length - 1]! <= times[times.length - 1]! - times[times.length - 2]! + FRAME_MS + 1e-6;

/**
 * Whether the loop sort takes a value that moves at one steady speed for a loop. With a first cause after load (`causeMs`
 * above 0: a tap on a choreo or sim page, the first input sample on a live or scroll page) the value must move the same
 * with no input: `quiet`, the page's frames read with no input, ends at the same steady speed, so the cause did not start
 * it (a marquee that starts a little after load, one that eases in, a strip a hand holds and lets go), and `quiet` itself must
 * hold that speed from the end of its lead-in, as a value with no cause must: a breath that turns into a creep from load is no
 * loop on a page that also answers a tap. A fling clamped
 * to a minimum speed, a breath that a creep follows, a tween with no clamp are at rest or breathing in `quiet`, whichever way the
 * breath was going when the cause came. Without `quiet` the value itself must have been moving at that speed in the frame
 * before the cause (movedAtSpeedBefore). With no cause (an idle page, or a page that starts on load) it must hold that speed
 * from the end of its lead-in, LOOP_LEAD_MS after it first moves, to the end of the frames: a ramp up to the speed is that
 * lead-in, a breath that turns into a creep later is not.
 */
function steadyLoop(frames: Frame[], name: string, causeMs: number | undefined, quiet: Frame[] | undefined): boolean {
  if (causeMs !== undefined && causeMs > 0) {
    const step = steadyStep(frames, name);
    if (step === null) return false;
    return quiet ? sameSteadyStep(quiet, frames, name, step) && holdsFromLeadIn(quiet, name) : movedAtSpeedBefore(frames, name, causeMs, step);
  }
  return holdsFromLeadIn(frames, name);
}

/** Whether `name` holds one steady speed from the end of its lead-in, LOOP_LEAD_MS after it first moves, to the end of `frames`. */
function holdsFromLeadIn(frames: Frame[], name: string): boolean {
  const from = firstMoveMs(frames, name);
  return from !== null && steadyStep(frames, name, from + LOOP_LEAD_MS) !== null;
}

/** Whether `drift`, how far a loop moves on over the read, is more than its unit's `floor`: a loop comes back to where it was. */
const drifted = (drift: number, floor: number) => drift > floor + 1e-9;

/**
 * The values in `frames` that loop by their onsets or by one steady speed: the two branches of the loop sort that read
 * the frames alone (loopSet adds the values periodicFor finds). A value that starts the same way (an onset in the same
 * direction) 3 or more times at a fixed period of LOOP_PERIOD_MS's lower bound or more, as the envelope's loop test reads
 * it, and keeps its range each period: every period's swing is as large as the first's, and, but for a value in deg
 * (a hand that ticks round), it starts and tops out at the same levels: each period's levels and swing are the first's,
 * within the unit floor (and what a crest known only to a frame can be off). A per-period step in px, scale or opacity (a
 * staircase) or a swing that grows each beat is no loop, however small: the drift of the whole read is held to the floor. The
 * starts repeat to the end: the last start is within one period, plus a frame, of the last frame. A piece that steps
 * or breathes a few times and holds stops before the end, so it is no loop. A value that moves at one steady speed over
 * the last 500 ms (steadyStep: a marquee, a strip that drifts) is a loop too, whatever it did before a hand held it or
 * eased it back to its drift. `causeMs` is when the first cause starts: a tap on a choreo or sim page, the first input
 * sample on a live or scroll page (0 or none for a page with no input, or that starts on load). With a cause the steady
 * value must move the same in `quiet`, the frames read with no input; with none it must hold that speed from the end of
 * its lead-in (steadyLoop). A value that starts at a cause and never stops (a tween with no clamp, a body with no friction, a fling
 * clamped to a minimum speed) looks the same at the end of the read, and is a fault the span and rest rules must still see.
 */
export function loopNames(
  frames: Frame[],
  cuts: number[],
  causeMs?: number,
  units: Record<string, string> = {},
  quiet?: Frame[],
  tolOf?: (name: string, v: number[]) => StillRead,
): Map<string, Loop> {
  const out = new Map<string, Loop>();
  const os = onsets(frames, [], cuts, tolOf);
  for (const name of valueNames(frames)) {
    for (const rising of [true, false]) {
      const mine = os.filter((o) => o.name === name && o.rising === rising);
      const starts = mine.map((o) => o.ms);
      if (out.has(name) || !(evenly(starts) && starts[1]! - starts[0]! >= LOOP_PERIOD_MS[0] - FRAME_MS && repeatsTo(starts, frames[frames.length - 1]!.ms) && holdsEachPeriod(frames, name, mine, units[name]))) continue;
      // A start is a move after a hold, so every cycle between two starts holds still.
      const [first, last] = [starts[0]!, starts[starts.length - 1]!];
      out.set(name, { leadMs: first, periodMs: (last - first) / (starts.length - 1), stillEachCycle: true, steadyStep: null });
    }
    // A value that moves at one steady speed to the end (a marquee, a strip that drifts) has no onsets.
    if (!out.has(name) && steadyLoop(frames, name, causeMs, quiet)) out.set(name, { leadMs: steadyFromMs(frames, name), periodMs: null, stillEachCycle: false, steadyStep: steadyStep(frames, name)! });
  }
  return out;
}

/**
 * Whether the value `name` keeps its swing each period between the onsets `starts`: each period's range (its highest
 * frame less its lowest) matches the first period's, and, but for a value in deg, so do its lowest and highest frames,
 * so the value starts each period where it started the last. The levels are compared across the read, the last period
 * against the first (every period against the first), so a sub-floor change each period that adds up fails; each match
 * is within the unit's floor, and a crest known only to a frame can be off by half the bend of the frames at it. (A period's change is judged with the same test as a periodic loop's, drifted.)
 */
function holdsEachPeriod(frames: Frame[], name: string, starts: Onset[], unit: string | undefined): boolean {
  const v = series(frames, name);
  const periods = starts.slice(1).map((o, k) => v.slice(starts[k]!.i, o.i + 1));
  const floor = unitFloor(unit, rangeOf(v));
  /**
   * How far the crest the frame at `at` stands for can be above (or below) it: half the bend of the frames there (the
   * second difference), as a smooth crest sampled at any phase is within an eighth of it and a corner within a half. The
   * frame step beside it where the period's frames end.
   */
  const beside = (p: number[], at: number) =>
    at > 0 && at + 1 < p.length ? Math.abs(p[at - 1]! - 2 * p[at]! + p[at + 1]!) / 2 : Math.max(Math.abs(p[at]! - (p[at - 1] ?? p[at]!)), Math.abs(p[at]! - (p[at + 1] ?? p[at]!)));
  /** ...for a level held for more than a frame, its smallest: the hold is known to the frame between two like it. */
  const besideLevel = (p: number[], level: number) => Math.min(...p.map((x, at) => (x === level ? beside(p, at) : Number.POSITIVE_INFINITY)));
  const levels = periods.map((p) => {
    const [lo, hi] = [Math.min(...p), Math.max(...p)];
    return { lo, hi, loBy: besideLevel(p, lo), hiBy: besideLevel(p, hi) };
  });
  const first = levels[0]!;
  const off = (get: (l: (typeof levels)[number]) => number, by: (l: (typeof levels)[number]) => number) => levels.some((l) => drifted(Math.abs(get(l) - get(first)) - by(l) - by(first), floor));
  const swing = !off((l) => l.hi - l.lo, (l) => l.loBy + l.hiBy);
  return swing && (unit === "deg" || (!off((l) => l.lo, (l) => l.loBy) && !off((l) => l.hi, (l) => l.hiBy)));
}

/**
 * The frames of `page` read with no input, as far as `frames` reach, when the loop sort needs them: the page plays input, it
 * has a first cause after load (`causeMs`), and a value moves at one steady speed to the end (steadyLoop asks whether it
 * moves so with no input too). One more page open, and only then. Otherwise undefined.
 */
async function quietFrames(page: GatePage, frames: Frame[], causeMs: number | undefined): Promise<Frame[] | undefined> {
  if (causeMs === undefined || !(causeMs > 0) || !Array.isArray(page.options?.input) || page.options.input.length === 0) return undefined;
  if (!valueNames(frames).some((n) => steadyStep(frames, n) !== null)) return undefined;
  return quietRead(page, frames[frames.length - 1]!.ms);
}

/**
 * A value that never comes to rest (wind, water, a float of two sines) has no rest to pass. It never comes to rest when,
 * once it first moves, it never holds still for ENDLESS_HOLD_MS: a slow float's gentle turn holds still by the series'
 * own tolerance for 100 ms or so, and is no rest. ENDLESS_SLACK: in the first LOOP_LEAD_MS of such a run, a turn may
 * pass the range the run covers after it, its linear trend taken out (a cloud that drifts one way), by this share of
 * that range, as an early gust may; past that it is judged as a spring at load that runs into the drift.
 * ENDLESS_MIN_MS: the run must go on this long past its lead-in for that range to say anything.
 */
export const ENDLESS_SLACK = 0.25;
export const ENDLESS_MIN_MS = 2000;
export const ENDLESS_HOLD_MS = 300;

/**
 * The still tolerance of `v` (the series of `frames`) after its lead-in, LOOP_LEAD_MS past its first move, and whether
 * it never comes to rest read by that tolerance (neverRests). A big ease or spring at load widens the whole series'
 * tolerance (stillTol) until a slow drift's gentle turns would read as holds; this one is the drift's own.
 */
function driftOf(frames: Frame[], v: number[]): { tol: number; endless: boolean } {
  const moved = v.findIndex((x) => Math.abs(x - v[0]!) > stillTol(v));
  const from = moved < 0 ? -1 : frames.findIndex((f) => f.ms >= frames[moved]!.ms + LOOP_LEAD_MS - 1e-6);
  const tol = from > 0 && v.length - from > 1 ? stillTol(v.slice(from)) : stillTol(v);
  return { tol, endless: neverRests(v, tol) };
}

/** Whether `v` never holds still (steps within `eps`) for ENDLESS_HOLD_MS once it first moves. */
export function neverRests(v: number[], eps: number): boolean {
  const steps = Math.ceil(ENDLESS_HOLD_MS / FRAME_MS - 1e-6);
  const first = v.findIndex((x) => Math.abs(x - v[0]!) > eps);
  if (first < 0) return false;
  let still = 0;
  for (let i = first + 1; i < v.length; i++) {
    still = Math.abs(v[i]! - v[i - 1]!) <= eps ? still + 1 : 0;
    if (still >= steps) return false;
  }
  return true;
}

const periodicMemo = new WeakMap<GatePage, Map<string, Promise<Periodic | null>>>();

/**
 * Whether value `name` on `page` is a designed loop (periodic.ts), read once per page and value. A value that moves on by
 * a step each period (a staircase), or whose swing grows or shrinks each period, is a loop only when what it adds up to over
 * the read (`drift`) is within its unit's floor, or in deg, a hand that ticks round: in any other unit it is a move that
 * never stops, however small each period's step.
 */
function periodicFor(page: GatePage, name: string, unit: string | undefined): Promise<Periodic | null> {
  let byName = periodicMemo.get(page);
  if (!byName) periodicMemo.set(page, (byName = new Map()));
  let found = byName.get(name);
  if (!found) {
    found = page.everyFrame(0, PERIODIC_SCAN_MS).then(async (fs) => {
      const floor = unitFloor(unit, rangeOf(series(fs, name)));
      const loop = await periodicOf(page, fs, name, floor);
      return loop && unit !== "deg" && drifted(loop.drift, floor) ? null : loop;
    });
    byName.set(name, found);
  }
  return found;
}

/**
 * The loops among the values of `frames`: every value periodicFor finds, and loopNames' (onsets, steady speed). With a
 * first cause the steady speeds are judged against the page read with no input (quietFrames).
 */
export async function loopSet(page: GatePage, frames: Frame[], cuts: number[], causeMs?: number, tolOf?: (name: string, v: number[]) => StillRead): Promise<Map<string, Loop>> {
  const { units } = await page.state();
  const loops = loopNames(frames, cuts, causeMs, units, await quietFrames(page, frames, causeMs), tolOf);
  for (const name of valueNames(frames)) {
    const found = await periodicFor(page, name, units[name]);
    if (found) loops.set(name, { leadMs: found.leadMs, periodMs: found.periodMs, stillEachCycle: found.stillEachCycle, steadyStep: null });
  }
  return loops;
}

/**
 * What a value does. `role`: a loop may run for ever, a position (px or deg) that is no loop is a body, the rest are other.
 * `loop`: how it loops, or null. `endlessTol`: on an idle page, for a value that never comes to rest (wind, water, a float
 * of two sines: driftOf), the still tolerance of its own motion after its lead-in; null for every other value.
 */
export type Motion = { role: "loop" | "position" | "other"; loop: Loop | null; endlessTol: number | null };

/** What motionOf needs to know beside the page: its input's causes, its cuts, and whether it is an idle page. */
export interface MotionRead {
  causes: Cause[];
  cuts: number[];
  idle: boolean;
}

/** How far motionOf reads: an idle page over the frames its longest loop is found in, every other page to loopScanEnd. */
export const motionScanMs = (read: MotionRead): number => (read.idle ? PERIODIC_SCAN_MS : loopScanEnd(read.causes));

const motionMemo = new WeakMap<GatePage, Map<string, Promise<Map<string, Motion>>>>();

/** What each value on `page` does, read once from its frames up to motionScanMs with the page's own input. */
export function motionOf(page: GatePage, read: MotionRead): Promise<Map<string, Motion>> {
  let memo = motionMemo.get(page);
  if (!memo) motionMemo.set(page, (memo = new Map()));
  const causeMs = read.causes.length > 0 ? firstCauseMs(read.causes) : undefined;
  const key = JSON.stringify([motionScanMs(read), causeMs, read.cuts, read.idle]);
  let found = memo.get(key);
  if (!found) {
    found = (async () => {
      const frames = await page.everyFrame(0, motionScanMs(read));
      const { units } = await page.state();
      // A big ease or spring at load would widen the whole series' tolerance until a slow drift's gentle turns read as holds.
      const endless = new Map<string, number>();
      for (const n of read.idle ? valueNames(frames) : []) {
        if (units[n] === "opacity" || page.options?.stepped?.includes(n)) continue;
        const drift = driftOf(frames, series(frames, n));
        if (drift.endless) endless.set(n, drift.tol);
      }
      const loops = await loopSet(page, frames, read.cuts, causeMs, (n, v) => (endless.has(n) ? { eps: endless.get(n)!, wide: stillTol(v) } : { eps: stillTol(v) }));
      // A measured value that no longer rests because the parts it is read off loop (the box around a bobbing dot) loops with
      // them, though it may hold no period of its own: it still moves in the last cycle of the read, beside a loop.
      const measured = new Set(page.options?.measured ?? []);
      const loop = [...loops].find(([n]) => !measured.has(n))?.[1];
      const lastCycleMs = (frames[frames.length - 1]?.ms ?? 0) - LOOP_PERIOD_MS[1] - FRAME_MS;
      for (const n of loop ? measured : []) {
        if (loops.has(n) || !frames.some((f) => Object.hasOwn(f.values, n))) continue;
        const last = lastMoveMs(frames, new Set(valueNames(frames).filter((x) => x !== n)));
        if (last !== null && last >= lastCycleMs) loops.set(n, { leadMs: loop!.leadMs, periodMs: null, stillEachCycle: true, steadyStep: null });
      }
      return new Map(
        valueNames(frames).map((n): [string, Motion] => {
          const loop = loops.get(n) ?? null;
          return [n, { role: loop ? "loop" : units[n] === "px" || units[n] === "deg" ? "position" : "other", loop, endlessTol: endless.get(n) ?? null }];
        }),
      );
    })();
    memo.set(key, found);
  }
  return found;
}

/** The names of the loops in `motion`. */
export const loopsIn = (motion: Map<string, Motion>) => new Set([...motion].filter(([, m]) => m.loop !== null).map(([n]) => n));
