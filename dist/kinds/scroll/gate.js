import { FRAME_MS } from "../../src/gate/numbers.js";
import { forLoops, motionFor, rangeOf, round, series, spanOf, stillEps, swingOf, valueNames } from "../../src/gate/kind-gate.js";
import { quietRead } from "../../src/gate/motion.js";
import { rules as idleRules } from "../idle/gate.js";
import { leadWindow, restGains, steppedLeads } from "../../src/gate/leads.js";
import { inputSpan } from "../../src/gate/synthetic-input.js";
/**
 * The scroll rules (kinds/scroll/rules.md): scrolling back reverses it, and a stepped drawing never runs ahead of the
 * scroll. The input scrolls down, waits, then scrolls back to the top. Reduced motion on a scroll page (stepped
 * states) is the shared reducedMotion rule in src/gate/kind-gate.ts, so the bar gate judges it the same way.
 */
/** Scrolling back undoes at least this share of what scrolling down did. */
const REVERSE_SHARE = 0.5;
const reverses = {
    name: "reverses",
    async check(page, ctx) {
        if (ctx.input?.kind !== "scroll")
            throw new Error("the scroll rule needs scroll input");
        const s = ctx.input.samples;
        const back = s.find((q, i) => i > 0 && q[1] < s[i - 1][1]);
        if (!back)
            throw new Error("the scroll input never scrolls back");
        const { start, end } = inputSpan(ctx.input);
        const frames = await page.frames(0, spanOf(ctx));
        const last = (ms) => [...frames].reverse().find((f) => f.ms < ms - 1e-6) ?? frames[0];
        const [a, b, c] = [last(start - FRAME_MS / 2), last(back[0]), frames[frames.length - 1]];
        // What a loop does by itself is not the scroll's doing: a loop is read as the page with the scroll less the page without it.
        const motion = await motionFor(page, ctx);
        const looping = [...motion.values()].some((m) => m.loop !== null);
        const alone = new Map((looping ? await quietRead(page, c.ms) : []).map((f) => [f.ms, f.values]));
        const out = [];
        let moved = false;
        for (const n of valueNames(frames)) {
            const loop = motion.get(n)?.loop ?? null;
            const at = (f) => (f.values[n] ?? Number.NaN) - (loop ? (alone.get(f.ms)?.[n] ?? Number.NaN) : 0);
            const down = at(b) - at(a);
            // The scroll may shift where a loop is in its cycle: a loop with a period moves with the scroll only past its own swing.
            const own = loop && loop.periodMs !== null ? rangeOf(await swingOf(page, frames, n, loop)) : 0;
            if (!(Math.abs(down) > Math.max(own, stillEps(rangeOf(series(frames, n))))))
                continue;
            moved = true;
            const up = at(c) - at(b);
            const undone = (d, u) => u * d < 0 && Math.abs(u) >= REVERSE_SHARE * Math.abs(d);
            // A drift the scroll holds still does not run on underneath: up to its last sample, the value itself is the scroll's doing.
            const raw = (f) => f.values[n] ?? Number.NaN;
            const held = loop !== null && loop.periodMs === null && undone(raw(b) - raw(a), raw(last(end + 1.5 * FRAME_MS)) - raw(b));
            if (!undone(down, up) && !held) {
                out.push(`reverses: ${n} moves ${round(down)} while the page scrolls down, then ${round(up)} when it scrolls back; scrolling back reverses it`);
            }
        }
        if (!moved)
            out.push("reverses: no value moves while the page scrolls down");
        return out;
    },
};
/**
 * Inside the input window a stepped value reads raw (a flipbook drawn by the scroll): its drawings may not run more
 * than 1.5 of its own drawing steps ahead of where the scroll puts it, by the value's rest-to-rest gain, nor jump off
 * it (leads.ts). The rule is named for its line, `scroll:`; `reverses` judges scrolling back.
 */
const scroll = {
    name: "scroll",
    async check(page, ctx) {
        if (ctx.input?.kind !== "scroll")
            throw new Error("the scroll rule needs scroll input");
        return ctx.stepped?.length ? steppedLeads(page, ctx, ctx.input, "scroll", restGains) : [];
    },
};
/** A scroll page with a loop gets the idle rules for it: it pauses off screen and resumes within one frame. */
export const rules = [reverses, scroll, ...idleRules.map(forLoops)];
/** The stepped values `scroll` judges inside the input window, which the envelope rule leaves to it. */
export const inputLeads = (page, ctx) => leadWindow(page, ctx, ctx.input, restGains);
