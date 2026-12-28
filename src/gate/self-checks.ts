import { cutAt } from "./cuts.ts";
import { causesOf } from "./causes.ts";
import { openPage, replayInput, type ClockGap, type Frame, type GatePage, type InputSamples } from "./harness.ts";
import { FRAME_MS, round, roundLengths } from "./numbers.ts";
import { explainedBy, fitSlopes, NOTHING_EXPLAINED, objectOf, type ObjectRecord } from "./objects.ts";
import { drawingsOf, stepPops, type StepPop } from "./poses.ts";
import { playedFrom } from "./live-run.ts";
import type { LiveRun } from "./verdict.ts";
import { badFrame, lastMoveMs, moves as movesAt, rangeOf, robustRange, series as seriesOf, stillEps, stillTol, unitFloor, valueIn, valueNames } from "./series.ts";
import { gapPlan, type GapPlan } from "./gap-plan.ts";
import { inputChanges, inputSpan } from "./synthetic-input.ts";
import { unjudgedIn } from "./unseen.ts";

/**
 * The checks on the gates themselves: a gate cannot pass on nothing, no sudden jumps, and the
 * real clock. Each returns its failures, one line each, prefixed with its own name.
 *
 * Each check reports only its own cause. A value that the page never records is for
 * `missingChannel` (or `zeroFrames`, when no frame records any value) to report, so `suddenJumps`
 * and `realClockGap` skip it. A gate runs them all, so the cause is still reported once.
 */

/** The part of trace.json these checks read. */
type TraceChannels = { channels: { name: string }[] };

/** Fails for each clock hook the page does not define. */
export async function noHook(page: GatePage): Promise<string[]> {
  const h = await page.hooks();
  const out: string[] = [];
  if (!h.seek) out.push("noHook: the page has no window.__seek");
  if (!h.state) out.push("noHook: the page has no window.__state");
  return out;
}

/** Fails for each selector that matches 0 elements. */
export async function emptySelector(page: GatePage, selectors: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const s of selectors) if ((await page.page.locator(s).count()) === 0) out.push(`emptySelector: ${s} matches 0 elements`);
  return out;
}

const recorded = (frames: Frame[]) => frames.filter((f) => Object.keys(f.values).length > 0);

/** Fails when no frame holds a value, or no value changes in them: a gate that compares nothing cannot pass. */
export function zeroFrames(frames: Frame[]): string[] {
  const rec = recorded(frames);
  if (rec.length === 0) return [`zeroFrames: 0 of ${frames.length} frames hold a value`];
  // A value that is not a number is for `values` to report.
  const still = valueNames(rec).every((n) => new Set(rec.filter((f) => Object.hasOwn(f.values, n)).map((f) => f.values[n])).size === 1);
  return still ? [`zeroFrames: no value changes in the ${frames.length} frames read, so there is no motion to judge`] : [];
}

/** Fails for each trace channel that a recorded frame lacks. Frames with no value at all are for `zeroFrames`. */
export function missingChannel(trace: TraceChannels, frames: Frame[]): string[] {
  const rec = recorded(frames);
  const out: string[] = [];
  for (const { name } of trace.channels) {
    const lacking = rec.filter((f) => !Object.hasOwn(f.values, name)).length;
    if (rec.length > 0 && lacking > 0) out.push(`missingChannel: ${name} is in trace.json, but ${lacking} of ${rec.length} frames lack it`);
  }
  return out;
}

/**
 * A step stands out when it moves more than this many times the larger step beside it. suddenJumps judges flicks and the
 * steps of a page's own clock by it, and a step against the input's step in the same frame; the live regrab rule judges
 * a press by it.
 */
export const JUMP_FACTOR = 2.5;

/**
 * A snap is a change with no time in it. So suddenJumps halves a frame step again and again and follows each half that
 * still changes by more than SNAP_SHARE of the value's range (and its unit's floor): in a snap one half always does, down
 * to SNAP_MS. Any motion with time in it loses its change on the way, however steep it is: a cube-root cusp, the middle of
 * cubic-bezier(1,0,0,1), keeps 1% of the range only in windows wider than a millionth of the ease.
 */
const SNAP_SHARE = 0.01;
const SNAP_MS = 1e-9;
/** A frame step this close to the mean of the steps beside it, in shares of the smallest snap, holds no snap. Half is the bound. */
const EVEN_SHARE = 0.4;
/** How far the first step of a chase or an ease-out may be from what its next two steps lead back to, as a share of it. */
const LEAD_SLACK = 0.03;

/**
 * A page that works its motion out in fixed steps (a physics step of 1/240 s, whole frames only) holds between them, so
 * each step is a snap. What tells the page's clock is that the snaps come evenly, no farther apart than a frame, this many
 * in a row, with the value still between them. Such a step is judged against the clock steps beside it.
 */
const CLOCK_RUN = 4;
/** How finely suddenJumps looks for the next step of a page's clock, in parts of a frame, and how exactly it places it, in ms. */
const CLOCK_PROBES = 64;
const CLOCK_MS = 1e-6;

/** suddenJumps slides a window one frame long over a possible flick in this many parts of a frame. */
const SUB_STEPS = 8;

/**
 * A steep ease falls away beside its fastest step: the step beside it moves the same way, at least FALL_LEAST of it, and
 * at least FALL_SLOPE times the step beyond. The eases of the jump sweep fall by 1.30 or more. Beside a flick there is a
 * hold, a turn, or a steady move, whose next steps are all alike.
 */
const FALL_LEAST = 0.02;
const FALL_SLOPE = 1.25;
/** A flick is over in less than a frame: half of its window holds this share of the change, where a steady move holds half. */
const FLICK_SHARE = 2 / 3;
/**
 * A flick on the steep part of an ease has sides that fall away too. But halve a window over it from two frames down to
 * 1/16 of a frame (BEND_WINDOWS, in 1/BEND_STEPS of a frame), and the change it holds stops shrinking once the window is
 * down to the flick, then shrinks again. An ease keeps ever less, give or take BEND_SLACK: it bends one way.
 */
const BEND_STEPS = 64;
const BEND_WINDOWS = [2 * BEND_STEPS, BEND_STEPS, BEND_STEPS / 2, BEND_STEPS / 4, BEND_STEPS / 8, BEND_STEPS / 16];
const BEND_SLACK = 0.02;

/** The change over five windows in a row, the middle one the step in question. */
type Five = readonly [number, number, number, number, number];

/** Whether the step beside `step`, `near`, goes the same way and falls away from it as an ease does, to `far` beyond it. */
const falls = (step: number, near: number, far: number) =>
  Math.sign(near) === Math.sign(step) && Math.abs(near) >= FALL_LEAST * Math.abs(step) && Math.abs(near) >= FALL_SLOPE * Math.abs(far);

/** Whether a step falls away beside it, on one side or both, as an ease does. */
const fallsAway = ([farBefore, before, step, after, farAfter]: Five) => falls(step, before, farBefore) || falls(step, after, farAfter);

type Read = (ms: number) => Promise<number>;
/** The values at several times, in their order: the times not yet read cost a slow page one round trip together. */
type ReadAll = (times: number[]) => Promise<number[]>;

/** The end of the window of SNAP_MS inside (from, to] that still changes by more than `least` (the most, when several do), or null when the change has time in it. */
async function snapIn(all: ReadAll, from: number, to: number, least: number): Promise<number | null> {
  const [first, last] = (await all([from, to])) as [number, number];
  // Each part that still changes, with the values at both its ends.
  let parts: [lo: number, hi: number, atLo: number, atHi: number][] = [[from, to, first, last]];
  while (parts.length > 0) {
    if (parts[0]![1] - parts[0]![0] <= SNAP_MS) {
      const sizes = parts.map(([, , atLo, atHi]) => Math.abs(atHi - atLo));
      return parts[sizes.indexOf(Math.max(...sizes))]![1];
    }
    const mids = await all(parts.map(([lo, hi]) => (lo + hi) / 2));
    const next: typeof parts = [];
    parts.forEach(([lo, hi, atLo, atHi], k) => {
      const [mid, v] = [(lo + hi) / 2, mids[k]!];
      if (Math.abs(v - atLo) > least) next.push([lo, mid, atLo, v]);
      if (Math.abs(atHi - v) > least) next.push([mid, hi, v, atHi]);
    });
    parts = next;
  }
  return null;
}

/**
 * The page's own clock at a snap: the length of its step, and whether this step stands out from the clock steps beside
 * it, by itself (`jumps`) or with one of its neighbours (`pair`); null when the snap is no clock step. `after` is the first time the value is past the snap.
 */
async function clockStep(at: Read, all: ReadAll, after: number, endMs: number): Promise<{ ms: number; jumps: boolean; pair: boolean } | null> {
  // The hold on one side of the snap ends at the next clock step.
  const holdFrom = async (start: number, way: 1 | -1): Promise<number | null> => {
    const held = await at(start);
    for (let k = 1; k <= CLOCK_PROBES + 1; k++) {
      const probe = (k * FRAME_MS) / CLOCK_PROBES;
      if ((await at(start + way * probe)) === held) continue;
      let [lo, hi] = [probe - FRAME_MS / CLOCK_PROBES, probe];
      while (hi - lo > CLOCK_MS) {
        const mid = (lo + hi) / 2;
        if ((await at(start + way * mid)) === held) lo = mid;
        else hi = mid;
      }
      return hi <= FRAME_MS + 10 * CLOCK_MS && lo > 0 ? hi : null;
    }
    return null;
  };
  for (const ms of [await holdFrom(after, 1), await holdFrom(after - 2 * SNAP_MS, -1)]) {
    if (ms === null) continue;
    // The value in the k-th hold from the snap on, or null when it moves in that hold.
    const holds = new Map<number, number | null>();
    const holdAt = async (k: number) => {
      if (!holds.has(k)) {
        const [a, b, c] = await all([after + (k + 0.02) * ms, after + (k + 0.5) * ms, after + (k + 0.98) * ms]);
        holds.set(k, a === b && b === c ? b! : null);
      }
      return holds.get(k)!;
    };
    const stepAt = async (k: number) => {
      const [a, b] = [await holdAt(k - 1), await holdAt(k)];
      return a === null || b === null ? null : b - a;
    };
    let run = 1;
    for (const way of [1, -1]) for (let k = way; Math.abs(k) < CLOCK_RUN && (await stepAt(k)); k += way) run++;
    if (run < CLOCK_RUN) continue;
    const steps = new Map<number, number>();
    for (const k of [-3, -2, -1, 0, 1, 2, 3]) steps.set(k, (await stepAt(k)) ?? 0);
    const by = (k: number) => steps.get(k)!;
    const five: Five = [by(-2), by(-1), by(0), by(1), by(2)];
    const [near0, step, near1] = [by(-1), by(0), by(1)].map(Math.abs) as [number, number, number];
    // Two clock steps in a row, `k` and the next, that stand out together: a lurch that takes two steps, unless its sides fall
    // away as an ease's do, or a glitch out and back, when the path goes on after it as it went before (a bounce does not).
    const lurch = (k: number) => {
      // The step after the two must be whole inside the read: past its end the value only looks still.
      if (after + (k + 3) * ms > endMs + CLOCK_MS) return false;
      const [a, b, prior, next] = [by(k), by(k + 1), by(k - 1), by(k + 2)];
      if (Math.min(Math.abs(a), Math.abs(b)) <= JUMP_FACTOR * Math.max(Math.abs(prior), Math.abs(next))) return false;
      return Math.sign(a) === Math.sign(b) ? !(falls(a, prior, by(k - 2)) || falls(b, next, by(k + 3))) : Math.sign(prior) === Math.sign(next);
    };
    return { ms, jumps: step > JUMP_FACTOR * Math.max(near0, near1) && !fallsAway(five), pair: lurch(-1) || lurch(0) };
  }
  return null;
}

/**
 * The input's step over the frame after `ms`, in px: the farther the pointer moves along either axis, or the scroll
 * position moves (a scroll starts from 0, where the page opens), between the two frame times. The pointer and the
 * scroll hold their latest sample between samples, as the page reads them under ?seek. 0 with no input.
 */
function inputPace(input: InputSamples | null): (ms: number) => number {
  if (!input || input.samples.length === 0) return () => 0;
  const rows = input.samples as number[][];
  const at = (ms: number): number[] => {
    let held = input.kind === "pointer" ? rows[0]! : [0, 0];
    for (const r of rows) if (r[0]! <= ms + 1e-6) held = r;
    return held;
  };
  return input.kind === "pointer"
    ? (ms) => {
        const [a, b] = [at(ms), at(ms + FRAME_MS)];
        return Math.max(Math.abs(b[1]! - a[1]!), Math.abs(b[2]! - a[2]!));
      }
    : (ms) => Math.abs(at(ms + FRAME_MS)[1]! - at(ms)[1]!);
}

/**
 * Fails each value with a snap or a flick in a frame step, over the frames from 0 to spanMs. A snap (snapIn) is a change
 * with no time in it; one that is a step of the page's own clock (clockStep) fails only when it stands out from the clock
 * steps beside it. A flick is a change over in less than a frame that stands out from the frames around it. A step that is too small to see (at
 * most the value's unit floor, TOLERANCE_FLOORS, or SNAP_SHARE of its range) is not examined, and a value whose whole range is within its unit floor
 * is still and is not judged. A NaN frame fails its value. A value that appears after the first frame is judged from there on. A cut in `cuts` (ms) exempts the steps into and out of its frame (cutAt). With `input`, the step in which
 * a press lands (a pointer's first sample, or a press after a lift) or a scroll burst starts is exempt: the page answers
 * the input's start with a response that is out of proportion to the input's step, a thumb that jumps to the press, a
 * grab that tilts a body, a toast that shows on the first scroll tick, and the input has no pace yet to compare it
 * with. A response to a press is the page's answer to the input, not a pop of its own. Only the one step is exempt, so
 * a later pop is judged. A step in which the input moves is exempt when it keeps the input's pace: under ?seek the pointer holds
 * one position per frame and the scroll one position per sample, so a value that follows either moves in one step there by design. The step
 * keeps the pace when its change per px the input moves in that frame (the pointer's larger move along an axis, the
 * scroll's move) is at most JUMP_FACTOR times the lower median of that ratio in the other frames where both move,
 * whatever the value's unit. So two lurches in a row cannot excuse each other, a pop in a frame where the input holds
 * still has no pace to keep, and a value the input does not move is not excused by one frame. A value in `stepped` (trace.json) holds drawings on purpose, so it is
 * judged at its drawing rate instead (drawingJumps): no drawing may spike or teleport, in lengths of the object it
 * moves, with the same cut and pointer exemptions. `scrolled` says the bar's main kind is scroll: the flag the kind
 * gate's objects and envelope rules use, so both gates fit and measure a stepped value alike.
 *
 * `known` is the page's frames over the span (0 to spanMs, one frame a step) when the caller has them already.
 *
 * A page whose clock is whole frames gets one line in `notes`: the gate cannot read between its frames.
 */
export async function suddenJumps(page: GatePage, channels: string[], cuts: number[], spanMs = 3000, input: InputSamples | null = null, stepped: string[] = [], scrolled = false, notes: string[] = [], known?: Frame[]): Promise<string[]> {
  const moves = input?.kind === "pointer" ? inputChanges(input, { flags: false, end: false }) : [];
  const paceAt = inputPace(input);
  const dt = FRAME_MS;
  // The times a press lands or a scroll burst starts: the page sees each in the frame step that ends at or after it.
  const starts = causesOf(input).filter((c) => c.kind !== "load").map((c) => c.startMs);
  const out: string[] = [];
  // A stepped value jumps between its drawings on purpose: it is judged at its drawing rate instead.
  const state = await page.state();
  for (const name of channels.filter((n) => stepped.includes(n))) {
    const skip = (t: number) => cutAt(cuts, t) || moves.some((m) => m > t + 1e-6 && m <= t + dt + 1e-6);
    const pop = (await drawingJumps(page, name, state.objects ?? {}, spanMs, state.units[name], scrolled, skip))[0];
    if (pop) out.push(`suddenJumps: ${name} jumps ${roundLengths(pop.lengths)} object lengths in the drawing at ${round(pop.atMs)} ms, ${POP_WORDS[pop.kind]}; no cut marks it`);
  }
  channels = channels.filter((n) => !stepped.includes(n));
  const frames = known ?? (await page.frames(0, spanMs, dt));
  // Reads are cached by time, so neighbouring steps, and values that move together, share the sub-steps between them. The
  // key is the time in parts of 1e-10 ms, and the times not yet read go to the page together (framesAt).
  const keyOf = (ms: number) => Math.round(ms * 1e10);
  const seen = new Map<number, Record<string, number>>(frames.map((f) => [keyOf(f.ms), f.values]));
  const valuesAt = async (times: number[], name: string): Promise<number[]> => {
    const inside = times.map((ms) => Math.min(Math.max(ms, 0), spanMs));
    const keys = inside.map(keyOf);
    const missing = new Map<number, number>();
    keys.forEach((key, k) => {
      if (!seen.has(key) && !missing.has(key)) missing.set(key, inside[k]!);
    });
    if (missing.size > 0) {
      const read = await page.framesAt([...missing.values()]);
      [...missing.keys()].forEach((key, k) => seen.set(key, read[k]!.values));
    }
    return keys.map((key) => valueIn(seen.get(key)!, name) ?? opens.get(name) ?? Number.NaN);
  };
  /** A value that the page reports only later (a toast's) reads as its first number until then: it may come up anywhere, and is judged from there. */
  const opens = new Map<string, number>();
  for (const name of channels) {
    const reads = frames.map((f) => valueIn(f.values, name));
    const first = reads.findIndex((v) => v !== undefined);
    if (first > 0) opens.set(name, reads[first]!);
    const vs = reads.map((v, i) => (i < first ? opens.get(name) : v));
    if (vs.length < 2 || vs.some((v) => v === undefined)) continue;
    const series = vs as number[];
    const bad = series.findIndex((v) => !Number.isFinite(v));
    if (bad >= 0) {
      out.push(`suddenJumps: ${name} is ${String(series[bad])} at ${round(frames[bad]!.ms)} ms; a step of it cannot be measured`);
      continue;
    }
    const [low, high] = [Math.min(...series), Math.max(...series)];
    const range = high - low;
    // A value whose whole range is within its unit floor is still, and so is one with no unit that is only rounding.
    const unit = state.units[name];
    if (!movesAt(series, unit)) continue;
    const floor = unitFloor(unit, range);
    // How far this value moves for each px the input moves, in each frame step where both move and the value moves visibly.
    const gains = new Map<number, number>();
    for (let i = 0; i + 1 < series.length; i++) {
      const [step, pace] = [Math.abs(series[i + 1]! - series[i]!), paceAt(frames[i]!.ms)];
      if (pace > 0 && step > floor) gains.set(i, step / pace);
    }
    // A step keeps the input's pace when the value moves no more than JUMP_FACTOR times as far per px of the input as
    // it does in the middle one of the other frames where both move (the lower of the two middle ones). A value the input does not move has no gain
    // to keep, and one frame is no reference.
    const follows = (i: number) => {
      const own = gains.get(i);
      if (own === undefined) return false;
      const others = [...gains].filter(([k]) => k !== i).map(([, g]) => g).sort((a, b) => a - b);
      return others.length > 0 && own <= JUMP_FACTOR * others[Math.floor((others.length - 1) / 2)]!;
    };
    // A frame step that a cut, the start of the input or the input's pace explains is not judged.
    const exempt = (k: number) =>
      k >= 0 && k + 1 < series.length && (cutAt(cuts, frames[k]!.ms) || starts.some((m) => m > frames[k]!.ms + 1e-6 && m <= frames[k]!.ms + dt + 1e-6) || follows(k));
    const all: ReadAll = (times) => valuesAt(times, name);
    // One time already read is answered without the arrays of a batch: the search for a page's clock reads thousands.
    const at: Read = async (ms) => seen.get(keyOf(Math.min(Math.max(ms, 0), spanMs)))?.[name] ?? (await all([ms]))[0]!;
    // The smallest change that counts as a snap. One wild frame, at a cut say, may not make the range so wide that a snap
    // elsewhere is a small share of it.
    const least = Math.max(floor, SNAP_SHARE * robustRange(series));
    const stepAt = (k: number) => (k >= 0 && k + 1 < series.length ? series[k + 1]! - series[k]! : 0);
    /** The value every 1/BEND_STEPS of a frame, from the frame before step `i` to the frame after it. */
    const closeUp = (i: number) => all(Array.from({ length: 3 * BEND_STEPS + 1 }, (_, k) => frames[i]!.ms + ((k - BEND_STEPS) * dt) / BEND_STEPS));
    const bends = async (i: number) => {
      const row = await closeUp(i);
      // How far the value travels the way the step goes, so a turn beside it does not count, nor does a neighbour that is exempt.
      const way = Math.sign(stepAt(i));
      const travelled = row.map(() => 0);
      const counts = [-1, 0, 1].map((k) => k === 0 || !exempt(i + k));
      for (let j = 1; j < row.length; j++) travelled[j] = travelled[j - 1]! + (counts[Math.floor((j - 1) / BEND_STEPS)] ? Math.max(0, way * (row[j]! - row[j - 1]!)) : 0);
      const holds = BEND_WINDOWS.map((w) => {
        let most = Number.NEGATIVE_INFINITY;
        for (let j = w; j < travelled.length; j++) most = Math.max(most, travelled[j]! - travelled[j - w]!);
        return most;
      });
      const kept = holds.slice(1).map((v, k) => v / holds[k]!);
      // A window over a flick holds the flick and the steady part, which halves with it: what does not halve is the flick, and
      // one too small to see (a corner where one part takes over an edge from another) is none.
      const flick = Math.max(...holds.slice(1).map((v, k) => 2 * v - holds[k]!));
      return flick > least && kept.some((v, k) => k > 0 && v > kept[k - 1]! + BEND_SLACK);
    };
    const holdsBetween = async (i: number) => {
      const row = await closeUp(i);
      return row.filter((v, j) => j > 0 && v === row[j - 1]).length > row.length / 2;
    };
    // A page that works in frames shows the first step of a move whole: a chase whose target changes on a timer, or an ease
    // that answers a press on the next frame. It is no snap when the value was still and the step is what the next two lead
    // back to (each is as many times the next as the one after it), within LEAD_SLACK. After a press or a scroll burst
    // starts, the answer may hold two frames of its ease, or be the first step of one that speeds up.
    const begins = (i: number) => {
      const [own, next, later] = [i, i + 1, i + 2].map((k) => Math.sign(stepAt(i)) * stepAt(k)) as [number, number, number];
      if (Math.abs(stepAt(i - 1)) > floor || next <= 0) return false;
      const pressed = starts.some((m) => m > frames[i]!.ms - dt + 1e-6 && m <= frames[i]!.ms + 1e-6);
      if (pressed && own <= next) return true;
      if (later <= 0) return false;
      const back = next / later;
      return pressed ? own <= next * back * (1 + back) + floor : Math.abs(own - next * back) <= LEAD_SLACK * own;
    };
    // A flick is a change that takes less time than a frame, but some: the frame-long window it fills, wherever that falls
    // against the frames, stands out from the windows beside it.
    const flicks = async (i: number) => {
      const size = (k: number) => Math.abs(stepAt(k));
      if ([i - 1, i + 1].some((k) => !exempt(k) && size(k) > size(i))) return false;
      // A flick falls in one frame step or across two: the pair that holds it must outdo the steps around the pair.
      const pair = size(i - 1) > size(i + 1) ? i - 1 : i;
      if (size(pair) + size(pair + 1) <= JUMP_FACTOR * Math.max(size(pair - 1), size(pair + 2))) return false;
      const over = async (j: number) => (await at(frames[i]!.ms + dt + (j * dt) / SUB_STEPS)) - (await at(frames[i]!.ms + (j * dt) / SUB_STEPS));
      const sizes = new Map<number, number>();
      const [first, last] = [exempt(i - 1) ? 0 : -SUB_STEPS, exempt(i + 1) ? 0 : SUB_STEPS];
      const windows = Array.from({ length: last - first + 1 }, (_, k) => first + k);
      const ends = await all(windows.flatMap((j) => [frames[i]!.ms + dt + (j * dt) / SUB_STEPS, frames[i]!.ms + (j * dt) / SUB_STEPS]));
      windows.forEach((j, k) => sizes.set(j, Math.abs(ends[2 * k]! - ends[2 * k + 1]!)));
      // Every window that holds the whole flick is as large: the middle one has it in its middle.
      const most = Math.max(...sizes.values());
      const largest = [...sizes].filter(([, v]) => v >= most - 1e-6 * range).map(([j]) => j);
      const mid = largest[Math.floor(largest.length / 2)]!;
      // On the steep part of an ease the frames beside a flick are fast too, so its size against them says nothing and the
      // bend decides. A page that holds between fixed steps bends at each step, so there it must stand out as well.
      const falls = fallsAway([await over(mid - 2 * SUB_STEPS), await over(mid - SUB_STEPS), await over(mid), await over(mid + SUB_STEPS), await over(mid + 2 * SUB_STEPS)]);
      const bent = falls && (await bends(i));
      if (falls && (!bent || !(await holdsBetween(i)))) return bent;
      const half: number[] = [];
      for (let j = mid; j <= mid + SUB_STEPS / 2; j++) half.push(Math.abs((await at(frames[i]!.ms + ((j + SUB_STEPS / 2) * dt) / SUB_STEPS)) - (await at(frames[i]!.ms + (j * dt) / SUB_STEPS))));
      if (Math.max(...half) < FLICK_SHARE * most) return false;
      const travel = async (from: number) => {
        let sum = 0;
        for (let j = from; j < from + SUB_STEPS; j++) sum += Math.abs((await at(frames[i]!.ms + ((j + 1) * dt) / SUB_STEPS)) - (await at(frames[i]!.ms + (j * dt) / SUB_STEPS)));
        return sum;
      };
      return most > JUMP_FACTOR * Math.max(await travel(mid - SUB_STEPS), await travel(mid + SUB_STEPS));
    };
    // A snap makes its step stand out from the steps beside it by its whole size, or by half when the next step holds a snap
    // too. So a step within EVEN_SHARE of `least` of the mean of the steps one away, and of those two away, holds none, and
    // needs no closer look, which would cost a slow page several renders a frame. A steep ease bends enough to hide a snap
    // from the means, so there, where the steps differ by more than the smallest snap, every step gets the closer look.
    const even = (i: number) =>
      [i - 2, i - 1, i + 1, i + 2].every((k) => k >= 0 && k + 1 < series.length && !exempt(k) && Math.abs(stepAt(k) - stepAt(i)) <= least) &&
      [1, 2].every((k) => Math.abs(stepAt(i) - (stepAt(i - k) + stepAt(i + k)) / 2) < EVEN_SHARE * least);
    let wholeFrames = 0;
    let line: string | null = null;
    for (let i = 0; i + 1 < series.length; i++) {
      const t = frames[i]!.ms;
      if (Math.abs(stepAt(i)) <= least || exempt(i) || begins(i) || even(i)) continue;
      const snap = await snapIn(all, t, frames[i + 1]!.ms, least);
      const clock = snap === null ? null : await clockStep(at, all, snap, spanMs);
      if (clock !== null && Math.abs(clock.ms - dt) <= 10 * CLOCK_MS) wholeFrames++;
      // One line a value: after it, a step is read only for the whole frames the note counts.
      if (line !== null) continue;
      // Where the input moves, the steps beside may be its own, so two lurches in a row do not excuse each other.
      const jumps = snap === null ? await flicks(i) : clock === null || clock.jumps || clock.pair;
      if (jumps) line = `suddenJumps: ${name} moves ${round(stepAt(i))} in the frame after ${round(t)} ms, and ${round((await at(t + dt / 2)) - series[i]!)} in its first half; no cut marks it`;
    }
    if (wholeFrames > 0) notes.push(`note: suddenJumps cannot read ${name} between frames: the page moves it in whole frames only (${wholeFrames} frames), so those steps are judged against the frame steps beside them`);
    if (line !== null) out.push(line);
  }
  return out;
}

/** How suddenJumps names each kind of stepped pop. */
const POP_WORDS: Record<StepPop["kind"], string> = { spike: "a spike", teleport: "a teleport between two rests", outAndBack: "a teleport out and back" };

/** A stepped value is read this much past the span, so the drawings around its last step there are whole. */
const MOVE_READ_AHEAD_MS = 4000;

/**
 * The pops of stepped value `name` (poses.ts `stepPops`), from its raw frames and the raw boxes of the object that
 * moves it in `objects` (the page's record; none: it moves no object), in the page's viewport, with `atMs` where the
 * drawing after the pop's first step starts. Its steps are measured with its fitted slopes (fitSlopes on the span's
 * frames, the fit the objects rule checks), and a value with none takes off what the object's fitted values explain
 * (explainedBy, on the read's frames); `scrolled` says the page is a scroll page, the same flag the objects rule
 * fits with, so the drawings carry the scroll. Only pops inside the span count, and no step is judged where `skip`
 * (the frame before the step, in ms) is true; the frames are read MOVE_READ_AHEAD_MS further, so a step near the end
 * of the span is judged against the drawings after it, and a drawing that holds to the end of that read is a rest. The still tolerance that splits
 * the drawings comes from the value's range inside the span, one outlier left out at each end (robustRange): one wild
 * frame, past the span or at a cut, cannot merge drawings.
 */
export async function drawingJumps(page: GatePage, name: string, objects: Record<string, ObjectRecord>, spanMs: number, unit: string | undefined, scrolled: boolean, skip: (ms: number) => boolean): Promise<(StepPop & { atMs: number })[]> {
  const frames = await page.rawFrames(0, spanMs + MOVE_READ_AHEAD_MS);
  const ms = (f: number) => f * FRAME_MS;
  const inSpan = frames.slice(0, Math.floor(spanMs / FRAME_MS + 1e-6) + 1);
  const object = objectOf(objects).get(name) ?? null;
  const fit = object === null ? null : fitSlopes(inSpan, object, objects[object]!.moves, scrolled);
  const judged = seriesOf(inSpan, name);
  const ds = drawingsOf(frames, name, object, stillTol(judged), await page.viewport(), scrolled);
  const explained = fit === null ? NOTHING_EXPLAINED : explainedBy(frames, fit, name);
  return stepPops(ds, unit, fit?.slopes.get(name) ?? null, (f) => skip(ms(f - 1)), frames.length - 1, fit?.shifted ?? false, explained)
    .filter((p) => ms(p.atFrame) <= spanMs + 1e-6)
    .map((p) => ({ ...p, atMs: ms(p.atFrame) }));
}

/**
 * A value's one-frame budget is the largest change seen between two consecutive 1/60 s seek frames,
 * times this margin. The margin lets a page cap its time step at up to 4 frames, or at the 67 ms that
 * they round to. A page with no cap moves through the whole gap in one frame.
 */
const BUDGET_MARGIN = 4.05;

/** A live run may trail its `?seek` frames by this much (a late timer, a slow first frame) before realClockGap calls it over. */
const LIVE_LAG_MS = 500;

interface RealClockGapOptions {
  /** The recorded input. The live run replays it with `replayInput` unless `drive` is given. Open `page` with the same samples. */
  input?: InputSamples;
  /** Starts input on the live page; it runs before the live frames are read. */
  drive?: (live: GatePage) => Promise<void>;
  /** How far the seek frames that set the budget reach, in ms. */
  spanMs?: number;
  /** Takes the information lines, which change no verdict. */
  notes?: string[] | undefined;
}

/** What the `?seek` frames say of a value: how far it may move in a frame, the least step that counts as a move, whether the live run must move it, at all and after the input, in which stages of the run it moves here, and where a gap shows most in each. */
type SeekMove = { allowed: number; least: number; moves: boolean; afterInput: boolean; movesIn: boolean[]; plans: GapPlan[]; soon: GapPlan[]; broken: boolean };

/** Whether a gap can show the time step of a value. */
const shown = (m: SeekMove) => m.plans.some((g) => g.shows > 1);

/**
 * Runs the page once on its live rAF loop with gaps in the frame clock, and fails each value that moves more than its
 * one-frame budget in any live frame. Each value gets a gap of its own before the input, while it plays and after it, in the
 * middle of a move, where the `?seek` frames say that it shows the most (gap-plan.ts): a gap while the page still waits for its
 * input would cross nothing, and one as long as a bob's period would bring it back to where it was.
 *
 * `page` must be a `?seek` page: its seek frames set the budget and say which values move. The live run opens the same
 * file with the same options. A value that moves in the seek frames fails when the live run never reports it or never moves it
 * (but one in the page's `unjudged`): nothing tested its time step. So does one that is no finite number in a live frame, but
 * for one that is none in a seek frame either, which `values` reports. A page that moves only on input needs `input` or `drive`, or no gap ever comes, and the check fails.
 * It comes in two parts: the budget is read from `page` now, and the run that it returns plays the live page.
 */
export async function clockGapRun(page: GatePage, opts: RealClockGapOptions = {}): Promise<LiveRun> {
  const { input, spanMs = 3000 } = opts;
  const drive = opts.drive ?? (input ? (live: GatePage) => replayInput(live, input) : undefined);
  if (page.options.seek === false) throw new Error("realClockGap needs a ?seek page to set the one-frame budget");
  // The live run reads every value raw, so the budget does too: a stepped value's budget is its largest drawing step.
  const seekFrames = await page.rawFrames(0, spanMs);
  const state = await page.state();
  const { units } = state;
  // A value that the page says only `?seek` moves (a schedule that a visitor starts by hand) need not move live.
  const seekOnly = new Set(unjudgedIn(state) ?? []);
  const inputAt = input && input.samples.length > 0 ? inputSpan(input) : { start: 0, end: 0 };
  const seen = new Map<string, SeekMove>();
  for (const name of valueNames(seekFrames)) {
    const v = seriesOf(seekFrames, name);
    const range = rangeOf(v);
    const least = stillEps(range);
    const steps = v.slice(1).map((x, i) => Math.abs(x - v[i]!));
    const moves = !seekOnly.has(name) && movesAt(v, units[name]);
    const afterInput = moves && steps.some((d, i) => d > least && seekFrames[i]!.ms > inputAt.end + 1e-6);
    const allowed = Math.max(0, ...steps.filter(Number.isFinite)) * BUDGET_MARGIN;
    // The first frame of each stage that the value moves in. In a stage where it never moves here, it may still do so live, as from the start.
    const firstFrom = (from: number) => steps.findIndex((d, i) => d > least && seekFrames[i + 1]!.ms > from + 1e-6) + 1;
    const starts = input ? [0, inputAt.start, inputAt.end].map(firstFrom) : [firstFrom(0)];
    // The last frame of each stage: up to there a gap shows what the page does by itself.
    const lastBy = (ms: number) => seekFrames.findLastIndex((f) => f.ms <= ms + 1e-6);
    const ends = input ? [lastBy(inputAt.start), lastBy(inputAt.end), v.length - 1] : [v.length - 1];
    const plan = (how: { reach?: number }) => (moves ? starts.map((k, stage) => gapPlan(v, k || starts.find((x) => x > 0) || 1, allowed, { ...how, ...(k > 0 && k < ends[stage]! ? { end: ends[stage]! } : {}) })) : []);
    // One that is no number in a `?seek` frame is for `values` to report.
    const broken = badFrame(seekFrames, name) !== null;
    seen.set(name, { allowed, least, moves, afterInput, movesIn: starts.map((k) => k > 0), plans: plan({}), soon: plan({ reach: 0 }), broken });
  }
  // Nothing changes at all: that is for zeroFrames to report.
  if (zeroFrames(seekFrames).length > 0) return async () => [];
  const last = lastMoveMs(seekFrames) ?? 0;
  // A move so short that its first 4 frames cover it all looks the same with no cap.
  const moving = [...seen].filter(([, m]) => m.moves);
  const names = [...seekOnly].some((n) => seen.has(n) && movesAt(seriesOf(seekFrames, n), units[n]));
  const none = moving.length > 0 ? null : names ? "unjudged names every value that moves" : "no value moves further than its unit's floor";
  if (moving.length > 0 && !moving.some(([, m]) => shown(m))) opts.notes?.push(`note: time step: each move is over within 4 frames of its fastest step, so nothing shows whether the page caps its step (${moving.map(([n]) => n).join(", ")})`);
  return () => playClockGap(page, seen, none, last, input, drive);
}

/** `none` says why no value of `seen` can be tested, or is null when one can. */
async function playClockGap(page: GatePage, seen: Map<string, SeekMove>, none: string | null, lastMs: number, input: InputSamples | undefined, drive: RealClockGapOptions["drive"]): Promise<string[]> {
  /** Plays the live page once, with the gaps of `values`, until each of them has moved. */
  const play = async (values: [string, SeekMove][]) => {
    const moves = Object.fromEntries(values.map(([n, { least, plans }]) => [n, { least, plans }]));
    const live = await openPage(page.file, { ...page.options, seek: false, clockGap: { moves } });
    try {
      const t0 = performance.now();
      if (drive) await drive(live);
      // The page may sleep its loop between two moves, so it is over only once its `?seek` frames are: at their last move.
      return await live.liveFrames(playedFrom(t0, input) + lastMs + LIVE_LAG_MS - performance.now(), values.filter(([, m]) => m.afterInput).map(([n]) => n));
    } finally {
      await live.close();
    }
  };
  const { frames, gaps, moved, missed } = await play([...seen].filter(([, m]) => m.moves));
  if (frames.length === 0) return [`realClockGap: the live loop ran no frame, so nothing tested its time step; the page moves on a requestAnimationFrame loop of its own, not by CSS or timers`];
  const out: string[] = [];
  const unmoved: string[] = [];
  /** The line for a step of `name` over its budget in one live run. */
  const overBudget = (name: string, run: { frames: Frame[]; gaps: ClockGap[] }) => {
    const { allowed } = seen.get(name)!;
    const v = seriesOf(run.frames, name);
    let worst = { move: 0, at: -1 };
    for (let i = 1; i < v.length; i++) {
      const move = Math.abs(v[i]! - v[i - 1]!);
      if (move > worst.move) worst = { move, at: i };
    }
    if (worst.move <= allowed * (1 + 1e-9) + 1e-9) return [];
    const gap = run.gaps.find((g) => g.at === worst.at);
    const when = gap ? `in the frame after a gap of ${gap.ms} ms` : `in live frame ${worst.at}`;
    return [`realClockGap: ${name} moves ${round(worst.move)} ${when}; its one-frame budget is ${round(allowed)}${gap ? "; cap the loop's time step at 67 ms or less" : ""}`];
  };
  // A value that only the live page reports has no budget. It is still a number in every frame.
  for (const name of valueNames(frames)) if (!seen.has(name)) seen.set(name, { allowed: Infinity, least: 0, moves: false, afterInput: false, movesIn: [], plans: [], soon: [], broken: false });
  for (const [name, m] of seen) {
    if (m.broken) continue;
    const bad = badFrame(frames, name);
    // One that comes up and never moves, such as a count in a late toast, has no step to test.
    if (bad === "never") out.push(...(m.moves ? [`realClockGap: the live run never reports ${name}`] : []));
    else if (bad) out.push(`realClockGap: ${name} is ${bad.is} in live frame ${bad.frame}; a step of it cannot be measured`);
    else if (m.moves && !moved.includes(name)) unmoved.push(name);
    else out.push(...overBudget(name, { frames, gaps }));
  }
  if (unmoved.length > 0) {
    // A gap in one value's move can jump over all of another's: a flick is over in 40 ms. A run with no gap tells that from a value that never moves live.
    const alone = await play(unmoved.map((n) => [n, { ...seen.get(n)!, plans: [] }]));
    for (const name of unmoved) {
      if (!alone.moved.includes(name)) out.push(`realClockGap: ${name} moves under ?seek, but never in the live run, so nothing tested its time step; play it there too (or name it in unjudged when only a visitor starts it)`);
      else if (shown(seen.get(name)!)) out.push(`realClockGap: a gap in the frame clock skips the whole move of ${name}; cap the loop's time step at 67 ms or less`);
    }
  }
  // A loop that stops sooner than its `?seek` frames do was over before its gap. Its move meets one right as it starts.
  // In a stage where `?seek` moves it nowhere, a value may still go its last frame live, and no gap is due for that.
  const met = new Set(gaps.flatMap((g) => g.of));
  const late = [...new Set(missed.filter(({ name, stage }) => seen.get(name)!.movesIn[stage] || !met.has(name)).map(({ name }) => name))].filter((n) => shown(seen.get(n)!));
  if (late.length > 0 && out.length === 0) {
    const again = await play(late.map((n) => [n, { ...seen.get(n)!, plans: seen.get(n)!.soon }]));
    const tested = new Set([...met, ...again.gaps.flatMap((g) => g.of)]);
    for (const name of late) out.push(...(tested.has(name) ? overBudget(name, again) : [`realClockGap: the live loop stops as ${name} moves, before a gap in its clock could come, so nothing tested its time step`]));
  }
  if (out.length === 0 && none) out.push(`realClockGap: ${none}, so nothing tested the page's time step`);
  return out;
}
