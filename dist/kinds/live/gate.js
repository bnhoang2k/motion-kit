import { firstPress, onFrames } from "../../src/gate/causes.js";
import { cutAt } from "../../src/gate/cuts.js";
import { FRAME_MS } from "../../src/gate/numbers.js";
import { forLoops, rangeOf, reopen, round, series, spanOf, stillEps, valueNames } from "../../src/gate/kind-gate.js";
import { rules as idleRules } from "../idle/gate.js";
import { fittedGains, leadWindow, steppedLeads, tracks } from "../../src/gate/leads.js";
import { goneIn, objectOf } from "../../src/gate/objects.js";
import { poseLine } from "../../src/gate/poses.js";
import { JUMP_FACTOR } from "../../src/gate/self-checks.js";
import { inputChanges, inputSpan } from "../../src/gate/synthetic-input.js";
/**
 * The live rules (kinds/live/rules.md): it follows the input, a release starts from the hand's
 * speed, and a regrab mid-settle picks up with no jump. Each rule judges the input's first press:
 * down at the first pointer sample that is down (a hand may hover before it), a move at each sample, up
 * after the last sample before the next one with down 0, or at that one when the hand held still before it
 * (firstPress). Every rule runs on the fixed clock.
 */
/** A value follows when it moves in at least this share of the drag's steps where the hand moves. */
const FOLLOW_SHARE = 0.8;
/** Right after the release, a value keeps at least this share of its speed in the drag's last frame. */
const RELEASE_SHARE = 0.5;
/** The release speed is read over this long, in ms, from the release. */
const RELEASE_PROBE_MS = 1;
/**
 * The hand holds still in the drag's last frame when it moves a value less than this share of the
 * value's largest frame step during the drag. A held hand has no speed to keep, so the value is
 * not judged: a spring may pull back from rest speed.
 */
const HELD_SHARE = 0.05;
/** The regrab presses this many frames after the release (83 ms), while the page is still settling. */
const REGRAB_AFTER_FRAMES = 5;
/** ...and holds still for this many frames (300 ms). */
const REGRAB_HOLD_FRAMES = 18;
// A regrab jumps when one frame moves more than JUMP_FACTOR times the largest frame step just before it.
/** ...and more than this share of the value's whole range. */
const JUMP_SHARE = 0.01;
/**
 * The first press of the input (`press`), and the input up to it (firstPress). The live rules judge
 * this press only, so a recorded input that hovers first or presses again (a bar's trace.json) is
 * judged the same way as a one-press input. A recording's times fall between frames, where a page that
 * works in frames shows a part of a step that no one sees, so the samples are read on the frames (onFrames).
 * `lastMs` is how long the hand's last move took: the time between the last two samples, but no more than the
 * recording's usual gap (a pause before the last move is no part of it), a frame at least, and a frame for a hand that
 * held still.
 */
function pointer(ctx) {
    if (ctx.input?.kind !== "pointer")
        throw new Error("the live rules need pointer input");
    const { upTo: raw, held, gapMs } = firstPress(ctx.input);
    const upTo = onFrames(raw);
    const { press } = firstPress(upTo);
    const [last, before] = [press.samples.at(-1), press.samples.at(-2)];
    return { press, upTo, lastMs: last && before && !held ? Math.max(FRAME_MS, Math.min(last[0] - before[0], gapMs)) : FRAME_MS };
}
/** How long after its last sample a press lifts, in ms: at once, but at a time of its own, so a page sees the last sample while the hand is down. */
const LIFT_MS = 0.01;
/** The samples of `input`, which ends down, and its lift as a sample of its own: a page may read the `down` flag only. */
function lifted(input) {
    const last = input.samples[input.samples.length - 1];
    return [...input.samples, [last[0] + LIFT_MS, last[1], last[2], 0]];
}
/** `read` on a run of the input's first press alone, with the hover before it: what comes after its lift cannot change what it reads. */
async function onFirstPress(page, ctx, read) {
    const { upTo } = pointer(ctx);
    // An input on the frames that ends down on its first press is that press alone.
    const alone = upTo.samples.length === ctx.input.samples.length && upTo.samples.every((q, i) => q === ctx.input.samples[i]) ? page : await reopen(page, { input: lifted(upTo) });
    try {
        return await read(alone);
    }
    finally {
        if (alone !== page)
            await alone.close();
    }
}
const follows = {
    name: "follows",
    async check(page, ctx) {
        const { press } = pointer(ctx);
        if (press.samples.length === 0)
            return ["follows: the input never presses, so there is no drag to judge"];
        const { start, end } = inputSpan(press);
        const frames = await page.frames(0, spanOf(ctx));
        // A hand logged less often than once a frame holds its place between samples, and a value that follows it 1:1 cannot
        // move in a frame where the hand does not. So a step counts when a move of the hand falls in it: the page sees a
        // sample at the first frame at or after the sample's time.
        const moves = inputChanges(press, { flags: false, end: false });
        const inDrag = [];
        const moved = [];
        for (let i = 0; i + 1 < frames.length; i++) {
            if (frames[i].ms < start - 1e-6 || frames[i + 1].ms > end + 1e-6)
                continue;
            inDrag.push(i);
            if (moves.some((m) => m > frames[i].ms + 1e-6 && m <= frames[i + 1].ms + 1e-6))
                moved.push(i);
        }
        // A hand that never changes place (a press held still) has no move to follow: every frame of the drag counts, so a
        // value that moves under it still passes and one that does not still fails as "no value moves".
        const steps = moved.length > 0 ? moved : inDrag;
        let best = { name: "", share: 0 };
        for (const n of valueNames(frames)) {
            const raw = series(frames, n);
            const eps = stillEps(rangeOf(raw));
            // A stepped value moves in drawings (a dot on a grid): it follows while its drawings keep changing, as its pose line shows.
            const v = ctx.stepped?.includes(n) ? poseLine(raw, eps) : raw;
            const share = steps.length === 0 ? 0 : steps.filter((i) => Math.abs(v[i + 1] - v[i]) > eps).length / steps.length;
            if (share > best.share)
                best = { name: n, share };
        }
        const out = [];
        if (best.share === 0)
            out.push(`follows: no value moves while the pointer drags from ${round(start)} to ${round(end)} ms`);
        else if (best.share < FOLLOW_SHARE)
            out.push(`follows: the value that follows best, ${best.name}, moves in only ${Math.round(best.share * 100)}% of the drag's frames; a live page follows the input in ${FOLLOW_SHARE * 100}% or more`);
        // From the drag's first sample until the values rest after it, a stepped value reads raw: its drawings may not run
        // ahead of the hand or jump off it (leads.ts).
        if (ctx.stepped?.length)
            out.push(...(await steppedLeads(page, ctx, press, "follows", fittedGains)));
        return out;
    },
};
const releaseSpeed = {
    name: "releaseSpeed",
    async check(page, ctx) {
        const input = pointer(ctx);
        // A hand that never presses lets nothing go: `follows` says so.
        return input.press.samples.length === 0 ? [] : onFirstPress(page, ctx, (alone) => releaseSpeedOn(alone, input, ctx));
    },
};
/** The release rule on `alone`, a run of the first press only: its hand is up right after `press` ends. The hand's speed is read over its last move, `lastMs` long. */
async function releaseSpeedOn(alone, { press, lastMs }, ctx) {
    const { start, end } = inputSpan(press);
    const frames = await alone.frames(0, spanOf(ctx));
    // A page may see the release in the frame after the last sample, so both frames are probed.
    const [before, atRelease, onNext, probed, probedNext] = (await alone.framesAt([end - lastMs, end, end + FRAME_MS, end + RELEASE_PROBE_MS, end + FRAME_MS + RELEASE_PROBE_MS])).map((f) => f.values);
    const probes = [[atRelease, probed], [onNext, probedNext]];
    let best = null;
    const inDrag = frames.filter((f) => f.ms >= start - 1e-6 && f.ms <= end + 1e-6);
    for (const n of valueNames(frames)) {
        const d = (atRelease[n] ?? Number.NaN) - (before[n] ?? Number.NaN);
        if (!(Math.abs(d) > stillEps(rangeOf(series(frames, n)))))
            continue;
        // A step with a cut in it may jump by design, so it does not set the hand's pace.
        const v = series(inDrag, n);
        const peak = Math.max(0, ...v.slice(1).map((x, i) => (cutAt(ctx.cuts, inDrag[i].ms) ? 0 : Math.abs(x - v[i]))).filter(Number.isFinite));
        if (Math.abs(d) < HELD_SHARE * peak)
            continue;
        const perMs = d / lastMs;
        const share = Math.max(...probes.map(([a, b]) => ((b[n] ?? Number.NaN) - (a[n] ?? Number.NaN)) / RELEASE_PROBE_MS / perMs));
        if (best === null || share > best.share)
            best = { name: n, share };
    }
    // No value moved in the drag's last frame (that is the follows rule's failure), or the hand held still there.
    if (best === null || best.share >= RELEASE_SHARE)
        return [];
    return [`releaseSpeed: at release, ${best.name} leaves at ${Math.round(best.share * 100)}% of its speed in the drag's last frame; a release starts from the hand's speed (${RELEASE_SHARE * 100}% or more)`];
}
/** A press grabs the page when, while the pointer holds still, a tracked value covers at most this share of its way to rest. */
const HOLD_SHARE = 0.25;
/**
 * A regrab mid-settle picks up with no jump. It runs on the fixed clock: one `?seek` input holds
 * the drag, the release (a sample with `down` 0 just after the last drag sample), and a press held
 * still from 5 frames after the release. The press lands where the handle is: the point where the
 * drag grabbed it, moved by how far each tracked value has gone since, through the drag's
 * px-per-unit slope; an axis no value follows keeps the grab point. A page may test the hit
 * against where it last drew the handle or where it draws it next, so the press first aims at the
 * handle one frame before the press, then at the handle at the press, and the first one that grabs
 * is judged. The press must grab: while it holds still, a tracked value that was still on its way
 * to rest covers at most 25% of that way (a tracked value already at rest is not judged; when all
 * are, the rule fails, because there is nothing to test). And no value may jump. The rest and each
 * value's range come from a run of the first press alone, with the hover before it: a second press would move the rest. With
 * no value that tracks the pointer, the press cannot be aimed, and the rule fails. A drag that commits
 * runs its handle off at its own speed, and the handle stays gone from then on: then there is nothing to
 * grab, and the rule passes with a note (`handleRanOff`), whether the hand let go after the handle was gone or while it ran.
 */
const regrab = {
    name: "regrab",
    async check(page, ctx) {
        const input = pointer(ctx);
        return input.press.samples.length === 0 ? [] : onFirstPress(page, ctx, (alone) => regrabFrom(alone, page, input, ctx));
    },
};
/** The regrab rule on `alone`, a run of the first press only. Each regrab run reopens `page` with its own input. */
async function regrabFrom(alone, page, { press, upTo }, ctx) {
    const frames = await alone.frames(0, spanOf(ctx));
    const followed = tracks(frames, press);
    if (followed.length === 0)
        return ["regrab: cannot aim a regrab: no value tracks the pointer"];
    const { start, end } = inputSpan(press);
    const pressMs = end + REGRAB_AFTER_FRAMES * FRAME_MS;
    const holdEnd = pressMs + REGRAB_HOLD_FRAMES * FRAME_MS;
    const valuesAt = async (ms) => {
        await alone.seek(ms);
        return (await alone.state()).values;
    };
    const grabbed = await valuesAt(start);
    const first = press.samples[0];
    const rest = frames[frames.length - 1].values;
    const index = (fs, ms) => fs.reduce((k, f, i) => (f.ms <= ms + 1e-6 ? i : k), 0);
    let verdict = null;
    for (const aimMs of [pressMs - FRAME_MS, pressMs]) {
        const handle = await valuesAt(aimMs);
        const aim = [first[1], first[2]];
        for (const t of followed)
            aim[t.axis - 1] = first[t.axis] + ((handle[t.name] ?? 0) - (grabbed[t.name] ?? 0)) / t.slope;
        const [x, y] = aim;
        const samples = lifted(upTo);
        for (let k = 0; k <= REGRAB_HOLD_FRAMES; k++)
            samples.push([pressMs + k * FRAME_MS, x, y, 1]);
        const run = await reopen(page, { input: samples });
        let rf;
        try {
            rf = await run.frames(0, spanOf(ctx));
        }
        finally {
            await run.close();
        }
        const where = `the press at (${Math.round(x)}, ${Math.round(y)}), ${Math.round(pressMs - end)} ms after the release`;
        const jumps = [];
        const missed = [];
        const resting = [];
        const iPress = index(rf, pressMs);
        for (const n of valueNames(rf)) {
            const v = series(rf, n);
            const range = Math.max(rangeOf(v), rangeOf(series(frames, n)));
            let before = 0;
            let around = 0;
            for (let k = 1; k < rf.length; k++) {
                const move = Math.abs(v[k] - v[k - 1]);
                if (!Number.isFinite(move))
                    continue;
                if (k > iPress - 6 && k < iPress)
                    before = Math.max(before, move);
                else if (k >= iPress && k <= iPress + 4)
                    around = Math.max(around, move);
            }
            if (around > JUMP_FACTOR * before + JUMP_SHARE * range) {
                jumps.push(`regrab: ${n} jumps ${round(around)} in one frame on ${where} (it moved at most ${round(before)} per frame just before)`);
            }
            else if (followed.some((t) => t.name === n)) {
                const pressed = v[iPress - 1];
                const toRest = Math.abs((rest[n] ?? Number.NaN) - pressed);
                const moved = Math.abs(v[index(rf, holdEnd - 2 * FRAME_MS)] - pressed);
                if (!(toRest > JUMP_SHARE * range))
                    resting.push(n);
                else if (moved > HOLD_SHARE * toRest)
                    missed.push(`regrab: ${where} grabs nothing: ${n} moves ${round(moved)} of its ${round(toRest)} to rest while the pointer holds still`);
            }
        }
        // A tracked value already at rest says nothing about the press; only when every one rests is there nothing to test.
        if (resting.length === followed.length) {
            const gone = await handleRanOff(alone, frames, followed, start, pressMs, end);
            if (gone.length === 0)
                return [`regrab: ${resting.join(" and ")} ${resting.length > 1 ? "are" : "is"} at rest ${Math.round(pressMs - end)} ms after the release, so a regrab mid-settle cannot be checked`];
            ctx.notes?.push(...gone);
            return [];
        }
        // A press that grabs nothing while the handle runs on to be gone for good (a swipe let go before it has left) is no miss.
        if (missed.length > 0) {
            const gone = await handleRanOff(alone, frames, followed, start, pressMs, end);
            if (gone.length > 0) {
                ctx.notes?.push(...gone);
                return jumps;
            }
        }
        if (missed.length === 0)
            return jumps;
        verdict ??= [...missed, ...jumps];
    }
    return verdict ?? [];
}
/**
 * The handle may be gone rather than still: a drag that commits (a swipe to dismiss, a pass slid through a reader) runs
 * the handle off at its own speed, out of the viewport or not drawn, and it stays gone. That is so when, for the object
 * each tracked value moves (the page's object record), the box was drawn at the grab and is gone (`[x, y, 1, 1]`, or
 * wholly outside the viewport) in every frame from some frame to the end of the span, and one of those values moved in
 * the frame it went. The handle went by the press when that frame is at or before it; else the hand let go early and the
 * handle was still running at the press, which grabs nothing of it. Either way there is no handle to regrab, and a note
 * says so, one line per object. The lines are empty when any tracked value moves no object, when a handle is drawn again
 * (a blink) or still drawn at the end of the span, when it went with no move of its values, or when the page reports no
 * objects: the rule judges the press as it does for any other page.
 */
async function handleRanOff(page, frames, followed, grabMs, pressMs, end) {
    const objects = (await page.state()).objects;
    if (!objects)
        return [];
    const owner = objectOf(objects);
    const { width, height } = await page.viewport();
    const at = (ms) => frames.reduce((k, f, i) => (f.ms <= ms + 1e-6 ? i : k), 0);
    const [iGrab, iPress, iLast] = [at(grabMs), at(pressMs), frames.length - 1];
    const gone = (object, i) => {
        const b = frames[i]?.boxes?.[object];
        return b !== undefined && goneIn(b, width, height);
    };
    const drawn = (object, i) => {
        const b = frames[i]?.boxes?.[object];
        return b !== undefined && !goneIn(b, width, height);
    };
    const lines = [];
    for (const object of new Set(followed.map((t) => owner.get(t.name)))) {
        // A tracked value that moves no object says nothing about where a handle went.
        if (object === undefined)
            return [];
        if (!drawn(object, iGrab) || !gone(object, iLast))
            return [];
        // The frame the object went: the first of the run of frames that are gone through the end of the span.
        let k = iLast;
        while (k > iGrab && gone(object, k - 1))
            k--;
        const carriers = followed
            .filter((t) => owner.get(t.name) === object)
            .filter((t) => {
            const v = series(frames, t.name);
            return Math.abs(v[k] - v[k - 1]) > stillEps(rangeOf(v));
        })
            .map((t) => t.name)
            .join(" and ");
        if (carriers === "")
            return [];
        const [wentAt, frame] = [`${round(frames[k].ms)} ms`, `in a frame where ${carriers} moved`];
        lines.push(k <= iPress
            ? `regrab: ${object}, moved by ${carriers}, is gone ${Math.round(pressMs - end)} ms after the release (it left at ${wentAt}, ${frame}), so there is no handle to regrab mid-settle`
            : `regrab: ${object}, moved by ${carriers}, is still running ${Math.round(pressMs - end)} ms after the release and goes at ${wentAt} (${frame}), so the press grabs nothing and there is no handle to regrab mid-settle`);
    }
    return lines;
}
/** A live page with a loop gets the idle rules for it: it pauses off screen and resumes within one frame. */
export const rules = [follows, releaseSpeed, regrab, ...idleRules.map(forLoops)];
/** The stepped values `follows` judges inside the input window, on the first press, which the envelope rule leaves to it. */
export const inputLeads = (page, ctx) => leadWindow(page, ctx, pointer(ctx).press, fittedGains);
