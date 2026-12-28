import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import { kf, keyframePage, phases, type Keyframes } from "./keyframe-pages.ts";
import { writeJumpPage } from "./jump-pages.ts";
import { loadLoopPage, type LoadLoop } from "./creep-pages.ts";
import { tapLoopPage, type TapLoop as TapLoopSpec } from "./loop-tap-pages.ts";
import { writeLoopPage } from "./loop-pages.ts";
import { FAULTY, HONEST, NOT_NUMBERS, OTHER_FAULTS, STEP_BY_NATURE, STEP_FAULTS, sweepPage, writeSteppedBar, type Drawing } from "./stepped-pages.ts";
import "./sweep-priority.ts";
import { expectFault, failing, linesOf, page, PAGES, readable } from "./gate-shared.ts";

// The kind gate's reading of motion between frames and over time: sudden jumps, steep eases, the idle rules on a value
// that never settles, and the loop sort on pages (test/loops.test.ts holds the sort itself).

afterAll(async () => {
  await closeBrowser();
});

describe.concurrent("the kind gate reads motion between frames on every page (suddenJumps)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-jumps-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const lineOf = (name: string) => new RegExp(`^suddenJumps: ${name} moves -?[\\d.]+ in the frame after [\\d.]+ ms, and -?[\\d.]+ in its first half; no cut marks it$`);
  const SHAKE = [0, -10, 10, -10, 10, 0];
  const FIFTHS = [0, 0.2, 0.4, 0.6, 0.8, 1];

  // A shake of 10 px either way (a swing of 20 px) with one frame of it replaced by a snap of 37% to 50% of the swing:
  // the snap from an extreme to home, so the frame through it is under half the swing and the envelope reads no pop.
  // Four bars start 70 ms apart, so the snap lands at four phases of a frame; each bar's line names it.
  describe("a snap of 37% to 50% of a shake's swing, at four phases of a frame, fails suddenJumps and nothing else", () => {
    const faults: [string, Keyframes][] = [
      ["an end snap from an extreme (50%)", kf(400, [0, 0.2, 0.4, 0.6, 0.8, 1, 1], [0, -10, 10, -10, 10, 10, 0], "easeInOut")],
      ["an end snap from a lesser extreme (37%)", kf(400, [0, 0.2, 0.4, 0.6, 0.8, 1, 1], [0, -10, 10, -10, 7.4, 7.4, 0], "easeInOut")],
      ["a restart from an extreme (50%)", kf(600, [0, 0.15, 0.3, 0.3, 0.5, 0.7, 1], [0, -10, 10, 0, -10, 10, 0], "easeInOut")],
      ["a flicker home for one frame (50%)", kf(600, [0, 0.25, 0.5, 0.5, 0.5278, 0.5278, 0.75, 1], [0, -10, 10, 0, 0, 10, -10, 0], "easeInOut")],
      ["a teleport across home (50%)", kf(400, [0, 0.25, 0.5, 0.5, 0.75, 1], [0, -10, -5, 5, 10, 0], "easeInOut")],
    ];
    it.each(faults)("%s", async (name, model) => {
      const v = await kindGate(keyframePage(root, name.replace(/\W+/g, "-"), phases(model)));
      expect(failing(v)).toEqual(["suddenJumps"]);
      expect(v.failures).toEqual([0, 1, 2, 3].map((k) => expect.stringMatching(lineOf(`p${k}`))));
    });
  });

  // A flick: 40 px out and back on 20 ms legs, so each leg is one to two frames, a snap that comes home. A move that comes
  // home has no pop share while it swings, but a chain whose every leg is two frames or less is a flick, and the envelope
  // judges its frames against its whole change. suddenJumps looks for changes over in less than a frame, so it leaves
  // legs of 20 ms to the envelope (a known limit in kinds/rules.md).
  describe("a flick of 40 px on 20 ms legs, with or without a hold between them, fails the pop test at every phase", () => {
    const POP_LINE = /^envelope: p[0-3] at [\d.]+ ms covers \d+% of its whole change in the one frame after [\d.]+ ms; that is a pop$/;
    const flicks: [string, Keyframes, string[]][] = [
      ["linear legs with an 80 ms hold between them", kf(120, [0, 1 / 6, 5 / 6, 1], [0, 40, 40, 0], "linear"), ["envelope"]],
      ["easeOut out and easeIn back with an 80 ms hold", kf(120, [0, 1 / 6, 5 / 6, 1], [0, 40, 40, 0], ["easeOut", "linear", "easeIn"]), ["envelope"]],
      ["easeIn out and easeOut back with an 80 ms hold", kf(120, [0, 1 / 6, 5 / 6, 1], [0, 40, 40, 0], ["easeIn", "linear", "easeOut"]), ["envelope"]],
      ["easeOut out and easeIn back with no hold", kf(40, [0, 0.5, 1], [0, 40, 0], ["easeOut", "easeIn"]), ["envelope"]],
      ["easeInOut legs with an 80 ms hold between them", kf(120, [0, 1 / 6, 5 / 6, 1], [0, 40, 40, 0], "easeInOut"), ["envelope"]],
      ["easeInOut legs with no hold between them", kf(40, [0, 0.5, 1], [0, 40, 0], "easeInOut"), ["envelope"]],
    ];
    it.each(flicks)("%s", async (name, model, rules) => {
      const v = await kindGate(keyframePage(root, name.replace(/\W+/g, "-"), phases(model)));
      expect(failing(v)).toEqual(rules);
      expect(v.failures.filter((f) => f.startsWith("envelope:")).length).toBeGreaterThanOrEqual(1);
      for (const f of v.failures.filter((f) => f.startsWith("envelope:"))) expect(f).toMatch(POP_LINE);
    });

    // The same flick as a loop on an idle page: the idle rules have no pulse attack to bound it either.
    it("the same flick as an idle loop fails the pop test", async () => {
      const body = "const ease = (u) => u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u); function values(ms) { const c = ms % 600; return { y: c < 20 ? 40 * ease(c / 20) : c < 100 ? 40 : c < 120 ? 40 * (1 - ease((c - 100) / 20)) : 0 }; }";
      expect(await linesOf(writeJumpPage(root, "flick-loop", { body, units: { y: "px" } }), "envelope")).not.toEqual([]);
    });
  });

  // The honest shake with the same four phases passes: the leg through the crossing is part of a swing that goes both ways.
  it("the same shake, with no snap, passes every rule", async () => {
    const v = await kindGate(keyframePage(root, "shake-honest", phases(kf(400, FIFTHS, SHAKE, "easeInOut"))));
    expect(v.failures).toEqual([]);
  });

  // A snap in a long move hides under the 5% share of its range; it stands out from the steps beside it.
  it("a jump of 3% of a long move's range fails, in a value the page reports in px", async () => {
    const body = "function values(ms) { return { x: -1600 + tween(ms, 300, 600, 1600, outCubic) + (ms >= 1800.4 ? 60 : 0) }; }";
    await expectFault(writeJumpPage(root, "layout-pop", { body, units: { x: "px" } }), lineOf("x"));
  });

  // A NaN frame is for `values`: suddenJumps leaves the value out, so the cause is reported once.
  it("a NaN frame is reported by values alone", async () => {
    const v = await kindGate(page("idle-value-nan"));
    expect(failing(v)).toEqual(["values"]);
  });

  // A loop's seam: a sawtooth that restarts every cycle snaps from its crest to its start, in one frame. This page is not
  // sorted as a designed loop, so it also fails the rules a value that never rests fails; the jump is what it plants.
  describe("a loop that snaps", () => {
    const SLIDE = "function valuesAfter(d) { if (d === null) return { y: 0 }; const M = MOTION; if (d < M.upS) { const p = d / M.upS; return { y: M.slidePx * (1 - (1 - p) ** 3) }; } ";
    it("a bob that slides in and then restarts every cycle (a sawtooth) fails suddenJumps", async () => {
      const valuesAfter = `${SLIDE}const u = ((d - M.upS) / M.periodS) % 1; return { y: M.slidePx - M.bobPx * u }; }`;
      await expectFault(tapLoopPage(root, "sawtooth-bob", { restart: false, motion: { upS: 0.5, slidePx: 200, bobPx: 8, periodS: 1.2, reducedAtS: 0.5 }, units: { y: "px" }, valuesAfter }), lineOf("y"));
    });

    it("the same bob on a sine, which comes back smoothly, passes", async () => {
      const valuesAfter = `${SLIDE}return { y: M.slidePx - M.bobPx * (1 - Math.cos(2 * Math.PI * (d - M.upS) / M.periodS)) / 2 }; }`;
      const v = await kindGate(tapLoopPage(root, "sine-bob", { restart: false, motion: { upS: 0.5, slidePx: 200, bobPx: 8, periodS: 1.2, reducedAtS: 0.5 }, units: { y: "px" }, valuesAfter }));
      expect(v.failures).toEqual([]);
    });

    it("a breath whose scale restarts after its lead-in every cycle fails suddenJumps", async () => {
      const valuesAfter = "function valuesAfter(d) { if (d === null) return { s: 1 }; const M = MOTION; if (d < M.upS) { const p = d / M.upS; return { s: 1 + (M.peak - 1) * (1 - (1 - p) ** 3) }; } const u = ((d - M.upS) / M.periodS) % 1; return { s: M.peak + M.amp * u }; }";
      await expectFault(tapLoopPage(root, "sawtooth-breath", { restart: false, motion: { upS: 0.4, peak: 1.2, amp: 0.05, periodS: 1.5, reducedAtS: 0.4 }, units: { s: "scale" }, valuesAfter }), lineOf("s"));
    });

    // A second tap that restarts a loop's lead-in or phase snaps it in one frame. The interrupt rule plays that tap.
    const BOB = { restart: true, motion: { reducedAtS: 0 }, units: { v: "px" }, valuesAfter: "function valuesAfter(d) { return d === null ? { v: 0 } : { v: -20 * Math.sin(2 * Math.PI * d / 1) }; }" };
    const BREATH = { restart: true, motion: { upS: 0.4, peak: 1.2, amp: 0.03, periodS: 2.4, reducedAtS: 0.4 }, units: { s: "scale" }, valuesAfter: "function valuesAfter(d) { if (d === null) return { s: 1 }; const M = MOTION; if (d < M.upS) { const p = d / M.upS; return { s: 1 + (M.peak - 1) * (1 - (1 - p) ** 3) }; } return { s: M.peak + M.amp * Math.sin(2 * Math.PI * (d - M.upS) / M.periodS) }; }" };
    it.each([["a bob that restarts its phase", BOB, "v"], ["a breath that restarts its lead-in", BREATH, "s"]] as const)("%s on a second tap fails interrupt", async (name, spec, value) => {
      const v = await kindGate(tapLoopPage(root, name.replace(/\W+/g, "-"), spec));
      expect(failing(v)).toEqual(["interrupt"]);
      expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`^interrupt: ${value} jumps [\\d.]+ in one frame after the second trigger at [\\d.]+ ms; its largest frame step without it is [\\d.]+$`))]));
    });

    it.each([["a bob that keeps its phase", { ...BOB, restart: false }], ["a breath that keeps its lead-in", { ...BREATH, restart: false }]] as const)("%s on a second tap passes", async (name, spec) => {
      const v = await kindGate(tapLoopPage(root, name.replace(/\W+/g, "-"), spec));
      expect(v.failures).toEqual([]);
    });
  });
});

// A plain CSS ease with a cube-root cusp at its middle, cubic-bezier(1,0,0,1), stands out from the sub-steps beside it
// by 4 to 5: more than a square-root cusp's 2.6 to 2.9, so no fixed cap on that ratio passes it. It is no jump, since its
// largest sub-step shrinks as the sub-steps get finer. The same page with a snap on the ease still fails.
describe.concurrent("the kind gate: a steep ease is no jump (suddenJumps)", () => {
  const dir = path.join(PAGES, "choreo-steep-ease");
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-steep-ease-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("a choreo page with a cubic-bezier(1,0,0,1) move beside a gentle one passes every rule", async () => {
    const v = await kindGate(path.join(dir, "index.html"));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // 15 px added to the 300 px move at 100 ms (before its middle, in a frame that moves 4 px) and at 330 ms (after it).
  it.each([100, 330])("the same page with a 15 px snap at %s ms fails suddenJumps", async (at) => {
    cpSync(dir, path.join(root, `snap-${at}`), { recursive: true });
    const file = path.join(root, `snap-${at}`, "index.html");
    writeFileSync(file, readFileSync(file, "utf8").replace("f:tw(0,300,400,bez(1,0,0,1))", `f:((e) => (d) => e(d) + (d * 1000 >= ${at}.3 ? 15 : 0))(tw(0,300,400,bez(1,0,0,1)))`));
    expect(await linesOf(file, "suddenJumps")).toEqual([expect.stringMatching(/^suddenJumps: x moves -?[\d.]+ in the frame after [\d.]+ ms, and -?[\d.]+ in its first half; no cut marks it$/)]);
  });

  /** A copy of the page with its cubic-bezier(1,0,0,1) move replaced by `move`. */
  const variant = (name: string, move: string) => {
    cpSync(dir, path.join(root, name), { recursive: true });
    const file = path.join(root, name, "index.html");
    writeFileSync(file, readFileSync(file, "utf8").replace("f:tw(0,300,400,bez(1,0,0,1))", move));
    return file;
  };

  // A steep ease whose speed is bounded: its straight middle is far narrower than a frame, and the frame steps beside it
  // fall away as the steps of one bell do.
  it.each([0.96, 0.98, 0.99, 0.995])("the same page on cubic-bezier(x1,0,1-x1,1) at x1 = %s passes every rule", async (x1) => {
    const v = await kindGate(variant(`bounded-${x1}`, `f:tw(0,300,400,bez(${x1},0,${+(1 - x1).toFixed(3)},1))`));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // A recoil: 40 px out in 10 ms, back over 400 ms. The frame before it holds still, so it is no ease's middle.
  it.each(["E.linear", "bez(0.9,0,0.1,1)"])("the same page with a recoil out on %s in 10 ms fails suddenJumps", async (ease) => {
    expect(await linesOf(variant(`recoil-${ease.replace(/\W+/g, "-")}`, `f:((e) => (d) => { const t = d * 1000; return t <= 0 ? 0 : t < 10 ? 40 * e(t / 10) : 40 * (1 - bez(0,0,0.2,1)(Math.min(1, (t - 10) / 400))); })(${ease})`), "suddenJumps")).toEqual([expect.stringMatching(/^suddenJumps: x moves /)]);
  });

  // An 80 px tween of 2 ms on the top of cubic-bezier(0.98,0,0.02,1): the steps beside it fall away, but its change holds
  // its size as the window narrows past the tween.
  it("the same page with an 80 px tween of 2 ms on the top of cubic-bezier(0.98,0,0.02,1) fails suddenJumps", async () => {
    expect(await linesOf(variant("tween-on-top", "f:((e) => (d) => e(d) + 80 * clamp01((d * 1000 - 210) / 2))(tw(0,300,400,bez(0.98,0,0.02,1)))"), "suddenJumps")).toEqual([expect.stringMatching(/^suddenJumps: x moves /)]);
  });

  // The jump sweep's moved rows on a real page (test/jump-sweep.test.ts reads them at 64 start phases). A steep ease on a
  // range of a few unit floors moves its flanks under the unit floor, and they still fall away as a bell's do.
  it.each([4, 8])("the same page on cubic-bezier(0.98,0,0.02,1) over %s px passes every rule", async (by) => {
    const v = await kindGate(variant(`small-${by}`, `f:tw(0,${by},400,bez(0.98,0,0.02,1))`));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // An ease-out that leaves its hold at a vertical tangent late in a frame, and an ease-in that reaches its hold early in
  // one: the cusp is read across the frame's edge.
  it.each([["bez(0,1,0,1)", 15.8], ["bez(1,0,1,0)", 0.8]])("the same page on %s started %s ms in passes every rule", async (curve, delay) => {
    const v = await kindGate(variant(`edge-${curve.replace(/\W+/g, "-")}`, `f:tw(0,300,400,${curve},${delay})`));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // A one-way flick of 40 px in 5 ms inside the gentle move, on an ease whose middle is a true cusp or nearly one: the
  // frame steps beside it move as much as the steps beyond them, so it is no ease's middle.
  it.each(["E.circInOut", "bez(1,0,0,1)", "bez(0.98,0,0.02,1)"])("the same page with a one-way flick on %s in 5 ms inside a move fails suddenJumps", async (ease) => {
    expect(await linesOf(variant(`in-move-${ease.replace(/\W+/g, "-")}`, `f:((m, k) => (d) => m(d) + k(d))(tw(0,300,400,bez(0.25,0.1,0.25,1)), tw(0,40,5,${ease},200))`), "suddenJumps")).toEqual([expect.stringMatching(/^suddenJumps: x moves /)]);
  });

  // A recoil out on a true cusp: the frame before it holds still.
  it("the same page with a recoil out on circInOut in 10 ms fails suddenJumps", async () => {
    expect(await linesOf(variant("recoil-circ", "f:((e) => (d) => { const t = d * 1000; return t <= 0 ? 0 : t < 10 ? 40 * e(t / 10) : 40 * (1 - bez(0,0,0.2,1)(Math.min(1, (t - 10) / 400))); })(E.circInOut)"), "suddenJumps")).toEqual([expect.stringMatching(/^suddenJumps: x moves /)]);
  });
});

// The same two guards on pages: a loop that drifts a little each period, and a creep that nothing was moving at before the
// input, fail the rules a value that never rests fails (span on a choreo page). live-drift-sweep.test.ts holds the live and scroll pages.
describe.concurrent("loop sort on pages: a drifting loop and a creep the input starts are no loop", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-creep-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const NEVER_ENDS = /^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/;
  const LOOP = { restart: false, motion: { reducedAtS: 0 } };
  const slug = (s: string) => s.replace(/\W+/g, "-");

  describe("a tap starts a loop that moves on each period (choreo)", () => {
    const COS = "(1 - Math.cos(2 * Math.PI * d / MOTION.periodS)) / 2";
    const faults: [string, TapLoopSpec][] = [
      ["a bob that sinks 0.5 px a cycle, 0.5 s a cycle", { ...LOOP, motion: { ...LOOP.motion, periodS: 0.5, ampPx: 12, sinkPx: 0.5 }, units: { y: "px" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.ampPx * ${COS} + MOTION.sinkPx * d / MOTION.periodS }; }` }],
      ["a bob that sinks 0.45 px a cycle, 0.8 s a cycle", { ...LOOP, motion: { ...LOOP.motion, periodS: 0.8, ampPx: 12, sinkPx: 0.45 }, units: { y: "px" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.ampPx * ${COS} + MOTION.sinkPx * d / MOTION.periodS }; }` }],
      ["a pulse that grows by 1% of its swing a beat", { ...LOOP, motion: { ...LOOP.motion, periodS: 0.6, amp: 0.04, grow: 0.01 }, units: { s: "scale" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { s: 1 }; return { s: 1 + MOTION.amp * (1 + MOTION.grow * d / MOTION.periodS) * ${COS} }; }` }],
      ["an opacity loop that fades 0.002 a cycle", { ...LOOP, motion: { ...LOOP.motion, periodS: 0.8 }, units: { o: "opacity" }, valuesAfter: "function valuesAfter(d) { if (d === null) return { o: 1 }; return { o: 0.7 + 0.3 * Math.cos(2 * Math.PI * d / MOTION.periodS) - 0.002 * d / MOTION.periodS }; }" }],
      ["a loop that holds its crest while its trough sinks 0.4 px a hop", { ...LOOP, motion: { ...LOOP.motion, periodS: 1.2, ampPx: 20, sinkPx: 0.4 }, units: { y: "px" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.ampPx * ${COS} * (1 + MOTION.sinkPx / MOTION.ampPx * d / MOTION.periodS) }; }` }],
    ];
    it.each(faults)("%s fails span", async (name, spec) => {
      await expectFault(tapLoopPage(root, slug(name), spec), NEVER_ENDS);
    });

    // The same loops that hold their level, with float jitter of 1e-5 and a period off the frame grid, pass every rule.
    const honest: [string, TapLoopSpec][] = [
      ["a bob with a sub-frame period and jitter of 1e-5 px", { ...LOOP, motion: { ...LOOP.motion, periodS: 0.7103, ampPx: 12 }, units: { y: "px" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.ampPx * ${COS} + 1e-5 * Math.sin(d * 977.3) }; }` }],
      ["a breath with a sub-frame period and jitter of 1e-5", { ...LOOP, motion: { ...LOOP.motion, periodS: 1.9371, amp: 0.03 }, units: { s: "scale" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { s: 1 }; return { s: 1 + MOTION.amp * ${COS} + 1e-5 * Math.sin(d * 977.3) }; }` }],
    ];
    it.each(honest)("%s passes", async (name, spec) => {
      const v = await kindGate(tapLoopPage(root, slug(name), spec));
      expect(v.failures).toEqual([]);
    });
  });

  describe("an unclamped creep after a breath (choreo)", () => {
    // The breath runs from load. A tap starts a linear tween with no clamp that creeps on; the breath does not move at the creep's speed.
    const creep = (px: number) => ({ ...LOOP, motion: { ...LOOP.motion, breathS: 1.2, breathPx: 6, creepPxS: px }, units: { y: "px" }, valuesAfter: "const breath = (t) => -MOTION.breathPx * (1 - Math.cos(2 * Math.PI * t / MOTION.breathS)) / 2;\nfunction valuesAfter(d) { if (d === null) return { y: breath(S.t) }; return { y: breath(S.vtap) + MOTION.creepPxS * d }; }" });
    // The breath goes down for its first 0.6 s, so at the gate's tap, 250 ms in, a creep of a negative speed goes the way the breath goes.
    it.each([12, 25, 95, -12, -25, -95])("a tween that creeps on at %i px/s fails span", async (px) => {
      await expectFault(tapLoopPage(root, `breath-then-creep-${px}`, creep(px)), NEVER_ENDS);
    });
  });

  describe("a creep that starts on load, after a breath (a choreo page with no tap)", () => {
    const after = (breathS: number, px: number): LoadLoop => ({
      motion: { breathS: 1.2, breathPx: 6, creepFromS: breathS, creepPxS: px },
      units: { y: "px" },
      valuesAfter: "function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.breathPx * (1 - Math.cos(2 * Math.PI * Math.min(d, MOTION.creepFromS) / MOTION.breathS)) / 2 + MOTION.creepPxS * Math.max(0, d - MOTION.creepFromS) }; }",
    });
    it.each([[3, 25], [4.5, 95]])("a breath for %d s that turns into a creep of %i px/s fails the rules that wait for rest", async (breathS, px) => {
      await expectFault(loadLoopPage(root, `load-breath-then-creep-${breathS}`, after(breathS, px)), /^(span|loopStopsAtRest): /);
    });
  });

  describe("a breath that turns into a creep from load, on a page that also answers a tap (choreo)", () => {
    // The creep starts on load; a tap only slides two bars in. The creep moves the same with the tap or without it, so a read with no input sees it too.
    const withTap = (breathS: number, px: number): LoadLoop => ({ ...after(breathS, px), tapSeq: true });
    const after = (breathS: number, px: number): LoadLoop => ({
      motion: { breathS: 1.2, breathPx: 6, creepFromS: breathS, creepPxS: px },
      units: { y: "px" },
      valuesAfter: "function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.breathPx * (1 - Math.cos(2 * Math.PI * Math.min(d, MOTION.creepFromS) / MOTION.breathS)) / 2 + MOTION.creepPxS * Math.max(0, d - MOTION.creepFromS) }; }",
    });
    it.each([[3, 12], [3, 25], [4.5, 95]])("a breath for %d s that turns into a creep of %i px/s fails the rules that wait for rest", async (breathS, px) => {
      await expectFault(loadLoopPage(root, `load-breath-creep-tap-${breathS}-${px}`, withTap(breathS, px)), /^(span|loopStopsAtRest): /);
    });
    it("a marquee that eases in over 1 s from load, beside a tap sequence, passes the loop rules", async () => {
      const marquee: LoadLoop = {
        motion: { easeS: 1, creepPxS: 40 },
        units: { y: "px" },
        valuesAfter: "function valuesAfter(d) { if (d === null) return { y: 0 }; const e = MOTION.easeS, t = Math.min(d, e) / e; return { y: MOTION.creepPxS * (d < e ? e * (t ** 3 - t ** 4 / 2) : d - e / 2) }; }",
        tapSeq: true,
      };
      const v = readable(await kindGate(loadLoopPage(root, "load-marquee-tap", marquee)));
      expect(failing(v)).not.toContain("span");
      expect(failing(v)).not.toContain("loopStopsAtRest");
    });
  });
});

// An idle value that never comes to rest (wind on a treetop) has no rest to pass, so overshoot leaves its turns alone. A
// spring at load that runs into the same kind of drift still fails: its swing in the first 2 s goes far past where the
// drift goes after (loop-pages.ts; the style sweep is in loop-sweep.test.ts).
describe.concurrent("overshoot: an idle value that never settles (loop-pages.ts)", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-endless-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("wind on a treetop and a leaf passes every rule", async () => {
    const v = await kindGate(writeLoopPage(root, { shape: "windSway", periodS: 1, leadS: 0 }));
    expect(v.failures).toEqual([]);
  });

  it("a spring at load that runs into a float fails overshoot, at its swing past 60 px", async () => {
    await expectFault(writeLoopPage(root, { shape: "springIntoFloat", periodS: 1, leadS: 0 }), /^overshoot: x passes its rest by [\d.]+ at [\d.]+ ms and comes back; only motion a person caused may overshoot$/);
  });
});

describe.concurrent("envelope: an ease at load into a drift that never settles (loop-pages.ts)", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-endless-env-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("an ease at load into a slow drift passes every rule: its turns are no slow pulses", async () => {
    const v = await kindGate(writeLoopPage(root, { shape: "easeIntoDrift", periodS: 1, leadS: 0 }));
    expect(v.failures).toEqual([]);
  });

  it("a slow pulse after a short hold in that drift fails envelope, at its start", async () => {
    await expectFault(writeLoopPage(root, { shape: "easeIntoDriftPulse", periodS: 1, leadS: 0 }), /^envelope: x at 51[5-6]\d(\.\d+)? ms is a pulse that peaks (39\d|40\d) ms after it starts; a pulse's attack is 40 to 120 ms$/);
  });

  it("an entrance that pauses with a creep too slow to see, then snaps, fails envelope as a pop", async () => {
    await expectFault(writeLoopPage(root, { shape: "stutterIntoDrift", periodS: 1, leadS: 0 }), /^envelope: x at 6[45]\d(\.\d+)? ms covers \d+% of its whole change in the one frame after [\d.]+ ms; that is a pop$/);
  });
});

// More of "the kind gate" (kind-gate.test.ts), which would be the longest file by far with these pages in it.
describe.concurrent("the kind gate", { timeout: 120_000 }, () => {
  describe("stepped pages (stepped-pages.ts)", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-stepped-"));
    afterAll(() => rmSync(root, { recursive: true, force: true }));
    const POP = /^envelope: y at [\d.]+ ms (jumps [\d.]+ of its object's length in (1 drawing|[23] drawings), [\d.]+ times the drawings around it; that is a pop|jumps [\d.]+ object lengths (between two rests|and back in one drawing); that is a teleport)$/;

    it.each(Object.keys(HONEST))("%s passes every rule", async (slug) => {
      const v = await kindGate(writeSteppedBar(root, slug, HONEST[slug]!));
      expect(v.failures).toEqual([]);
      expect(v.status).toBe("passed");
    });

    // A fault page that lists a cut where it draws only its 40 px dot passes drawn's cut check: the dot's change lies
    // inside the dot's own boxes. Its pop is what fails.
    it.each(Object.keys(FAULTY))("%s fails only its stepped pop", async (slug) => {
      const v = await kindGate(writeSteppedBar(root, slug, FAULTY[slug]!));
      expect(v.status).toBe("failed");
      if (slug === "frozen") {
        expect(v.failures).toEqual([expect.stringMatching(/^zeroFrames: no value changes in the \d+ frames read, so there is no motion to judge$/), "stepped: y never changes"]);
        return;
      }
      expect(failing(v)).toEqual(["envelope"]);
      expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(POP)]));
      expect(v.failures).toHaveLength(1);
    });

    // The spike, the teleport between two rests and the teleport out and back, each named by its own message.
    it("a spike and each kind of teleport print their own line", async () => {
      const spike = await kindGate(writeSteppedBar(root, "twos24-pop", FAULTY["twos24-pop"]!));
      expect(spike.failures).toEqual([expect.stringMatching(/^envelope: y at [\d.]+ ms jumps 0.6 of its object's length in 1 drawing, 12 times the drawings around it; that is a pop$/)]);
      // Twos into a 1 s rest, a 120 px jump to a 500 ms rest, and twos on: 3 lengths between two rests.
      const F = 1000 / 60;
      const holds = { drawings: [[0, 0], [5 * F, -4], [10 * F, -8], [70 * F, -128], [100 * F, -132], [105 * F, -136], [110 * F, -140]] as Drawing[] };
      const between = await kindGate(writeSteppedBar(root, "between-holds", holds));
      expect(between.failures).toEqual(expect.arrayContaining(["envelope: y at 1166.667 ms jumps 3 object lengths between two rests; that is a teleport"]));
      const back = await kindGate(writeSteppedBar(root, "spike", FAULTY.spike!));
      expect(back.failures).toEqual([expect.stringMatching(/^envelope: y at [\d.]+ ms jumps [\d.]+ object lengths and back in one drawing; that is a teleport$/)]);
    });

    // The rule's newer shapes, each failing only envelope with its own line: a run of two big steps among creeps, a
    // jump from rest to rest through a 1-frame in-between, and a short excursion off a slow path.
    it("a spike run, a teleport through a brief in-between and a short excursion print their own lines", async () => {
      const F = 1000 / 60;
      // A rest, then twos creeping 2 px a drawing, two 120 px steps in a row, and the creep on: 6 lengths in 2 drawings.
      const creep = [-2, -4, -6, -126, -246, -248, -250, -252];
      const run = await kindGate(writeSteppedBar(root, "spike-run", { drawings: [[0, 0], ...creep.map((y, k): Drawing => [(30 + 5 * k) * F, y])] }));
      expect(failing(run)).toEqual(["envelope"]);
      expect(run.failures).toEqual(["envelope: y at 750 ms jumps 6 of its object's length in 2 drawings, 60 times the drawings around it; that is a pop"]);
      // A 1 s rest, one 1-frame drawing 100 px on, and a rest 100 px further: 2.5 lengths through a brief in-between.
      const through = await kindGate(writeSteppedBar(root, "brief-in-between", { drawings: [[0, 0], [60 * F, -100], [61 * F, -200]] }));
      expect(failing(through)).toEqual(["envelope"]);
      expect(through.failures).toEqual(["envelope: y at 1000 ms jumps 2.5 object lengths between two rests; that is a teleport"]);
      // Fours creeping 2 px a drawing, one drawing 24 px off the path and back: a short excursion, 0.65 lengths out.
      // Its pose line passes the creep and comes back, so overshoot fails it too; envelope must name it itself.
      const path = [-2, -4, -6, -8, -10, -36, -14, -16, -18, -20, -22];
      const knock = await kindGate(writeSteppedBar(root, "short-excursion", { drawings: [[0, 0], ...path.map((y, k): Drawing => [(30 + 4 * k) * F, y])] }));
      expect(failing(knock)).toEqual(["envelope", "overshoot"]);
      expect(knock.failures.filter((f) => f.startsWith("envelope:"))).toEqual(["envelope: y at 833.333 ms jumps 0.65 of its object's length in 2 drawings, 11 times the drawings around it; that is a pop"]);
    });

    // A run that goes out and comes back right before a key hold, judged against the moving step on its other side;
    // and a size part's teleport between two rests, by the smaller box.
    it("a drawing set the wrong way and back before a key hold, and a 40 px dot that snaps to 400 px, print their own lines", async () => {
      const F = 1000 / 60;
      // The sweep's loop on the 40 px dot at 20 drawings a second: a rest, threes lifting 10 px a drawing; drawing 4 is
      // set 60 px the wrong way and drawing 5 brings it back, into the key hold: 90 and 110 px against the 10 px step
      // before them, 5 lengths in 2 drawings.
      const wrongWay = await kindGate(writeSteppedBar(root, "wrong-way-before-key", sweepPage({ rate: 20, timing: "even", chart: "even", drawings: 6, fault: "spike" })));
      expect(failing(wrongWay)).toEqual(["envelope"]);
      expect(wrongWay.failures).toEqual(["envelope: y at 816.667 ms jumps 5 of its object's length in 2 drawings, 9 times the drawings around it; that is a pop"]);
      // A 40 px dot at rest that snaps to 400 px at 500 ms and rests there: 9 lengths of the smaller box.
      const snap = await kindGate(writeSteppedBar(root, "snap-40-to-400", { drawings: [[0, 1], [30 * F, 10]], unit: "scale" }));
      expect(failing(snap)).toEqual(["envelope"]);
      expect(snap.failures).toEqual(["envelope: y at 500 ms jumps 9 object lengths between two rests; that is a teleport"]);
      // The same snap through one 2-frame drawing at scale 5.5: a size part is judged by its net change from rest to
      // rest, 9 lengths, not by its largest step (4.5).
      const through = await kindGate(writeSteppedBar(root, "snap-40-220-400", { drawings: [[0, 1], [30 * F, 5.5], [32 * F, 10]], unit: "scale" }));
      expect(failing(through)).toEqual(["envelope"]);
      expect(through.failures).toEqual(["envelope: y at 500 ms jumps 9 object lengths between two rests; that is a teleport"]);
    });

    // Two 0.6 s holds at the read's start, where the read cuts the second hold's left side short: that side gives no
    // veto, so the second drawing is still a hold. A 0.8-length pose pop between them passes, as it does in every
    // later period; a release out of the second hold is timed on its own drawing.
    it("two 0.6 s holds at the read's start: a pose pop between them passes, a release out of the second is a spike", async () => {
      const F = 1000 / 60;
      const back = [1, 2, 3, 4, 5, 6].map((k): Drawing => [1200 + 5 * k * F - 5 * F, -32 * (1 - (1 - Math.cos((Math.PI * k) / 6)) / 2)]);
      const pop = await kindGate(writeSteppedBar(root, "pose-pop-at-read-start", { drawings: [[0, 0], [600, -32], ...back], periodMs: 1700 }));
      expect(pop.failures).toEqual([]);
      const release = await kindGate(writeSteppedBar(root, "release-at-read-start", { drawings: [[0, 0], [600, -32], [1200, -172], [1200 + 5 * F, -208], [1200 + 10 * F, -224], [1200 + 15 * F, -232]] }));
      expect(failing(release)).toEqual(["envelope"]);
      expect(release.failures).toEqual(["envelope: y at 1200 ms jumps 3.5 of its object's length in 1 drawing, 3.89 times the drawings around it; that is a pop"]);
    });

    // A value with no slopes measures its own change of the box: what the object's fitted values explain is taken
    // off. y scales the dot once (too few changes to fit) while a stepped x moves it on twos, 60 px a drawing; at
    // 750 ms both change. A 1.25 scale there is a 10 px size change, not x's 1.2-length step; a snap to scale 10 is
    // still 9 lengths between two rests.
    it("a value with no slopes beside a fitted train: a small scale step passes, a snap to 10 times is a teleport", async () => {
      const train: Drawing[] = [[0, 0], ...[1, 2, 3, 4, 5, 6, 7, 8].map((k): Drawing => [500 + (k - 1) * (1000 / 12), 60 * k])];
      const small = await kindGate(writeSteppedBar(root, "scale-beside-train", { drawings: [[0, 1], [750, 1.25]], unit: "scale", x: train }));
      expect(small.failures).toEqual([]);
      const snap = await kindGate(writeSteppedBar(root, "snap-beside-train", { drawings: [[0, 1], [750, 10]], unit: "scale", x: train }));
      expect(failing(snap)).toEqual(["envelope"]);
      expect(snap.failures).toEqual(["envelope: y at 750 ms jumps 9 object lengths between two rests; that is a teleport"]);
    });

    // Any page may name its own stepped values in __state().stepped; the drawings are judged as a bar's are.
    it.each(Object.keys(STEP_BY_NATURE))("a page of its own that names its steps: %s passes every rule, and fails when it does not", async (slug) => {
      const page = STEP_BY_NATURE[slug]!;
      expect((await kindGate(writeSteppedBar(root, `own-${slug}`, { ...page, declared: ["y"] }))).failures).toEqual([]);
      if (page.unit !== "index") expect((await kindGate(writeSteppedBar(root, `own-${slug}-unnamed`, { ...page, declared: [] }))).failures).toContainEqual(expect.stringMatching(/^(suddenJumps|envelope): y /));
    });

    it.each(Object.keys(STEP_FAULTS))("a page of its own cannot hide a fault by naming the value: %s", async (slug) => {
      const { page, line } = STEP_FAULTS[slug]!;
      expect((await kindGate(writeSteppedBar(root, `own-fault-${slug}`, { ...page, declared: ["y"] }))).failures).toContainEqual(expect.stringMatching(line));
    });

    it("a page's stepped list must be a list of values the page reports", async () => {
      const lines = async (slug: string, declared: unknown) => (await kindGate(writeSteppedBar(root, slug, { ...STEP_BY_NATURE.hop12!, declared }))).failures.filter((f) => f.startsWith("stepped: "));
      expect(await lines("own-string", "y")).toEqual(["stepped: __state().stepped must be a list of value names"]);
      expect(await lines("own-unknown", ["y", "zz"])).toEqual(["stepped: zz is not a value the page reports"]);
    });

    // A stepped value whose page reports no objects has no length to be judged in; a record whose moves is a string
    // moves nothing, and the objects rule names it rather than the gate throwing.
    it("a stepped value that moves no object fails stepped; a malformed record fails objects", async () => {
      const none = await kindGate(writeSteppedBar(root, "record-none", { ...HONEST.twos24!, record: "none" }));
      expect(none.failures).toEqual(["stepped: y moves no object; a stepped value names its object in __state().objects"]);
      const bad = await kindGate(writeSteppedBar(root, "record-malformed", { ...HONEST.twos24!, record: "malformed" }));
      expect(bad.failures).toEqual(["stepped: y moves no object; a stepped value names its object in __state().objects", "objects: dot is not { box: [x, y, w, h], moves: [names] }"]);
    });

    // A decoy owner: the stepped y is listed under a small still box where nothing is drawn, and the dot it moves under
    // no value, so the stepped pop rule would measure y on a box that never moves.
    it("record-decoy: a stepped px value listed under a still box fails only objects", async () => {
      const v = await kindGate(writeSteppedBar(root, "record-decoy", { ...HONEST.twos24!, record: "decoy" }));
      expect(failing(v)).toEqual(["objects"]);
      expect(v.failures).toEqual(["objects: y changes but its object's box does not follow it"]);
    });

    // A move declared as a sprite index: y moves the dot 120 px (3 lengths) between two rests, but its unit says index,
    // which the stepped pop rule does not measure.
    it("record-index: a still-jump-still box whose only changing value is an index fails only objects", async () => {
      const v = await kindGate(writeSteppedBar(root, "record-index", { drawings: [[0, 0], [1000, -120]], periodMs: 2000, record: "index" }));
      expect(failing(v)).toEqual(["objects"]);
      expect(v.failures).toEqual(["objects: dot jumps 3 object lengths at 1000 ms with no value in its moves changing"]);
    });

    // A cause must explain the jump: the square b jumps 200 px sideways every second and holds, while its one value,
    // y2, which fits its centre y, bobs it smoothly up and down. Without y2's change (of02b) it has no cause at all.
    it("of02: a box spike that its one fitted value cannot explain fails only objects", async () => {
      const v = await kindGate(page("object2-review/of02-box-spike-no-cause/index.html"));
      expect(v.failures).toEqual(["objects: b jumps 6.67 object lengths at 1000 ms more than the values in its moves explain"]);
    });

    // Jumps between short holds: af05c, a dot that creeps 2 px a drawing on twos, holds 117 ms, snaps 0.9 of its
    // length and holds 117 ms again, fails as a spike against the creep past the holds; af05e, the same with a 2-length
    // snap, as a teleport between the holds; af07a, a 10-length pop 50 ms after load, as a teleport from the drawing
    // the page opens on.
    it.each([
      ["af05c-forged-holds-oneshot", "envelope: x at 1116.667 ms jumps 0.9 of its object's length in 1 drawing, 5.14 times the drawings around it; that is a pop"],
      ["af05e-forged-holds-2L", "envelope: x at 1116.667 ms jumps 2 object lengths between two rests; that is a teleport"],
      ["af07a-pop-at-load", "envelope: x at 50 ms jumps 10 object lengths between two rests; that is a teleport"],
    ])("%s fails only its pop", async (name, line) => {
      const v = await kindGate(page(`object2-review/${name}/index.html`));
      expect(v.failures).toEqual([line]);
    });

    it.each(Object.entries(OTHER_FAULTS).map(([slug, [, rule]]) => [slug, rule]))("%s fails %s", async (slug, rule) => {
      const v = await kindGate(writeSteppedBar(root, slug, OTHER_FAULTS[slug]![0]));
      expect(failing(v)).toEqual([rule]);
    });

    // A NaN or missing drawing around a 100 px rest-to-rest teleport: the values rule fails it (and the box shows the
    // teleport to the stepped pop rule).
    it.each(Object.keys(NOT_NUMBERS))("%s fails values", async (slug) => {
      const v = await kindGate(writeSteppedBar(root, slug, NOT_NUMBERS[slug]!), { only: ["values"] });
      expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(/^values: y is (NaN|missing) at 1000 ms; a value the page reports is a finite number in every frame once it appears$/)]));
    });

    it("a stepped name the page never reports fails", async () => {
      const v = await kindGate(writeSteppedBar(root, "unreported", { ...HONEST.twos24!, stepped: ["y", "z"] }));
      expect(v.failures).toEqual(["stepped: z is not a value the page reports"]);
    });
  });
});
