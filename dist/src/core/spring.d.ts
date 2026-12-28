export interface SpringPoint {
    /** Offset from the target. */
    x: number;
    /** Velocity, units per second. */
    v: number;
}
/** Offset from the target at time t (seconds), starting at offset e0 with velocity v0. */
export type SpringState = (t: number, e0: number, v0?: number) => SpringPoint;
/** Closed-form damped spring. The same curve Motion runs, so every engine can share it. */
export declare function springState(visualDuration: number, bounce: number): SpringState;
/**
 * Progress from 0 to 1 for a move that starts at rest: 1 - springState()(t, 1).x, position only. It works out no
 * velocity and builds nothing per read, because fitSpring reads it thousands of times.
 */
export declare function springProgress(visualDuration: number, bounce: number): (t: number) => number;
/** The offset a settled spring stays under, as a fraction of the distance. */
export declare const SETTLE_TOLERANCE = 0.005;
/**
 * After this time the offset stays under 0.5 % of the distance, for a move that starts at rest.
 * Up to bounce 0.4 (the UI range) it is 1.8 × visualDuration. Above it, for film feels, it comes from the
 * decay envelope: the offset is at most e^(−ζ·ω0·t) / √(1 − ζ²), solved for 0.5 %.
 */
export declare function settleTime(visualDuration: number, bounce?: number): number;
/** Peak overshoot as a fraction of the distance, for a move that starts at rest. */
export declare function peakOvershoot(visualDuration: number, bounce: number): number;
