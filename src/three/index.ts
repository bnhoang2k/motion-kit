import { settleTime, springState } from "../core/spring.ts";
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

export function browserScheduler(): Scheduler {
  return {
    now: () => performance.now(),
    frame: (cb) => requestAnimationFrame(cb),
    cancelFrame: (id) => cancelAnimationFrame(id),
    timeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    reduced: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}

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

/** Landing timer slack, so the timer usually does not beat the last frame. */
const LAND_SLACK_MS = 50;

/**
 * Runs motion-kit's spring on one number in a render loop.
 * A timer lands the end value even when the page is hidden and no frames run.
 */
export function tween(opts: TweenOptions, sched: Scheduler = browserScheduler()): Tween {
  let f = springState(opts.spring.visualDuration, opts.spring.bounce);
  let settleMs = settleTime(opts.spring.visualDuration, opts.spring.bounce) * 1000;
  let reducedMode = opts.spring.reduced;
  let target = opts.to;
  let e0 = 0;
  let v0 = 0;
  let t0 = 0;
  /** This move runs under reduced motion: it starts at its target, and has nothing to draw between then and its end. */
  let jump = false;
  let done = false;
  let stopped = false;
  let raf: number | undefined;
  let timer: unknown;
  /** Position frozen by stop(). Set only while stopped. */
  let held: number | undefined;
  let drawn = opts.from;
  /** A jump's callbacks are running. */
  let jumping = false;

  /** Elapsed time is clamped at 0: a frame stamp can predate a retarget made earlier in the same frame. */
  const at = (now: number) => f(Math.max(0, (now - t0) / 1000), e0, v0);
  const cancel = () => {
    if (raf !== undefined) sched.cancelFrame(raf);
    raf = undefined;
    sched.clearTimeout(timer);
  };
  const draw = (x: number) => {
    drawn = x;
    opts.onUpdate(x);
  };
  /** Draws a jump's target. The first time (`starts`) a move that says fade asks for its fade before it. */
  const drawJump = (starts: boolean) => {
    jumping = true;
    try {
      if (starts && reducedMode === "fade") opts.onReducedFade?.(opts.reducedFade);
      // A retarget() in there draws its own target, in the next frame.
      if (raf === undefined && !stopped) draw(target);
    } finally {
      jumping = false;
    }
  };
  const finish = () => {
    if (done || stopped) return;
    const starts = raf !== undefined;
    done = true;
    cancel();
    if (jump) drawJump(starts);
    else draw(target);
    // The last onUpdate may have called retarget(), which starts a new move.
    if (done) opts.onDone?.();
  };
  const step = (now: number) => {
    raf = undefined;
    if (done || stopped) return;
    if (jump) return drawJump(true);
    if (now - t0 >= settleMs) return finish();
    draw(target + at(now).x);
    // onUpdate may have called stop(), or retarget(), which has asked for the next frame already or has drawn a jump.
    if (raf === undefined && !jump && !stopped) raf = sched.frame(step);
  };
  /**
   * Starts a move from `x` at `v` units a second to `to`. Under reduced motion the target is drawn at once, or in the
   * next frame when a jump's own callback asks for the move: a target that moves in every onUpdate then moves once a
   * frame, as it does without reduced motion. The timer is set first, so a callback can cancel it.
   */
  const go = (x: number, v: number, to: number) => {
    jump = sched.reduced();
    target = to;
    e0 = jump ? 0 : x - to;
    v0 = jump ? 0 : v;
    t0 = sched.now();
    held = undefined;
    done = false;
    stopped = false;
    sched.clearTimeout(timer);
    timer = sched.timeout(finish, settleMs + (jump ? 0 : LAND_SLACK_MS));
    if (jump && !jumping) {
      if (raf !== undefined) sched.cancelFrame(raf);
      raf = undefined;
      drawJump(true);
    } else if (raf === undefined) raf = sched.frame(step);
  };

  const handle: Tween = {
    get value() {
      if (done) return target;
      if (stopped) return held ?? target;
      return target + at(sched.now()).x;
    },
    get velocity() {
      return done || stopped ? 0 : at(sched.now()).v;
    },
    get done() {
      return done;
    },
    retarget(to, spring) {
      const x = handle.value;
      const v = handle.velocity;
      if (spring) {
        if ("reduced" in spring) reducedMode = spring.reduced;
        f = springState(spring.visualDuration, spring.bounce);
        settleMs = settleTime(spring.visualDuration, spring.bounce) * 1000;
      }
      go(x, v, to);
    },
    stop() {
      if (stopped || done) return;
      // A jump that is not drawn yet holds what is on screen.
      held = jump ? drawn : handle.value;
      stopped = true;
      cancel();
    },
  };

  try {
    go(opts.from, opts.velocity ?? 0, opts.to);
  } catch (e) {
    // A callback of the first jump threw: the caller gets no tween to stop, so nothing may run later.
    handle.stop();
    throw e;
  }
  return handle;
}
