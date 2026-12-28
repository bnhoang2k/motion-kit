import { type GatePage, type InputSamples, type OpenOptions } from "./harness.ts";
/**
 * The live runs of the gate's rules, and the only place that waits for a page on its own clock. A rule plays the page
 * (playLive), waits for the end of its sequence and its rest (untilRest), then reads what it judges. A rule never sleeps a
 * fixed time in the hope that the page is done.
 */
/** A live page is at rest when no value moves more than this between two reads 50 ms apart. */
export declare const LIVE_STILL = 0.001;
/** What the `?seek` frames say about where a live run ends. */
interface EndFacts {
    /** The values that never rest. */
    loops: Set<string>;
    /** How much each other value may still change over REST_WINDOW_MS at rest. */
    floors: Record<string, number>;
    /** When the sequence the input starts ends, from the input's start of play. */
    sequenceMs: number;
}
/** Opens the same file as `page` on its live loop and plays `input`. It returns when the last sample has played; `t0` is when the input started (playedFrom). */
export declare function playLive(page: GatePage, input: InputSamples | null, options?: OpenOptions): Promise<{
    live: GatePage;
    t0: number;
}>;
/**
 * When the input that has just played started, on the wall clock: `t0`, or later when it played slowly (a busy machine). So
 * a wait that counts from it gives the page its whole time after the last sample.
 */
export declare function playedFrom(t0: number, input: InputSamples | null | undefined): number;
/**
 * Waits until the sequence has played (`facts.sequenceMs`, and `extraMs` for a page that was held up) and the page rests.
 * Returns the page's clock when it came to rest, or null when it still moves REST_WAIT_MS later.
 */
export declare function untilRest(live: GatePage, t0: number, facts: EndFacts, extraMs?: number): Promise<number | null>;
/**
 * Polls a live page's values every 50 ms until it is at rest, and returns the page's clock (`performance.now()`) when it
 * came to rest, or null when it is still moving after `timeoutMs`. Values named in `ignore` (loops) are not read.
 *
 * It came to rest when no value moved more than LIVE_STILL between two reads 50 ms apart for 150 ms (the clock at the third
 * quiet read is what the rAF count starts from), and the page is at rest only when, over the last REST_WINDOW_MS, each
 * value's total change is within `floors[name]` (LIVE_STILL for a value with no floor): a creep too slow for the first
 * test to see (0.001 in 50 ms is 0.02 a second) is still moving. A value a read lacks is moving.
 */
export declare function waitForRest(live: GatePage, timeoutMs?: number, ignore?: Set<string>, floors?: Record<string, number>): Promise<number | null>;
export {};
