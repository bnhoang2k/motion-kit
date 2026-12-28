import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import "./sweep-priority.ts";
import { holdPage } from "./hold-pages.ts";
import { scrollPage } from "./scroll-pairs.ts";
import { failing, linesOf, readable } from "./gate-shared.ts";

afterAll(async () => {
  await closeBrowser();
});

/**
 * Pages for the fixes to the four causes of wrong verdicts in object-sweep.test.ts: 130 pages per area built from the
 * rules alone, in twin pairs. Scroll pairs: fixed and in-flow movers, parallax from 0.2 to 1.5 times the scroll, headers
 * beside movers, flat, gradient and textured backgrounds, objects at the viewport's edges. Tight boxes: boxes cut by
 * each edge, slivers, text, halos, rotating and pulsing shapes, and box-spike causes. Holds: key holds of 100 to 250 ms,
 * snaps, pose-to-pose loops, stop-motion, cycles read from mid-motion, entrances at load. Honest pages pass every rule;
 * faulty ones fail the rule that names their fault. The pages share one runner, kinds/mk.js. The hold pages are written
 * from hold-pages.ts, and the faulty scroll pages from their honest twins (scroll-pairs.ts).
 */
const REVIEW3: Record<"scroll" | "tight" | "holds", { honest: string[]; faulty: [string, string][] }> = {
  scroll: {
    honest: ["p01h", "p02h", "p03h", "p04h", "p05h", "p06h", "p07h", "p08h", "p09h", "p10h", "p11h", "p12h", "p13h", "p14h", "p15h", "p16h", "p17h", "p18h", "p19h", "p20h"],
    faulty: [["p01f", "drawn"], ["p02f", "drawn"], ["p03f", "drawn"], ["p04f", "drawn"], ["p05f", "drawn"], ["p06f", "drawn"], ["p07f", "drawn"], ["p08f", "drawn"], ["p09f", "drawn"], ["p10f", "drawn"], ["p11f", "drawn"], ["p12f", "drawn"], ["p13f", "drawn"], ["p14f", "drawn"], ["p15f", "drawn"], ["p16f", "drawn"], ["p17f", "drawn"], ["p18f", "drawn"], ["p19f", "drawn"], ["p20f", "drawn"]],
  },
  tight: {
    honest: ["s01h-ticker-x-and-bob", "s02h-ticker-x-and-width", "s03h-ticker-skip-in-value", "s04h-sprite-x-and-index", "s05h-live-thumb-snap-reported", "s06h-jump-at-cut", "t01h-topcut-widebar", "t02h-leftcut-tallbar", "t03h-rightcut-sliver-dot", "t04h-bottomcut-1px-bar", "t05h-bottomcut-cap-sideways", "t06h-canvas-sprite-enters", "t06u-canvas-sprite-enters", "t07h-canvas-glow-halo", "t09h-text-gyp-span", "t09h-text-hello-span", "t09h-text-now-span", "t10h-text-typography-vertical", "t13h-rotating-rounded-square", "t15h-scale-pulse", "t16h-fast-dot", "t17h-slow-dot", "t18h-sweep-in-still-box", "t19h-shadow-halo"],
    faulty: [["s01f-ticker-bob-only", "objects"], ["s02f-ticker-width-only", "objects"], ["s03f-ticker-skip-unexplained", "objects"], ["s04f-sprite-index-only", "objects"], ["s05f-live-thumb-snap-unreported", "objects"], ["s06f-jump-no-cut", "envelope"], ["t01f-topcut-widebar", "drawn"], ["t02f-leftcut-tallbar", "drawn"], ["t03f-rightcut-sliver-dot", "drawn"], ["t04f-bottomcut-1px-bar", "drawn"], ["t05f-bottomcut-cap-sideways", "drawn"], ["t06f-canvas-sprite-enters", "drawn"], ["t07f-canvas-glow-halo", "drawn"], ["t09f-text-now-tall-linebox", "drawn"], ["t13f-rotating-rounded-square", "drawn"], ["t15f-scale-pulse", "drawn"], ["t16f-fast-dot", "drawn"], ["t16g-fast-dot-3x-along", "drawn"], ["t17f-slow-dot", "drawn"], ["t18f-sweep-in-still-box", "drawn"], ["t19f-shadow-halo", "drawn"], ["t19g-shadow-halo-2x-up", "drawn"]],
  },
  holds: {
    honest: ["h01-p2p-twos-40", "h02-smear-1_5L-holds-12", "h03-p2p-threes-120", "h04b-near-line-2_7x-40", "h05-hold-to-rest-fast-40", "h06-hold-ib-rest-1_2L-40", "h07-rest-to-hold-fast-120", "h08-anticip-impact-40", "h09-moving-hold-eased-40", "h10-stopmo-uneven-120", "h11-walk-twos-midread-40", "h12-entrance-small-first-40", "h13-entrance-gentle-12", "h14-still-around-0_5L-40", "h14b-still-around-0_5L-12", "h15-two-pose-bob-0_5L-120", "h16-train-133-12", "h17-choreo-p2p-twos-40", "h18-run-midread-12", "h18b-run-holdread-12", "h19-entrance-ease-out-40"],
    faulty: [["f01-p2p-creep-40", "envelope"], ["f02-snap-1_5L-holds-12", "envelope"], ["f03-creep-threes-120", "envelope"], ["f04-near-line-3_5x-40", "envelope"], ["f05-hold-to-rest-creep-40", "envelope"], ["f06-hold-to-rest-1_2L-40", "envelope"], ["f07-rest-to-hold-creep-120", "envelope"], ["f08-anticip-snap-impact-40", "envelope"], ["f09-moving-hold-snap-40", "envelope"], ["f10-stopmo-forged-holds-120", "envelope"], ["f11-walk-forged-holds-40", "envelope"], ["f12-entrance-pop-step1-40", "envelope"], ["f13-entrance-pop-step3-12", "envelope"], ["f14-still-around-1_2L-40", "envelope"], ["f14b-still-around-2L-12", "envelope"], ["f14c-still-around-1_2L-brief-40", "envelope"], ["f14e-still-around-1_2L-glide-40", "envelope"], ["f15-two-pose-bob-1_2L-120", "envelope"], ["f15b-two-pose-bob-1_2L-267ms-120", "envelope"], ["f15c-two-pose-bob-1_2L-200ms-120", "envelope"], ["f16-train-one-big-12", "envelope"], ["f17-choreo-creep-snap-40", "envelope"], ["h04-near-line-2_5x-40", "envelope"]],
  },
};

/**
 * Wrong verdicts these fixes leave, each as wrong before them, so none is a regression. Each row asserts the wrong
 * verdict the page gets today (an honest page fails drawn, a faulty one does not fail its rule), so a fix turns it red
 * and takes it off this list.
 */
const REVIEW3_GAPS = new Set([
  // A mover over a fixed textured background: inside its sides a change in the document's frame alone counts, and the
  // fixed texture differs from its shifted source, so a ghost box (p02f) or an inflated one (p04f) fills with change.
  // Before these fixes, the gate failed their honest twins as ghosts too.
  "p02f",
  "p04f",
  // Unreported change beside fixed content or in rows the scroll diff does not judge: a toast one scroll above a still
  // nav bar (p07f), a card at the bottom edge whose drawing slides under a still box (p14f, p17f, and mid-screen p18f),
  // and an unreported parallax blob on a flat background (p16f). The still-pixel heuristic hides them.
  "p07f",
  "p14f",
  "p16f",
  "p17f",
  "p18f",
  // A box too wide across a cut that leaves less than half of it on screen: no edge across the cut is judged.
  "t05f-bottomcut-cap-sideways",
  // Text from getBoundingClientRect(): the font's content area holds empty ascent above x-height glyphs.
  "t09h-text-now-span",
  "t09h-text-gyp-span",
  // Tightness needs only one short edge, and a box in no event pair passes when each edge is reached in some pair: a
  // still box over a scale pulse or a sweep (t15f, t18f), a box inflated along the motion (t16f, t16g), and a box
  // whose inflation swaps its long axis (t19f, t19g).
  "t15f-scale-pulse",
  "t18f-sweep-in-still-box",
  "t16f-fast-dot",
  "t16g-fast-dot-3x-along",
  "t19f-shadow-halo",
  "t19g-shadow-halo-2x-up",
  // Drawings of 100 to 250 ms that are neither holds nor brief: a snap between two such drawings with rests around
  // them (f14, f14b, f14e), and a two-pose bob of such poses (f15, f15c), meet no test.
  "f14-still-around-1_2L-40",
  "f14b-still-around-2L-12",
  "f14e-still-around-1_2L-glide-40",
  "f15-two-pose-bob-1_2L-120",
  "f15c-two-pose-bob-1_2L-200ms-120",
]);

describe.concurrent("the object record's fix pages", () => {
  const made = mkdtempSync(path.join(os.tmpdir(), "motion-kit-review-"));
  afterAll(() => rmSync(made, { recursive: true, force: true }));
  const pageOf = (area: string, name: string) => {
    if (area === "holds") return holdPage(path.join(made, area), name);
    if (area === "scroll") return scrollPage(path.join(made, area), name);
    return path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds/object3-review", area, name, "index.html");
  };
  const rows = (Object.keys(REVIEW3) as (keyof typeof REVIEW3)[]).flatMap((area) => [
    ...REVIEW3[area].honest.map((name): [string, string, string | null] => [area, name, null]),
    ...REVIEW3[area].faulty.map(([name, rule]): [string, string, string | null] => [area, name, rule]),
  ]);
  const check = async (area: string, name: string, rule: string | null) => {
    if (rule === null) expect((await kindGate(pageOf(area, name))).failures).toEqual([]);
    else expect(await linesOf(pageOf(area, name), rule)).not.toEqual([]);
  };
  const checkGap = async (area: string, name: string, rule: string | null) => {
    if (rule === null) expect(failing(readable(await kindGate(pageOf(area, name))))).toEqual(["drawn"]);
    else expect(await linesOf(pageOf(area, name), rule)).toEqual([]);
  };
  const open = rows.filter(([, n]) => !REVIEW3_GAPS.has(n));
  const gaps = rows.filter(([, n]) => REVIEW3_GAPS.has(n));
  it.each(open)("%s/%s: %s", check);
  it.each(gaps)("%s/%s: %s (a known gap)", checkGap);
  it("every known gap names a page", () => {
    expect([...REVIEW3_GAPS].filter((n) => !rows.some(([, m]) => m === n))).toEqual([]);
  });
});
