import type { Frame, InputSamples } from "./harness.ts";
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
type PointerInput = Extract<InputSamples, {
    kind: "pointer";
}>;
/**
 * A pointer input as a page that works in frames meets it: each sample at the first frame at or after its time, and the last
 * of those that share a frame. A press and a lift each keep a frame of their own, so the spot a press lands on is never
 * lost to the move after it. An input already on the frames comes back as it is.
 */
export declare function onFrames(input: PointerInput): PointerInput;
/**
 * The first press of a pointer input. `press` is its samples, from its first down sample to the last before its lift, and
 * `upTo` the input to that same sample, the hover before the press included: what a page is played to meet that press alone.
 * The pointer is up after its last sample. A recording logs no sample while the hand holds still, so a lift that comes later
 * than the press's next sample would (LATE_LIFT times its usual gap, a frame at least) means the hand held its place until
 * then: `held` is true, and both end in one more down sample, there at the lift. `gapMs` is that usual gap. A recording may start with the pointer
 * moving but not down. With no press in it both hold no press sample.
 */
export declare function firstPress(input: PointerInput): {
    press: PointerInput;
    upTo: PointerInput;
    held: boolean;
    gapMs: number;
};
/** Every cause in `input`, in time order. */
export declare function causesOf(input: InputSamples | null): Cause[];
/**
 * Each press or scroll cause's caused window: from its start to the end of the sequence it starts,
 * pauses included. The sequence ends at the first frame after which every value not in `loops`
 * holds still to the next cause's start (or the last frame), and never before the cause stops.
 * A load has no window: motion a page starts by itself is not caused.
 */
export declare function causedWindows(frames: Frame[], causes: Cause[], loops: Set<string>): [number, number][];
/**
 * `input` with `cause`'s trigger played once more at `atMs`: the same press at the same spot for the
 * same length, the same scroll tick, or a tap at the viewport center for a load. A pointer input that
 * ends down gets its lift as a sample one frame after its last, so the pointer is not held down
 * until the repeat.
 */
export declare function repeatCause(input: InputSamples | null, cause: Cause, atMs: number): InputSamples;
export {};
