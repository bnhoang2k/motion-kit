import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { beatPage } from "./beat-pages.ts";
import { drawsPage } from "./draw-pages.ts";
import { breath, REST_RULES, ruleLines, type Tracks, tracksPage, tenRuns } from "./rest-pages.ts";
import "./sweep-priority.ts";
import { KINDS, NO_PAUSE, RAF } from "./gate-shared.ts";

/**
 * The style sweep for the loop-stops-at-rest rule on a live or scroll page with a designed pause (a fade-out, a blank beat, then the next element
 * arriving): the gate waits for the `?seek` frames' last move before it looks for rest, so a beat of 150 to 1500 ms is no rest.
 * Honest pages must pass at every beat; a loop that runs 1 s past the end, or never stops, fails with the rAF line at every
 * beat; a loop that stops at the start of the beat, so the second element never arrives live, fails at every beat.
 * A designed value loop on a live or scroll page (periods of 1, 2.5 and 4 s, a swing of 1% and of 10%) must pause off screen:
 * one that does passes the loop rules, and one that does not fails pausesOffScreen at every one of those points. The loop
 * runs from load, or the input starts it (a breath that begins at the release, on a page that idles its rAF until then): the
 * gate plays the input before it looks, so both are running when the off-screen and resume rules check.
 * The gate reads a page until its sequence is over: return-sweep.test.ts has the sequences that run past 3 s, and what a
 * return on screen starts.
 */

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-live-rest-sweep-"));

afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

const BEATS = [150, 250, 383, 500, 800, 1000, 1500];
const STALLED = /^loopStopsAtRest: the live page comes to rest with n at 0, where its \?seek frames end at 1; the live page stopped before its sequence ended, or ran past it$/;

// The beat page is a live page (a drag) or a scroll page (a wheel down and back up); the rule reads both the same way.
describe.concurrent.each(KINDS)("loopStopsAtRest: a %s page with a designed pause", { timeout: 120_000 }, (kind) => {
  it.each(BEATS)("a %i ms blank beat between the fade and the next element passes", async (beatMs) => {
    expect(await ruleLines(beatPage(dir, { kind, beatMs }), ["loopStopsAtRest"])).toEqual([]);
  });
  it.each(BEATS)("a %i ms beat and a loop that runs 1 s past the end fails with the rAF line", async (beatMs) => {
    expect(await ruleLines(beatPage(dir, { kind, beatMs, fault: "loop-past", pastMs: 1000 }), ["loopStopsAtRest"])).toEqual([expect.stringMatching(RAF)]);
  });
  it.each(BEATS)("a %i ms beat and a loop that never stops fails with the rAF line", async (beatMs) => {
    expect(await ruleLines(beatPage(dir, { kind, beatMs, fault: "loop-forever" }), ["loopStopsAtRest"])).toEqual([expect.stringMatching(RAF)]);
  });
  it.each(BEATS)("a %i ms beat and a loop that stops at the start of the beat fails: the second element never arrives", async (beatMs) => {
    expect(await ruleLines(beatPage(dir, { kind, beatMs, fault: "stalls" }), ["loopStopsAtRest"])).toEqual([expect.stringMatching(STALLED)]);
  });
});

// A designed value loop (a breath from load) keeps the page's clock running, so the rAF count does not decide: the loop
// must pause off screen, which the live and scroll gates ask of it through the idle rules (forLoops), as choreo and sim do.
const LOOPS = [
  { periodS: 1, amp: 0.01 },
  { periodS: 1, amp: 0.1 },
  { periodS: 2.5, amp: 0.01 },
  { periodS: 2.5, amp: 0.1 },
  { periodS: 4, amp: 0.01 },
  { periodS: 4, amp: 0.1 },
];

// The loop runs from load, or the input starts it (a breath that begins at the release, on a page that idles its rAF until
// then): the gate plays the input before the off-screen and resume rules look, so both are running when it does.
describe.concurrent.each(KINDS)("a %s page with a value loop that pauses off screen", { timeout: 120_000 }, (kind) => {
  describe.each(["load", "input"] as const)("a loop that starts at %s", (from) => {
    it.each(LOOPS)("a loop of $periodS s and a swing of $amp passes the loop rules, behind a 383 ms beat", async (loop) => {
      expect(await ruleLines(beatPage(dir, { kind, beatMs: 383, loop: { ...loop, from } }), REST_RULES)).toEqual([]);
    });
    it.each(LOOPS)("a loop of $periodS s and a swing of $amp that never pauses off screen fails pausesOffScreen", async (loop) => {
      expect(await ruleLines(beatPage(dir, { kind, beatMs: 383, loop: { ...loop, from }, fault: "no-pause" }), REST_RULES)).toEqual([expect.stringMatching(NO_PAUSE)]);
    });
  });
});

// A loop pauses while the sequence goes on (the loop's clock alone), or with the whole page's clock: either way the page is
// taken off screen only when the sequence is at rest, so the loop is the only thing that could still be running.
const LOOP_OMEGAS: [string, Tracks][] = [
  ["a spring that settles in 0.4 s (omega 18, zeta 0.8)", { omega: 18, zeta: 0.8 }],
  ["a slow, bouncy spring (omega 12, zeta 0.6) that settles about a second after the release", { omega: 12, zeta: 0.6 }],
];
describe.concurrent.each(["all", "loop"] as const)("a live page whose %s clock pauses off screen, with a breathing loop from load", { timeout: 120_000 }, (pause) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-rest-loop-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  it.each(LOOP_OMEGAS)(`passes with %s`, async (_what, spring) => {
    expect(await ruleLines(tracksPage(root, "live", "loop-from-load", { loop: breath("load"), pause, ...spring }), REST_RULES)).toEqual([]);
  }, 120000);
});

describe.concurrent("a scroll page whose loop's clock alone pauses off screen passes the rules that wait for the page to stop", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-rest-scroll-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  it("with a breathing loop from load, the smoothed scroll still settling when the page could be hidden", async () => {
    expect(await ruleLines(tracksPage(root, "scroll", "loop-only", { loop: breath("load"), pause: "loop" }), REST_RULES)).toEqual([]);
  }, 120000);
});

// A page that pauses by an IntersectionObserver alone is told it left 40 to 75 ms after the body moved (PAUSE_GRACE_MS), so
// frames in that stretch are not counted. 10 runs of 10 must pass.
describe.concurrent("a live page that pauses by an IntersectionObserver alone", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-rest-io-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  it("passes pausesOffScreen in 10 of 10 runs", async () => {
    const file = tracksPage(root, "live", "io-only", { loop: breath("cause", { startS: 0 }), watch: "io" });
    expect(await tenRuns(file, "pausesOffScreen")).toEqual(Array.from({ length: 10 }, () => []));
  }, 300000);
});

/**
 * The seed contract for the rest compare: a page draws its random values from a seeded stream, the same in live play as under
 * `?seek` (reseeded where the sequence starts), so a live run lands where its `?seek` frames end. Honest random pages (a scatter
 * of chips to random distances, a spring that settles at a random tilt, bubbles that fade in after random gaps, a badge that
 * pops after a random delay), written that way, pass loopStopsAtRest at three seeds, whatever the draws are.
 */
const SEEDS = [1, 7, 23];
describe.concurrent("the seed contract: a live or scroll page that draws seeded random values passes loopStopsAtRest", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-seeded-live-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const cases = (["live", "scroll"] as const).flatMap((kind) =>
    (kind === "live" ? (["scatter", "tilt", "gaps", "pop"] as const) : (["scatter", "pop"] as const)).flatMap((scene) => SEEDS.map((seed) => [kind, scene, seed] as const)),
  );
  it.each(cases)("a %s %s page at seed %i", async (kind, scene, seed) => {
    expect(await ruleLines(drawsPage(root, `${scene}-seed-${seed}`, { kind, scene, seed }), ["loopStopsAtRest"])).toEqual([]);
  });
});
