import type { Frame, InputSamples } from "./harness.ts";
import { FRAME_MS, median } from "./numbers.ts";
import { rangeOf, series, stillEps, valueNames } from "./series.ts";
import { VIEWPORT_CENTER } from "./synthetic-input.ts";

/**
 * What starts a choreo or sim page's motion, read from the input the gate plays. Every press of a
 * pointer input is a cause, and so is every burst of scroll ticks. With no input the page load is
 * the one cause, at 0. A cause stops at its press's lift, at its burst's last tick, or at 0 for a load.
 */
export type Cause = {
  kind: "press" | "scroll" | "load";
  startMs: number;
  stopMs: number;
  /** A press's spot. */
  at?: [number, number];
  /** A scroll burst's first change in scroll position. */
  tick?: number;
};

/** Scroll ticks closer together than this are one burst. */
const BURST_GAP_MS = 250;

const LOAD: Cause = { kind: "load", startMs: 0, stopMs: 0 };

type PointerInput = Extract<InputSamples, { kind: "pointer" }>;
type PointerSample = [number, number, number] | [number, number, number, 0 | 1];
const isDown = (s: PointerSample) => s[3] !== 0;

/** Every press in pointer samples `s`, in time order: the index of its first down sample, and of its lift, the next sample with `down` 0 (`s.length` when the input ends down). */
function pressRows(s: PointerSample[]): { from: number; lift: number }[] {
  return s.flatMap((q, i) => {
    if (!isDown(q) || (i > 0 && isDown(s[i - 1]!))) return [];
    const lift = s.findIndex((p, j) => j > i && !isDown(p));
    return [{ from: i, lift: lift < 0 ? s.length : lift }];
  });
}

/**
 * A pointer input as a page that works in frames meets it: each sample at the first frame at or after its time, and the last
 * of those that share a frame. A press and a lift each keep a frame of their own, so the spot a press lands on is never
 * lost to the move after it. An input already on the frames comes back as it is.
 */
export function onFrames(input: PointerInput): PointerInput {
  const out: PointerSample[] = [];
  for (const q of input.samples as PointerSample[]) {
    const last = out.at(-1);
    let ms = onGrid(Math.ceil(q[0] / FRAME_MS - 1e-4) * FRAME_MS);
    if (last && ms <= last[0] + 1e-6) {
      const before = out.at(-2);
      const lands = isDown(last) && !(before && isDown(before));
      const shares = isDown(last) === isDown(q) && !lands;
      ms = onGrid(last[0] + (shares ? 0 : FRAME_MS));
      if (shares) out.pop();
    }
    out.push(Math.abs(ms - q[0]) < 1e-6 ? q : ([ms, ...q.slice(1)] as PointerSample));
  }
  return out.length === input.samples.length && out.every((q, i) => q === input.samples[i]) ? input : { kind: "pointer", samples: out as PointerInput["samples"] };
}

/** A lift this many times the usual gap between two samples after the last one comes from a hand that held still. A log's own times wander by less. */
const LATE_LIFT = 1.5;

/**
 * The first press of a pointer input. `press` is its samples, from its first down sample to the last before its lift, and
 * `upTo` the input to that same sample, the hover before the press included: what a page is played to meet that press alone.
 * The pointer is up after its last sample. A recording logs no sample while the hand holds still, so a lift that comes later
 * than the press's next sample would (LATE_LIFT times its usual gap, a frame at least) means the hand held its place until
 * then: `held` is true, and both end in one more down sample, there at the lift. `gapMs` is that usual gap. A recording may start with the pointer
 * moving but not down. With no press in it both hold no press sample.
 */
export function firstPress(input: PointerInput): { press: PointerInput; upTo: PointerInput; held: boolean; gapMs: number } {
  const s = input.samples as PointerSample[];
  const { from, lift } = pressRows(s)[0] ?? { from: s.length, lift: s.length };
  const [last, up] = [s[lift - 1], s[lift]];
  const gaps = s.slice(from + 1, lift).map((q, i) => q[0] - s[from + i]![0]);
  const usual = Math.max(FRAME_MS, gaps.length > 0 ? median(gaps) : 0);
  const hold: PointerSample[] = last && up && up[0] - last[0] > LATE_LIFT * usual ? [[up[0], last[1], last[2], 1]] : [];
  const cut = (at: number): PointerInput => ({ kind: "pointer", samples: [...s.slice(at, lift), ...hold] as PointerInput["samples"] });
  return { press: cut(from), upTo: cut(0), held: hold.length > 0, gapMs: usual };
}

/** Every cause in `input`, in time order. */
export function causesOf(input: InputSamples | null): Cause[] {
  if (!input || input.samples.length === 0) return [{ ...LOAD }];
  if (input.kind === "pointer") {
    const s = input.samples as PointerSample[];
    const out = pressRows(s).map(({ from, lift }): Cause => ({ kind: "press", startMs: s[from]![0], stopMs: s[Math.min(lift, s.length - 1)]![0], at: [s[from]![1], s[from]![2]] }));
    return out.length > 0 ? out : [{ ...LOAD }];
  }
  const out: Cause[] = [];
  let was = 0;
  for (const [ms, y] of input.samples) {
    const dy = y - was;
    was = y;
    if (dy === 0) continue;
    const last = out[out.length - 1];
    if (last && ms - last.stopMs < BURST_GAP_MS) last.stopMs = ms;
    else out.push({ kind: "scroll", startMs: ms, stopMs: ms, tick: dy });
  }
  return out.length > 0 ? out : [{ ...LOAD }];
}

/**
 * Each press or scroll cause's caused window: from its start to the end of the sequence it starts,
 * pauses included. The sequence ends at the first frame after which every value not in `loops`
 * holds still to the next cause's start (or the last frame), and never before the cause stops.
 * A load has no window: motion a page starts by itself is not caused.
 */
export function causedWindows(frames: Frame[], causes: Cause[], loops: Set<string>): [number, number][] {
  const names = valueNames(frames).filter((n) => !loops.has(n));
  const eps = new Map(names.map((n) => [n, stillEps(rangeOf(series(frames, n)))]));
  const moves = (i: number) => names.some((n) => Math.abs((frames[i + 1]!.values[n] ?? 0) - (frames[i]!.values[n] ?? 0)) > eps.get(n)!);
  const out: [number, number][] = [];
  causes.forEach((c, k) => {
    if (c.kind === "load") return;
    const limit = causes[k + 1]?.startMs ?? Number.POSITIVE_INFINITY;
    let end = c.stopMs;
    for (let i = 0; i + 1 < frames.length; i++) {
      if (frames[i]!.ms < c.startMs - 1e-6 || frames[i + 1]!.ms > limit + 1e-6) continue;
      if (moves(i)) end = Math.max(end, frames[i + 1]!.ms);
    }
    out.push([c.startMs, end]);
  });
  return out;
}

/** `ms` on the 1/60 s grid (k * 1000 / 60, at full precision) when it sits within float noise of it. */
const onGrid = (ms: number) => {
  const k = Math.round(ms / FRAME_MS);
  return Math.abs(k * FRAME_MS - ms) < 1e-6 ? (k * 1000) / 60 : ms;
};

/** A tap: a press at `at` from `ms`, lifted `lengthMs` later (one frame at least). */
const tap = (ms: number, [x, y]: [number, number], lengthMs = FRAME_MS): PointerSample[] => [
  [ms, x, y, 1],
  [onGrid(ms + Math.max(lengthMs, FRAME_MS)), x, y, 0],
];

/**
 * `input` with `cause`'s trigger played once more at `atMs`: the same press at the same spot for the
 * same length, the same scroll tick, or a tap at the viewport center for a load. A pointer input that
 * ends down gets its lift as a sample one frame after its last, so the pointer is not held down
 * until the repeat.
 */
export function repeatCause(input: InputSamples | null, cause: Cause, atMs: number): InputSamples {
  if (cause.kind === "scroll" && input?.kind === "scroll") {
    const tick = cause.tick ?? 0;
    const before = input.samples.filter((s) => s[0] < atMs - 1e-6);
    const after = input.samples.filter((s) => s[0] >= atMs - 1e-6).map(([ms, y]): [number, number] => [ms, y + tick]);
    const y = before.length > 0 ? before[before.length - 1]![1] : 0;
    return { kind: "scroll", samples: [...before, [atMs, y + tick], ...after.filter((s) => s[0] > atMs + 1e-6)] };
  }
  const press = cause.kind === "press" ? tap(atMs, cause.at!, cause.stopMs - cause.startMs) : tap(atMs, [...VIEWPORT_CENTER]);
  const own = input?.kind === "pointer" ? ([...input.samples] as PointerSample[]) : [];
  const last = own[own.length - 1];
  if (last && isDown(last)) own.push([onGrid(last[0] + FRAME_MS), last[1], last[2], 0]);
  const samples = [...own, ...press].sort((a, b) => a[0] - b[0]);
  return { kind: "pointer", samples };
}
