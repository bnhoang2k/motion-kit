import { openPage, sleep, type GatePage, type InputSamples, type OpenOptions } from "./harness.ts";
import { driveInput, inputSpan } from "./synthetic-input.ts";

/**
 * The live runs of the gate's rules, and the only place that waits for a page on its own clock. A rule plays the page
 * (playLive), waits for the end of its sequence and its rest (untilRest), then reads what it judges. A rule never sleeps a
 * fixed time in the hope that the page is done.
 */

/** A live page is at rest when no value moves more than this between two reads 50 ms apart. */
export const LIVE_STILL = 1e-3;
/** How long untilRest waits for rest once the sequence has played. */
const REST_WAIT_MS = 5000;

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
export async function playLive(page: GatePage, input: InputSamples | null, options: OpenOptions = {}): Promise<{ live: GatePage; t0: number }> {
  const live = await openPage(page.file, { ...page.options, ...options, seek: false });
  const t0 = performance.now();
  try {
    if (input) await driveInput(live, input);
  } catch (e) {
    await live.close();
    throw e;
  }
  return { live, t0: playedFrom(t0, input) };
}

/**
 * When the input that has just played started, on the wall clock: `t0`, or later when it played slowly (a busy machine). So
 * a wait that counts from it gives the page its whole time after the last sample.
 */
export function playedFrom(t0: number, input: InputSamples | null | undefined): number {
  return input && input.samples.length > 0 ? Math.max(t0, performance.now() - inputSpan(input).end) : t0;
}

/**
 * Waits until the sequence has played (`facts.sequenceMs`, and `extraMs` for a page that was held up) and the page rests.
 * Returns the page's clock when it came to rest, or null when it still moves REST_WAIT_MS later.
 */
export async function untilRest(live: GatePage, t0: number, facts: EndFacts, extraMs = 0): Promise<number | null> {
  await sleep(Math.max(0, t0 + facts.sequenceMs + extraMs - performance.now()));
  return waitForRest(live, REST_WAIT_MS, facts.loops, facts.floors);
}

/** The page is at rest when each value but its loops changes by no more than its floor over this long. */
const REST_WINDOW_MS = 1000;

/**
 * Polls a live page's values every 50 ms until it is at rest, and returns the page's clock (`performance.now()`) when it
 * came to rest, or null when it is still moving after `timeoutMs`. Values named in `ignore` (loops) are not read.
 *
 * It came to rest when no value moved more than LIVE_STILL between two reads 50 ms apart for 150 ms (the clock at the third
 * quiet read is what the rAF count starts from), and the page is at rest only when, over the last REST_WINDOW_MS, each
 * value's total change is within `floors[name]` (LIVE_STILL for a value with no floor): a creep too slow for the first
 * test to see (0.001 in 50 ms is 0.02 a second) is still moving. A value a read lacks is moving.
 */
export async function waitForRest(live: GatePage, timeoutMs = 5000, ignore: Set<string> = new Set(), floors: Record<string, number> = {}): Promise<number | null> {
  const end = performance.now() + timeoutMs;
  let prev: Record<string, number> | null = null;
  let quiet = 0;
  let restAt: number | null = null;
  const reads: { at: number; values: Record<string, number> }[] = [];
  while (performance.now() < end) {
    const at = performance.now();
    const values = Object.fromEntries(Object.entries((await live.state()).values).filter(([k]) => !ignore.has(k)));
    const moved = prev === null || Object.keys({ ...values, ...prev }).some((k) => !(Math.abs((values[k] ?? Number.NaN) - (prev![k] ?? Number.NaN)) <= LIVE_STILL));
    quiet = moved ? 0 : quiet + 1;
    if (moved) restAt = null;
    else if (quiet >= 3 && restAt === null) restAt = await live.page.evaluate(() => performance.now());
    prev = values;
    reads.push({ at, values });
    while (reads.length > 1 && reads[1]!.at <= at - REST_WINDOW_MS) reads.shift();
    if (restAt !== null && at - reads[0]!.at >= REST_WINDOW_MS - 1e-6 && settledOver(reads, floors)) return restAt;
    await sleep(50);
  }
  return null;
}

/** Whether every value in `reads` stays within its floor (LIVE_STILL with none) from its lowest read to its highest. */
function settledOver(reads: { values: Record<string, number> }[], floors: Record<string, number>): boolean {
  const names = new Set(reads.flatMap((r) => Object.keys(r.values)));
  return [...names].every((n) => {
    const vs = reads.map((r) => r.values[n] ?? Number.NaN);
    return Math.max(...vs) - Math.min(...vs) <= (floors[n] ?? LIVE_STILL);
  });
}
