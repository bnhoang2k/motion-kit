import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { pageInput } from "../../src/gate/kind-gate.ts";
import { beat, bob, cards, pill, REST_RULES, type RestKind, ruleLines, type Stalls, stallsPage, toast, type Tracks, tracksPage } from "./rest-pages.ts";
import "./sweep-priority.ts";

/**
 * How long the gate waits for a page to stop. Its sequence may run past 3 s, with gaps in it, and what a return on screen
 * starts must come to rest as the page does without leaving: a run of 20 to 400 px/s and a swing of 2 to 30 px over 0.4 to
 * 3 s that never stop fail resumes, and nothing else; the same ones that end within 2.4 s pass. The designed pauses and the
 * loops are in live-rest-sweep.test.ts.
 */

afterAll(async () => {
  await closeBrowser();
});

/**
 * The rules that wait until the page stops (rest-pages.ts): the gate reads a live or scroll page until its sequence
 * is over, not for a fixed 3 s, and takes the page off screen only when the sequence is at rest and its loop runs. Honest
 * pages must pass loopStopsAtRest, pausesOffScreen and resumes whatever the sequence is:
 * - a toast that holds 1.2 to 4 s, a pill that holds 1 to 3 s, a blank beat of 1.5 s, two beats one after the other;
 * - the page's clock running through the gaps of its timeline, or asleep in them and woken by a timer;
 * - a loop that pauses while the sequence goes on, whichever way it pauses (the loop's clock alone, or the whole page's).
 * A page that stops in a gap, whether its sequence goes on after the gap or ends where it began, fails (kind-gate-rest.test.ts).
 */
const GAPS = ["tick", "timer"] as const;
const clock = (gaps: (typeof GAPS)[number]) => (gaps === "tick" ? "running" : "woken by a timer");
// Holds either side of what the 3 s span used to cut: a toast that is off screen again by 2.9 s, and ones that are not.
const sequences: [string, RestKind, Tracks][] = [
  ...[1.2, 2.0].flatMap((hold) => GAPS.map((gaps): [string, RestKind, Tracks] => [`a live toast that holds ${hold} s, the clock ${clock(gaps)}`, "live", { tracks: toast(hold), gaps }])),
  ...[1.5, 4].flatMap((hold) => GAPS.map((gaps): [string, RestKind, Tracks] => [`a live toast that holds ${hold} s, the clock ${clock(gaps)}`, "live", { tracks: toast(hold), gaps }])),
  ...[1, 3].flatMap((hold) => GAPS.map((gaps): [string, RestKind, Tracks] => [`a scroll pill that holds ${hold} s, the clock ${clock(gaps)}`, "scroll", { tracks: pill(hold), gaps }])),
  ["a live blank beat of 1.5 s", "live", { tracks: beat(1.5), gaps: "timer" }],
  ["a live blank beat of 2.45 s, the second element at 3.3 s", "live", { tracks: beat(2.45), gaps: "timer" }],
];
const stalled: [string, RestKind, Stalls][] = [
  ["a live page: a card out, a 1.5 s beat, the next card in", "live", { pieces: cards(1.5) }],
  ["a live page: a card out, a 1.55 s beat, the next card in", "live", { pieces: cards(1.55) }],
  ["a live page of two beats, a fade at 1.15 s and a slide at 2.45 s", "live", { pieces: [{ n: "a", unit: "opacity", from: 0, to: 1, at: 1.15, dur: 0.3 }, { n: "b", unit: "px", from: 0, to: 200, at: 2.45, dur: 0.4 }] }],
  ["a scroll page: a card out, a 2.5 s beat, the next card in", "scroll", { pieces: cards(2.5) }],
];

// Not concurrent: each page here is read at the real clock for the rules that wait for it to stop, and one of them (a toast that
// holds 4 s, its clock woken by a timer) failed in a whole run with the sweeps beside it, when its timer came late.
describe("a sequence that runs past 3 s passes the rules that wait for the page to stop", { timeout: 120_000, concurrent: false }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-rest-sweep-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each(sequences)("%s", async (_what, kind, motion) => {
    expect(await ruleLines(tracksPage(root, kind, "sequence", motion), REST_RULES)).toEqual([]);
  }, 120000);

  it.each(stalled)("%s", async (_what, kind, motion) => {
    expect(await ruleLines(stallsPage(root, kind, "sequence", motion), REST_RULES)).toEqual([]);
  }, 120000);

  it("the span a page is read for takes in the whole sequence (a toast that holds 4 s, a second element at 3.3 s)", async () => {
    expect((await pageInput(tracksPage(root, "live", "toast-4s", { tracks: toast(4), gaps: "timer" }))).spanMs).toBeGreaterThan(5500);
    expect((await pageInput(tracksPage(root, "live", "late-beat", { tracks: beat(2.45), gaps: "timer" }))).spanMs).toBeGreaterThan(4500);
  });
});

// A page may greet a return (a nudge, a shimmer), but what the return starts has an end. It is a value the page rests with when
// nothing hides it, so the run loopStopsAtRest judges never shows it, and resumes is the one rule that can.
const RETURNS: NonNullable<Stalls["onReturn"]>[] = [
  { n: "w", unit: "px", rate: 20 },
  { n: "w", unit: "px", rate: 95 },
  { n: "w", unit: "px", rate: 400 },
  { n: "w", unit: "px", amp: 2, period: 0.4 },
  { n: "w", unit: "px", amp: 12, period: 1.2 },
  { n: "w", unit: "deg", amp: 30, period: 3 },
];
const GREETS: NonNullable<Stalls["onReturn"]>[] = [
  { n: "w", unit: "px", rate: 20, forS: 0.3 },
  { n: "w", unit: "px", amp: 2, period: 0.4, forS: 0.8 },
  { n: "w", unit: "px", amp: 12, period: 1.2, forS: 2.4 },
];
describe.concurrent.each(["live", "scroll", "choreo"] as const)("a %s page whose return on screen starts another motion", { timeout: 120_000 }, (kind) => {
  const root = mkdtempSync(path.join(os.tmpdir(), `motion-kit-rest-return-${kind}-`));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const greeting = (onReturn: Stalls["onReturn"]) => stallsPage(root, kind, JSON.stringify(onReturn).replace(/\W+/g, "-"), { pieces: cards(), loops: [bob("load")], onReturn: onReturn! });

  it.each(RETURNS.map((r) => [JSON.stringify(r), r] as const))("%s, for ever, fails resumes alone", async (_, onReturn) => {
    expect(await ruleLines(greeting(onReturn), REST_RULES)).toEqual([expect.stringMatching(/^resumes: after the page leaves mid-sequence and comes back, it is still moving 5 s after its sequence ends, where the page comes to rest without leaving; /)]);
  }, 120000);
  it.each(GREETS.map((r) => [JSON.stringify(r), r] as const))("%s passes", async (_, onReturn) => {
    expect(await ruleLines(greeting(onReturn), REST_RULES)).toEqual([]);
  }, 120000);
});
