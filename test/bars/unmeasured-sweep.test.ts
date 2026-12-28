import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser, openPage } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import { unseen } from "../../src/gate/unseen.ts";
import { runChecks } from "../../src/gate/verdict.ts";
import { linesOf } from "./gate-shared.ts";
import { clockPage, headPage, loopPage, plant, type ClockPage, type LoopPage, type Plant } from "./unmeasured-pages.ts";
import "./sweep-priority.ts";

/**
 * The class guard for a gate that passes what it did not measure. On an honest page of every kind, each planted fault
 * hides a part of the page from the gate, and must fail with a line that names it:
 *
 * - a value that is never a number, or that the live run reports as NaN, leaves out or never reports;
 * - a value that only the page under reduced motion hides, and an error that only that page throws;
 * - a part that moves on screen while no reported value does, and a screen that stays blank while values move;
 * - a page with no cap on its time step, whatever its loop does before the input;
 * - a page that never answers;
 * - the live page under reduced motion, which no `?seek` frame shows: an error, an input it does not hear, a value that is
 *   no number or that goes on moving.
 *
 * And each honest look-alike (a label that swaps, a value that comes late, a capped step) must pass the same rules.
 */

const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-unmeasured-"));
afterAll(async () => {
  await closeBrowser();
  rmSync(root, { recursive: true, force: true });
});

let written = 0;
const planted = (base: string, what: Plant) => plant(root, `planted-${written++}`, base, what);

/** An honest page of each kind, and a value it reports. */
const BASES = [
  ["idle-good", "y"],
  ["live-good", "x"],
  ["scroll-good", "p"],
  ["choreo-good", "b0"],
  ["sim-good", "a"],
] as const;
/** An honest page of each kind that comes to rest, and when, in s: a loop that never does leaves no still page to look at. */
const RESTING = [["live-good", 1.45], ["scroll-good", 3.25], ["choreo-good", 0.92], ["sim-tap-loop", 1.52]] as const;

describe.concurrent("a value the gate cannot read", () => {
  // Each names the value, on every kind, however the page spells "no number".
  const NOTHINGS = ["null", "'12px'", "true", "{ px: 3 }", "[3]"];
  const never = BASES.flatMap(([base], i) => NOTHINGS.filter((_, k) => (k + i) % 2 === 0).map((v) => [base, v] as const));
  it.each(never)("%s with a value that is always %s fails values", async (base, v) => {
    const { failures } = await kindGate(planted(base, { state: `s.values = { ...s.values, planted: ${v} };` }), { only: ["values"] });
    expect(failures).toEqual(["values: planted is not a number; a value the page reports is a finite number in every frame once it appears"]);
  });

  it("a unit the gate does not know gets a note", async () => {
    const v = await kindGate(planted("choreo-good", { state: "s.units = { ...s.units, b0: 'pxx' };" }), { only: ["values"] });
    expect(v.failures).toEqual([]);
    expect(v.notes).toContain("note: values: units gives b0 the unit pxx, which the gate does not know (it knows px, deg, ratio, opacity, scale, s, index)");
  });

  // A count in a late toast has no motion to test or to reduce.
  it.each(BASES)("%s with a count that comes up late and never moves passes, with none on the live page", async (base) => {
    const late = planted(base, { draw: "window.lateAt = t - 2;", state: "if (!live && window.lateAt >= 0) s.values = { ...s.values, count: 5 };" });
    expect(await linesOf(late, "values", "envelope", "suddenJumps", "reducedMotion")).toEqual([]);
  });

  it("a value that is null until it has a number passes values", async () => {
    expect(await linesOf(planted("choreo-good", { draw: "window.lateAt = t - 0.45;", state: "s.values = { ...s.values, late: window.lateAt < 0 ? null : 5 };" }), "values")).toEqual([]);
  });

  it.each(BASES)("%s that names a value it leaves out, or a unit for one, passes values", async (base) => {
    const v = await kindGate(planted(base, { state: "s.values = { ...s.values, planted: undefined }; s.units = { ...s.units, planted: 'px' };" }), { only: ["values"] });
    expect(v.failures).toEqual([]);
    expect(v.notes).toContain("note: values: units names planted, which the page never reports");
  });

  // Only while the value moves, only in the live run: the ?seek frames are all numbers.
  const LIVE: [string, string, RegExp][] = [
    ["is NaN", "if (live && moving) s.values = { ...s.values, [name]: NaN };", / is NaN in live frame \d+; a step of it cannot be measured$/],
    ["is missing", "if (live && moving) { s.values = { ...s.values }; delete s.values[name]; }", / is missing in live frame \d+; a step of it cannot be measured$/],
    ["is never reported", "if (live) { s.values = { ...s.values }; delete s.values[name]; }", /^envelope: time step: (the live run never reports |\w+ is missing in live frame \d+)/],
  ];
  it.each(BASES.flatMap(([base, name]) => LIVE.map(([what, state, line]) => [base, name, what, state, line] as const)))("%s whose %s %s in the live run fails the time step", async (base, name, _what, state, line) => {
    const found = await linesOf(planted(base, { state: `const name = "${name}"; ${state}` }), "envelope");
    expect(found).toEqual([expect.stringMatching(line)]);
    expect(found[0]).toContain(name);
  });

  const REDUCED: [string, string, RegExp][] = [
    ["is NaN", "if (reduced) s.values = { ...s.values, [name]: NaN };", / is NaN at 0 ms under reduced motion; /],
    ["is never reported", "if (reduced) { s.values = { ...s.values }; delete s.values[name]; }", / is never reported under reduced motion, so nothing shows where it rests$/],
  ];
  it.each(BASES.flatMap(([base, name]) => REDUCED.map(([what, state, line]) => [base, name, what, state, line] as const)))("%s whose %s %s under reduced motion fails reducedMotion", async (base, name, _what, state, line) => {
    const found = await linesOf(planted(base, { state: `const name = "${name}"; ${state}` }), "reducedMotion");
    expect(found).toEqual([expect.stringMatching(line)]);
    expect(found[0]).toContain(`reducedMotion: ${name} `);
  });

  it.each(BASES)("%s that throws under reduced motion only fails reducedMotion, and one that throws always is consoleClean's", async (base) => {
    const late = (when: string) => planted(base, { run: `if (${when}) reportError(new Error("planted"));` });
    expect(await linesOf(late("reduced && !live"), "reducedMotion", "consoleClean")).toEqual(["reducedMotion: pageerror: planted (the run under reduced motion)"]);
    expect(await linesOf(late("true"), "reducedMotion", "consoleClean")).toEqual(["consoleClean: pageerror: planted (the ?seek run)", "consoleClean: pageerror: planted (the live run)"]);
  });

  it("a page whose values never change fails zeroFrames, whatever its kind", async () => {
    for (const [base] of BASES) {
      const v = await kindGate(planted(base, { state: "for (const k of Object.keys(s.values)) s.values = { ...s.values, [k]: 5 };" }), { only: ["values"] });
      expect(v.failures).toEqual([expect.stringMatching(/^zeroFrames: no value changes in the \d+ frames read, so there is no motion to judge$/)]);
    }
  });

  // A toast's place, reported once it shows: no other rule may lose sight of it for that.
  it.each([
    ["snaps", "at < 0.1 ? 0 : 60", [expect.stringMatching(/^suddenJumps: late moves 60 in the frame after [\d.]+ ms/)]],
    ["eases", "60 * (1 - Math.exp(-at / 0.1))", []],
  ])("a value that appears 200 ms after the tap and %s is judged from there on", async (_what, path, lines) => {
    const page = planted("choreo-good", { draw: "window.lateAt = t - 0.45;", state: `const at = window.lateAt; if (at >= 0) { s.values = { ...s.values, late: ${path} }; s.units = { ...s.units, late: "px" }; }` });
    expect(await linesOf(page, "suddenJumps", "values")).toEqual(lines);
  });
});

describe.concurrent("a part on screen that no value reports", () => {
  const ALONE = /^drawn: the screen moves from [\d.]+ to [\d.]+ ms(, and from [\d.]+ to [\d.]+ ms)*, while no value the page reports does; report a value for each part that moves, or name the part in unjudged$/;
  const box = '<div class="planted"></div>';
  /** Moves of the planted part, by the page's time from `s0` on. */
  const MOVES: [string, (s0: number) => string][] = [
    ["slides 200 px in 0.4 s", (s0) => `const x = Math.min(1, Math.max(0, (t - ${s0}) / 0.4)); part.style.transform = "translateX(" + 200 * x * x * (3 - 2 * x) + "px)";`],
    ["fades in over 0.5 s", (s0) => `part.style.opacity = Math.min(1, Math.max(0, (t - ${s0}) / 0.5));`],
    ["turns for 1 s", (s0) => `part.style.transform = "rotate(" + 80 * Math.min(1, Math.max(0, t - ${s0})) + "deg)";`],
    ["bobs for ever", (s0) => `part.style.transform = "translateY(" + (t > ${s0} ? 12 * Math.sin((t - ${s0}) * 4) : 0) + "px)";`],
    ["creeps 12 px a second", (s0) => `part.style.transform = "translateX(" + 12 * Math.max(0, t - ${s0}) + "px)";`],
    ["fades in over 0.1 s", (s0) => `part.style.opacity = Math.min(1, Math.max(0, (t - ${s0}) / 0.1));`],
    ["drifts at 40 px a second, a soft glow", (s0) => `Object.assign(part.style, { width: "500px", height: "500px", background: "radial-gradient(closest-side, #f3d9c8, transparent)", transform: "translateX(" + 40 * Math.max(0, t - ${s0}) + "px)" });`],
    ["warms its color over 0.6 s", (s0) => `const x = Math.min(1, Math.max(0, (t - ${s0}) / 0.6)); part.style.background = "rgb(" + (60 + 180 * x) + ",60,60)";`],
  ];
  // From just after the rest, on the frame grid and off it. A scroll page is read for 0.4 s after its rest.
  const after = [0, 0.04, 0.073];
  it.each(RESTING.flatMap(([base, rest], i) => MOVES.map(([what, draw], k) => [base, what, rest + after[(i + k) % after.length]!, draw] as const)))("%s: a part that %s from %f s fails drawn", async (base, _what, s0, draw) => {
    expect(await linesOf(planted(base, { html: box, draw: draw(s0) }), "drawn")).toEqual([expect.stringMatching(ALONE)]);
  });

  /** Changes that are no motion, or that the page speaks for. */
  const STILL: [string, Plant][] = [
    ["a label that swaps its text once", { html: '<div class="planted"></div>', draw: 'part.textContent = t > 2 ? "Saved" : "Save";' }],
    ["a part that comes up in one frame", { html: box, draw: 'part.style.visibility = t > 2.1 ? "visible" : "hidden";' }],
    ["a reply that streams in, a word each 50 ms", { html: '<p class="planted" style="width:600px;height:auto;background:none"></p>', draw: 'part.textContent = "one two three four five six seven eight nine ten ".repeat(12).split(" ").slice(0, Math.floor(t / 0.05)).join(" ");' }],
    ["thirty lights that each flip once", { html: `<div class="planted" style="width:auto;background:none">${"<i style='position:absolute;width:12px;height:12px'></i>".repeat(30)}</div>`, draw: '[...part.children].forEach((e, i) => { e.style.left = 20 * i + "px"; e.style.background = t > 1 + ((i * 7) % 30) / 10 ? "#2a2" : "#ccc"; });' }],
    ["a caret that blinks", { html: box, draw: "part.style.opacity = Math.floor(t / 0.5) % 2;" }],
    ["a counter that counts each 100 ms", { html: box, draw: "part.textContent = Math.floor(t * 10);" }],
    ["a part that slides, named in unjudged", { html: box, draw: MOVES[0]![1](2), state: 'const named = { ...s, unjudged: ["badge"] }; return named;' }],
    ["a part that eases to its place for 1 s, its value rounded to 0.001", { html: '<div class="planted" style="width:240px;height:120px"></div>', draw: `window.size = 0.8 + 0.2 * (1 - Math.exp(-7 * Math.min(1, Math.max(0, t - 2)))) / (1 - Math.exp(-7)); part.style.transform = "scale(" + window.size + ")";`, state: "s.values = { ...s.values, size: +(window.size ?? 0.8).toFixed(3) }; s.units = { ...s.units, size: 'scale' };" }],
    ["a part that slides, with a value of its own", { html: box, draw: `${MOVES[0]![1](2)} window.slid = Math.min(1, Math.max(0, (t - 2) / 0.4));`, state: "s.values = { ...s.values, slid: window.slid ?? 0 };" }],
  ];
  it.each(RESTING.flatMap(([base]) => STILL.map(([what, how]) => [base, what, how] as const)))("%s: %s passes drawn", async (base, _what, how) => {
    expect(await linesOf(planted(base, how), "drawn")).toEqual([]);
  });

  // A rounded value may still move a little with no number to show for it, but not for long.
  it.each(RESTING)("%s, its values rounded to 0.1 px: a part that slides 0.5 s after %f s fails drawn", async (base, rest) => {
    const rounded = "s.values = Object.fromEntries(Object.entries(s.values).map(([n, v]) => [n, +v.toFixed(1)]));";
    expect(await linesOf(planted(base, { html: box, draw: MOVES[0]![1](rest + 0.5), state: rounded }), "drawn")).toEqual([expect.stringMatching(ALONE)]);
  });

  /** Pages whose screen changes, though not where a first look would have it: whole turns, and a page that scrolls itself. */
  const DRAWN: [string, LoopPage][] = [
    ["a spinner of one whole turn a second", { at: "360 * t", draw: 'el.style.transform = "rotate(" + v + "deg)";' }],
    ["a blink that is back at the end", { at: "Math.sin(2 * Math.PI * t / 1.7) ** 2", draw: "el.style.opacity = v;" }],
    ["a bar that grows as the page scrolls itself", { at: "20 * t", draw: 'el.style.width = v + "px";', scrollPxS: 100 }],
  ];
  it.each(DRAWN)("%s passes drawn, and fails it when nothing is drawn", async (_what, how) => {
    expect(await linesOf(loopPage(root, `drawn-${written++}`, how), "drawn")).toEqual([]);
    expect(await linesOf(loopPage(root, `drawn-${written++}`, { ...how, draw: "", scrollPxS: 0 }), "drawn")).toEqual([expect.stringMatching(/^drawn: v moves between [\d.]+ and [\d.]+ ms, but nothing on screen changes$/)]);
  });

  // A CSS animation that the page leaves out under ?seek runs on when its own loop has stopped.
  const spin = { css: ".planted.on{animation:turn 1s linear infinite}@keyframes turn{to{transform:rotate(1turn)}}", html: box };
  it.each(RESTING)("%s: a CSS animation that only the live page runs fails loopStopsAtRest", async (base) => {
    expect(await linesOf(planted(base, { ...spin, run: 'if (live) part.classList.add("on");' }), "loopStopsAtRest")).toEqual(["loopStopsAtRest: a part of the screen still moves after the page came to rest, while no value the page reports does; stop it, or name it in unjudged"]);
  });
  it.each([...RESTING.map(([b]) => b), "idle-good"])("%s: one that only the page under reduced motion runs fails, and passes when it stops or has a name", async (base) => {
    const only = (run: string, state = "") => linesOf(planted(base, { ...spin, run, state }), "loopStopsAtRest", "reducedMotion");
    expect(await only('if (live && reduced) part.classList.add("on");')).toEqual([expect.stringMatching(/^(loopStopsAtRest|reducedMotion): a part of the screen still moves .* under reduced motion, while no value the page reports does; stop it, or name it in unjudged$/)]);
    expect(await only('if (live && reduced) part.classList.add("on");', 'return { ...s, unjudged: ["spinner"] };')).toEqual([]);
    expect(await only('if (live && !reduced) part.style.top = "30px";')).toEqual([]);
  });

  it.each(BASES)("%s with nothing on screen fails drawn", async (base) => {
    expect(await linesOf(planted(base, { css: "body *{visibility:hidden!important}" }), "drawn")).toEqual([expect.stringMatching(/^drawn: \w+ moves between [\d.]+ and [\d.]+ ms, but nothing on screen changes$/)]);
  });

  it("an unjudged list that is no list of names fails", async () => {
    expect(await linesOf(planted("choreo-good", { state: 'return { ...s, unjudged: "clouds" };' }), "drawn")).toEqual(["drawn: __state().unjudged is not a list of names"]);
  });

  // Known limit (kinds/rules.md, Drawn): with no boxes, a part that moves only while a value does cannot be told from it.
  it("a part that moves while a loop does passes with a note, on a page with no objects", async () => {
    // The page's dot moves from 2.2 to 2.4 s, and so does the part.
    const draw = 'part.style.transform = "translateX(" + 200 * Math.min(1, Math.max(0, (t - 2.2) / 0.2)) + "px)";';
    const v = await kindGate(planted("idle-good", { html: box, draw }), { only: ["drawn"] });
    expect(v.failures).toEqual([]);
    expect(v.notes).toContain("note: drawn: the page reports no objects, so a part that moves only while a reported value does is not checked");
  });
});

describe.concurrent("the time step, tested while the page moves", () => {
  const clocks: ClockPage[] = (["choreo", "live", "scroll"] as const).flatMap((kind) => (["asleep", "awake", "bob"] as const).flatMap((loop) => [0.4, 0.7].map((slideS) => ({ kind, loop, slideS, cap: 0.05 }))));
  const label = (c: ClockPage) => `a ${c.kind} page, ${c.slideS} s, whose loop is ${c.loop === "bob" ? "running a bob" : c.loop} before the input`;
  const steps = async (c: ClockPage) => (await linesOf(clockPage(root, `clock-${written++}`, c), "envelope")).filter((l) => l.startsWith("envelope: time step:"));

  it.each(clocks.map((c) => [label(c), c] as const))("%s passes with a cap of 50 ms", async (_, c) => {
    expect(await steps(c)).toEqual([]);
  });
  it.each(clocks.map((c) => [label(c), { ...c, cap: 100 }] as const))("%s fails with no cap", async (_, c) => {
    expect(await steps(c)).toEqual(expect.arrayContaining([expect.stringMatching(/^envelope: time step: [ab] moves [\d.]+ in the frame after a gap of \d+ ms; its one-frame budget is [\d.]+; cap the loop's time step at 67 ms or less$/)]));
  });

  const intros = (["choreo", "live", "scroll"] as const).map((kind): ClockPage => ({ kind, cap: 0.05, loop: "intro" }));
  it.each(intros.map((c) => [c.kind, c] as const))("a %s page that slides a part in at load, before the input, passes with a cap and fails with none", async (_, c) => {
    expect(await steps(c)).toEqual([]);
    expect(await steps({ ...c, introCap: 100 })).toEqual([expect.stringMatching(/^envelope: time step: c moves [\d.]+ in the frame after a gap of \d+ ms; /)]);
  });

  // The intro is over before the first tick. A gap in it says nothing of the move the scroll starts.
  it("a head that slides in at load and hides as the page scrolls passes with a cap, and fails when only the hiding has none", async () => {
    const step = async (hideCap: number) => (await linesOf(headPage(root, `head-${written++}`, { hideCap }), "envelope")).filter((l) => l.startsWith("envelope: time step:"));
    expect(await step(0.05)).toEqual([]);
    expect(await step(100)).toEqual(["head", "seen"].map((n) => expect.stringMatching(new RegExp(`^envelope: time step: ${n} moves [\\d.]+ in the frame after a gap of \\d+ ms; `))));
  });

  it("a page whose values stay within their units' floors fails: nothing tested its time step", async () => {
    const tiny = planted("idle-good", { state: "s.values = { y: s.values.y / 1000 }; s.units = { y: 'px' };" });
    expect(await linesOf(tiny, "envelope")).toEqual(["envelope: time step: no value moves further than its unit's floor, so nothing tested the page's time step"]);
  });

  it("such a page whose loop starts late gets the same line: the gate waits for its frames", async () => {
    const tiny = planted("idle-good", { state: "s.values = { y: s.values.y / 1000 }; s.units = { y: 'px' };", run: "if (live) { const raf = requestAnimationFrame.bind(window); let held = []; window.requestAnimationFrame = (f) => (held ? held.push(f) : raf(f)); setTimeout(() => { const late = held; held = null; late.forEach((f) => raf(f)); }, 800); }" });
    expect(await linesOf(tiny, "envelope")).toEqual(["envelope: time step: no value moves further than its unit's floor, so nothing tested the page's time step"]);
  });

  it("a value that changes in the first frame the page ever runs has moved", async () => {
    // The hint goes at the first press. The page runs no frame before it.
    const hint = 'const gone = live ? window.pressed : s.values.b0 > 0; s.values = { ...s.values, hint: gone ? 0 : 1 }; s.units = { ...s.units, hint: "index" };';
    const lines = await linesOf(planted("choreo-good", { state: hint, run: 'addEventListener("pointerdown", () => { window.pressed = true; }, true);' }), "envelope");
    // Its one-frame change is a pop, and no more is wrong with it.
    expect(lines).toEqual([expect.stringMatching(/^envelope: hint at 250 ms covers 100% of its whole change in the one frame after 250 ms; that is a pop$/)]);
  });

  /** Loops that the clock gap could bring back to where they were. */
  const LOOPS: [string, string][] = [
    ...[1.6, 2, 2.4, 4].map((s): [string, string] => [`a bob of period ${s} s`, `20 * Math.sin(2 * Math.PI * t / ${s})`]),
    ["a hop of 1.2 s in each 2 s", "160 * 4 * Math.max(0, (t % 2) / 1.2 * (1 - (t % 2) / 1.2))"],
    ["a marquee", "60 * t"],
  ];
  const ofLoop = async (at: string, step: NonNullable<LoopPage["step"]>) => (await linesOf(loopPage(root, `loop-${written++}`, { at, step, draw: 'el.style.transform = "translateY(" + v + "px)";' }), "envelope")).filter((l) => l.startsWith("envelope: time step:"));
  it.each(LOOPS.flatMap(([what, at]) => (["uncapped", "capped150", "guarded"] as const).map((step) => [what, step, at] as const)))("%s, %s, fails", async (_what, step, at) => {
    expect(await ofLoop(at, step)).toEqual([expect.stringMatching(/^envelope: time step: v moves [\d.]+ in the frame after a gap of \d+ ms; its one-frame budget is [\d.]+; cap the loop's time step at 67 ms or less$/)]);
  });
  it.each(LOOPS.flatMap(([what, at]) => (["capped", "capped67"] as const).map((step) => [what, step, at] as const)))("%s, %s, passes", async (_what, step, at) => {
    expect(await ofLoop(at, step)).toEqual([]);
  });

  it("a flick of 40 ms that the gap in another move jumps over passes, and fails when the live page never plays it", async () => {
    // It goes out and back while b0 passes 60 px on its way to 200, where b0 makes 20 px a frame.
    const flick = (plays: string) => planted("choreo-good", { state: `const up = ${plays} ? Math.max(0, 40 - 2 * Math.abs(s.values.b0 - 60)) : 0; s.values = { ...s.values, f: up }; s.units = { ...s.units, f: "px" };` });
    const step = async (page: string) => (await linesOf(page, "envelope")).filter((l) => l.startsWith("envelope: time step:"));
    expect(await step(flick("true"))).toEqual([]);
    expect(await step(flick("!live"))).toEqual([expect.stringMatching(/^envelope: time step: f moves under \?seek, but never in the live run, /)]);
  });

  it("moves that are over within 4 frames are named in a note: no gap shows their time step", async () => {
    const v = await kindGate(clockPage(root, `clock-${written++}`, { kind: "choreo", cap: 100, slideS: 0.09 }), { only: ["envelope"] });
    expect(v.failures.filter((l) => l.includes("time step"))).toEqual([]);
    expect(v.notes).toContain("note: time step: each move is over within 4 frames of its fastest step, so nothing shows whether the page caps its step (a, b)");
  });

  it("a value that only ?seek moves fails, unless the page names it in unjudged", async () => {
    const seekOnly = "if (!live) s.values = { ...s.values, plan: Math.min(1, window.t0 ?? 0) }; else s.values = { ...s.values, plan: 0 };";
    const draw = "window.t0 = t;";
    expect(await linesOf(planted("choreo-good", { draw, state: seekOnly }), "envelope")).toEqual(["envelope: time step: plan moves under ?seek, but never in the live run, so nothing tested its time step; play it there too (or name it in unjudged when only a visitor starts it)"]);
    expect(await linesOf(planted("choreo-good", { draw, state: `${seekOnly} return { ...s, unjudged: ["plan"] };` }), "envelope", "loopStopsAtRest")).toEqual([]);
  });
});

describe.concurrent("the live page under reduced motion", () => {
  it.each([["choreo-good", "pointerdown"], ["sim-tap-loop", "pointerup"], ["live-good", "pointerdown"]])("%s that does not hear its input there fails reducedMotion", async (base, type) => {
    const found = await linesOf(planted(base, { run: `if (live && reduced) addEventListener("${type}", (e) => e.stopImmediatePropagation(), true);` }), "reducedMotion");
    expect(found.length).toBeGreaterThan(0);
    for (const line of found) expect(line).toMatch(/^reducedMotion: \w+ answers the input under \?seek, but never on the live page under reduced motion; input still answers under reduced motion$/);
  });

  // A page may report its values only once it has loaded something, or from its first frame on.
  const LATE = [["0.12 s after it loads", 'if (live) addEventListener("load", () => setTimeout(() => { window.ready = true; }, 120));'], ["in its first frame", "requestAnimationFrame(() => { window.ready = true; });"]] as const;
  it.each(LATE)("a page whose values come %s passes, and fails when it does not hear its input there", async (_when, ready) => {
    const page = (deaf: string) => linesOf(planted("choreo-good", { state: "if (live && !window.ready) s.values = {};", run: ready + deaf }), "reducedMotion");
    expect(await page("")).toEqual([]);
    expect(await page('if (live && reduced) addEventListener("pointerdown", (e) => e.stopImmediatePropagation(), true);')).toEqual(["b0", "b1", "b2"].map((n) => `reducedMotion: ${n} answers the input under ?seek, but never on the live page under reduced motion; input still answers under reduced motion`));
  });

  it("a value that comes up with its answer there passes", async () => {
    const toast = "const up = s.values.b0 > 0; if (up || !live) s.values = { ...s.values, count: up ? 1 : 0 }; s.units = { ...s.units, count: 'index' };";
    expect(await linesOf(planted("choreo-good", { state: toast }), "reducedMotion")).toEqual([]);
  });

  it("a page whose pointer moves on for 2 s after its motion ended passes, and fails when a value moves there live", async () => {
    const page = (state: string) => {
      const file = planted("choreo-good", { state });
      writeFileSync(file, readFileSync(file, "utf8").replace('<meta name="motion-kit-kind" content="choreo">', '<meta name="motion-kit-bar" content="hover">'));
      const hover = Array.from({ length: 150 }, (_, i) => [500 + ((i + 2) * 1000) / 60, 640 + i, 360, 0]);
      writeFileSync(path.join(path.dirname(file), "bar.json"), JSON.stringify({ kinds: ["choreo"], name: "hover" }));
      writeFileSync(path.join(path.dirname(file), "trace.json"), JSON.stringify({ input: { kind: "pointer", samples: [[500, 640, 360, 1], [500 + 1000 / 60, 640, 360, 0], ...hover] } }));
      return linesOf(file, "reducedMotion");
    };
    expect(await page("")).toEqual([]);
    const creep = "s.values = { ...s.values, creep: live && reduced ? performance.now() / 10 : 0 }; s.units = { ...s.units, creep: 'px' };";
    expect(await page(creep)).toEqual(["reducedMotion: creep still moves 500 ms after the input ends on the live page under reduced motion, where ?seek holds it still"]);
  });

  it.each(BASES)("%s that throws there only fails reducedMotion", async (base) => {
    expect(await linesOf(planted(base, { run: 'if (live && reduced) reportError(new Error("planted"));' }), "reducedMotion")).toEqual(["reducedMotion: pageerror: planted (the live run under reduced motion)"]);
  });

  it.each(BASES)("%s passes", async (base) => {
    expect(await linesOf(planted(base, {}), "reducedMotion")).toEqual([]);
  });

  it("an error that comes late there is heard, though the page without reduced motion takes longer to read", async () => {
    const slow = "if (!live && !reduced) { let q = 0; for (let i = 0; i < 1e6; i++) q += Math.sqrt(i); window.q = q; }";
    const found = await linesOf(planted("choreo-good", { draw: slow, run: 'if (reduced) setTimeout(() => reportError(new Error("planted")), 300);' }), "reducedMotion");
    expect(found).toEqual([expect.stringMatching(/^reducedMotion: pageerror: planted \(the (live )?run under reduced motion\)$/)]);
  });

  // A value that no live page gives a number for is told of once, by the checks of the page without reduced motion.
  const GONE: [string, (name: string) => string, string][] = [
    ["is NaN", (n) => `s.values = { ...s.values, ${n}: NaN };`, "NaN"],
    ["is never reported", (n) => `s.values = { ...s.values }; delete s.values.${n};`, "never reported"],
  ];
  it.each(BASES.flatMap(([base, name]) => GONE.map(([what, how, is]) => [base, name, what, how(name), is] as const)))("%s whose %s %s there only fails reducedMotion", async (base, name, _what, how, is) => {
    expect(await linesOf(planted(base, { state: `if (live && reduced) { ${how} }` }), "reducedMotion")).toEqual([expect.stringMatching(new RegExp(`^reducedMotion: ${name} is ${is} on the live page under reduced motion, where \\?seek holds a number for it$`))]);
    expect(await linesOf(planted(base, { state: `if (live) { ${how} }` }), "reducedMotion")).toEqual([]);
  });
  it.each(BASES.slice(1))("%s whose %s is NaN there for one frame fails reducedMotion", async (base, name) => {
    expect(await linesOf(planted(base, { state: `if (live && reduced && moving) s.values = { ...s.values, ${name}: NaN };` }), "reducedMotion")).toEqual([`reducedMotion: ${name} is NaN on the live page under reduced motion, where ?seek holds a number for it`]);
  });

  it.each((["choreo", "live"] as const).map((kind) => [kind] as const))("a %s page whose live loop never asks for reduced motion fails it, and one that asks passes", async (kind) => {
    const page = (deafToReduced: boolean) => linesOf(clockPage(root, `clock-${written++}`, { kind, cap: 0.05, slideS: 1.5, deafToReduced }), "reducedMotion");
    expect(await page(true)).toContain("reducedMotion: b still moves 500 ms after the input ends on the live page under reduced motion, where ?seek holds it still");
    expect(await page(false)).toEqual([]);
  });

  // The gate taps this page once more under ?seek. What that second tap moves says nothing of the page after the first.
  it("and so does one that a second tap turns back", async () => {
    const page = planted("choreo-good", {});
    const script = path.join(path.dirname(page), "choreo.js");
    const slow = readFileSync(script, "utf8").replace("slideS: 0.4,", "slideS: 1.2,");
    expect(slow).toContain("slideS: 1.2,");
    writeFileSync(script, slow);
    writeFileSync(page, readFileSync(page, "utf8").replace("<script", '<script>if (!/seek/.test(location.search)) window.matchMedia = () => ({ matches: false });</script><script'));
    expect(await linesOf(page, "reducedMotion")).toEqual(["b0", "b1", "b2"].map((n) => `reducedMotion: ${n} still moves 500 ms after the input ends on the live page under reduced motion, where ?seek holds it still`));
  });

  it("a fade that ?seek still shows after the input may take longer on a page that draws slowly", async () => {
    expect(await linesOf(headPage(root, `head-${written++}`, { busyMs: 150 }), "reducedMotion")).toEqual([]);
  });

  it("values that come with the first frame, which the tap starts, answer it", async () => {
    const page = planted("choreo-good", { state: "if (live && !window.pressed) s.values = {};", run: 'addEventListener("pointerdown", () => { window.pressed = true; });' });
    expect(await linesOf(page, "reducedMotion")).toEqual([]);
  });

  it.each(RESTING)("%s with a value that only ?seek stops fails reducedMotion", async (base) => {
    const creep = "s.values = { ...s.values, creep: live && reduced ? performance.now() / 10 : 0 }; s.units = { ...s.units, creep: 'px' };";
    expect(await linesOf(planted(base, { state: creep }), "reducedMotion")).toEqual(["reducedMotion: creep still moves 500 ms after the input ends on the live page under reduced motion, where ?seek holds it still"]);
  });

  it.each([["choreo-good", "pointerdown"], ["live-good", "pointerdown"], ["scroll-good", "scroll"]])("%s whose __state() throws there after the input fails with a verdict", async (base, type) => {
    const page = planted(base, { state: 'if (live && reduced && window.played) throw new Error("no card");', run: `addEventListener("${type}", () => { window.played = true; }, true);` });
    expect(await kindGate(page, { only: ["reducedMotion"] })).toMatchObject({ status: "failed", failures: ["reducedMotion: the live page throws under reduced motion: Error: no card"] });
  });

  it("a page that plays its motion there all the same is told of its values, not of parts no value reports", async () => {
    const page = planted("choreo-good", { run: "" });
    writeFileSync(page, readFileSync(page, "utf8").replace("<script", "<script>const mm = window.matchMedia.bind(window); window.matchMedia = (q) => (/reduced-motion/.test(q) ? { matches: false } : mm(q));</script><script"));
    const found = await linesOf(page, "reducedMotion");
    expect(found.length).toBeGreaterThan(0);
    for (const line of found) expect(line).toMatch(/^reducedMotion: b\d (still moves|answers)/);
  });

  it("a hook that throws there is the page's fault, not a check that could not run", async () => {
    const v = await kindGate(planted("choreo-good", { draw: 'if (reduced && t > 1) throw new Error("no picture");' }), { only: ["reducedMotion"] });
    expect(v).toMatchObject({ status: "failed", failures: ["reducedMotion: the page throws under reduced motion: Error: no picture"] });
  });
});

describe.concurrent("a page that never answers", () => {
  const hung = (name: string, script: string) => {
    const file = path.join(root, `${name}.html`);
    writeFileSync(file, `<body><script>window.__state = () => ({ values: { a: 1 } }); window.__seek = () => {}; ${script}</script>`);
    return file;
  };
  const LATE = /could not run: the page did not answer in 1 s; an endless loop\?$/;

  it("an endless loop in __seek ends each check with the reason, and the page closes", async () => {
    const p = await openPage(hung("seek", "window.__seek = (ms) => { while (ms > 100); };"), { answerMs: 1000 });
    const v = await runChecks({ frames: () => p.frames(0, 500).then(() => []), state: () => p.state().then(() => []) });
    expect(v).toEqual({ status: "partial", failures: [expect.stringMatching(LATE), expect.stringMatching(LATE)] });
    await p.close();
  });

  it("and so does one in a frame, while the screen is read", async () => {
    // The frames are read first. It hangs as the first of them is drawn again for its picture.
    const p = await openPage(hung("frame", "let read = false; window.__seek = (ms) => { read ||= ms > 400; if (read && ms < 100) requestAnimationFrame(() => { for (;;); }); };"), { answerMs: 1000 });
    const v = await runChecks({ drawn: () => unseen(p, { input: null, spanMs: 500 }) });
    expect(v).toEqual({ status: "partial", failures: [expect.stringMatching(LATE)] });
    await p.close();
  });

  it("and so does one in a press", async () => {
    const p = await openPage(hung("press", 'addEventListener("pointerdown", () => { for (;;); });'), { answerMs: 1000, seek: false });
    const v = await runChecks({ press: () => p.page.mouse.down().then(() => []) });
    expect(v).toEqual({ status: "partial", failures: [expect.stringMatching(LATE)] });
    await p.close();
  });
});
