import { FRAME_MS } from "./numbers.ts";

/**
 * Where a clock gap shows a time step with no cap, or with too high a one. The gate stops the live clock for a while and
 * looks at how far a value moves in the frame after. A gap at the wrong place shows nothing: a bob with a period of 2 s is
 * back where it was after 2 s, a hop is home again, and a slow start hides a cap of 150 ms. The `?seek` frames say how far the
 * value would go from each frame, so each gap is put where that is the most, and is no longer than it needs to be (a page
 * that guards against long gaps only lets a short one through).
 */

/** The gaps to choose from, in frames: 100 ms to 2 s. */
const GAPS = [6, 10, 15, 24, 30, 45, 60, 90, 120];
/** The caps that are too high and that a gap should show too, in frames: 100, 150, 250 and 400 ms. */
const HIGH_CAPS = [6, 9, 15, 24];
/** A gap comes up to this many frames after the first of a move. */
const REACH = 90;
/** A gap that shows this many times the budget is long enough, and so is one that shows this share of the most any does. */
const ENOUGH = 2;
const NEARLY = 0.9;

/** Waits `frames` after a value's first move, then holds the clock for `ms`. `shows` is how far the value then moves with no cap, over its budget: 1 or less shows nothing. */
export interface GapPlan {
  frames: number;
  ms: number;
  shows: number;
}

/**
 * The plan for a value whose `?seek` frames are `v`, which moves for the first time (in this stage of the run) from frame
 * `first - 1` to `first`, and may move by `allowed` in a frame. The gap comes up to `reach` frames after
 * that one, right after it for 0. Nothing after frame `end` counts: the input that moves the value there does not come sooner for a gap.
 */
export function gapPlan(v: number[], first: number, allowed: number, { reach = REACH, end = v.length - 1 }: { reach?: number; end?: number } = {}): GapPlan {
  const moved = (i: number, g: number) => Math.abs(v[Math.min(end, i + g)]! - v[i]!) / allowed;
  let best = { at: first, score: -1 };
  for (let i = first; i <= Math.min(end, first + reach); i++) {
    if (!Number.isFinite(v[i])) continue;
    // Any one gap that shows the step is enough, so none counts for more than twice the budget.
    const score = Math.max(...GAPS.map((g) => Math.min(ENOUGH, moved(i, g)))) + HIGH_CAPS.reduce((sum, c) => sum + Math.min(1.5, moved(i, c)), 0);
    if (score > best.score + 1e-9) best = { at: i, score };
  }
  const most = Math.max(...GAPS.map((g) => moved(best.at, g)));
  const gap = GAPS.find((g) => moved(best.at, g) >= Math.min(ENOUGH, NEARLY * most)) ?? GAPS[GAPS.length - 1]!;
  return { frames: best.at - first, ms: Math.round(gap * FRAME_MS), shows: most };
}
