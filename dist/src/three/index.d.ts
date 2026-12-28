import type { MoveSpec, SpringSpec } from "../core/tx.ts";
export interface Scheduler {
    /** Milliseconds. */
    now(): number;
    frame(cb: (now: number) => void): number;
    cancelFrame(id: number): void;
    /** Must run `cb`: a move on a hidden page, and every move under reduced motion, ends on this timer and not on a frame. */
    timeout(cb: () => void, ms: number): unknown;
    clearTimeout(id: unknown): void;
    reduced(): boolean;
}
export declare function browserScheduler(): Scheduler;
export interface TweenOptions {
    from: number;
    to: number;
    /** From tx(). Its bounce is already 0 unless a touch caused the move. */
    spring: MoveSpec;
    /** cfg.reducedFade, in seconds. */
    reducedFade: number;
    /**
     * Runs once a frame while the move plays. It may call the handle's retarget() or stop().
     * Under reduced motion it runs twice a move: at once, and when the move ends. At once means inside tween(), where the
     * handle does not exist yet, or inside retarget(); after a retarget() from a callback it means in the next frame.
     */
    onUpdate(x: number): void;
    /**
     * Runs when the move lands, always from a later frame or timer and never inside tween() or retarget(),
     * so it may use the handle and retarget.
     * Under reduced motion the jump is immediate, and onDone still arrives after the move's normal settle time,
     * so a loop built on it keeps its pace. stop() or retarget() before then cancels it. In the last onUpdate only
     * retarget() does: the move has ended, so there is nothing left to stop. On a hidden page, which gets no frames, a
     * target set in a callback is drawn, and its fade asked for, only as the move ends, so the same holds there.
     */
    onDone?(): void;
    /** Called under reduced motion when the move's fallback is a fade. Fade the object yourself. */
    onReducedFade?(seconds: number): void;
    /** Starting velocity, units per second. */
    velocity?: number;
}
export interface Tween {
    readonly value: number;
    readonly velocity: number;
    /** The move has ended: true from its last onUpdate on. Under reduced motion that is after the move's settle time too, though `value` is the target at once. */
    readonly done: boolean;
    /**
     * Changes the target mid-flight. Position and velocity carry over.
     * Pass `spring` to switch to a different spring, for example when a touch gives way to a server event.
     * Without it the spring the tween started with stays. A MoveSpec also replaces the reduced-motion fallback.
     * Carried velocity can overshoot a bounce-0 spring on a late retarget to the same target: by up to about 7 % of the
     * travel after a spring of bounce 0.4, and 25 % after one of bounce 0.8, when both have the same `visualDuration`. A
     * slower new spring overshoots more.
     */
    retarget(to: number, spring?: SpringSpec | MoveSpec): void;
    /** Stops without landing and without onDone. After the move has ended it does nothing. */
    stop(): void;
}
/**
 * Runs motion-kit's spring on one number in a render loop.
 * A timer lands the end value even when the page is hidden and no frames run.
 */
export declare function tween(opts: TweenOptions, sched?: Scheduler): Tween;
