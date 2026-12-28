export declare const LIMITS: {
    readonly bounce: readonly [0, 0.4];
    /** A feel with "medium": "film". Rendered video needs a bigger overshoot to read on screen. */
    readonly filmBounce: readonly [0, 0.8];
    readonly visualDuration: readonly [0.05, 1.5];
    readonly stagger: readonly [0, 0.2];
    readonly amount: readonly [0.5, 1.5];
    readonly reducedFade: readonly [0.05, 0.5];
};
/** The limits that hold for one feel: a film feel may bounce further. The one place that turns a medium into numbers. */
export declare const limitsFor: (feel: {
    medium?: unknown;
}) => Omit<typeof LIMITS, "bounce" | "filmBounce"> & {
    bounce: readonly [number, number];
};
/**
 * Returns every problem in a project's overrides (the contents of motion.json). An empty list means the shape is right.
 * It checks keys, object shapes and value types. It does not check ranges or whether a name exists: validate() does that on the merged result.
 */
export declare function validateOverrides(o: unknown): string[];
/** Returns every problem in a resolved config. An empty list means it is valid. */
export declare function validate(cfg: unknown): string[];
