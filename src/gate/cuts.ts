import { FRAME_MS } from "./numbers.ts";

/**
 * Where a cut in trace.json falls on the frames, for every rule that reads one. A page may show the change in the cut's
 * frame or in the one after it, so a cut covers two frame steps: the one into its frame and the one out of it.
 */

/** A time counts as a frame's when it is this close before it, in ms: a trace may round to 3 decimals. */
const ROUNDED_MS = 0.01;

/** The frame a cut falls on: the last one at or before it. */
export const cutFrame = (cut: number) => Math.floor((cut + ROUNDED_MS) / FRAME_MS);

/** Whether the frame step that starts at `ms` is one a cut covers. */
export const cutAt = (cuts: readonly number[], ms: number) =>
  cuts.some((c) => {
    const [step, frame] = [Math.round(ms / FRAME_MS), cutFrame(c)];
    return step === frame - 1 || step === frame;
  });

/** Whether the frame step that starts at `ms` runs into a cut's frame: a move ends there. */
export const cutInto = (cuts: readonly number[], ms: number) => cuts.some((c) => Math.round(ms / FRAME_MS) === cutFrame(c) - 1);
