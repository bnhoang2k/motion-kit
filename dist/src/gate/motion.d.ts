import { type Frame, type GatePage } from "./harness.ts";
import type { Cause } from "./causes.ts";
/** How far past the last cause's stop the gate looks for the end of a choreo or sim sequence. The rules read SETTLE_MS past that end. */
export declare const SEQUENCE_SCAN_MS = 15000;
/**
 * How far the gate reads a choreo or sim page to sort its loops from its sequences: LOOP_SCAN_MS, or SEQUENCE_SCAN_MS
 * past the last cause's stop, the later. The plan finds where the sequence ends and loopSet sorts the loops, both over
 * this one read, so they agree on what loops.
 */
export declare const loopScanEnd: (causes: Cause[]) => number;
/** `page`'s frames from 0 to `toMs`, or further, read with no input. */
export declare function quietRead(page: GatePage, toMs: number): Promise<Frame[]>;
/** `eps`, when set, is the still tolerance the onset was found by and is judged by (onsets' `wide`). */
export type Onset = {
    name: string;
    i: number;
    ms: number;
    rising: boolean;
    eps?: number;
};
/**
 * The still tolerance a value's starts are found by (`eps`), and, for an idle value that never rests (driftOf), the
 * tolerance of its whole range (`wide`): a move after a hold of HOLD_MS or more by `wide` starts too, judged by `wide`.
 */
export type StillRead = {
    eps: number;
    wide?: number;
};
/**
 * Every place a value starts to move after holding still for 2 frame steps (the page counts as
 * still before its first frame), outside the windows (motion the input drives) and away from a cut. With a `wide`
 * tolerance (StillRead), a place it starts to move after holding still by `wide` for HOLD_MS or more starts too: a
 * pause that creeps too slowly to see, which the tight tolerance of a drift reads as motion.
 */
export declare function onsets(frames: Frame[], windows: [number, number][], cuts: number[], tolOf?: (name: string, v: number[]) => StillRead): Onset[];
/**
 * How a value loops. `leadMs`: from here on it is the loop; before, it is a move like any other. `periodMs`: null for a value
 * that moves at one steady speed, whose frame step is `steadyStep`. `stillEachCycle`: each cycle holds still for REST_FRAMES
 * frame steps or more.
 */
export type Loop = {
    leadMs: number;
    periodMs: number | null;
    stillEachCycle: boolean;
    steadyStep: number | null;
};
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
export declare function loopNames(frames: Frame[], cuts: number[], causeMs?: number, units?: Record<string, string>, quiet?: Frame[], tolOf?: (name: string, v: number[]) => StillRead): Map<string, Loop>;
/**
 * A value that never comes to rest (wind, water, a float of two sines) has no rest to pass. It never comes to rest when,
 * once it first moves, it never holds still for ENDLESS_HOLD_MS: a slow float's gentle turn holds still by the series'
 * own tolerance for 100 ms or so, and is no rest. ENDLESS_SLACK: in the first LOOP_LEAD_MS of such a run, a turn may
 * pass the range the run covers after it, its linear trend taken out (a cloud that drifts one way), by this share of
 * that range, as an early gust may; past that it is judged as a spring at load that runs into the drift.
 * ENDLESS_MIN_MS: the run must go on this long past its lead-in for that range to say anything.
 */
export declare const ENDLESS_SLACK = 0.25;
export declare const ENDLESS_MIN_MS = 2000;
export declare const ENDLESS_HOLD_MS = 300;
/** Whether `v` never holds still (steps within `eps`) for ENDLESS_HOLD_MS once it first moves. */
export declare function neverRests(v: number[], eps: number): boolean;
/**
 * The loops among the values of `frames`: every value periodicFor finds, and loopNames' (onsets, steady speed). With a
 * first cause the steady speeds are judged against the page read with no input (quietFrames).
 */
export declare function loopSet(page: GatePage, frames: Frame[], cuts: number[], causeMs?: number, tolOf?: (name: string, v: number[]) => StillRead): Promise<Map<string, Loop>>;
/**
 * What a value does. `role`: a loop may run for ever, a position (px or deg) that is no loop is a body, the rest are other.
 * `loop`: how it loops, or null. `endlessTol`: on an idle page, for a value that never comes to rest (wind, water, a float
 * of two sines: driftOf), the still tolerance of its own motion after its lead-in; null for every other value.
 */
export type Motion = {
    role: "loop" | "position" | "other";
    loop: Loop | null;
    endlessTol: number | null;
};
/** What motionOf needs to know beside the page: its input's causes, its cuts, and whether it is an idle page. */
export interface MotionRead {
    causes: Cause[];
    cuts: number[];
    idle: boolean;
}
/** How far motionOf reads: an idle page over the frames its longest loop is found in, every other page to loopScanEnd. */
export declare const motionScanMs: (read: MotionRead) => number;
/** What each value on `page` does, read once from its frames up to motionScanMs with the page's own input. */
export declare function motionOf(page: GatePage, read: MotionRead): Promise<Map<string, Motion>>;
/** The names of the loops in `motion`. */
export declare const loopsIn: (motion: Map<string, Motion>) => Set<string>;
