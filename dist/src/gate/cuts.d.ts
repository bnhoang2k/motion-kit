/** The frame a cut falls on: the last one at or before it. */
export declare const cutFrame: (cut: number) => number;
/** Whether the frame step that starts at `ms` is one a cut covers. */
export declare const cutAt: (cuts: readonly number[], ms: number) => boolean;
/** Whether the frame step that starts at `ms` runs into a cut's frame: a move ends there. */
export declare const cutInto: (cuts: readonly number[], ms: number) => boolean;
