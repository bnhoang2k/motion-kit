import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import { type Bob, bobPage } from "./bob-pages.ts";
import { drawsPage } from "./draw-pages.ts";
import { type Tween, tweenPage } from "./tween-pages.ts";
import { ruleLines } from "./rest-pages.ts";
import "./sweep-priority.ts";
import { expectFault, PAGES } from "./gate-shared.ts";

/**
 * The choreo and sim style sweep: the shared rules that read a caused sequence (envelope's pops and fades inside it,
 * the live rest after it, reduced motion's ends, repeats and held states) must hold across the class of sequences, not
 * only the fixtures that prompted them. Choreo: staggers from a near-unison 40 ms to 3 s pauses, slides from 150 ms
 * to 1 s, and each variant (a toggle, an ignored repeat, three stops, a shake, a toast). Sim: soft to stiff bounces
 * under light and heavy gravity. Bobs and shakes through their start, 2 to 20 px over 150 to 600 ms (choreo: CSS ease
 * and linear legs; sim: a half cosine, a body's smooth swing), with the turns at quarters or on evenly spaced keyframes.
 * A sim page's tile that acts out the tap with a keyframe tween (a bob or shake, 2 to 30 px over 150 to 1050 ms, CSS
 * ease, ease-in-out and linear legs, turns at quarters or on evenly spaced keyframes), named in the bar's `tweens`.
 * Honest cases must pass; each planted fault must fail its rule at every timing, on the same points. The
 * grid is sampled, with variants and slides rotated across the staggers.
 */

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-caused-sweep-"));

afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

type Knobs = Record<string, string | number>;
/** Where each swept number sits in a fixture script's MOTION block. */
const SLOTS: Record<string, RegExp> = {
  STAGGER_S: /(\n  staggerS: )[^\n]*?(, \/\/)/,
  SLIDE_S: /(\n  slideS: )[^,]*(,)/,
  GRAVITY: /(\n  gravity: )[^,]*(,)/,
  BOUNCE: /(\n  bounce: )[^\n]*?(, \/\/)/,
  CLOSE_PX: /(\n  closePx: )[^,]*(,)/,
  RIDE_FROM: /(\n  rideFromPx: )[^,]*(,)/,
};

/**
 * A copy of `base` (a fixture page) in its own folder: FAULT and VARIANT set as the fixtures set them, and each other
 * knob written into the copied script's MOTION block, where a page keeps its timings.
 */
function sweepPage(base: string, knobs: Knobs): string {
  const name = Object.entries(knobs).map(([k, v]) => `${k}-${v}`).join("_") || "base";
  const out = mkdtempSync(path.join(dir, `${base.replace(/\.html$/, "")}_${name}_`));
  const script = base.startsWith("sim") ? "sim.js" : "choreo.js";
  let js = readFileSync(path.join(PAGES, script), "utf8");
  for (const [k, v] of Object.entries(knobs)) if (SLOTS[k]) js = js.replace(SLOTS[k], `$1${v}$2`);
  writeFileSync(path.join(out, script), js);
  const set = `window.FAULT = ${JSON.stringify(knobs.FAULT ?? "")}; window.VARIANT = ${JSON.stringify(knobs.VARIANT ?? "")};`;
  const file = path.join(out, "index.html");
  writeFileSync(file, readFileSync(path.join(PAGES, base), "utf8").replace(/<script>window\.FAULT = [^<]*<\/script>/, `<script>${set}</script>`));
  return file;
}

const STAGGERS = [0.04, 0.12, 0.6, 1.5, 3];
const SLIDES = [0.15, 0.4, 1];
const VARIANTS = ["", "ignore", "cycle", "shake", "toast"];

const honest: Knobs[] = STAGGERS.flatMap((STAGGER_S, i) => [0, 1].map((j): Knobs => ({ VARIANT: VARIANTS[(i + 2 * j) % 5]!, STAGGER_S, SLIDE_S: SLIDES[(i + j) % 3]! })));

/** Each fault, the rule it fails and the line it prints, and the variant it needs. */
const FAULTS: { FAULT: string; VARIANT?: string; rule: string; line: RegExp }[] = [
  { FAULT: "set-piece", rule: "envelope", line: /^envelope: b2 at [\d.]+ ms covers 100% of its whole change in the one frame after [\d.]+ ms; that is a pop$/ },
  { FAULT: "fade-rises", rule: "envelope", line: /^envelope: o rises at [\d.]+ ms, during the fade that starts at [\d.]+ ms; fades only fall$/ },
  { FAULT: "reduced-once", rule: "reducedMotion", line: /^reducedMotion: b0 rests at 200 after the cause played again at [\d.]+ ms under reduced motion, and at 0 without it; reduced motion shows the sequence's end state$/ },
  { FAULT: "reduced-toast-skipped", VARIANT: "toast", rule: "reducedMotion", line: /^reducedMotion: b0 holds at (19\d|20\d)(\.\d+)? from [\d.]+ to [\d.]+ ms after the cause at [\d.]+ ms and comes back, but not under reduced motion; reduced motion shows a held state too$/ },
];
const faulty = STAGGERS.flatMap((STAGGER_S, i) => [0, 1].map((j) => {
  const f = FAULTS[(i + j) % FAULTS.length]!;
  return { knobs: { FAULT: f.FAULT, VARIANT: f.VARIANT ?? "", STAGGER_S, SLIDE_S: SLIDES[(i + 2 * j) % 3]! } as Knobs, rule: f.rule, line: f.line };
}));
// A live loop that sleeps when no bar is in flight stalls in every pause longer than a slide.
const stalls = [0.6, 3].map((STAGGER_S) => ({ FAULT: "live-stalls", STAGGER_S, SLIDE_S: 0.4 }));

// A close button rides a bar and the tap's spot, the viewport center, crosses its path where each later bar starts and
// where the path ends. Its side runs from 24 to 48 px. A press on it docks the bars where they are, so every case
// rests at a dock no tap reaches; that rest is the one a press on the button at rest also reaches.
const RIDE_SIDES = [24, 32, 48];
// RIDE_FROM is the button's x at the start of its path; the path is 200 px long and the spot is 640 px along, so
// each value puts the spot 0, 131 (the second bar's start), 187 (the third's) or 200 px along its path.
const RIDE_STARTS = [640, 509, 453, 440];
const riders: Knobs[] = RIDE_SIDES.flatMap((CLOSE_PX) => RIDE_STARTS.map((RIDE_FROM): Knobs => ({ VARIANT: "rider", CLOSE_PX, RIDE_FROM })));
// The planted fault: a press on the button while the bars move freezes them halfway, at each spot along the path.
const riderFreezes: Knobs[] = RIDE_SIDES.flatMap((CLOSE_PX) => RIDE_STARTS.slice(1, 3).map((RIDE_FROM): Knobs => ({ VARIANT: "rider", FAULT: "rider-freeze", CLOSE_PX, RIDE_FROM })));

const BODIES: Knobs[] = [0, 0.3, 0.7].map((BOUNCE, i) => ({ BOUNCE, GRAVITY: [1000, 3000, 2000][i]! }));

describe.concurrent("the choreo and sim style sweep", { timeout: 120_000 }, () => {
  it.each(honest.map((k) => [JSON.stringify(k), k] as const))("choreo %s passes every rule", async (_, knobs) => {
    const v = await kindGate(sweepPage("choreo-pause.html", knobs));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it.each(faulty.map((f) => [JSON.stringify(f.knobs), f] as const))("choreo %s fails its rule", async (_, f) => {
    await expectFault(sweepPage("choreo-pause.html", f.knobs), f.line);
  });

  it.each(stalls.map((k) => [JSON.stringify(k), k] as const))("choreo %s fails loopStopsAtRest", async (_, knobs) => {
    await expectFault(sweepPage("choreo-pause.html", knobs), /^loopStopsAtRest: the live page comes to rest with b\d at 0, where its \?seek frames end at 200; the live page stopped before its sequence ended, or ran past it$/);
  });

  it.each(riders.map((k) => [JSON.stringify(k), k] as const))("choreo rider %s passes interrupt", async (_, knobs) => {
    const v = await kindGate(sweepPage("choreo-rider.html", knobs));
    expect(v.failures.filter((f) => f.startsWith("interrupt:"))).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it.each(riderFreezes.map((k) => [JSON.stringify(k), k] as const))("choreo rider %s that freezes the bars fails interrupt", async (_, knobs) => {
    await expectFault(sweepPage("choreo-rider.html", knobs), /^interrupt: b\d rests at [\d.]+ after the second trigger at [\d.]+ ms, a state the page never rests at without it; a piece is stuck halfway$/);
  });

  it.each(BODIES.map((k) => [JSON.stringify(k), k] as const))("sim %s passes every rule", async (_, knobs) => {
    const v = await kindGate(sweepPage("sim-good.html", knobs));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it.each(BODIES.slice(0, 2).map((k) => [JSON.stringify(k), k] as const))("sim %s with a one-frame drop fails envelope", async (_, knobs) => {
    await expectFault(sweepPage("sim-good.html", { FAULT: "glow-pop", ...knobs }), /^envelope: fade at [\d.]+ ms covers 100% of its whole change in the one frame after [\d.]+ ms; that is a pop$/);
  });
});

// A bob 0, -a, +a, 0 (or a shake, 0, +a, -a, 0) comes back to where it started, so the envelope has no pop test for it: at
// every point of the grid it passes, and the same bob with one frame that carries two thirds of its swing (4 px at a = 3)
// fails suddenJumps, which reads the motion between its frames, though that jump is a small share of a swing of 40 px.
// Honest and jump run on the same points. Two
// leg timings: turns at a quarter and three quarters (the swing takes half the time), and evenly spaced keyframes
// (turns at a third and two thirds, so every leg takes a third). A CSS ease bob on evenly spaced keyframes at 150 ms is
// left out: its swing leg is 3 frames and the first covers 58% of it.
const PXS = [2, 3, 8, 20];
const BOB_MS = [150, 250, 350, 600];
const bobs = (eases: Bob["ease"][], legs: Bob["legs"] = "quarters", ms = BOB_MS) => PXS.flatMap((px, i) => [0, 1].map((j): Bob => ({ px, ms: ms[(i + 2 * j) % ms.length]!, ease: eases[(i + j) % eases.length]!, first: j === 0 ? -1 : 1, legs })));
const CHOREO_BOBS = [
  ...bobs(["ease", "linear"]),
  ...bobs(["ease", "linear"], "thirds", [200, 250, 350, 600]),
  { px: 3, ms: 150, ease: "linear", first: -1, legs: "thirds" } as Bob,
];
const SIM_BOBS = [...bobs(["sine"]), ...bobs(["sine"], "thirds")];
const BOB_JUMP = /^suddenJumps: b1 moves -?[\d.]+ in the frame after [\d.]+ ms, and -?[\d.]+ in its first half; no cut marks it$/;

describe.concurrent("the bob and shake style sweep", { timeout: 120_000 }, () => {
  it.each(CHOREO_BOBS.map((b) => [JSON.stringify(b), b] as const))("choreo %s passes every rule", async (_, bob) => {
    const v = await kindGate(bobPage(dir, "choreo", bob));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it.each(CHOREO_BOBS.map((b) => [JSON.stringify(b), b] as const))("choreo %s with a 2/3 swing jump fails suddenJumps", async (_, bob) => {
    await expectFault(bobPage(dir, "choreo", bob, "jump"), BOB_JUMP);
  });

  it.each(SIM_BOBS.map((b) => [JSON.stringify(b), b] as const))("sim %s passes every rule", async (_, bob) => {
    const v = await kindGate(bobPage(dir, "sim", bob));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it.each(SIM_BOBS.map((b) => [JSON.stringify(b), b] as const))("sim %s with a 2/3 swing jump fails suddenJumps", async (_, bob) => {
    await expectFault(bobPage(dir, "sim", bob, "jump"), BOB_JUMP);
  });
});

// A sim page's tile bobs or shakes beside a clean body on a keyframe tween. Named in `tweens`, it passes at every point
// of the grid; the same tween unnamed fails energyFalls wherever its legs rise above the px floor (a leg's rise in speed
// under half a px a frame is no bounce, so a 2 px tween over 1 s is no fault unnamed). Each ease leg ends at zero speed
// and the next starts at 0.4 of its mean speed, so unnamed it reads as a bounce that rises. A tween on a CSS ease on
// evenly spaced keyframes at 150 ms is a pop in its own right (3 frames a leg) and is left out, as in the bob sweep.
const TWEENS: { tween: Tween; rises: boolean }[] = [
  { tween: { px: 2, ms: 150, ease: "ease", legs: "quarters" }, rises: false },
  { tween: { px: 2, ms: 350, ease: "ease", legs: "thirds", first: 1 }, rises: true },
  { tween: { px: 2, ms: 1050, ease: "linear", legs: "thirds" }, rises: false },
  { tween: { px: 6, ms: 150, ease: "ease", legs: "quarters" }, rises: true },
  { tween: { px: 6, ms: 350, ease: "ease-in-out", legs: "thirds", first: 1 }, rises: false },
  { tween: { px: 6, ms: 700, ease: "ease", legs: "thirds" }, rises: true },
  { tween: { px: 14, ms: 150, ease: "ease-in-out", legs: "quarters", first: 1 }, rises: true },
  { tween: { px: 14, ms: 700, ease: "linear", legs: "thirds" }, rises: true },
  { tween: { px: 14, ms: 1050, ease: "ease", legs: "thirds", first: 1 }, rises: true },
  { tween: { px: 30, ms: 350, ease: "linear", legs: "thirds" }, rises: true },
  { tween: { px: 30, ms: 700, ease: "ease-in-out", legs: "quarters", first: 1 }, rises: false },
  { tween: { px: 30, ms: 1050, ease: "ease", legs: "quarters" }, rises: true },
];
const TWEEN_RISES = /^energyFalls: t leaves its turn at [\d.]+ ms at [\d.]+ a frame, faster than it arrived \([\d.]+\); a bounce never rises$/;

describe.concurrent("the tween style sweep", () => {
  it.each(TWEENS.map((c) => [JSON.stringify(c.tween), c.tween] as const))("sim, tile %s named in tweens passes every rule", async (_, tween) => {
    const v = await kindGate(tweenPage(dir, tween, "", ["t"]));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it.each(TWEENS.filter((c) => c.rises).map((c) => [JSON.stringify(c.tween), c.tween] as const))("sim, tile %s unnamed fails energyFalls", async (_, tween) => {
    const v = await kindGate(tweenPage(dir, tween));
    expect(v.failures).toEqual([expect.stringMatching(TWEEN_RISES)]);
  });

  // The four points whose rise is under the px floor are no fault unnamed: the guard is not what lets them pass.
  it.each(TWEENS.filter((c) => !c.rises).map((c) => [JSON.stringify(c.tween), c.tween] as const))("sim, tile %s unnamed passes: its rise is under the px floor", async (_, tween) => {
    const v = await kindGate(tweenPage(dir, tween));
    expect(v.failures).toEqual([]);
  });

  // The guard's own planted faults, at every point of the grid: a tween that ends away or is thrown, one whose second
  // swing goes twice as far as its first, and one that pops.
  const GUARD: [fault: string, line: RegExp, rules: string[]][] = [
    ["tween-away", /^tweens: t ends at -?[\d.]+ after the cause at [\d.]+ ms, not at 0 where it was just before it; /, ["tweens"]],
    ["tween-grows", /^tweens: t swings further from home at [\d.]+ ms \([\d.]+ after [\d.]+\); a tween's swings never grow$/, ["tweens"]],
    // A tween that comes home (a bob) has no pop share in the envelope; the sub-step read fails its pop instead.
    ["tween-pop", /^(envelope: t at [\d.]+ ms covers \d+% of its whole change in the one frame after [\d.]+ ms; that is a pop|suddenJumps: t moves -?[\d.]+ in the frame after [\d.]+ ms, and -?[\d.]+ in its first half; no cut marks it)$/, ["envelope", "suddenJumps"]],
  ];
  it.each(TWEENS.flatMap((c) => GUARD.map(([fault, line, rules]) => [fault, JSON.stringify(c.tween), c.tween, line, rules] as const)))("sim, tile with %s %s named in tweens fails", async (fault, _, tween, line, rules) => {
    await expectFault(tweenPage(dir, tween, fault, ["t"]), line, rules);
  });
});

/**
 * The seed contract for the rest compare on a choreo page: a tap cuts a deck of tiles by a random number of slots, throws chips
 * to random distances, fades bubbles in after random gaps, tosses a card to a random tilt on a spring that overshoots, or pops a
 * badge after a random delay. The page draws from a seeded stream, the same in live play as under `?seek`, reseeded at the tap, so
 * it passes loopStopsAtRest at three seeds.
 */
describe.concurrent("the seed contract: a choreo page that draws seeded random values passes loopStopsAtRest", { timeout: 120_000 }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-seeded-choreo-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const cases = (["deck", "scatter", "gaps", "tilt", "pop"] as const).flatMap((scene) => [1, 7, 23].map((seed) => [scene, seed] as const));
  it.each(cases)("a choreo %s page at seed %i", async (scene, seed) => {
    expect(await ruleLines(drawsPage(root, `${scene}-seed-${seed}`, { kind: "choreo", scene, seed }), ["loopStopsAtRest"])).toEqual([]);
  });
});
