import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { flingPage, scrollKickPage } from "./creep-pages.ts";
import { driftPage, type Drift } from "./drift-pages.ts";
import { REST_RULES, ruleLines } from "./rest-pages.ts";
import "./sweep-priority.ts";
import { KINDS, linesOf, NO_PAUSE, RAF, STILL_MOVING } from "./gate-shared.ts";

/**
 * The style sweep for motion at one steady speed on live and scroll pages. A value that moves so while nobody touches it (a
 * marquee, a strip that drifts) is a loop too: drifts
 * of 20, 95 and 400 px/s that a 1:1 drag (or a scroll) holds and a release eases back to must pass the loop rules and pause
 * off screen; the planted faults (a drift that does not pause, a second value that wobbles forever beside it, a drift that
 * slows with a 3 s time constant, one whose speed wobbles by 20%, one that stops after the input while its clock runs on)
 * fail at every one of those speeds.
 */

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-live-drift-sweep-"));

afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

// A steady drift is a loop on every kind (steadyStep): the gate sorts it by its last 500 ms, so a drag that holds it and a
// release that eases it back do not hide it, at any speed.
const DRIFT_SPEEDS = [20, 95, 400];
const DRIFT_FAULTS: [NonNullable<Drift["fault"]>, RegExp][] = [
  ["no-pause", NO_PAUSE],
  ["wobbler", STILL_MOVING],
  ["slows", STILL_MOVING],
  ["wobble-speed", STILL_MOVING],
  ["stops", RAF],
];

// The slowing is judged on the last 500 ms, so a drift that slows with a 4, 6 or 10 s time constant (beside the 3 s one
// above) fails at every speed too: it is no steady speed whatever the length of the read.
const SLOW_TAUS = [4, 6, 10];

describe.concurrent.each(KINDS)("a %s page whose strip drifts at one steady speed", { timeout: 120_000 }, (kind) => {
  describe.each(SLOW_TAUS)("a drift that slows with a %i s time constant", (tauS) => {
    it.each(DRIFT_SPEEDS)("at %i px/s fails loopStopsAtRest, and no other loop rule", async (speed) => {
      expect(await ruleLines(driftPage(dir, { kind, speed, tauS, fault: "slows" }), REST_RULES)).toEqual([expect.stringMatching(STILL_MOVING)]);
    });
  });
  it.each(DRIFT_SPEEDS)("a drift of %i px/s that a drag holds and a release eases back to passes the loop rules", async (speed) => {
    expect(await ruleLines(driftPage(dir, { kind, speed }), REST_RULES)).toEqual([]);
  });
  describe.each(DRIFT_FAULTS)("a %s drift", (fault, line) => {
    it.each(DRIFT_SPEEDS)("at %i px/s fails with its line, and no other loop rule", async (speed) => {
      expect(await ruleLines(driftPage(dir, { kind, speed, fault }), REST_RULES)).toEqual([expect.stringMatching(line)]);
    });
  });
});

// The read's length sorts loops with the input's first sample as its cause, as every rule does: a drift that eases in
// over more than the 2 s lead-in and eases back slowly after a release is still a loop there, so the read does not run
// to its 15 s cap.
describe.concurrent.each(KINDS)("a %s page whose drift eases in over 2.4 s and back over 2.2 s after a release", { timeout: 120_000 }, (kind) => {
  it.each(DRIFT_SPEEDS)("at %i px/s gets no span line", async (speed) => {
    expect(await linesOf(driftPage(dir, { kind, speed, introS: 2.4, easeS: 2.2 }), "span")).toEqual([]);
  });
});

/**
 * The loop sort on live and scroll pages: a value at one steady speed is a loop only when it moves the same with no input. A fling that decays to a floor speed and a value a scroll tick kicks that decays to one start
 * from rest, so they are no loop and the page never comes to rest (loopStopsAtRest); the same pages that stop below a small
 * speed rest. A drift that was already moving before the hand (drift-pages.ts) stays a loop, as the tests above show.
 */
describe.concurrent("a live page's fling, and a scroll page's kick, that creep for ever", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-creep-sweep-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const RULES = ["loopStopsAtRest"];

  const flings = [4, 8].flatMap((decayPerS) => [15, 30, 95, 300].map((minPxS) => [decayPerS, minPxS] as const));
  it.each(flings)("a fling that decays at %i a second to a floor of %i px/s fails loopStopsAtRest", async (decayPerS, minPxS) => {
    expect(await ruleLines(flingPage(root, `fling-${decayPerS}-${minPxS}`, { decayPerS, minPxS }), RULES)).toEqual([expect.stringMatching(STILL_MOVING)]);
  });
  it.each([4, 8])("a fling that decays at %i a second and stops below 2 px/s passes loopStopsAtRest", async (decayPerS) => {
    expect(await linesOf(flingPage(root, `fling-stops-${decayPerS}`, { decayPerS, stopPxS: 2 }), ...RULES)).toEqual([]);
  });

  const kicks = [3, 6].flatMap((decayPerS) => [15, 60, 200].map((minPxS) => [decayPerS, minPxS] as const));
  it.each(kicks)("a scroll kick that decays at %i a second to a floor of %i px/s fails loopStopsAtRest", async (decayPerS, minPxS) => {
    expect(await ruleLines(scrollKickPage(root, `kick-${decayPerS}-${minPxS}`, { decayPerS, minPxS }), RULES)).toEqual([expect.stringMatching(STILL_MOVING)]);
  });
  it.each([3, 6])("a scroll kick that decays at %i a second and stops below 1 px/s passes loopStopsAtRest and span", async (decayPerS) => {
    expect(await linesOf(scrollKickPage(root, `kick-stops-${decayPerS}`, { decayPerS, stopPxS: 1 }), ...RULES, "span")).toEqual([]);
  });
});
