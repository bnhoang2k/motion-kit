import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import "./sweep-priority.ts";
import { groupPage, ringPage, type Group, type Ring } from "./measured-pages.ts";
import { expectFault, linesOf } from "./gate-shared.ts";

afterAll(async () => {
  await closeBrowser();
});

/**
 * Values a bar reads off its drawing (trace.json `measured`): the box around a ring of 24 cards that spins and tips out, and the
 * box around a list that comes in, a carousel that moves one place and a list that loses a row (measured-pages.ts). The box turns or
 * jumps as a card takes over an edge, comes or goes, with no body moving. Unmarked, each fails a motion rule; marked, each
 * passes every rule, at every spin, tip-out and speed. Marking the box excuses the box alone: beside it, a slide that springs
 * past its rest, a badge pulse that is too slow and a caption that snaps still fail, at every point.
 */
describe.concurrent("measured values: the box around a group", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-measured-sweep-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const grid = (tips: number[]) => [1500, 2500, 3500, 5000].flatMap((spinMs) => tips.map((tipDeg): [number, number] => [spinMs, tipDeg]));
  const ends = grid([5, 20]);
  const run = (spinMs: number, tipDeg: number, more: Ring = {}) => kindGate(ringPage(root, { spinMs, tipDeg, ...more }));

  it.each(grid([5, 10, 15, 20]))("a ring, spin %d ms, tip-out %d deg: passes every rule", async (spinMs, tipDeg) => {
    expect((await run(spinMs, tipDeg)).failures).toEqual([]);
  });

  it.each(ends)("a ring, spin %d ms, tip-out %d deg, unmarked: fails overshoot", async (spinMs, tipDeg) => {
    expect(await linesOf(ringPage(root, { spinMs, tipDeg, measured: [] }), "overshoot")).not.toEqual([]);
  });

  it.each(ends)("a ring, spin %d ms, tip-out %d deg, cards fading in one after another: passes every rule", async (spinMs, tipDeg) => {
    expect((await run(spinMs, tipDeg, { fade: true, idle: "bottom" })).failures).toEqual([]);
  });

  it.each(ends)("a ring, spin %d ms, tip-out %d deg, with a 3% spring on a 600 px slide beside it: fails overshoot on the slide alone", async (spinMs, tipDeg) => {
    const v = await run(spinMs, tipDeg, { extra: "slide" });
    expect(v.failures).toEqual([expect.stringMatching(/^overshoot: slide passes its rest by [\d.]+ at [\d.]+ ms and comes back; /)]);
  });

  it.each(ends)("a ring, spin %d ms, tip-out %d deg, with a 4 px badge pulse of 200 ms attack beside it: fails envelope on the badge alone", async (spinMs, tipDeg) => {
    const v = await run(spinMs, tipDeg, { extra: "badge" });
    expect(v.failures).toEqual([expect.stringMatching(/^envelope: badge at [\d.]+ ms is a pulse that peaks 1\d\d ms after it starts; a pulse's attack is 40 to 120 ms$/)]);
  });

  const groups = (["list", "carousel", "dismiss"] as const).flatMap((shape) => [200, 300, 500].map((moveMs): [Group["shape"], number] => [shape, moveMs]));

  it.each(groups)("a %s, each part moving for %d ms: passes every rule", async (shape, moveMs) => {
    expect((await kindGate(groupPage(root, { shape, moveMs }))).failures).toEqual([]);
  });

  it("known limit: a carousel whose cards step farther than the gap between them fails drawn", async () => {
    expect((await kindGate(groupPage(root, { shape: "carousel", moveMs: 200, cardW: 260 }))).failures).toEqual([expect.stringMatching(/^drawn: part4's box is bigger than what it draws/)]);
  });

  it.each(groups)("a %s, each part moving for %d ms, unmarked: fails on its edge", async (shape, moveMs) => {
    await expectFault(groupPage(root, { shape, moveMs, measured: [] }), /^(envelope|suddenJumps|overshoot): edge /);
  });

  it.each(groups)("a %s, each part moving for %d ms, with a caption that snaps 40 px beside it: fails on the caption alone", async (shape, moveMs) => {
    const { failures } = await kindGate(groupPage(root, { shape, moveMs, captionSnaps: true }));
    expect(failures).toContainEqual(expect.stringMatching(/^suddenJumps: caption moves /));
    expect(failures.filter((f) => / edge /.test(f))).toEqual([]);
  });
});
