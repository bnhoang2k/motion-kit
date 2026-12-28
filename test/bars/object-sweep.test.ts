import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import "./sweep-priority.ts";
import { expectFault, failing, readable } from "./gate-shared.ts";

/**
 * Pages built from the rules alone, each with the verdict the rules give it (honest pages pass, faulty ones fail the
 * rule that names their fault). They cover four causes of wrong verdicts, each with twins that differ by one change:
 *
 * - Scroll pairs: fixed flipbooks, a fixed progress thumb and in-flow parallax cards, on flat and striped
 *   backgrounds, drawn where they are reported.
 * - The viewport edge: boxes from `getBoundingClientRect()` that lie partly off screen.
 * - Jumps between short holds: a jump between two holds of 100 to 250 ms, and a pop 50 ms after load.
 * - Box lies: a box reported bigger than the dot it holds, with and without a halo, and a box spike that the one
 *   value in its moves cannot explain.
 *
 * The pages share one runner, kinds/mk.js. More pages for the same four causes are in object-fix-sweep.test.ts.
 */

const PAGES = path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds/object2-review");
const fileOf = (name: string) => path.join(PAGES, name, "index.html");
const gate = (name: string) => kindGate(fileOf(name));
afterAll(async () => {
  await closeBrowser();
});

/** Honest pages: each passes every rule. */
const HONEST = [
  // Scroll pairs. s01, s02, s04: a fixed dot whose x steps with the scroll, on a flat background. s05: a fixed thumb
  // that overlaps its last place. s06: in-flow cards at 0.3 to 1.2 times the scroll, flat or striped. s02b: a round
  // fixed dot that holds still over a striped page. The twins: striped backgrounds, a square dot, an in-flow flipbook.
  "s01-flipbook-direct",
  "s02-flipbook-smoothed",
  "s02b-flipbook-smoothed-striped",
  "s04-flipbook-slow-smooth",
  "s05-fixed-progress-thumb",
  "s06-inflow-cards-parallax",
  "s06b-inflow-cards-parallax-striped",
  "s06c-inflow-cards-parallax-striped-cards",
  "s06d-parallax-striped-cards-striped-bg",
  "s01b-flipbook-direct-striped",
  "s02c-flipbook-smoothed-striped-square",
  "s02d-flipbook-honest-twin-of-sf04c",
  "s03-flipbook-inflow",
  // The viewport edge. c40d: a wide bar half off the top. c40e: a tall bar half off the left. e01b: a canvas walker
  // that walks in from off the left edge. The twins report boxes clipped to the viewport, or lie off screen less.
  "c40d-wide-bar-half-off-top-sliding",
  "c40e-tall-bar-half-off-left-bobbing",
  "e01b-sprite-walker-frame-stepped",
  "c40-partly-offscreen",
  "c40b-wide-bar-off-top-twos",
  "c40c-wide-bar-off-top-twos-clipped-box",
  "c40f-wide-bar-half-off-top-clipped-box",
  "c41-partly-offscreen-right-stepped",
  // Holds: key holds with eased drawings between, a smear between holds, a slow-in to a hold, stop-motion on eights,
  // a one-time walk, a squash on twos.
  "a04-pose-holds-ease-twos",
  "a05-smear-between-holds",
  "a06-squash-bounce-twos",
  "a08-slow-in-to-hold",
  "a15-oneshot-walk-honest",
  "a16-stopmotion-eights",
  // Tight boxes with ink past them or inside them: a shadow, a glow, a big blur on a small dot, an SVG stroke, a small
  // glow in the default halo, italic text, a rotating square, a scale pulse, two objects, a rounded box.
  "c01-shadow-with-halo",
  "c14-glow-filter",
  "c15-big-blur-small-dot",
  "c16-svg-stroke-halo",
  "c43-small-glow-default-halo",
  "c17-text-glyph",
  "c32-rotating-square",
  "c37-scale-pulse",
  "o05-two-objects-honest",
  "o06-rounded-box-honest",
];

/** Faulty pages: each fails exactly these rules. */
const FAULTY: [string, string[]][] = [
  // Scroll faults on flipbooks: the dot runs ahead of the scroll, skips back, stays ahead. Each fails its own rule
  // alone, with no drawn line: the dot is drawn where it is reported.
  ["sf01-flipbook-ahead", ["scroll"]],
  ["sf02-flipbook-skip-back", ["envelope"]],
  ["sf03-flipbook-stays-ahead", ["scroll"]],
  ["sf04d-flipbook-glitch-6-drawings", ["envelope"]],
  // A ball whose bounce rises fails energyFalls alone, with no tightness line at the viewport edge.
  ["df09-ball-bouncy-gain", ["energyFalls"]],
  // Jumps between holds. af05c, af05d, af05e: a dot that creeps 2 px a drawing, holds 117 ms, jumps 0.9, 0.95 or 2
  // of its lengths and holds 117 ms again. af05: the same inside a 4 s loop. af07a: a 10-length pop 50 ms after
  // load. The twins: the jump with no holds, the pop not stepped, the pop after a rest.
  ["af05c-forged-holds-oneshot", ["envelope"]],
  ["af05d-forged-holds-big", ["envelope"]],
  ["af05e-forged-holds-2L", ["envelope"]],
  ["af07a-pop-at-load", ["envelope"]],
  ["af05b-jump-no-holds", ["envelope"]],
  // The same pop with no stepped drawings is also a jump between two frames, so the sub-step read fails it too.
  ["af07d-pop-at-load-nobar", ["envelope", "suddenJumps"]],
  ["af07b-pop-after-rest", ["envelope"]],
  // Box lies. cf30e: a 40 px dot reported as an 80 px box, default halo. cf30, cf30d, cf30c: inflated boxes that
  // claim a halo with nothing drawn in it (64 px with 16, 80 px with 16, 120 px with 40). The twins: 2.4 times, a box
  // too big, an arm inside its body's box.
  ["cf30e-inflated-2x-default-halo", ["drawn"]],
  ["cf30-inflated-with-halo", ["drawn"]],
  ["cf30d-inflated-2x-halo16", ["drawn"]],
  ["cf30c-inflated-3x-halo40", ["drawn"]],
  ["cf30f-inflated-2_4x-default-halo", ["drawn"]],
  ["cf04-box-too-big", ["drawn"]],
  ["cf22-arm-in-body-box", ["drawn"]],
  // of02: a square that jumps 200 px sideways every second while its one value bobs it smoothly in y. The twin's
  // value holds still.
  ["of02-box-spike-no-cause", ["objects"]],
  ["of02b-box-spike-still-value", ["objects"]],
];

describe.concurrent("the object record's twin pages", () => {
  it.each(HONEST)("%s passes every rule", async (name) => {
    const v = await gate(name);
    expect(v.failures).toEqual([]);
  });

  it.each(FAULTY)("%s fails %j", async (name, rules) => {
    expect(failing(await gate(name))).toEqual(rules);
  });

  // The fault inside a loop fails on its jump, whatever its loop's seam does.
  it("af05-forged-holds-jump fails envelope on its jump", async () => {
    await expectFault(fileOf("af05-forged-holds-jump"), /^envelope: x at 1\d{3}(\.\d+)? ms /);
  });

  // A glitch drawn some drawings back inside the scroll's input window fails, and draws where it is reported. Which
  // rule catches it is a question of the scroll rule's thresholds, outside these causes.
  it.each(["sf04-flipbook-glitch-back", "sf04b-flipbook-glitch-3frames", "sf04c-flipbook-glitch-5frames"])("%s fails, with no drawn line", async (name) => {
    const rules = failing(readable(await gate(name)));
    expect(rules.length).toBeGreaterThan(0);
    expect(rules).not.toContain("drawn");
  });
});
