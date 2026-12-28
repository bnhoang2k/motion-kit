import type { KindName } from "../core/types.ts";
import { type Frame, type GatePage, type InputSamples, type OpenOptions } from "./harness.ts";
import { round } from "./numbers.ts";
import { type Check, type LiveRun, type Verdict } from "./verdict.ts";
import { rangeOf, REST_FRAMES, series, stillEps, unitFloor, valueNames } from "./series.ts";
import { type Cause } from "./causes.ts";
import { type Loop } from "./motion.ts";
export { rangeOf, REST_FRAMES, series, stillEps, unitFloor, valueNames };
/**
 * Gate B, the kind gate. It needs no trace: it runs the static audit, then the rules every
 * page must meet (`kinds/rules.md` and its kind's `kinds/<kind>/rules.md`). The rules for every kind live here; each
 * `kinds/<kind>/gate.ts` exports the rules of its own kind.
 *
 * Each rule returns its failures, one line each, starting with its own name. A rule reports only
 * its own cause: when a value a rule needs never moves, the rule that owns that cause reports it.
 * One exception: a rule that cannot aim at all (regrab, with no value that tracks the pointer)
 * fails too, so it never passes on nothing.
 */
export type RuleContext = {
    kind: KindName;
    /** The input the gate plays: the bar's recorded pointer input for a live bar, else the synthetic input (null for idle). */
    input: InputSamples | null;
    /** Times in ms where a copied bar's trace.json marks a cut. Motion that starts at a cut may jump. */
    cuts: number[];
    /**
     * How far the `?seek` frames reach, in ms. With the synthetic input: SPAN_MS, plus how long it waits for the page's
     * load motion. With a recorded input: SPAN_MS, the last trace row, or the last input sample plus SETTLE_MS, the latest.
     * A live or scroll page is also read to SETTLE_MS past the end of the sequence the input starts, however
     * long that is, up to SEQUENCE_SCAN_MS past the input.
     */
    spanMs?: number;
    /** What starts the motion on a choreo or sim page (causesOf the input). The other kinds do not read it. */
    causes?: Cause[];
    /** Values held in drawings on purpose: the ones a copied bar's trace.json marks and the page's own `__state().stepped`. The page reads them as their pose lines. */
    stepped?: string[];
    /** The stepped values that only the page itself names, with no recording to show their drawings. */
    declared?: string[];
    /** Values a copied bar's trace.json marks as a control's keyframe tween beside the bodies. A sim page's `energyFalls` leaves them out. */
    tweens?: string[];
    /** Values a copied bar's trace.json marks as read off its drawing. The page leaves them out of every read the motion rules make. */
    measured?: string[];
    /** The page values a copied bar's trace.json records, by its channels. */
    recorded?: string[];
    /**
     * Where rules put notes: information lines that never change the verdict. kindGate makes one per run and copies it
     * into KindVerdict `notes`.
     */
    notes?: string[];
};
export type KindRule = {
    name: string;
    check(page: GatePage, ctx: RuleContext): Promise<string[]>;
};
/** What starts motion on the page: the run's causes, or the ones its input holds. */
export declare const causesIn: (ctx: RuleContext) => Cause[];
/**
 * A rule that waits on a live page. `start` reads what it needs from the `?seek` page and returns the wait, which kindGate
 * plays beside the other rules' (runChecks); `check` does both in turn.
 */
export type LiveRule = KindRule & {
    start(page: GatePage, ctx: RuleContext): Promise<LiveRun>;
};
export declare const liveRule: (name: string, start: LiveRule["start"]) => LiveRule;
/** A rule as runChecks takes it: a live rule hands over its wait, so it plays beside the others'. */
export declare const checkOf: (rule: KindRule, page: GatePage, ctx: RuleContext) => Check;
/** `distances` and `notes` are information lines: they never change the verdict. */
export type KindVerdict = Verdict & {
    kind: KindName | null;
    distances: string[];
    notes: string[];
};
/** The least the `?seek` frames reach, in ms, when the input starts INPUT_START_MS in. A sequence that runs on is read to its end (planOf). */
export declare const SPAN_MS = 3000;
/** An idle page's rules read this many periods of its longest designed loop, after its lead-in. */
export declare const IDLE_PERIODS_READ = 2;
/** How far the rules' `?seek` frames reach for this context. */
export declare const spanOf: (ctx: RuleContext) => number;
/** After a recorded input's last sample, the rules read this long more, so the page can settle. */
export declare const SETTLE_MS = 1000;
/** The span of a recorded input: SPAN_MS, the last trace row, or the last input sample plus SETTLE_MS, the latest. */
export declare function recordedSpan(input: InputSamples, rowTimes: number[]): number;
/** Fails when the input runs past the span: the rules would judge only part of it. */
export declare function inputPastSpan(input: InputSamples | null, spanMs: number): string[];
export { round };
/** The time of the first frame at or after `fromMs` from which every value holds still for REST_FRAMES steps, or the last frame's time. */
export declare function restAfter(frames: Frame[], fromMs: number): number;
/** The span the input drives: from its first sample until the page rests after its last one. Null with no input. */
export declare function inputWindow(frames: Frame[], input: InputSamples | null): [number, number] | null;
/**
 * When the synthetic input starts, from the page's frames with no input (its load motion): INPUT_START_MS in, or
 * INPUT_START_MS after the last frame step in which a value moves, when that comes later. So the input meets a page
 * at rest, as it does on a page with no load motion. A page still moving in its last REST_FRAMES frame steps (a
 * loop) never settles, and keeps INPUT_START_MS. The time sits on the 1/60 s frame grid.
 */
export declare function inputStartAfter(frames: Frame[]): number;
/** Opens the same file as `page` with the same input, changing only `options`. */
export declare function reopen(page: GatePage, options: OpenOptions): Promise<GatePage>;
/** What each value on the page does (motion.ts), read with the gate's input. */
export declare const motionFor: (page: GatePage, ctx: RuleContext) => Promise<Map<string, import("./motion.ts").Motion>>;
/** The loops on the page. */
export declare const loopsOf: (page: GatePage, ctx: RuleContext) => Promise<Set<string>>;
/** `rule`, run only on a page with a loop: a choreo or sim page's loops get the idle rules. */
export declare function forLoops(rule: LiveRule): LiveRule;
/** The floor of each value but `loops` that `frames` (and a page with no frames, its units) hold: its unit's floor, at least LIVE_STILL. */
export declare function restFloors(frames: Frame[], units: Record<string, string>, loops: Set<string>): Record<string, number>;
/**
 * How far each value moves in one frame while the input plays (from a frame before its first sample to a frame after its
 * last), the most any frame step takes it. A page that sleeps its loop until the press takes up the hand one frame late (its
 * first frame has no time step), and wheel ticks come on the wall clock, so a value the input drives lands up to this far
 * from where its `?seek` frames end (restApart's `slack`).
 */
export declare function inputSlack(seek: Frame[], input: InputSamples | null): Record<string, number>;
/**
 * The check of the live page's rest against the `?seek` frames' (loopStopsAtRest, and resumes after a return): the first
 * value but the loops whose live rest `values` is more than its tolerance from its `?seek` rest, the last frame of `seek`,
 * on either side, or that `values` does not report at all. The tolerance is the value's unit floor or its `slack`
 * (inputSlack), the greater. A page stops short of its `?seek` rest when its live loop ends early, and goes past it when it
 * overruns (a panel that flies on past its slot, a badge that grows to 3): both are a live page that does not play the
 * sequence the `?seek` frames show. A page that draws random values (a burst of particles) is expected to seed them as `?seek`
 * does, so that a live run lands where its `?seek` frames end; a page that draws unseeded random values live can fail this
 * compare. A value the `?seek` frames never report at the end is not compared. Null when every value meets its `?seek` rest.
 * A live page may run its frames longer than 1/60 s, but a page that has stopped lands where its `?seek` frames end,
 * whatever its frame times were.
 */
export declare function restApart(values: Record<string, number>, seek: Frame[], loops: Set<string>, units: Record<string, string>, slack?: Record<string, number>): {
    name: string;
    live: number | null;
    seek: number;
} | null;
/**
 * How long the gate lets a live page play before it looks for rest: the end of the sequence the `?seek` frames show (the last
 * move of a value that is no loop), or none when that move reaches the end of the scan, since a sequence that never ends in the
 * frames (span says so) has no end to wait for, and the live page is judged for rest where it stands.
 */
export declare function sequenceWaitMs(seek: Frame[], loops: Set<string>, ctx: RuleContext): number;
/**
 * Whether the page comes to rest when nothing takes it off screen, for a rule that does take it off (resumes): it asks the
 * one run loopStopsAtRest judges, once the frames that run needs are read.
 */
export declare function restsOnScreen(page: GatePage, ctx: RuleContext): Promise<() => Promise<boolean>>;
/**
 * The loop stops at rest: 0 rAF callbacks in the second after rest. An idle page loops while it is on screen, so it is
 * checked at its still frame under reduced motion. On every other kind the page rests when every value but its loops
 * holds still after its sequence ends, as the `?seek` frames show it: a pause inside the sequence (a fade-out, a blank
 * beat, then the next element) is no rest. restRun drives the input, waits for the last move of the seek frames, then
 * for rest (waitForRest: each value's total change over the last second within its floor, on a page with a loop too);
 * every value but the loops must then rest where the seek frames do (restApart). A page with a loop keeps its clock
 * running, and its kind's rules check that the loop pauses off screen. With no loop, nothing on screen moves at rest either:
 * a CSS animation runs with no rAF of the page's own.
 */
export declare const loopStopsAtRest: LiveRule;
/**
 * The browser's own GL performance note, such as `GPU stall due to ReadPixels`. Chromium writes up to 4 of them in the
 * first WebGL context of a fresh browser; a page can neither cause nor stop them, and which page sees them depends on run
 * order. consoleClean leaves out this one warning. A page's own warning and every error still count.
 */
export declare const BROWSER_NOTE: RegExp;
/** What the `?seek` frames of a page under reduced motion show: the lines, and for the live run the frames with the page's own input (null when they had another) and the console. */
type ReducedRead = {
    lines: string[];
    frames: Frame[] | null;
    heard: string[];
};
type ScrollInput = Extract<InputSamples, {
    kind: "scroll";
}>;
/**
 * The scroll input of the reduced-motion sweep, one sample a frame from `startMs` (on the 1/60 s grid): down in
 * SWEEP_STEP_PX steps to `maxY` (at most SWEEP_MAX_PX), a hold, back up to the top in the same steps, and a hold.
 */
export declare function sweepInput(startMs: number, maxY: number): ScrollInput;
/**
 * The values of the loop `n` over one period of its swing, from when its lead-in ends. A loop with no period (one steady
 * speed) has the later half of `normal`.
 */
export declare function swingOf(page: GatePage, normal: Frame[], n: string, loop: Loop): Promise<number[]>;
/**
 * Reduced motion, as the `?seek` frames show it: input still answers, the target is reached in 1 frame, and the still frame is not
 * the blank start state. A choreo or sim page has its own check (causedReduced). The blank start state is a start the page leaves and never comes back to
 * without reduced motion (an entrance). A scroll page instead moves between stepped states (steppedStates).
 */
export declare function reducedFrames(page: GatePage, ctx: RuleContext): Promise<ReducedRead>;
/** Reduced motion: what its `?seek` frames show (reducedFrames), then the live page (reducedLive). */
export declare const reducedMotion: LiveRule;
/** How many frames a typical drawing of `v` is shown: the lower median, with the first and last left out since the read cuts them. Null when there is none between. */
export declare function heldFrames(v: number[]): number | null;
/**
 * Stepped values (a bar's trace.json `stepped`, or the page's own `__state().stepped`): each must be a value the page
 * reports, it must change over the frames the rules read, and it must move an object. One that only the page names must
 * hold its drawings too: a value that changes every frame is smooth motion, whatever the page calls it.
 */
export declare const stepped: KindRule;
/**
 * Tweens (a bar's trace.json `tweens`): a control that acts out its meaning with a keyframe tween beside the bodies, a
 * tile that bobs or shakes as it is tapped. The sim gate's `energyFalls` leaves a named value out: a CSS ease segment
 * ends at zero speed and the next starts at 0.4 of its mean speed, which reads as a bounce that rises, and a kick at a
 * body's apex looks the same, so motion alone cannot tell them apart. So the name is guarded: each must be a value the
 * page reports, it must change, and after every cause it must end where it was just before that cause (within its
 * unit's floor) and hold still there. A thrown body lands elsewhere, so it cannot be named. A window a later cause cuts
 * off while the value still moves is not read at its end, and the next window's start is the home the value left.
 * A returning body would pass all that, a ball that hops 10, 20, then 40 px and lands at 0 each time, so inside each
 * window the peaks (the value's local extremes, as distance from home) must not grow: a bob has equal peaks, a shake
 * falling ones, and a later peak further out than an earlier one by more than the floor is a bounce that rises. A
 * peak within the floor of home is noise and does not count. A small dip before a larger swing (an anticipation) reads
 * as a swing that grows, so it is left out of the class. Only a
 * sim page may name tweens.
 */
export declare const tweens: KindRule;
/**
 * Objects: the record a page reports in `__state().objects` is whole in every frame the rules read, each `px` value
 * moves its box, and each box spike has a cause (objects.ts `checkObjects`). A page that reports none passes.
 */
export declare const objects: KindRule;
/**
 * Measured (a bar's trace.json `measured`): a value the page reads off its drawing, such as the box around a group of cards or
 * the centre of a cloud of grains. It turns and jumps when a part comes, goes or takes over an edge, with no body moving, so
 * no motion rule reads it. The original's own numbers judge it instead: each name must be recorded in a channel of
 * trace.json, which Gate A compares frame by frame. The page must keep at least one value that is not measured, and
 * a note names the ones that are, so a reader knows what the rules did not see.
 */
export declare const measured: KindRule;
/**
 * Drawn: the boxes in a page's object record hold what changes on screen, judged on screenshot pairs (drawn.ts), and the
 * screen moves only when a value the page reports does (unseen.ts). On a page that reports no objects, a note says what
 * nothing checks. Its notes go to the run's notes.
 */
export declare const drawn: KindRule;
/**
 * Values: each value the page reports is a finite number in every frame, from the first frame that holds it on. A
 * value that turns NaN or Infinity, or goes missing, for a frame hides what it does there from every other rule, while
 * the renderer drops the bad frame and the value jumps.
 */
export declare const values: KindRule;
export declare const ALL_RULES: KindRule[];
/** The values a trace marks as stepped (held in drawings on purpose), or none. */
export declare const steppedOf: (trace: {
    stepped?: unknown;
} | undefined) => string[];
/**
 * The input the kind gate would play on `file` and how far its seek frames reach. A page with no marker or an unknown
 * kind plays no input over SPAN_MS. The frame sheet draws the page with this, so it shows what the gate judges.
 */
export declare function pageInput(file: string): Promise<{
    input: InputSamples | null;
    spanMs: number;
}>;
/**
 * Runs Gate B on one page: reads its marker, runs the static audit, then the gate checks on
 * nothing (a missing clock hook, zero frames, an input past the span) and every rule of the page's
 * kind. A page with no marker or an unknown kind fails; it never passes. The audit skips its literal check only for a
 * copy of one of the kit's own bars (literalExemption): the bar's slug, with a MOTION block the same as the kit's, byte
 * for byte.
 *
 * `only` names the rules to run, for a test that reads one rule's lines. The page is planned and opened as ever, and the
 * audit and the checks that it can be read at all still run (OPENING_RULES). Such a run is `partial` at best: it never passes.
 */
export declare function kindGate(file: string, { only }?: {
    only?: string[];
}): Promise<KindVerdict>;
