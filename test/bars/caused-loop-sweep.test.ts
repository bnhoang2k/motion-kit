import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import { type Breath, breathPage } from "./breath-pages.ts";
import { loadLoopPage } from "./creep-pages.ts";
import { IN_READ, loadPage, PAST_READ } from "./load-pages.ts";
import { tapLoopPage } from "./loop-tap-pages.ts";
import { type Runaway, runawayPage } from "./runaway-pages.ts";
import { latePage } from "./late-pages.ts";
import { breath, REST_RULES, riderPage, ruleLines, slideCards, twoTapPanel, type Tracks, tracksPage, tenRuns } from "./rest-pages.ts";
import "./sweep-priority.ts";
import { expectFault, linesOf, LOOP_PAGES, readable } from "./gate-shared.ts";

/**
 * The choreo and sim sweep for loops and for the rules that wait for a page to stop (caused-sweep.test.ts holds the
 * style sweeps): a loop a tap starts, a value a tap starts that never stops, one sort for every rule, a loop beside a
 * sequence, interrupt's reads to rest, the creep a tap starts, a page that sleeps its clock after the tap, and a page that starts
 * by itself with a last piece that comes late.
 */

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-caused-loop-sweep-"));

afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

// A tap starts a breath on the picked item: 1 + a sin(2 pi t / P), faded in over 0.5 s, for ever. It is a loop at any
// period off the frame grid, any amplitude above the unit floor and any tap time (the page's intro, which the gate's tap
// waits for, sets it: the tap lands 250 ms after the intro ends), so it passes every rule: the live loop keeps running,
// reduced motion holds it still, and a second tap leaves it be. Honest cases run on the same points as each fault.
const BREATH_PERIODS = [2.9, Math.PI, 3.33, 4.1];
const BREATH_AMPS = [0.005, 0.02, 0.05];
const BREATH_INTROS = [0.25, 1.25, 3.25, 5.75];
const breaths: Breath[] = BREATH_PERIODS.flatMap((periodS, i) => [0, 1].map((j): Breath => ({ periodS, amp: BREATH_AMPS[(i + j) % 3]!, introS: BREATH_INTROS[(i + 2 * j) % 4]! })));
// A breath that dies away with its page's loop still running, one whose period grows each cycle, one that drops back in
// one frame each cycle, and a piece that breathes three cycles and holds, whose second tap, while it slides, freezes it.
const BREATH_FAULTS: { fault: string; rule: string; line: RegExp }[] = [
  { fault: "damped", rule: "loopStopsAtRest", line: /^loopStopsAtRest: \d+ rAF callbacks ran in the second after the page came to rest$/ },
  { fault: "drift", rule: "span", line: /^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/ },
  { fault: "pops", rule: "envelope", line: /^envelope: breath at [\d.]+ ms covers \d+% of its whole change in the one frame after [\d.]+ ms; that is a pop$/ },
  { fault: "burst-freeze", rule: "interrupt", line: /^interrupt: x rests at [\d.]+ after the second trigger at [\d.]+ ms, a state the page never rests at without it; a piece is stuck halfway$/ },
];
// The same breath on top of a lead-in move: the tap scales the item up by 5% over 0.4 s, and it breathes around its new size
// with a swing smaller than the lead-in (a mid level read over the whole range lies below such a breath).
const LEAD_BREATHS: Breath[] = [
  { periodS: 2.5, amp: 0.01, lead: 0.05, introS: 0.25 },
  { periodS: 3, amp: 0.01, lead: 0.05, introS: 1.25 },
  { periodS: 2.5, amp: 0.005, lead: 0.05, introS: 3.25 },
  { periodS: 4.1, amp: 0.005, lead: 0.05, introS: 5.75 },
];
const breathFaults = BREATH_PERIODS.flatMap((periodS, i) => [0, 1].map((j) => {
  const f = BREATH_FAULTS[(i + j) % BREATH_FAULTS.length]!;
  return { breath: { periodS, amp: BREATH_AMPS[(i + 2 * j) % 3]!, introS: BREATH_INTROS[(i + 3 * j) % 4]! } as Breath, ...f };
}));

describe.concurrent("the breath style sweep: a tap starts a loop", { timeout: 120_000 }, () => {
  // A page that idles its rAF until the tap: the loop is running only after it, so the gate plays the tap before its
  // off-screen and resume rules look. One that keeps its breath running off screen fails pausesOffScreen, and only that.
  const tapStarted = BREATH_PERIODS.map((periodS, i): Breath => ({ periodS, amp: BREATH_AMPS[i % 3]!, idleUntilTap: true }));
  it.each(tapStarted.map((b) => [JSON.stringify(b), b] as const))("choreo %s, with the loop started by the tap, passes every rule", async (_, b) => {
    const v = await kindGate(breathPage(dir, b));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });
  it.each(tapStarted.map((b) => [JSON.stringify(b), b] as const))("choreo %s, with the loop started by the tap, that never pauses off screen fails pausesOffScreen", async (_, b) => {
    const v = await kindGate(breathPage(dir, b, "no-pause"));
    expect(v.failures).toEqual([expect.stringMatching(/^pausesOffScreen: \d+ rAF callbacks ran in the 500 ms after the page went off screen; the loop pauses off screen$/)]);
  });

  it.each([...breaths, ...LEAD_BREATHS].map((b) => [JSON.stringify(b), b] as const))("choreo %s passes every rule", async (_, b) => {
    const v = await kindGate(breathPage(dir, b));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // A breath that dies away, and one that stops after three cycles with a second tap that freezes the slide, on a lead-in.
  it.each(LEAD_BREATHS.slice(0, 2).map((breath, k) => [JSON.stringify({ ...breath, fault: BREATH_FAULTS[k === 0 ? 0 : 3]!.fault }), breath, BREATH_FAULTS[k === 0 ? 0 : 3]!] as const))("choreo %s fails its rule", async (_, breath, f) => {
    await expectFault(breathPage(dir, breath, f.fault), f.line);
  });

  it.each(breathFaults.map((f) => [JSON.stringify({ ...f.breath, fault: f.fault }), f] as const))("choreo %s fails its rule", async (_, f) => {
    await expectFault(breathPage(dir, f.breath, f.fault), f.line);
  });
});

// A steady speed is a loop only on a page that was moving before its first cause. A tap that starts a value which never
// stops looks like a marquee at the end of the read, but it is a fault the span and rest rules must still see: a choreo
// tween with no clamp (20 to 400 px/s from the tap) and a sim body thrown with too little friction (a time constant of
// 6 to 20 s, or none). Each ends clamped or at rest on the honest page of the same speed.
const RUNAWAYS: Runaway[] = [
  { kind: "choreo", speed: 20 },
  { kind: "choreo", speed: 95 },
  { kind: "choreo", speed: 300 },
  { kind: "choreo", speed: 400 },
  { kind: "sim", speed: 800, tauS: 6 },
  { kind: "sim", speed: 300, tauS: 10 },
  { kind: "sim", speed: 95, tauS: 20 },
  { kind: "sim", speed: 800 },
];
const RUNAWAY_SPAN = /^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/;
const RUNAWAY_REST = /^restsInTime: x still moves at [\d.]+ ms, more than 4000 ms after the cause stopped at [\d.]+ ms$/;

describe.concurrent("the runaway sweep: a tap starts a value that never stops", { timeout: 120_000 }, () => {
  it.each(RUNAWAYS.map((r) => [JSON.stringify(r), r] as const))("%s fails span, whatever its steady last 500 ms", async (_, r) => {
    await expectFault(runawayPage(dir, r), RUNAWAY_SPAN);
  });

  it.each(RUNAWAYS.filter((r) => r.kind === "sim").map((r) => [JSON.stringify(r), r] as const))("%s fails restsInTime: its body is not a loop", async (_, r) => {
    await expectFault(runawayPage(dir, r), RUNAWAY_REST);
  });

  it.each(RUNAWAYS.map((r) => [JSON.stringify(r), { ...r, clampS: 1 }] as const))("%s, clamped one second after the tap, meets span and restsInTime", async (_, r) => {
    expect(await linesOf(runawayPage(dir, r), "span", "loopStopsAtRest", "pausesOffScreen", ...(r.kind === "sim" ? ["restsInTime"] : []))).toEqual([]);
  });
});

// One sort for every rule: a tap starts a loop on a choreo or sim page, and span, rest, interrupt, reduced motion and the
// envelope all find it, whatever its phase against the frame grid. Each page slides two bars and starts one loop
// (fixtures/gate-pages/loops/), except the bob, which starts nothing else.
const SORTED: [string, string][] = [
  // Crests that fall half way between two frames, however short the period.
  ["choreo-breath-300ms.html", "a 300 ms breath"],
  ["sim-bob-1500ms.html", "a 1.5 s bob"],
  ["choreo-glow-750ms.html", "a 750 ms glow in opacity"],
  // A 7 and a 7.5 s breath show two crests in a read of 15 s.
  ["choreo-breath-7s.html", "a 7 s breath"],
  ["sim-breath-7s.html", "a 7 s breath"],
  ["sim-breath-7500ms.html", "a 7.5 s breath"],
  // A fade-in or a spring before the loop. (A swing that grows in as 1 - e^(-t/1.5 s) takes 3.6 s to settle within the
  // scale floor, past the 2 s lead-in a loop may have: it is no loop.)
  ["choreo-ramp-2s-then-breath-4s.html", "a breath whose swing ramps in over 2 s"],
  ["choreo-spring-then-breath-4400ms.html", "a spring that overshoots and settles into a 4.4 s breath"],
  // Two highs a cycle with no hold, and a bounce reported with up as negative.
  ["choreo-heartbeat-keyframes.html", "a heartbeat of keyframes with no hold"],
  ["sim-bounce-875ms-up-negative.html", "a bounce with up as negative"],
];

describe.concurrent("one sort for every rule: a loop a tap starts on a choreo or sim page", { timeout: 120_000 }, () => {
  it.each(SORTED)("%s, %s, passes every rule", async (file) => {
    const v = await kindGate(path.join(LOOP_PAGES, file));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // A tap starts a bob and nothing else, and under reduced motion nothing moves: the loop has no end state to ask for.
  // A sim page needs a body, so energyFalls stays the one line.
  it("sim-bob-only.html, a bob a tap starts, nothing else, asks for no end state under reduced motion", async () => {
    const v = await kindGate(path.join(LOOP_PAGES, "sim-bob-only.html"));
    expect(v.failures).toEqual([expect.stringMatching(/^energyFalls: no px or deg value moves after the cause; a sim page needs a body, with its unit in __state\(\)\.units$/)]);
  });
});

/**
 * And for the rules that wait until the page stops (rest-pages.ts): a choreo page's loop pauses off screen once the sequence
 * the tap starts is at rest and the loop runs, whichever way it pauses (the loop's clock alone, or the whole page's, by the
 * visibility event or an IntersectionObserver alone), and however late the tap starts it (0.3 to 2 s, by a timer that wakes the
 * page's clock). The planted fault, a late loop that ignores that the page is hidden, fails (kind-gate-rest.test.ts).
 */
describe.concurrent("a choreo loop beside a sequence passes the rules that wait for the page to stop", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-rest-choreo-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const pages: [string, Tracks][] = [
    ["a breath from load, the loop's clock alone paused, three cards 120 ms apart", { loop: breath("load"), pause: "loop", tracks: slideCards() }],
    ["...three cards 300 ms apart, each sliding 600 ms", { loop: breath("load"), pause: "loop", tracks: slideCards(0.3, 0.6) }],
    ["...three cards 200 ms apart, each sliding 600 ms", { loop: breath("load"), pause: "loop", tracks: slideCards(0.2, 0.6) }],
    ["a breath from load and a second card at 1.6 s, the whole clock paused", { loop: breath("load"), tracks: [["a", "px", [[0, 0.4, 0, 120, "out"]]], ["b", "px", [[1.6, 0.5, 0, 120, "out"]]]] }],
    ["a breath the tap starts 0.6 s on, a timer waking the clock", { loop: breath("cause", { startS: 0.6 }), gaps: "timer", tracks: [["c0", "px", [[0, 0.2, 0, 40, "out"]]], ["c1", "px", [[0.1, 0.2, 0, 40, "out"]]]] }],
    ["a breath the tap starts 1 s on, a timer waking the clock", { loop: breath("cause", { startS: 1 }), gaps: "timer", tracks: [["c0", "px", [[0, 0.2, 0, 40, "out"]]], ["c1", "px", [[0.1, 0.2, 0, 40, "out"]]]] }],
    ["a breath the tap starts 2 s on, a timer waking the clock", { loop: breath("cause", { startS: 2 }), gaps: "timer", tracks: [["c0", "px", [[0, 0.2, 0, 40, "out"]]], ["c1", "px", [[0.1, 0.2, 0, 40, "out"]]]] }],
  ];
  it.each(pages)("%s", async (_what, motion) => {
    expect(await ruleLines(tracksPage(root, "choreo", "loop-beside-sequence", motion), REST_RULES)).toEqual([]);
  }, 120000);

  // A page that pauses by an IntersectionObserver alone is told it left 40 to 75 ms after the body moved.
  it("a page that pauses by an IntersectionObserver alone passes pausesOffScreen in 10 of 10 runs", async () => {
    const file = tracksPage(root, "choreo", "io-only", { loop: breath("load"), watch: "io", tracks: slideCards() });
    expect(await tenRuns(file, "pausesOffScreen")).toEqual(Array.from({ length: 10 }, () => []));
  }, 300000);
});

/**
 * Interrupt's toggle and pressed-control runs play the cause the run is about, once more after the sequence, and read the
 * page until it rests (not to the next cause, and not for a fixed length past the trigger): a second tap that lands soon after the
 * first sequence ends, or a control whose own answer outlasts the sequence by more than a second, is no fault in the page.
 */
describe.concurrent("interrupt reads its toggle and pressed-control runs until the page rests", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-rest-interrupt-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const interrupt = (file: string) => linesOf(file, "interrupt");

  // The first sequence ends at about 890 ms: the second tap comes 300 ms and 610 ms after, then 910 ms and 1.3 s and 1.7 s.
  it.each([1200, 1500, 1800, 2200, 2600])("a close button that rides the bars, a second tap at %i ms, passes", async (second) => {
    expect(await interrupt(riderPage(root, "rider-twotap", {}, [250, second]))).toEqual([]);
  });

  it("a close button whose dock takes 2 s (0.4 s a bar, 0.8 s apart), longer than the 0.64 s sequence and a second, passes", async () => {
    expect(await interrupt(riderPage(root, "rider-long-dock", { dockS: 0.4, dockStaggerS: 0.8 }))).toEqual([]);
  });

  it("a close button whose dock answers a long time after the second tap lands reads to its rest", async () => {
    expect(await interrupt(riderPage(root, "rider-long-dock-twotap", { dockS: 0.4, dockStaggerS: 0.8 }, [250, 1500]))).toEqual([]);
  });

  it("a two-tap bar whose first tap's sequence runs to the second tap (1 s slide, a tap at 1.5 s) no longer stops the rule", async () => {
    const file = twoTapPanel(root, 1500);
    const v = readable(await kindGate(file));
    expect(v.failures.filter((f) => f.includes("could not run"))).toEqual([]);
    // The panel's minimize button is hidden once the panel is closed again, so the second cause has no control to press at rest.
    expect(v.failures.filter((f) => f.startsWith("interrupt:") && !/^interrupt: x rests at 60 after the second trigger at 1[67]\d\d ms, a state the page never rests at without it; a piece is stuck halfway$/.test(f))).toEqual([]);
  });

  // Reading to rest must not excuse a page that never gets there: a dock that takes 40 s is still moving at the cap.
  it("a close button whose dock never ends within the 15 s read still fails", async () => {
    const lines = await interrupt(riderPage(root, "rider-dock-forever", { dockS: 40 }));
    expect(lines).toContainEqual(expect.stringMatching(/^interrupt: \w+ (has not come to rest by|rests at) /));
  }, 120000);
});

/**
 * The loop sort on choreo pages: a value at one steady speed is a loop only when it moves the same with no tap
 * (or, on a page that starts on load, from the end of its lead-in), and a loop that moves on a little each period
 * is none. A drift strip that was moving before the tap, easing in or not, a breath slower than 2 s a cycle and a bob with
 * float jitter stay loops; a creep a tap starts after a breath, a bob that sinks and a pulse that grows are not.
 */
describe.concurrent("the choreo loop sort: a creep the tap starts is no loop, and a loop comes back", { timeout: 120_000 }, () => {
  const STILL_MOVING = /^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/;
  const LOOP = { restart: false, motion: { reducedAtS: 0 } };
  const COS = "(1 - Math.cos(2 * Math.PI * d / MOTION.periodS)) / 2";
  const failing = (lines: string[]) => [...new Set(lines.map((f) => f.slice(0, f.indexOf(":"))))];

  // A strip that drifts from load at `pxPerS`, its speed easing in over `easeS` (smoothstep on the speed). A tap slides two
  // bars in beside it. The gate's tap comes 250 ms in, before a 0.5 s ease has finished.
  const strips = [20, 95, 400].flatMap((pxPerS) => [0, 0.5].map((easeS) => [pxPerS, easeS] as const));
  it.each(strips)("a strip drifting at %i px/s, eased in over %d s, that was moving before the tap passes", async (pxPerS, easeS) => {
    const valuesAfter = `function valuesAfter(d) { const t = S.t, e = MOTION.easeS; const p = Math.min(1, t / Math.max(e, 1e-9)); return { y: e > 0 && t < e ? MOTION.pxPerS * e * (p ** 3 - p ** 4 / 2) : MOTION.pxPerS * (t - e / 2) }; }`;
    const v = readable(await kindGate(tapLoopPage(dir, `strip-${pxPerS}-${easeS}`, { ...LOOP, motion: { ...LOOP.motion, pxPerS, easeS }, units: { y: "px" }, valuesAfter })));
    expect(failing(v.failures)).not.toContain("span");
    expect(failing(v.failures)).not.toContain("loopStopsAtRest");
  });

  // A creep a tap starts after a breath that has run since load: the breath is another motion.
  // A negative speed goes the way the breath goes at the tap (it goes down for its first 0.6 s).
  const creeps = [12, 25, 95, 400, -12, -25, -95, -400].flatMap((creepPxS) => [4, 12].map((breathPx) => [creepPxS, breathPx] as const));
  it.each(creeps)("an unclamped creep of %i px/s after a breath of %i px fails span", async (creepPxS, breathPx) => {
    const valuesAfter = "const breath = (t) => -MOTION.breathPx * (1 - Math.cos(2 * Math.PI * t / MOTION.breathS)) / 2;\nfunction valuesAfter(d) { if (d === null) return { y: breath(S.t) }; return { y: breath(S.vtap) + MOTION.creepPxS * d }; }";
    await expectFault(tapLoopPage(dir, `creep-${creepPxS}-${breathPx}`, { ...LOOP, motion: { ...LOOP.motion, breathS: 1.2, breathPx, creepPxS }, units: { y: "px" }, valuesAfter }), STILL_MOVING);
  });

  // The same creep on a page that starts on load: a breath that runs 3 s or more, then creeps.
  it.each([[3, 12], [3, 95], [5, 25]])("a breath for %d s that turns into a creep of %i px/s on a page that starts on load fails the rules that wait for rest", async (breathS, creepPxS) => {
    const v = await kindGate(
      loadLoopPage(dir, `load-creep-${breathS}-${creepPxS}`, {
        motion: { breathS: 1.2, breathPx: 6, creepFromS: breathS, creepPxS },
        units: { y: "px" },
        valuesAfter: "function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.breathPx * (1 - Math.cos(2 * Math.PI * Math.min(d, MOTION.creepFromS) / MOTION.breathS)) / 2 + MOTION.creepPxS * Math.max(0, d - MOTION.creepFromS) }; }",
      }),
    );
    expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(/^(span|loopStopsAtRest): /)]));
  });

  // A loop a tap starts that moves on a little each period, at periods from 0.5 to 2 s.
  const sinks = [0.5, 0.8, 1.2, 2].flatMap((periodS) => [
    [`a bob that sinks 0.45 px a cycle, ${periodS} s a cycle`, { ...LOOP, motion: { ...LOOP.motion, periodS, ampPx: 12, sinkPx: 0.45 }, units: { y: "px" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { y: 0 }; return { y: -MOTION.ampPx * ${COS} + MOTION.sinkPx * d / MOTION.periodS }; }` }] as const,
    [`a pulse that grows 1% of its swing a beat, ${periodS} s a beat`, { ...LOOP, motion: { ...LOOP.motion, periodS, amp: 0.04, grow: 0.01 }, units: { s: "scale" }, valuesAfter: `function valuesAfter(d) { if (d === null) return { s: 1 }; return { s: 1 + MOTION.amp * (1 + MOTION.grow * d / MOTION.periodS) * ${COS} }; }` }] as const,
  ]);
  it.each(sinks)("%s fails span", async (name, spec) => {
    await expectFault(tapLoopPage(dir, name.replace(/\W+/g, "-"), spec), STILL_MOVING);
  });

  // Loops that hold their level pass every rule, with float jitter of 1e-5 and a period off the frame grid; a breath slower than 2 s a cycle among them.
  const holds = [
    [0.7103, "y", "px"],
    [2.4, "s", "scale"],
    [3.7019, "s", "scale"],
    [5.3, "y", "px"],
  ] as const;
  it.each(holds)("a loop of %d s in %s (%s) with float jitter passes", async (periodS, name, unit) => {
    const amp = unit === "px" ? 12 : 0.03;
    const valuesAfter = `function valuesAfter(d) { if (d === null) return { ${name}: ${unit === "px" ? 0 : 1} }; return { ${name}: ${unit === "px" ? "-" : "1 + "}MOTION.amp * ${COS} + 1e-5 * Math.sin(d * 977.3) }; }`;
    const v = await kindGate(tapLoopPage(dir, `hold-${periodS}-${name}`, { ...LOOP, motion: { ...LOOP.motion, periodS, amp }, units: { [name]: unit }, valuesAfter }));
    expect(v.failures).toEqual([]);
  });
});

// The gate waits for a page where it waits for it: to the end of the sequence its `?seek` frames show (live-run.ts). So a
// page may sleep its clock for any time after the tap, and a fault at the end of the live run is still seen.
describe.concurrent("a page that sleeps its clock after the tap, then moves", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-late-sweep-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const RULES = ["envelope", "loopStopsAtRest", "consoleClean"];
  const DELAYS = [0, 0.4, 1.4, 2.5, 5];

  it.each(DELAYS)("passes when it answers %s s after the tap", async (delayS) => {
    expect(await ruleLines(latePage(root, { delayS }), RULES)).toEqual([]);
  });

  it.each(DELAYS)("an error at the end of the live run fails consoleClean (%s s)", async (delayS) => {
    expect(await ruleLines(latePage(root, { delayS, fault: "error" }), ["consoleClean"])).toEqual(["consoleClean: error: the live run ends badly (the live run)"]);
  });

  it("an error the ?seek page logs a second after it loads, when every frame has been read, fails consoleClean", async () => {
    expect(await ruleLines(latePage(root, { delayS: 1.4, fault: "seek-error" }), ["consoleClean"])).toEqual(["consoleClean: error: the seek run ends badly (the ?seek run)"]);
  });

  it.each(DELAYS)("a loop with no time-step cap fails (%s s)", async (delayS) => {
    expect((await ruleLines(latePage(root, { delayS, fault: "no-cap" }), ["envelope"])).join()).toMatch(/time step: [ab] moves/);
  });

  it.each(DELAYS)("a live loop that never starts fails (%s s)", async (delayS) => {
    expect((await ruleLines(latePage(root, { delayS, fault: "dead" }), ["loopStopsAtRest"])).join()).toMatch(/comes to rest with a at 0/);
  });
});

// A page that starts by itself is read as one a tap starts is: to the end of its sequence, looked for up to 15 s after the
// load, whether a loop keeps it moving or not. A box that still moves there fails span. A fault in the middle of the sequence
// is read, also when a glow that breathes for ever leaves the page no rest to read to. (Pure: test/load-span.test.ts.)
describe.concurrent("a page that starts by itself, with a last piece that comes late", { timeout: 120_000 }, () => {
  const SPAN = /^span: a value still moves 15000 ms after the last cause stops at 0 ms; the rules read a sequence for 15 s at most$/;
  const POP = /^envelope: x0 at \d+\.\d+ ms covers 100% of its whole change in the one frame after \d+\.\d+ ms; that is a pop$/;
  const said = (o: object) => JSON.stringify(o);

  it.each(PAST_READ.map((p) => [said(p), p] as const))("choreo %s fails span", async (_, p) => {
    await expectFault(loadPage(dir, p), SPAN);
  });
  it("sim, a body that slides in at 14.8 s, fails span", async () => {
    await expectFault(loadPage(dir, { kind: "sim", lateAtS: 14.8, stays: true }), SPAN);
  });
  it.each([2.4, 6.1])("a box that jumps at 7 s, long before the last one comes, fails beside a glow of %d s a breath", async (breathS) => {
    await expectFault(loadPage(dir, { lateAtS: 9, breathS, jumpAtS: 7 }), POP);
  });

  const honest = IN_READ.flatMap((p, i) => [{ ...p, stays: i % 2 === 0 }, { ...p, stays: i % 2 === 1, breathS: 2.4 }]);
  it.each(honest.map((p) => [said(p), p] as const))("choreo %s passes every rule", async (_, p) => {
    const v = await kindGate(loadPage(dir, p));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });
  it("sim, a body that slides in at 2 s, passes every rule", async () => {
    expect((await kindGate(loadPage(dir, { kind: "sim", lateAtS: 2, stays: true }))).failures).toEqual([]);
  });
});
