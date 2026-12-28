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
export declare function gapPlan(v: number[], first: number, allowed: number, { reach, end }?: {
    reach?: number;
    end?: number;
}): GapPlan;
