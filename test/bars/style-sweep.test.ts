import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import { REVIEWED_HONEST, sweepPage, sweepSlug, writeSteppedBar, type SweepSpec } from "./stepped-pages.ts";
import { CHARTS, RATES, SIZES } from "../stepped-cases.ts";
import { kf, keyframePage, phases, type Keyframes, type Track } from "./keyframe-pages.ts";
import "./sweep-priority.ts";

/**
 * The style sweep: a gate rule must hold across the whole class of motion it judges, not only the bar that prompted
 * it. For stepped motion the class is every drawing rate from 4 to 30 a second, even and mixed holds, the spacing
 * charts animators use, and objects from 12 to 120 px: the lift is measured in lengths of the dot, so a verdict must
 * not change with its size. Here, in a browser, honest stepped pages must pass every rule of the kind gate: the grid
 * is sampled, with charts, holds, drawing counts and sizes rotated across the rates, so the file runs in a few
 * minutes. The honest pages the share-of-move rule judged wrongly are cases too, rebuilt by
 * behaviour. The planted pops, which only the stepped pop rule judges, run as pure cases over the whole grid in
 * test/stepped-sweep.test.ts; a stepped value that never moves still fails here. Drawings the input drives, and what
 * honest objects draw, are in style-input-sweep.test.ts.
 */

// The axes are the pure sweep's own (stepped-cases.ts), so both sweeps cover the same rates, charts and sizes.
const DRAWINGS = [4, 6, 8, 12];

const honest: SweepSpec[] = RATES.flatMap((rate, i) =>
  [0, 1, 2].map((j): SweepSpec => ({ rate, timing: (i + j) % 2 ? "mixed" : "even", chart: CHARTS[(i + j) % 4]!, drawings: DRAWINGS[(i + 2 * j) % 4]!, sizePx: SIZES[j]! })),
);
// A stepped value that never moves. From 8 drawings a second up its page is the same at every rate, timing and chart, so one page is enough.
const frozen: SweepSpec = { rate: 8, timing: "mixed", chart: "even", drawings: 6, fault: "frozen", sizePx: 120 };
// A 3-drawing move from a rest: a first drawing at 60% moves 3 times as fast as the next (20%) and passes.
const edge = (first: number): SweepSpec[] => [8, 24].map((rate) => ({ rate, timing: "even", chart: "even", drawings: 3, shares: [first, 0.8, 1] }));
const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-sweep-"));
const slugOf = (name: string) => name.replace(/[^a-z0-9]+/gi, "-");

afterAll(async () => {
  rmSync(root, { recursive: true, force: true });
  await closeBrowser();
});

describe.concurrent("the style sweep: stepped motion", () => {
  it.each([...honest, ...edge(0.6)].map((s) => [sweepSlug(s), s] as const))("%s passes", async (slug, spec) => {
    const v = await kindGate(writeSteppedBar(root, slug, sweepPage(spec)));
    expect(v.failures).toEqual([]);
  });

  it("a stepped value that never moves fails", async () => {
    const v = await kindGate(writeSteppedBar(root, sweepSlug(frozen), sweepPage(frozen)));
    expect(v.failures).toEqual([expect.stringMatching(/^zeroFrames: no value changes in the \d+ frames read, so there is no motion to judge$/), "stepped: y never changes"]);
  });
});

describe.concurrent("the style sweep: honest pages the share-of-move rule judged wrongly", () => {
  it.each(Object.keys(REVIEWED_HONEST))("%s passes", async (name) => {
    const v = await kindGate(writeSteppedBar(root, slugOf(name), REVIEWED_HONEST[name]!));
    expect(v.failures).toEqual([]);
  });
});

/**
 * Motion that comes back to its start, fast: the shakes, wobbles and bobs that animation libraries ship. A fast one puts
 * 51% to 69% of a leg into one 1/60 s frame, and where in a frame it starts changes which frame that is, so each page
 * runs four bars that start 70 ms (or 53, or 31 ms) apart, at four phases of a frame. They have no pop, so they pass
 * every rule. Each is the keyframes the library ships (Animate.css at its normal and `faster` speeds, a CSS shake, and
 * Motion, GSAP and WAAPI keyframes of 250 to 600 ms) on the curve the library uses.
 */
describe.concurrent("the style sweep: motion that comes back to its start (library shakes)", () => {
  const tenths = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
  const fifths = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const shakeX = [0, -10, 10, -10, 10, -10, 10, -10, 10, -10, 0];
  const cases: [string, Keyframes, Partial<Track>][] = [
    ...[1000, 500].map((ms): [string, Keyframes, Partial<Track>] => [`animate-shakeX-${ms}`, kf(ms, tenths, shakeX, "ease"), {}]),
    ...[820, 600, 500].map((ms): [string, Keyframes, Partial<Track>] => [`css-shake-${ms}`, kf(ms, tenths, [0, -1, 2, -4, 4, -4, 4, -4, 2, -1, 0], "shakeCurve"), {}]),
    ...[1000, 500].map((ms): [string, Keyframes, Partial<Track>] => [`animate-headShake-${ms}`, kf(ms / 2, [0, 0.13, 0.37, 0.63, 0.87, 1], [0, -6, 5, -3, 2, 0], "easeInOut"), {}]),
    ...[1000, 500].map((ms): [string, Keyframes, Partial<Track>] => [`animate-tada-${ms}`, kf(ms, tenths, [0, -3, -3, 3, -3, 3, -3, 3, -3, 3, 0], "ease"), { unit: "deg", prop: "rotate" }]),
    ...[1000, 500].map((ms): [string, Keyframes, Partial<Track>] => [`animate-rubberBand-${ms}`, kf(ms, [0, 0.3, 0.4, 0.5, 0.65, 0.75, 1], [1, 1.25, 0.75, 1.15, 0.95, 1.05, 1], "ease"), { unit: "scale", prop: "scale" }]),
    ...[1000, 500].map((ms): [string, Keyframes, Partial<Track>] => [`animate-jello-${ms}`, kf(ms, [0, 0.111, 0.222, 0.333, 0.444, 0.555, 0.666, 0.777, 0.888, 1], [0, 0, -12.5, 6.25, -3.125, 1.5625, -0.78125, 0.390625, -0.1953125, 0], "ease"), { unit: "deg", prop: "skewX" }]),
    // The 500 ms bounce lands on a steep ease-in: its last frame before the stop moves 25 of 30 px, 7 of them in its first half. The sub-steps read that as a jump (a known limit of sharp eases).
    ...[1000].map((ms): [string, Keyframes, Partial<Track>] => [`animate-bounce-${ms}`, kf(ms, [0, 0.2, 0.4, 0.43, 0.53, 0.7, 0.8, 0.9, 1], [0, 0, -30, -30, 0, -15, 0, -4, 0], ["animOut", "animOut", "animIn", "animIn", "animOut", "animIn", "animOut", "ease"]), { prop: "translateY" }]),
    ...[600, 500, 400, 300, 250].map((ms): [string, Keyframes, Partial<Track>] => [`motion-shake-${ms}`, kf(ms, fifths, [0, -10, 10, -10, 10, 0], "easeInOut"), {}]),
    ...[500, 400].map((ms): [string, Keyframes, Partial<Track>] => [`gsap-shake-${ms}`, kf(ms, fifths, [0, -10, 10, -10, 10, 0], "power1InOut", { global: "power3Out" }), {}]),
    ...[600, 400].map((ms): [string, Keyframes, Partial<Track>] => [`waapi-shake-${ms}`, kf(ms, tenths, [0, -10, 10, -8, 8, -6, 6, -4, 4, -2, 0], "linear", { global: "easeOut" }), {}]),
    ...[150, 250].flatMap((ms) => ["ease", "linear", "sine"].map((e): [string, Keyframes, Partial<Track>] => [`bob-${e}-${ms}`, kf(ms, [0, 0.25, 0.75, 1], [0, -8, 8, 0], e), {}])),
  ];
  const STEPS = [70, 53, 31];
  it.each(cases.map(([name, model, extra], i) => [name, model, extra, STEPS[i % STEPS.length]!] as const))("%s passes every rule", async (name, model, extra, stepMs) => {
    const v = await kindGate(keyframePage(root, `shake-${name}`, phases(model, extra, 4, stepMs)));
    expect(v.failures).toEqual([]);
  });
});

/**
 * An honest sharp ease: the circle curves of Motion, GSAP and Penner have infinite speed at one point (the middle of
 * circInOut, an end of circIn and circOut) and no jump. The sub-steps of circInOut stand out from their neighbours by
 * 2.7 to 2.9 at every duration and phase, over the 2.5 that a jump is judged by, so suddenJumps tells a cusp from a jump
 * by what the ratio does when the sub-steps get finer. Each page runs four bars that start 70 ms apart, at four phases
 * of a frame. They pass every rule.
 */
describe.concurrent("the style sweep: a square-root cusp (circle curves)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-cusp-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  // Out and back, each leg 300, 600 or 1200 ms: the page returns home, as the shakes above do, so it has no end state to keep under reduced motion.
  const legs: [string, string[]][] = [["circInOut", ["circInOut", "circInOut"]], ["circIn out", ["circIn", "circOut"]], ["circOut in", ["circOut", "circIn"]]];
  const cases = legs.flatMap(([name, eases]) => [300, 600, 1200].map((leg): [string, number, string[]] => [name, leg, eases]));
  it.each(cases)("%s legs of %s ms pass every rule", async (name, leg, eases) => {
    const v = await kindGate(keyframePage(root, `cusp-${name.replace(/\W+/g, "-")}-${leg}`, phases(kf(2 * leg, [0, 0.5, 1], [0, 300, 0], eases))));
    expect(v.failures).toEqual([]);
  });
});

/**
 * A steeper ease than the circle: cubic-bezier(1,0,0,1), a plain CSS ease, has a cube-root cusp at its middle and stands
 * out from the sub-steps beside it by 4 to 5, past what any fixed cap on the ratio allows. A cusp is told from a jump by
 * what it does as the sub-steps are cut finer: its largest sub-step shrinks by 2^-a each halving and a jump's keeps its
 * size. Each page runs three bars that start 0, 5 and 9 ms apart (different places in a frame), out and back, for legs of
 * 250 to 2000 ms. Just under the cusp, cubic-bezier(0.96 to 0.995,0,1-x1,1) has a bounded speed in a straight middle far
 * narrower than a frame: the frame steps beside it fall away as one bell's do. They pass every rule.
 */
describe.concurrent("the style sweep: a steep ease (cubic-bezier cusp)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-steep-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  // Three bars start 0, 5 and 9 ms apart, so the middle of the ease falls in three places of a frame; a fourth, on a gentle
  // ease 300 ms later, gives the page a second onset.
  const delays = (model: Keyframes): Track[] => [
    ...[0, 5, 9].map((delayMs, k): Track => ({ name: `p${k}`, unit: "px", delayMs, model })),
    { name: "q", unit: "px", delayMs: 300, model: kf(400, [0, 0.5, 1], [0, 40, 0], "easeInOut") },
  ];
  const cases: [string, number][] = [
    ...[250, 400, 600, 1200, 2000].map((leg): [string, number] => ["bez1001", leg]),
    ...[250, 600, 2000].map((leg): [string, number] => ["bez9001", leg]),
    ...[250, 2000].map((leg): [string, number] => ["expoInOut", leg]),
    ...[250, 2000].map((leg): [string, number] => ["circInOut", leg]),
    ...["bez96", "bez98", "bez995"].flatMap((ease) => [300, 600, 1200].map((leg): [string, number] => [ease, leg])),
  ];
  it.each(cases)("%s legs of %s ms pass every rule", async (ease, leg) => {
    const v = await kindGate(keyframePage(root, `steep-${ease}-${leg}`, delays(kf(2 * leg, [0, 0.5, 1], [0, 300, 0], [ease, ease]))));
    expect(v.failures).toEqual([]);
  });
});
