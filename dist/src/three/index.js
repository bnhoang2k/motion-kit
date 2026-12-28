import { settleTime, springState } from "../core/spring.js";
export function browserScheduler() {
    return {
        now: () => performance.now(),
        frame: (cb) => requestAnimationFrame(cb),
        cancelFrame: (id) => cancelAnimationFrame(id),
        timeout: (cb, ms) => setTimeout(cb, ms),
        clearTimeout: (id) => clearTimeout(id),
        reduced: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    };
}
/** Landing timer slack, so the timer usually does not beat the last frame. */
const LAND_SLACK_MS = 50;
/**
 * Runs motion-kit's spring on one number in a render loop.
 * A timer lands the end value even when the page is hidden and no frames run.
 */
export function tween(opts, sched = browserScheduler()) {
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
    let raf;
    let timer;
    /** Position frozen by stop(). Set only while stopped. */
    let held;
    let drawn = opts.from;
    /** A jump's callbacks are running. */
    let jumping = false;
    /** Elapsed time is clamped at 0: a frame stamp can predate a retarget made earlier in the same frame. */
    const at = (now) => f(Math.max(0, (now - t0) / 1000), e0, v0);
    const cancel = () => {
        if (raf !== undefined)
            sched.cancelFrame(raf);
        raf = undefined;
        sched.clearTimeout(timer);
    };
    const draw = (x) => {
        drawn = x;
        opts.onUpdate(x);
    };
    /** Draws a jump's target. The first time (`starts`) a move that says fade asks for its fade before it. */
    const drawJump = (starts) => {
        jumping = true;
        try {
            if (starts && reducedMode === "fade")
                opts.onReducedFade?.(opts.reducedFade);
            // A retarget() in there draws its own target, in the next frame.
            if (raf === undefined && !stopped)
                draw(target);
        }
        finally {
            jumping = false;
        }
    };
    const finish = () => {
        if (done || stopped)
            return;
        const starts = raf !== undefined;
        done = true;
        cancel();
        if (jump)
            drawJump(starts);
        else
            draw(target);
        // The last onUpdate may have called retarget(), which starts a new move.
        if (done)
            opts.onDone?.();
    };
    const step = (now) => {
        raf = undefined;
        if (done || stopped)
            return;
        if (jump)
            return drawJump(true);
        if (now - t0 >= settleMs)
            return finish();
        draw(target + at(now).x);
        // onUpdate may have called stop(), or retarget(), which has asked for the next frame already or has drawn a jump.
        if (raf === undefined && !jump && !stopped)
            raf = sched.frame(step);
    };
    /**
     * Starts a move from `x` at `v` units a second to `to`. Under reduced motion the target is drawn at once, or in the
     * next frame when a jump's own callback asks for the move: a target that moves in every onUpdate then moves once a
     * frame, as it does without reduced motion. The timer is set first, so a callback can cancel it.
     */
    const go = (x, v, to) => {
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
            if (raf !== undefined)
                sched.cancelFrame(raf);
            raf = undefined;
            drawJump(true);
        }
        else if (raf === undefined)
            raf = sched.frame(step);
    };
    const handle = {
        get value() {
            if (done)
                return target;
            if (stopped)
                return held ?? target;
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
                if ("reduced" in spring)
                    reducedMode = spring.reduced;
                f = springState(spring.visualDuration, spring.bounce);
                settleMs = settleTime(spring.visualDuration, spring.bounce) * 1000;
            }
            go(x, v, to);
        },
        stop() {
            if (stopped || done)
                return;
            // A jump that is not drawn yet holds what is on screen.
            held = jump ? drawn : handle.value;
            stopped = true;
            cancel();
        },
    };
    try {
        go(opts.from, opts.velocity ?? 0, opts.to);
    }
    catch (e) {
        // A callback of the first jump threw: the caller gets no tween to stop, so nothing may run later.
        handle.stop();
        throw e;
    }
    return handle;
}
