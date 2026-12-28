import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser, type Frame, type GatePage } from "../../src/gate/harness.ts";
import { kindGate, pageInput, restApart, SPAN_MS } from "../../src/gate/kind-gate.ts";
import { waitForRest } from "../../src/gate/live-run.ts";
import { beatPage } from "./beat-pages.ts";
import { breathPage } from "./breath-pages.ts";
import { drawsPage } from "./draw-pages.ts";
import { driftPage } from "./drift-pages.ts";
import { REST_RULES, bob, cards, type Piece, pill, restLines, ruleLines, slowFade, stallsPage, tenRuns, toast, tracksPage, type Track } from "./rest-pages.ts";
import "./sweep-priority.ts";
import { expectFault, failing, linesOf, LOOP_PAGES, readable, STILL_MOVING } from "./gate-shared.ts";

// The kind gate on loops and on the rules that wait for a page to stop: what a loop is left out of, a live loop that
// stops early, leaving the screen and coming back.

afterAll(async () => {
  await closeBrowser();
});

// What is no loop, as a page: each value below moves for ever or steps on for ever, so it is a move that never stops, and
// the rules that read a sequence (span, rest, reduced motion) must see it. Each page is a tap that slides two bars and
// starts the value (fixtures/gate-pages/loops/).
describe.concurrent("a value that is no loop is judged as a move that never stops (fixtures/gate-pages/loops/)", () => {
  const SPAN = /^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/;
  const REST = /^loopStopsAtRest: (the page is still moving 5 s after (its sequence|the input) ends|\d+ rAF callbacks ran in the second after the page came to rest)$/;
  it.each([
    ["sim-buzz-2-frames-after-slide.html", "a 1 px flip-flop every frame after a slide is a buzz", SPAN],
    ["sim-buzz-4-frames-after-slide.html", "a 3 px buzz of 4 frames a cycle after a slide is a buzz", SPAN],
    ["choreo-crests-pinned-troughs-deepen.html", "crests pinned at 0 while the troughs deepen are no steady swing", SPAN],
    ["choreo-pulses-grow-each-beat.html", "pulses that grow 6 px each beat do not keep their range", SPAN],
    ["choreo-px-staircase.html", "a px staircase with no wrap steps on for ever", REST],
  ])("%s: %s", async (file, _, line) => {
    await expectFault(path.join(LOOP_PAGES, file), line);
  });

  it("the buzz pages also fail restsInTime: a sim body that still moves 4 s after the cause is no loop", async () => {
    for (const file of ["sim-buzz-2-frames-after-slide.html", "sim-buzz-4-frames-after-slide.html"]) await expectFault(path.join(LOOP_PAGES, file), /^restsInTime: /);
  });
});

describe.concurrent("a loop is left out of a check only as far as it explains the motion (fixtures/gate-pages/loops/)", () => {
  const BLANK = /^reducedMotion: the still frame under reduced motion is the blank start state; show the end state instead$/;
  const IGNORED = /^reducedMotion: x answers the input without reduced motion, but not with it; input still answers under reduced motion$/;
  const LEAD = /^overshoot: s passes its rest by [\d.]+ at [\d.]+ ms and comes back, before its loop starts; only motion a person caused may overshoot$/;

  // A value that fades in from 0 and then glows is an entrance, though its lead-in is under 2 s: its start state, 0, lies
  // outside the glow's swing, so the loop never comes back to it and the blank start state is judged.
  it("a bar that fades in and then glows, left blank under reduced motion, fails (choreo)", async () => {
    await expectFault(path.join(LOOP_PAGES, "choreo-fade-in-then-glow-blank-reduced.html"), BLANK);
  });

  it("the same bar shown in its end state under reduced motion passes (choreo)", async () => {
    const v = await kindGate(path.join(LOOP_PAGES, "choreo-fade-in-then-glow-shown-reduced.html"));
    expect(v.failures).toEqual([]);
  });

  // A dragged value that also bobs from load is sorted as a loop (the drag ends inside the lead-in), but a loop is left out
  // of "answers the input" only as far as it explains the motion: here the drag moves x, and a page without the drag does not.
  it("a dot that follows the drag and bobs, but ignores the drag under reduced motion, fails (live)", async () => {
    await expectFault(path.join(LOOP_PAGES, "live-drag-with-bob-deaf-reduced.html"), IGNORED);
  });

  it("the same dot that follows the drag under reduced motion too passes (live)", async () => {
    const v = await kindGate(path.join(LOOP_PAGES, "live-drag-with-bob.html"));
    expect(v.failures).toEqual([]);
  });

  // A loop that begins at the release differs from the same page with no input by its own swing, because the no-input page
  // never starts it. That is the loop, not the input, and a loop holds still under reduced motion by rule: it is not asked
  // to answer. A dragged value much larger than a loop's swing still is (the deaf page above).
  it("a breath that begins at the release of a drag, still under reduced motion, passes every rule (live)", async () => {
    const v = await kindGate(path.join(LOOP_PAGES, "live-breath-begins-at-release.html"));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // A loop a tap starts may pass its rest in its lead-in, as a spring does. One that starts on load is the page's own motion:
  // a tap in its lead-in does not make its overshoot the tap's.
  it("a spring that starts on load and overshoots while a tap lands in its lead-in still fails overshoot (choreo)", async () => {
    await expectFault(path.join(LOOP_PAGES, "choreo-load-spring-then-breath-tapped.html"), LEAD);
  });
});

describe.concurrent("a loop a tap starts, on a choreo page (breath-pages.ts)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-breath-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("a breath of 1.5% every pi s, faded in over 0.5 s, passes every rule", async () => {
    const v = await kindGate(breathPage(root, { periodS: Math.PI, amp: 0.015 }));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it.each([
    ["damped", /^loopStopsAtRest: \d+ rAF callbacks ran in the second after the page came to rest$/],
    ["drift", /^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/],
    ["pops", /^envelope: breath at [\d.]+ ms covers \d+% of its whole change in the one frame after [\d.]+ ms; that is a pop$/],
    ["burst-freeze", /^interrupt: x rests at [\d.]+ after the second trigger at [\d.]+ ms, a state the page never rests at without it; a piece is stuck halfway$/],
  ])("%s fails with %s", async (fault, line) => {
    await expectFault(breathPage(root, { periodS: Math.PI, amp: 0.015 }, fault), line);
  });
});

describe.concurrent.each(["live", "scroll"] as const)("a %s page with a value loop pauses off screen (beat-pages.ts)", { timeout: 120_000 }, (kind) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-loop-pause-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const loop = { periodS: Math.PI, amp: 0.015 };
  // The beat page is a fixture for the loop rules: it does not meet the page contract (the audit's MOTION const, reduced
  // motion), so only the loop rules' verdicts are read.

  // The idle rules reach a live or scroll page through its kind's rules (forLoops), as they reach a choreo or sim page.
  it("a breath that pauses off screen fails none of the loop rules", async () => {
    const v = await kindGate(beatPage(root, { kind, beatMs: 383, loop }));
    expect(failing(readable(v)).filter((r) => REST_RULES.includes(r))).toEqual([]);
  });

  it("a breath that keeps running off screen fails pausesOffScreen, and no other loop rule", async () => {
    const v = await kindGate(beatPage(root, { kind, beatMs: 383, loop, fault: "no-pause" }));
    expect(failing(v).filter((r) => REST_RULES.includes(r))).toEqual(["pausesOffScreen"]);
    expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(/^pausesOffScreen: \d+ rAF callbacks ran in the 500 ms after the page went off screen; the loop pauses off screen$/)]));
  });
});

describe.concurrent.each(["live", "scroll"] as const)("a %s page whose strip drifts at one steady speed (drift-pages.ts)", { timeout: 120_000 }, (kind) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-drift-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  // The drift page is a fixture for the loop rules: it does not meet the page contract (the audit's MOTION const, reduced
  // motion), so only the loop rules' verdicts are read.

  // The page drifts the same with no hand on it, whenever it starts, so the input did not start the drift.
  it.each([0.3, 0.6, 1, 2.5])("a drift that starts %d s after load passes the loop rules", async (startS) => {
    expect(await ruleLines(driftPage(root, { kind, speed: 95, startS }), REST_RULES)).toEqual([]);
  });
});

describe.concurrent("wait until the page stops, not a fixed window (rest-pages.ts)", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-rest-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /** The lines of the rest rules (REST_RULES) a gate run of `file` prints. */
  const lines = (file: string) => restLines(file);
  const APART = (value: string, end: string) => new RegExp(`^loopStopsAtRest: the live page comes to rest with ${value}, where its \\?seek frames end at ${end}; the live page stopped before its sequence ended, or ran past it$`);

  describe("restApart: a value rests where its ?seek frames end, within its unit's floor or its input slack, from either side", () => {
    const F = 1000 / 60;
    const frames = (f: (ms: number) => Record<string, number>): Frame[] => Array.from({ length: 121 }, (_, i) => ({ ms: i * F, values: f(i * F) }));
    // A toast that is on screen to 0.5 s and slides out at 1.5 s ends where it started; a fade that ends at 1.
    const seek = frames((ms) => ({ toast: ms < 500 ? 0 : ms < 1500 ? 0 : 80, fade: Math.min(1, ms / 1000) }));
    const units = { toast: "px", fade: "opacity", loop: "scale" };

    it("a live page at the ?seek rest has none apart", () => {
      expect(restApart({ toast: 80, fade: 1 }, seek, new Set(), units)).toBeNull();
      expect(restApart({ toast: 80.3, fade: 1.005 }, seek, new Set(), units)).toBeNull();
    });
    it("a toast that never leaves, or leaves and stops halfway, is apart", () => {
      expect(restApart({ toast: 0, fade: 1 }, seek, new Set(), units)).toEqual({ name: "toast", live: 0, seek: 80 });
      expect(restApart({ toast: 40, fade: 1 }, seek, new Set(), units)).toEqual({ name: "toast", live: 40, seek: 80 });
    });
    it("a fade that stops partway is apart", () => {
      expect(restApart({ toast: 80, fade: 0.6 }, seek, new Set(), units)).toEqual({ name: "fade", live: 0.6, seek: 1 });
    });
    it("a value the ?seek frames report and the live page never reports is apart", () => {
      expect(restApart({ toast: 80 }, seek, new Set(), units)).toEqual({ name: "fade", live: null, seek: 1 });
      expect(restApart({ toast: 80, fade: Number.NaN }, seek, new Set(), units)).toEqual({ name: "fade", live: null, seek: 1 });
    });
    it("a value that goes further than its ?seek frames is apart, as one that stops short: a panel that overruns its slot, a badge that grows to 3", () => {
      expect(restApart({ toast: 80, fade: 1.3 }, seek, new Set(), units)).toEqual({ name: "fade", live: 1.3, seek: 1 });
      expect(restApart({ toast: 107, fade: 1 }, seek, new Set(), units)).toEqual({ name: "toast", live: 107, seek: 80 });
      const burst = frames((ms) => ({ rise: Math.min(545, ms / 2) }));
      expect(restApart({ rise: 545 }, burst, new Set(), { rise: "px" })).toBeNull();
      expect(restApart({ rise: 578 }, burst, new Set(), { rise: "px" })).toEqual({ name: "rise", live: 578, seek: 545 });
      expect(restApart({ rise: 500 }, burst, new Set(), { rise: "px" })).toEqual({ name: "rise", live: 500, seek: 545 });
      const down = frames((ms) => ({ drop: Math.max(-300, -ms / 2) }));
      expect(restApart({ drop: -340 }, down, new Set(), { drop: "px" })).toEqual({ name: "drop", live: -340, seek: -300 });
      expect(restApart({ drop: -250 }, down, new Set(), { drop: "px" })).toEqual({ name: "drop", live: -250, seek: -300 });
      // A panel that slides from -300 px to its slot at 0 and, live, flies on 500 px past it and holds.
      const slot = frames((ms) => ({ panel: 300 * (Math.min(1, ms / 400) - 1) }));
      expect(restApart({ panel: 0 }, slot, new Set(), { panel: "px" })).toBeNull();
      expect(restApart({ panel: 500 }, slot, new Set(), { panel: "px" })).toEqual({ name: "panel", live: 500, seek: 0 });
      // A badge that pops from 0 to 1 and, live, rests at 3.
      const badge = frames((ms) => ({ badge: Math.min(1, ms / 300) }));
      expect(restApart({ badge: 1 }, badge, new Set(), { badge: "scale" })).toBeNull();
      expect(restApart({ badge: 3 }, badge, new Set(), { badge: "scale" })).toEqual({ name: "badge", live: 3, seek: 1 });
    });
    it("the tolerance is the input slack when that is greater than the floor, on either side", () => {
      const slid = frames((ms) => ({ x: Math.min(300, ms / 2) }));
      expect(restApart({ x: 310 }, slid, new Set(), { x: "px" })).toMatchObject({ name: "x", live: 310 });
      expect(restApart({ x: 310 }, slid, new Set(), { x: "px" }, { x: 12 })).toBeNull();
      expect(restApart({ x: 290 }, slid, new Set(), { x: "px" }, { x: 12 })).toBeNull();
      expect(restApart({ x: 320 }, slid, new Set(), { x: "px" }, { x: 12 })).toMatchObject({ name: "x", live: 320 });
    });
    it("a value that turns back (an overshoot, a pop that backs out, a bouncing spring) must land at its ?seek rest, from either side: a stall at a peak is apart", () => {
      const leg = (a: number, b: number, from: number, to: number) => (ms: number) => (ms <= from ? a : ms >= to ? b : a + ((b - a) * (ms - from)) / (to - from));
      // A scale that goes 1 to 1.2 by 600 ms, then back to 1.1 by 1500 ms.
      const scaleSeek = frames((ms) => ({ s: ms < 600 ? leg(1, 1.2, 0, 600)(ms) : leg(1.2, 1.1, 600, 1500)(ms) }));
      expect(restApart({ s: 1.1 }, scaleSeek, new Set(), { s: "scale" })).toBeNull();
      expect(restApart({ s: 1.2 }, scaleSeek, new Set(), { s: "scale" })).toEqual({ name: "s", live: 1.2, seek: 1.1 });
      expect(restApart({ s: 1.15 }, scaleSeek, new Set(), { s: "scale" })).toMatchObject({ name: "s", live: 1.15 });
      expect(restApart({ s: 1.05 }, scaleSeek, new Set(), { s: "scale" })).toMatchObject({ name: "s", live: 1.05 });
      // A distance that goes 0 to 400 px, then back to 300 px.
      const px = frames((ms) => ({ x: ms < 600 ? leg(0, 400, 0, 600)(ms) : leg(400, 300, 600, 1500)(ms) }));
      expect(restApart({ x: 300 }, px, new Set(), { x: "px" })).toBeNull();
      expect(restApart({ x: 400 }, px, new Set(), { x: "px" })).toEqual({ name: "x", live: 400, seek: 300 });
      expect(restApart({ x: 350 }, px, new Set(), { x: "px" })).toMatchObject({ name: "x", live: 350 });
      expect(restApart({ x: 250 }, px, new Set(), { x: "px" })).toMatchObject({ name: "x", live: 250 });
      // A pop entrance that backs out: 0 to 1.1 to 1.
      const pop = frames((ms) => ({ p: ms < 400 ? leg(0, 1.1, 0, 400)(ms) : leg(1.1, 1, 400, 900)(ms) }));
      expect(restApart({ p: 1 }, pop, new Set(), { p: "scale" })).toBeNull();
      expect(restApart({ p: 1.1 }, pop, new Set(), { p: "scale" })).toEqual({ name: "p", live: 1.1, seek: 1 });
      // A value that dips, then rises to rest.
      const dip = frames((ms) => ({ d: ms < 400 ? leg(100, 60, 0, 400)(ms) : leg(60, 90, 400, 900)(ms) }));
      expect(restApart({ d: 90 }, dip, new Set(), { d: "px" })).toBeNull();
      expect(restApart({ d: 96 }, dip, new Set(), { d: "px" })).toMatchObject({ name: "d", live: 96 });
      expect(restApart({ d: 70 }, dip, new Set(), { d: "px" })).toMatchObject({ name: "d", live: 70 });
    });
    it.each([0.4, 0.5, 0.6, 0.7, 0.75])("a spring pop that bounces (damping ratio %s) and stalls at its first peak is apart", (zeta) => {
      const w = 12, wd = w * Math.sqrt(1 - zeta * zeta);
      const spring = frames((ms) => { const t = ms / 1000; return { p: 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * t)) }; });
      const peak = Math.max(...spring.map((f) => f.values.p!));
      const end = spring[spring.length - 1]!.values.p!;
      expect(restApart({ p: end }, spring, new Set(), { p: "scale" })).toBeNull();
      expect(restApart({ p: peak }, spring, new Set(), { p: "scale" })).toMatchObject({ name: "p", live: peak });
    });
    it("a value that ends where it started must land there, from either side", () => {
      const there = frames((ms) => ({ toast: ms < 500 ? (80 * ms) / 500 : ms < 1000 ? 80 * (1 - (ms - 500) / 500) : 0 }));
      expect(restApart({ toast: 0.2 }, there, new Set(), { toast: "px" })).toBeNull();
      expect(restApart({ toast: 40 }, there, new Set(), { toast: "px" })).toMatchObject({ name: "toast", live: 40 });
      expect(restApart({ toast: -40 }, there, new Set(), { toast: "px" })).toMatchObject({ name: "toast", live: -40 });
    });
    it("a loop may be anywhere", () => {
      const withLoop = frames((ms) => ({ toast: 80, fade: 1, loop: 1 + 0.05 * Math.sin(ms / 100) }));
      expect(restApart({ toast: 80, fade: 1, loop: 1.04 }, withLoop, new Set(["loop"]), units)).toBeNull();
      expect(restApart({ toast: 80, fade: 1, loop: 1.04 }, withLoop, new Set(), units)).toMatchObject({ name: "loop" });
    });
  });

  describe("waitForRest: the total change over the last second is within the floor, on every value that is no loop", () => {
    /** A page whose state is `values(n)` on its n-th read. */
    const fake = (values: (n: number) => Record<string, number>) => {
      let n = 0;
      return { state: async () => ({ values: values(n++), events: {}, units: {} }), page: { evaluate: async () => performance.now() } } as unknown as GatePage;
    };
    it("a page that holds still is at rest after a second", async () => {
      const t = performance.now();
      expect(await waitForRest(fake(() => ({ a: 1 })), 3000, new Set(), { a: 0.01 })).not.toBeNull();
      expect(performance.now() - t).toBeGreaterThanOrEqual(1000);
    });
    it("a creep of 0.001 in 50 ms (no more than a read may move) is not rest: it is 0.02 a second, over a 0.002 floor", async () => {
      expect(await waitForRest(fake((n) => ({ k: 1 + 0.001 * n })), 2500, new Set(), { k: 0.002 })).toBeNull();
    });
    it("the same creep is rest when it is the loop's, and a drift inside the floor is rest", async () => {
      expect(await waitForRest(fake((n) => ({ k: 1 + 0.001 * n })), 3000, new Set(["k"]), {})).not.toBeNull();
      expect(await waitForRest(fake((n) => ({ k: 1 + 0.00002 * n })), 3000, new Set(), { k: 0.002 })).not.toBeNull();
    });
    it("a value that appears late is moving until it has held a second", async () => {
      expect(await waitForRest(fake((n) => (n < 12 ? {} : { b: 1 })), 1500, new Set(), { b: 0.01 })).toBeNull();
    });
  });

  describe("how far the rules read a live or scroll page: until its sequence stops, not 3 s", () => {
    it("a toast that holds 4 s is read to its end and a second past it", async () => {
      const { spanMs } = await pageInput(tracksPage(root, "live", "toast-4s", { tracks: toast(4), gaps: "tick" }));
      // The release is at about 0.85 s, the toast leaves 0.55 + 4 s on and takes 0.3 s.
      expect(spanMs).toBeGreaterThan(5500);
      expect(spanMs).toBeLessThan(8000);
    });
    it("a page that is over in a second keeps the 3 s floor", async () => {
      const { spanMs } = await pageInput(tracksPage(root, "scroll", "short-pill", { tracks: pill(0.1), gaps: "tick" }));
      expect(spanMs).toBeGreaterThanOrEqual(SPAN_MS);
      expect(spanMs).toBeLessThan(SPAN_MS + 2000);
    });
    it("a sequence still moving 15 s past the input fails span, as on a choreo page", async () => {
      const file = stallsPage(root, "live", "creep-forever", { pieces: cards(), creep: { n: "k", unit: "scale", rate: 0.006, accel: 0.0007, at: 1.2, base: 1 } });
      expect(await linesOf(file, "span")).toEqual([expect.stringMatching(/^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/)]);
    });
  });

  describe("planted faults: the live page stops before its sequence does", () => {
    it.each(["live", "choreo", "sim"] as const)("a %s page that stops in the middle of a fade fails loopStopsAtRest", async (kind) => {
      expect(await lines(stallsPage(root, kind, "stall-mid-fade", { pieces: slowFade(), stop: "first" }))).toEqual([expect.stringMatching(APART("o at [\\d.]+", "1"))]);
    });
    // A scroll page's smoothing keeps its clock running for about 1.2 s past the last wheel tick, so its beat is longer.
    it.each([["live", 1.5], ["scroll", 2.5]] as const)("a %s page that stops in a %d s beat, so the second element never arrives, fails loopStopsAtRest", async (kind, beatS) => {
      expect(await lines(stallsPage(root, kind, "stall-long-beat", { pieces: cards(beatS), stop: "flight" }))).toEqual([expect.stringMatching(APART("b at 0", "200"))]);
    });
    it.each(["live", "choreo"] as const)("a %s page whose toast never leaves, though it ends where it started, fails loopStopsAtRest", async (kind) => {
      expect(await lines(tracksPage(root, kind, "toast-stall", { tracks: toast(2.5), gaps: "stall" }))).toEqual([expect.stringMatching(APART("toast at 0", "80"))]);
    });
    it("a scroll page whose pill never leaves fails loopStopsAtRest", async () => {
      expect(await lines(tracksPage(root, "scroll", "pill-stall", { tracks: pill(4), gaps: "stall" }))).toEqual([expect.stringMatching(APART("pill at 0", "60"))]);
    });
    it.each(["live", "choreo"] as const)("a %s page that stops between two legs of a slide fails loopStopsAtRest", async (kind) => {
      const legs: Track[] = [["a", "px", [[0, 0.4, 0, 200, "out"], [1.4, 0.4, 200, 400, "out"]]]];
      expect(await lines(tracksPage(root, kind, "stall-between-legs", { tracks: legs, gaps: "stall" }))).toEqual([expect.stringMatching(APART("a at 200", "400"))]);
    });
    it.each(["live", "choreo"] as const)("a %s page whose late value never mounts fails loopStopsAtRest", async (kind) => {
      const tracks: Track[] = [["a", "px", [[0, 0.4, 0, 200, "out"]]], ["b", "opacity", [[1.4, 0.4, 0, 1, "inout"]]]];
      expect(await lines(tracksPage(root, kind, "mount-stall", { tracks, mount: { b: 1.4 }, gaps: "stall" }))).toEqual([expect.stringMatching(APART("b never reported", "1"))]);
    });
    // The compare goes both ways: a live run that lands past its ?seek frames' end is as far from it as one that stops short.
    it.each(["live", "choreo", "sim"] as const)("a %s page whose live slide goes 30 percent further than its ?seek frames fails loopStopsAtRest", async (kind) => {
      const slide: Piece[] = [{ n: "a", unit: "px", from: 0, to: 200, at: 0, dur: 0.4 }];
      expect(await lines(stallsPage(root, kind, "live-goes-further", { pieces: slide, liveFurther: 0.3 }))).toEqual([expect.stringMatching(APART("a at 260", "200"))]);
    });
    it.each(["live", "choreo", "sim"] as const)("a %s page whose live values stop 20%% short of its ?seek frames fails loopStopsAtRest", async (kind) => {
      const v = await lines(stallsPage(root, kind, "live-draws-short", { pieces: cards(), liveFurther: -0.2 }));
      expect(v).toEqual([expect.stringMatching(APART("a at 160", "200"))]);
    });
    it.each(["live", "choreo"] as const)("a %s panel that slides to its slot and, live, flies 500 px past it and holds fails loopStopsAtRest", async (kind) => {
      const panel: Piece[] = [{ n: "panel", unit: "px", from: -300, to: 0, at: 0, dur: 0.4 }];
      expect(await lines(stallsPage(root, kind, "panel-overruns-slot", { pieces: panel, liveFurther: 5 / 3 }))).toEqual([expect.stringMatching(APART("panel at 500", "0"))]);
    });
    it.each(["live", "choreo"] as const)("a %s badge that scales to 3 and holds where ?seek ends at 1 fails loopStopsAtRest", async (kind) => {
      const badge: Piece[] = [{ n: "badge", unit: "scale", from: 0, to: 1, at: 0, dur: 0.3 }];
      expect(await lines(stallsPage(root, kind, "badge-scales-to-3", { pieces: badge, liveFurther: 2 }))).toEqual([expect.stringMatching(APART("badge at 3", "1"))]);
    });
    // The seed contract: a random burst is judged by the same draws live as under ?seek. A live run that draws from another
    // seed lands elsewhere, and a page that draws from Math.random live lands elsewhere on every run (the known limit).
    it.each(["live", "choreo", "scroll"] as const)("a %s scatter whose live run draws from another seed than ?seek fails loopStopsAtRest", async (kind) => {
      const file = drawsPage(root, "scatter-other-seed", { kind, scene: "scatter", seed: 3, stream: "other-seed", liveSeed: 8 });
      expect(await ruleLines(file, ["loopStopsAtRest"])).toEqual([expect.stringMatching(APART("c\\d at [\\d.]+", "[\\d.]+"))]);
    });
    it("a scatter that draws unseeded random values live fails loopStopsAtRest: the known limit of the seed contract", async () => {
      const file = drawsPage(root, "scatter-unseeded", { kind: "live", scene: "scatter", seed: 3, stream: "unseeded" });
      expect(await ruleLines(file, ["loopStopsAtRest"])).toEqual([expect.stringMatching(APART("c\\d at [\\d.]+", "[\\d.]+"))]);
    });
    const late: Track[] = [["a", "px", [[0, 0.4, 0, 200, "out"]]], ["b", "opacity", [[1.4, 0.4, 0, 1, "inout"]]]];
    it.each([
      ["live", "toast-timer", { tracks: toast(2.5), gaps: "timer" }],
      ["choreo", "mount-timer", { tracks: late, mount: { b: 1.4 }, gaps: "timer" }],
    ] as const)("and the same %s %s page, whose clock wakes in the gap, passes", async (kind, name, motion) => {
      expect(await lines(tracksPage(root, kind, name, motion))).toEqual([]);
    });
  });

  describe("planted faults: leaving and coming back", () => {
    it.each(["live", "choreo"] as const)("a %s page whose return restarts only the loop, with the sequence frozen, fails resumes", async (kind) => {
      const v = await lines(stallsPage(root, kind, "resume-loop-only", { pieces: cards(), loops: [bob(kind === "live" ? "cause" : "load")], resume: "loop-only" }));
      expect(v).toEqual([expect.stringMatching(/^resumes: after the page leaves mid-sequence and comes back, \w+ rests at [\d.]+, where the page rests without leaving \([\d.]+\); the sequence goes on after the page resumes$/)]);
    });
    it.each(["live", "choreo"] as const)("a %s page whose return runs 6 frames and goes no further fails resumes", async (kind) => {
      const v = await lines(stallsPage(root, kind, "resume-6-frames", { pieces: cards(), loops: [bob(kind === "live" ? "cause" : "load")], resume: "once", resumeFrames: 6 }));
      expect(v).toEqual([expect.stringMatching(/^resumes: after the page leaves mid-sequence and comes back, \w+ rests at [\d.]+, where the page rests without leaving \([\d.]+\); the sequence goes on after the page resumes$/)]);
    });
    // The page rests when nothing hides it, so loopStopsAtRest has no line for it: only the return starts the run.
    it.each(["live", "choreo"] as const)("a %s page whose return starts a run that never stops fails resumes, and only resumes", async (kind) => {
      const v = await lines(stallsPage(root, kind, "return-runs-away", { pieces: cards(), loops: [bob(kind === "live" ? "cause" : "load")], onReturn: { n: "w", unit: "px", rate: 95 } }));
      expect(v).toEqual([expect.stringMatching(/^resumes: after the page leaves mid-sequence and comes back, it is still moving 5 s after its sequence ends, where the page comes to rest without leaving; /)]);
    });
    it("a live page with a creep that never rests and a return that starts a run is loopStopsAtRest's to report, not resumes' too", async () => {
      const creep = { n: "k", unit: "scale", rate: 0.006, accel: 0.0007, at: 1.2, base: 1 } as const;
      const v = await lines(stallsPage(root, "live", "creeps-and-runs-away", { pieces: cards(), loops: [bob("cause")], creep, onReturn: { n: "w", unit: "px", rate: 95 } }));
      expect(v.filter((l) => !l.startsWith("span:"))).toEqual([expect.stringMatching(STILL_MOVING)]);
    });
    it.each(["live", "choreo"] as const)("a %s page whose sequence is over and whose return runs 6 frames, leaving the loop dead, fails resumes", async (kind) => {
      const quick: Piece[] = [{ n: "a", unit: "px", from: 0, to: 200, at: 0, dur: 0.2 }];
      // The live page's drag settles back fast, so nothing but the loop is moving by the time the page leaves.
      const v = await lines(stallsPage(root, kind, "resume-6-frames-loop-dead", { pieces: quick, loops: [bob(kind === "live" ? "cause" : "load")], resume: "once", resumeFrames: 6, omega: 60 }));
      expect(v).toEqual([expect.stringMatching(/^resumes: g has stopped moving 300 ms after the page came back on screen; the loop runs on after it resumes$/)]);
    });
    it.each([
      ["choreo", "late", bob("cause", 2)],
      ["live", "late", bob("cause", 1)],
      // The page's clock has long run by the time this loop starts: the gate waits for the loop's own value to move.
      ["choreo", "very late", bob("cause", 5)],
      ["live", "very late", bob("cause", 5)],
    ] as const)("a %s page whose %s loop ignores the page being hidden fails pausesOffScreen", async (kind, _, late) => {
      const v = await lines(stallsPage(root, kind, "late-loop-ignores-hidden", { pieces: cards(), loops: [late], lateLoopIgnoresHidden: true }));
      expect(v).toEqual([expect.stringMatching(/^pausesOffScreen: \d+ rAF callbacks ran in the 500 ms after the page went off screen; the loop pauses off screen$/)]);
    });
    it.each([
      ["live", "late-loop-pauses", bob("cause", 1)],
      ["choreo", "load-loop-resumes", bob("load")],
      ["live", "very-late-loop-pauses", bob("cause", 5)],
      ["choreo", "very-late-loop-pauses", bob("cause", 5)],
    ] as const)("and the honest %s %s page passes", async (kind, name, loop) => {
      expect(await lines(stallsPage(root, kind, name, { pieces: cards(), loops: [loop] }))).toEqual([]);
    });
    // A loop that holds still and moves for two frames a period (a smear between two holds) can move between two reads 50 ms
    // apart: after the page comes back, the gate reads every frame it draws, not a sample.
    it("an idle loop that moves for two frames between holds of 1.2 s passes resumes in 10 of 10 runs", async () => {
      const src = path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds/object2-review");
      const dir = path.join(root, "smear-two-frames");
      cpSync(path.join(src, "a05-smear-between-holds"), dir, { recursive: true });
      cpSync(path.join(src, "../mk.js"), path.join(root, "mk.js"));
      const file = path.join(dir, "index.html");
      const html = readFileSync(file, "utf8").replaceAll("a05-smear-between-holds", "smear-two-frames").replace("../../mk.js", "../mk.js");
      writeFileSync(file, html);
      expect(await tenRuns(file, "resumes")).toEqual(Array.from({ length: 10 }, () => []));
    }, 300000);
  });

  describe("planted faults: a creep beside a loop", () => {
    // A value that moves at one steady speed is a drift, and a drift is a loop (series.ts steadyStep): it may run on if it pauses off
    // screen. A creep that speeds up by a hair a second moves 0.02 a second or less (under what two reads 50 ms apart can tell),
    // is no drift, and has to come to rest like any value.
    it.each([
      ["a scale that creeps up from 1", { n: "k", unit: "scale", rate: 0.006, accel: 0.0007, at: 1.2, base: 1 }],
      ["an opacity that creeps up from 0.3", { n: "k", unit: "opacity", rate: 0.006, accel: 0.0007, at: 1.2, base: 0.3 }],
    ] as const)("%s beside a loop fails loopStopsAtRest", async (_what, creep) => {
      // The seek frames never rest either, so the gate waits out the whole 15 s read before it looks. An opacity creeps
      // under its 0.01 floor for the first seconds: the live page then reads as at rest, and ends far from the seek frames' end.
      const v = await ruleLines(stallsPage(root, "live", "creep-beside-loop", { pieces: cards(), loops: [bob("cause", 1)], creep }), ["loopStopsAtRest"]);
      expect(v).toEqual([expect.stringMatching(/^loopStopsAtRest: (the page is still moving 5 s after (its sequence|the input) ends|the live page comes to rest with k at [\d.]+, where its \?seek frames end at [\d.]+; the live page stopped before its sequence ended, or ran past it)$/)]);
    }, 120000);
  });
});
