import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drawnRead } from "../../src/gate/drawn.ts";
import { closeBrowser, openPage } from "../../src/gate/harness.ts";
import { CUT_MS, cutPage, SCENE_CUTS, type Scene, scenePage, SLOW_CARDS, tickerName, TICKERS, writeCutPage, type CutFault, type CutShape } from "./cut-pages.ts";
import "./sweep-priority.ts";

/**
 * What a page's own lists excuse, and no more: the cuts that a bar's trace.json declares. Honest ones pass, and a fault
 * beside each still fails. The measured values it declares are in measured-sweep.test.ts, the boxes a page reports in
 * object-sweep.test.ts.
 */

afterAll(async () => {
  await closeBrowser();
});

/**
 * Small cuts (drawn.ts): a designed one-frame change that is not a scene change, declared in trace.json as a cut. A
 * part that snaps into a slot, a light that flips colour and a panel that appears each change 1% to 10% of the view,
 * at two viewport sizes. Honest, the changed pixels all lie inside the objects the page reports, and the cut passes.
 * Lies: a square no object reports beside the change, a record that leaves the changing thing out, and a cut on a
 * frame where nothing changes. A scene-size cut passes as before.
 */
describe.concurrent("small cuts: a declared cut may change a small part of the view inside the objects", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-cuts-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const SIZES = [{ width: 1280, height: 720 }, { width: 800, height: 600 }];
  const SHAPES: CutShape[] = ["snap", "light", "panel"];
  const SHARES = [0.01, 0.03, 0.1];
  const lines = async (shape: CutShape, share: number, fault: CutFault, size: { width: number; height: number }, quiet = false) => {
    const file = writeCutPage(root, `${shape}-${share}-${fault}-${size.width}${quiet ? "-quiet" : ""}`, cutPage(shape, share, fault, quiet));
    const p = await openPage(file, { viewport: size });
    try {
      return (await drawnRead(p, { kind: "idle", spanMs: 2000, cuts: [CUT_MS], stepped: [] })).lines;
    } finally {
      await p.close();
    }
  };
  const rows = SHAPES.flatMap((shape) => SHARES.flatMap((share) => SIZES.map((size): [CutShape, number, { width: number; height: number }] => [shape, share, size])));

  it.each(rows)("%s at %d of the view, %j: passes", async (shape, share, size) => {
    expect(await lines(shape, share, "honest", size)).toEqual([]);
  });

  // The record that leaves the changing thing out prints the share the cut changes, which is the share asked for.
  it.each(rows)("%s at %d of the view, %j: the change is that share, and with no object over it the cut fails", async (shape, share, size) => {
    const out = await lines(shape, share, "unowned", size);
    expect(out).toHaveLength(1);
    const [, pct, px] = out[0]!.match(/^drawn: the cut at 1000 ms changes ([\d.]+)% of the view, (\d+) px of it outside every object; a cut that is not a scene change changes only what the objects cover$/) ?? [];
    expect(pct).toBeDefined();
    expect(Number(pct)).toBeGreaterThan(100 * share * 0.75);
    expect(Number(pct)).toBeLessThan(100 * share * 1.25);
    expect(Number(px)).toBeGreaterThan(0);
  });

  it.each(SHAPES.flatMap((shape) => SIZES.map((size): [CutShape, { width: number; height: number }] => [shape, size])))("%s, %j: a square no object reports beside the honest change fails the cut", async (shape, size) => {
    const out = await lines(shape, 0.03, "glitch", size);
    expect(out).toEqual([expect.stringMatching(/^drawn: the cut at 1000 ms changes [\d.]+% of the view, \d+ px of it outside every object; a cut that is not a scene change changes only what the objects cover$/)]);
  });

  it.each(SHAPES)("%s: a cut declared on a frame where nothing changes fails", async (shape) => {
    expect(await lines(shape, 0.03, "none", SIZES[0]!)).toEqual(["drawn: the cut at 1000 ms changes 0% of the view; a cut is a scene change"]);
  });

  // A quiet page: the cut is the only change the page has, so there is no "most any other pair changes" to compare
  // it to. It is a small cut, judged against the objects, at every share and size.
  const STRAY = /^drawn: the cut at 1000 ms changes [\d.]+% of the view, \d+ px of it outside every object; a cut that is not a scene change changes only what the objects cover$/;
  it.each(rows)("quiet page, %s at %d of the view, %j: passes", async (shape, share, size) => {
    expect(await lines(shape, share, "honest", size, true)).toEqual([]);
  });
  it.each(rows)("quiet page, %s at %d of the view, %j: with no object over the change the cut fails", async (shape, share, size) => {
    expect(await lines(shape, share, "unowned", size, true)).toEqual([expect.stringMatching(STRAY)]);
  });
  it.each(rows)("quiet page, %s at %d of the view, %j: a square no object reports fails the cut", async (shape, share, size) => {
    expect(await lines(shape, share, "glitch", size, true)).toEqual([expect.stringMatching(STRAY)]);
  });
  it.each(SHAPES)("quiet page, %s: a cut declared on a frame where nothing changes fails", async (shape) => {
    expect(await lines(shape, 0.03, "none", SIZES[0]!, true)).toEqual(["drawn: the cut at 1000 ms changes 0% of the view; a cut is a scene change"]);
  });

  // A known gap, pinned: a page that reports no objects is not read, so a small cut on it passes whatever it changes.
  // Reading it turns red the tracked bars that declare cuts and report no objects, until they report objects. A fix
  // turns this red: it then gets a `drawn: the cut at 1000 ms` line.
  it.each(SHAPES)("%s: a small cut on a page that reports no objects is not read and passes (a known gap)", async (shape) => {
    expect(await lines(shape, 0.03, "noobjects", SIZES[0]!)).toEqual([]);
  });

  it("a scene-size cut passes as before, whatever the objects cover", async () => {
    expect(await lines("panel", 0.6, "honest", SIZES[0]!)).toEqual([]);
    expect(await lines("panel", 0.6, "unowned", SIZES[0]!)).toEqual([]);
    expect(await lines("panel", 0.6, "unowned", SIZES[0]!, true)).toEqual([]);
  });
});

/**
 * Listed scene cuts under a card that moves all the while (scenePage). A card that moves 2 px or less a frame is judged on two
 * frames further apart, and no cut may lie between them: the scene it changes is not the card's. Each page's honest card passes,
 * wherever the cut falls on its way and whether the new scene fills the view or a band of it; a card drawn still under its moving
 * box and a square no object reports fail on the same points. Tickers of 12 to 30 cuts, more than the 16 the check reads, pass
 * and fail in the same way: every listed cut excuses its steps. test/drawn.test.ts runs the same scenes with no browser.
 */
describe.concurrent("listed scene cuts under a card that moves", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-scenes-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const lines = async (scene: Scene) => {
    const p = await openPage(writeCutPage(root, JSON.stringify(scene).replace(/\W+/g, "-"), scenePage(scene)), { viewport: { width: 640, height: 360 } });
    try {
      return (await drawnRead(p, { kind: "idle", spanMs: 3000, cuts: scene.cuts.map((f) => (f * 1000) / 60), stepped: [] })).lines;
    } finally {
      await p.close();
    }
  };
  const named = (scenes: Scene[]) => scenes.map((s) => [JSON.stringify(s), s] as const);
  const slow = SCENE_CUTS.flatMap((cuts) => SLOW_CARDS.map((card): Scene => ({ cuts, card })));

  it.each(named(slow.flatMap((s) => [s, { ...s, share: 0.3 }])))("slow card, %s: passes", async (_, scene) => {
    expect(await lines(scene)).toEqual([]);
  });
  it.each(named(slow))("slow card, %s: drawn still under its moving box, it fails", async (_, scene) => {
    expect(await lines({ ...scene, fault: "ghost" })).toEqual([expect.stringMatching(/^drawn: card moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/)]);
  });
  const tickers = TICKERS.map((s) => [tickerName(s), s] as const);
  it.each(tickers)("a ticker of %s: passes", async (_, scene) => {
    expect(await lines(scene)).toEqual([]);
  });
  it.each(tickers)("a ticker of %s: a card drawn still under its moving box fails", async (_, scene) => {
    expect(await lines({ ...scene, fault: "ghost" })).toEqual([expect.stringMatching(/^drawn: card moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/)]);
  });
  it.each([...named(slow), ...tickers])("%s: a square no object reports beside the card fails", async (_, scene) => {
    expect(await lines({ ...scene, fault: "stray" })).toEqual([expect.stringMatching(/^drawn: pixels change outside every object between [\d.]+ and [\d.]+ ms \(\d+ px\); the objects do not cover what the page draws$/)]);
  });
});
