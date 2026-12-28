import { type Frame, type GatePage, type InputSamples } from "./harness.ts";
import { type ObjectRecord } from "./objects.ts";
import { type StepPop } from "./poses.ts";
import type { LiveRun } from "./verdict.ts";
/**
 * The checks on the gates themselves: a gate cannot pass on nothing, no sudden jumps, and the
 * real clock. Each returns its failures, one line each, prefixed with its own name.
 *
 * Each check reports only its own cause. A value that the page never records is for
 * `missingChannel` (or `zeroFrames`, when no frame records any value) to report, so `suddenJumps`
 * and `realClockGap` skip it. A gate runs them all, so the cause is still reported once.
 */
/** The part of trace.json these checks read. */
type TraceChannels = {
    channels: {
        name: string;
    }[];
};
/** Fails for each clock hook the page does not define. */
export declare function noHook(page: GatePage): Promise<string[]>;
/** Fails for each selector that matches 0 elements. */
export declare function emptySelector(page: GatePage, selectors: string[]): Promise<string[]>;
/** Fails when no frame holds a value, or no value changes in them: a gate that compares nothing cannot pass. */
export declare function zeroFrames(frames: Frame[]): string[];
/** Fails for each trace channel that a recorded frame lacks. Frames with no value at all are for `zeroFrames`. */
export declare function missingChannel(trace: TraceChannels, frames: Frame[]): string[];
/**
 * A step stands out when it moves more than this many times the larger step beside it. suddenJumps judges flicks and the
 * steps of a page's own clock by it, and a step against the input's step in the same frame; the live regrab rule judges
 * a press by it.
 */
export declare const JUMP_FACTOR = 2.5;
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
export declare function suddenJumps(page: GatePage, channels: string[], cuts: number[], spanMs?: number, input?: InputSamples | null, stepped?: string[], scrolled?: boolean, notes?: string[], known?: Frame[]): Promise<string[]>;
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
export declare function drawingJumps(page: GatePage, name: string, objects: Record<string, ObjectRecord>, spanMs: number, unit: string | undefined, scrolled: boolean, skip: (ms: number) => boolean): Promise<(StepPop & {
    atMs: number;
})[]>;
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
export declare function clockGapRun(page: GatePage, opts?: RealClockGapOptions): Promise<LiveRun>;
export {};
