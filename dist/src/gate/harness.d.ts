import type { Page } from "playwright";
import type { InputSamples } from "../core/trace.ts";
import type { GapPlan } from "./gap-plan.ts";
import type { Box, ObjectRecord } from "./objects.ts";
import { FRAME_MS } from "./numbers.ts";
/**
 * The fixed-clock harness. It opens a page from file:// in headless Chromium and drives it
 * through the page hooks.
 *
 * Page hook contract:
 * - Under `?seek` the page starts no live loop.
 * - `window.__seek(ms)` re-runs the page from 0 to `ms`: whole 1/60 s steps, then one shorter
 *   step for the remainder, so a time between two frames (t + dt/2) is reachable. On the way it
 *   feeds the page `window.__input`, which the harness sets before the page loads.
 * - `window.__state()` returns `{ values, events, units? }` read from the page's own state object,
 *   never from computed styles: `values` holds the traced numbers, `events` the named times in ms,
 *   and the optional `units` names the unit of a value (`px`, `deg`, `ratio`, `opacity`, `scale`, `s`). The optional
 *   `objects` names the things on screen: `{ [name]: { box: [x, y, w, h], moves: [value names], halo? } }` (objects.ts).
 *   The box is the one of the frame `__seek` just drew. The optional `stepped` lists the values the page holds in
 *   drawings on purpose (a sprite, a ticking hand). The optional `unjudged` names what the gate
 *   cannot judge: a part that moves with no value behind it, or a value that only `?seek` moves.
 *
 * The harness reads computed styles in one place only: `changedElements()`, for coverage.
 */
type GateState = {
    values: Record<string, number>;
    /** The values the page has reported, in any read so far, as something else than a number (null, "12px"). `values` leaves them out. */
    notNumbers: string[];
    events: Record<string, number>;
    units: Record<string, string>;
    /**
     * The page's object record; `{}` when it reports none. An entry that is not `{ box, moves }` passes through as it
     * came, for `checkObjects` to name, and so does a `halo` that is not a number.
     */
    objects: Record<string, ObjectRecord>;
    /** The values the page itself says it holds in drawings on purpose, as it reports them (`declaredSteps` in kind-gate.ts reads the list). */
    stepped?: unknown;
    /** What the page itself says the gate cannot judge, as it names it (unseen.ts `unjudgedIn` reads the list). */
    unjudged?: unknown;
};
/**
 * `boxes` is present only when the page reports objects, and `scroll` (`window.scrollY`, CSS px) on exactly the frames
 * that carry `boxes`.
 */
export type Frame = {
    ms: number;
    values: Record<string, number>;
    boxes?: Record<string, Box>;
    scroll?: number;
};
export interface OpenOptions {
    /** Set as `window.__input` before the page loads: the recorded input samples. */
    input?: unknown[];
    /** Opens with `prefers-reduced-motion: reduce`. */
    reducedMotion?: boolean;
    /** Adds `?seek` to the URL (the default). False opens the page on its live rAF loop. */
    seek?: boolean;
    /** Device pixels per CSS px for screenshots (default 1). The frame sheet uses 2, so a crop stays sharp. */
    pixelRatio?: number;
    /** The viewport in CSS px (default: the browser's). Pages the gate opens from this one in its context share it. */
    viewport?: {
        width: number;
        height: number;
    };
    /**
     * Live pages only: once a value of `moves` starts to move, and its plan's `frames` more have run, adds the plan's `ms` to every
     * rAF timestamp and to `performance.now()` from the next frame on. `least` is the least step of the value that counts. A
     * value gets one such gap in each stage of the run, by the plan for that stage: before the input, while it plays, and after it.
     */
    clockGap?: {
        moves: Record<string, {
            least: number;
            plans: GapPlan[];
        }>;
    };
    /** How long the page may take to answer one call, in ms (default ANSWER_MS). Then it is closed, and that call and every later one throw. */
    answerMs?: number;
    /**
     * Values held in drawings on purpose (a bar's trace.json `stepped`, or the page's own `__state().stepped`). Under `?seek`, `state()`, `frames()` and
     * `framesAt()` report each as its pose line (poses.ts `lineAt`); `rawFrames()` reports what the page holds. The
     * harness reads the page's 1/60 s grid from 0 once and keeps it, reading up to 4 s past the last frame asked for.
     */
    stepped?: string[];
    /**
     * Live and scroll pages: the stepped values read raw inside the input window, from the input's first sample until
     * every stepped value's pose line rests after its last one. The input drives them there, and the input rules judge
     * what the hand sees. The line rests where the drawings rest, so it meets them at both ends of the window.
     */
    steppedInputRaw?: boolean;
    /**
     * Values a bar reads off its drawing (trace.json `measured`): the box around a group, the centre of a cloud. The reads the
     * motion rules judge leave them out: `state()`, `frames()`, `framesAt()` and `rawFrames()` under `?seek`, and `liveFrames()`.
     * `everyFrame()`, and a live page's `state()` and `liveLog()`, keep them: they say when the page moves and rests.
     */
    measured?: string[];
    /**
     * Compares every element's look with its load-time look after each seek, for `changedElements()`. It reads the computed
     * style of the whole page each time, so only a caller that asks for coverage turns it on.
     */
    coverage?: boolean;
}
export interface GatePage {
    readonly file: string;
    /** What another page of the same file is opened with to show the same thing. `coverage` is this page's own, so it is left out. */
    readonly options: Readonly<Omit<OpenOptions, "coverage">>;
    /** The Playwright page, for the kind rules that drive a pointer, a scroll or the page visibility. */
    readonly page: Page;
    /** Which of the two clock hooks the page defines. */
    hooks(): Promise<{
        seek: boolean;
        state: boolean;
    }>;
    seek(ms: number): Promise<void>;
    state(): Promise<GateState>;
    /** Seeks every `stepMs` from `fromMs` to `toMs`, both ends included, and reads the values at each. */
    frames(fromMs: number, toMs: number, stepMs?: number): Promise<Frame[]>;
    /** Seeks each time in `times` (ms), in order, and reads the values at each. */
    framesAt(times: number[]): Promise<Frame[]>;
    /** As `frames`, with every value as the page holds it: a stepped value as its drawings, not its pose line. */
    rawFrames(fromMs: number, toMs: number, stepMs?: number): Promise<Frame[]>;
    /** As `frames`, with the measured values too (OpenOptions.measured): for when the page moves, starts and rests. */
    everyFrame(fromMs: number, toMs: number, stepMs?: number): Promise<Frame[]>;
    /** The viewport in CSS px: what a box is wholly outside of when it is off screen (objects.ts `goneIn`). */
    viewport(): Promise<{
        width: number;
        height: number;
    }>;
    /** A CSS selector for each element whose transform, opacity or filter differs from its load-time look at any seek so far. Throws unless the page was opened with `coverage`. */
    changedElements(): Promise<string[]>;
    /** Console messages as `<type>: <text>`, and uncaught errors as `pageerror: <message>`. */
    console(): string[];
    /** Live pages: rAF callbacks the page ran from `ms` to `ms + windowMs` after the page's time origin, on the real clock. */
    rafCountAfter(ms: number, windowMs: number): Promise<number>;
    /**
     * Live pages with a `clockGap`: waits until every value of the gap's `moves` got its gap, those in `afterInput` one
     * after the input too, and 10 frames ran after the last. Or until the loop went quiet for 300 ms once `untilMs` more have passed (when
     * the page's sequence ends: a loop that sleeps between two moves is not over), or 5 s passed after that. Returns the
     * values after each frame (`ms` is the rAF timestamp the page saw), the gaps that came, the values that moved, and those whose gap had not come when the loop stopped, with the stage it was for (the place of its plan in `plans`).
     */
    liveFrames(untilMs?: number, afterInput?: string[]): Promise<{
        frames: Frame[];
        gaps: ClockGap[];
        moved: string[];
        missed: {
            name: string;
            stage: number;
        }[];
    }>;
    /**
     * Live pages: the values after each frame the page logged from index `from` on, and the index to read from next. A read
     * every few dozen ms can step over a value that moves for a frame or two; this one sees every frame.
     */
    liveLog(from: number): Promise<{
        frames: Frame[];
        next: number;
    }>;
    close(): Promise<void>;
}
/** A gap that came in a live run's frame clock: the index of the first frame after it, its length, and the values whose moves it was for. */
export type ClockGap = {
    at: number;
    ms: number;
    of: string[];
};
export { FRAME_MS };
export type { InputSamples };
/** Waits `ms` on the wall clock. */
export declare const sleep: (ms: number) => Promise<void>;
/** Tells a live page with a clock gap that its input starts or ends (OpenOptions.clockGap). A pointer's replay frees the clock at the end, which does the same. */
export declare const newStage: (live: GatePage) => Promise<void>;
/**
 * Replays recorded input on a live page with real Playwright input, about as fast as the wall clock.
 *
 * Pointer samples become mouse down, moves and up, and each reaches the page before the frame it belongs to, as it does on
 * the `?seek` page: while they play, the gate holds the page's rAF and its clock, hands over the samples due by frame k,
 * then runs frame k at k/60 s. So a late timer can neither merge two samples into one frame nor push one into the next.
 * After the last sample's frame and the release the rAF runs on by itself, on the same clock. Timers, CSS transitions and
 * observers keep real time throughout.
 *
 * Scroll samples become `scrollTo` steps at their wall-clock times, which fire real scroll events at exact positions (a
 * wheel would smooth-scroll past them).
 */
export declare function replayInput(live: GatePage, input: InputSamples): Promise<void>;
/** Playwright, or null when it cannot be imported. Never throws. */
export declare function playwrightOrNull(): Promise<typeof import("playwright") | null>;
/**
 * From now on, pages the gate opens get every URL that starts with `prefix` from the folder `dir`, not from the network.
 * The kit's own tests use it, so a page that loads a library from a CDN is judged the same with no network.
 */
export declare function serveFrom(prefix: string, dir: string): void;
/** Closes the shared browser. The next `openPage` starts a new one. */
export declare function closeBrowser(): Promise<void>;
/** Opens `file` (a path) from file:// in a fresh browser context, with the gate hooks installed. */
export declare function openPage(file: string, { coverage, ...options }?: OpenOptions): Promise<GatePage>;
