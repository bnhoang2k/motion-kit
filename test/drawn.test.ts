import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnRead } from "../src/gate/drawn.ts";
import { FRAME_MS } from "../src/gate/numbers.ts";
import { CARD, cardAt, SCENE_CUTS, type Scene, SLOW_CARDS, SQUARE, tickerName, TICKERS } from "./bars/cut-pages.ts";
import { PAINTED_VIEW, paintedPage, type Painted, WHOLE } from "./painted-page.ts";

// What a listed cut excuses in the drawn check, on pages painted in memory. In Chromium: test/bars/declared-sweep.test.ts.
afterEach(() => vi.unstubAllGlobals());

async function lines(painted: Painted, cuts: number[]): Promise<string[]> {
  const { page, globals } = paintedPage(painted);
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
  return (await drawnRead(page, { kind: "idle", spanMs: 3000, stepped: [], cuts: cuts.map((f) => f * FRAME_MS) })).lines;
}

/** scenePage (test/bars/cut-pages.ts), painted. */
function painted(scene: Scene): Painted {
  const { cuts, share = 1, fault } = scene;
  const [x, y, w, h] = CARD;
  return {
    objects: { card: { moves: ["x"] } },
    frame: (i) => ({
      values: { x: cardAt(scene, i) },
      boxes: { card: [x + cardAt(scene, i), y, w, h] },
      paints: [
        [WHOLE, [221, 221, 221]],
        [[0, 0, PAINTED_VIEW.width, share * PAINTED_VIEW.height], cuts.filter((f) => f < i).length % 2 ? [20, 20, 60] : [250, 240, 220]],
        [[x + (fault === "ghost" ? 0 : cardAt(scene, i)), y, w, h], [200, 30, 30]],
        [[SQUARE[0] + (fault === "stray" ? 2 * i : 0), ...(SQUARE.slice(1) as [number, number, number])], [30, 100, 200]],
      ],
    }),
  };
}
const drawn = (scene: Scene) => lines(painted(scene), scene.cuts);

describe("a slow object beside a listed scene cut", () => {
  const scenes = SCENE_CUTS.flatMap((cuts) => SLOW_CARDS.flatMap((card) => [1, 0.3].map((share): Scene => ({ cuts, card, share }))));
  const rows = scenes.map((s) => [JSON.stringify(s), s] as const);

  it.each(rows)("%s passes: its pair of frames does not run over the cut", async (_, scene) => {
    expect(await drawn(scene)).toEqual([]);
  });

  it.each(rows)("%s, the card drawn still under its moving box, fails", async (_, scene) => {
    // With the card still, nothing but the cut changes, so a band of 30% has nothing to be 3 times of: it fails as a small cut too.
    expect(await drawn({ ...scene, fault: "ghost" })).toContainEqual(expect.stringMatching(/^drawn: card moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/));
  });

  it.each(rows)("%s, a square that no object reports sliding below, fails", async (_, scene) => {
    expect(await drawn({ ...scene, fault: "stray" })).toContainEqual(expect.stringMatching(/^drawn: pixels change outside every object between [\d.]+ and [\d.]+ ms \(\d+ px\); the objects do not cover what the page draws$/));
  });
});

// A page may draw one scene right and the next one wrong, so each scene between two cuts is judged on a pair of its own.
describe("a slow object whose box goes wrong after a scene cut", () => {
  const cuts = [40, 80, 120];
  type Wrong = "still" | "fat";
  /** A card that drifts 0.9 px a frame over scenes that switch at `cuts`. In the scene after cut `at`, and no other, it is drawn still, or its box is twice too big. */
  const page = (at: number | null, wrong: Wrong): Painted => ({
    objects: { card: { moves: ["x"] } },
    frame: (i) => {
      const x = 100 + 0.9 * i;
      const off = at !== null && i > cuts[at]! && i <= (cuts[at + 1] ?? Number.POSITIVE_INFINITY);
      const [w, h] = off && wrong === "fat" ? [160, 120] : [80, 60];
      return {
        values: { x },
        boxes: { card: [x, 150, w, h] },
        paints: [
          [WHOLE, cuts.filter((f) => f < i).length % 2 ? [20, 20, 60] : [250, 240, 220]],
          [[off && wrong === "still" ? 100 + 0.9 * (cuts[at]! + 1) : x, 150, 80, 60], [200, 30, 30]],
        ],
      };
    },
  });

  it("passes when every scene is right", async () => {
    expect(await lines(page(null, "still"), cuts)).toEqual([]);
  });

  it.each([0, 1, 2])("drawn still under its moving box after cut %i, fails", async (at) => {
    expect(await lines(page(at, "still"), cuts)).toEqual([expect.stringMatching(/^drawn: card moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/)]);
  });

  it.each([0, 1, 2])("its box twice what it draws after cut %i, fails", async (at) => {
    expect(await lines(page(at, "fat"), cuts)).toEqual([expect.stringMatching(/^drawn: card's box is bigger than what it draws between [\d.]+ and [\d.]+ ms$/)]);
  });
});

// The pairs are few: the scenes of many slow objects may not use them up.
describe("many slow objects beside listed cuts", () => {
  const GHOST = /^drawn: c0 moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/;
  /** `n` cards of 40 by 14 px in a column; card k stands at `x(k, i)` in frame i and is drawn at `drawnX(k, i)`. The scene switches at `cuts`. */
  const column = (n: number, cuts: number[], x: (k: number, i: number) => number, drawnX = x): Painted => {
    const names = Array.from({ length: n }, (_, k) => `c${k}`);
    const box = (k: number, left: number): [number, number, number, number] => [left, 10 + 18 * k, 40, 14];
    return {
      objects: Object.fromEntries(names.map((c, k) => [c, { moves: [`x${k}`] }])),
      frame: (i) => ({
        values: Object.fromEntries(names.map((_, k) => [`x${k}`, x(k, i)])),
        boxes: Object.fromEntries(names.map((c, k) => [c, box(k, x(k, i))])),
        paints: [[WHOLE, cuts.filter((f) => f < i).length % 2 ? [20, 20, 60] : [250, 240, 220]], ...names.map((_, k): [[number, number, number, number], [number, number, number]] => [box(k, drawnX(k, i)), [200, 30, 30]])],
      }),
    };
  };

  it.each([1, 3, 6])("%i cards that drift together, drawn still after the last of 3 cuts, fail", async (n) => {
    const cuts = [40, 80, 120];
    const x = (_: number, i: number) => 100 + 0.9 * i;
    expect(await lines(column(n, cuts, x), cuts)).toEqual([]);
    expect(await lines(column(n, cuts, x, (k, i) => x(k, Math.min(i, 121))), cuts)).toContainEqual(expect.stringMatching(GHOST));
  });

  it.each([6, 8, 12])("the last of %i cards that take a new place at the cut and then set off in turn, drawn still, fails", async (n) => {
    const cuts = [60];
    const x = (k: number, i: number) => 60 + (i > 60 ? 30 : 0) + 0.9 * Math.max(0, i - 62 - 5 * k);
    expect(await lines(column(n, cuts, x), cuts)).toEqual([]);
    expect(await lines(column(n, cuts, x, (k, i) => x(k, k === n - 1 ? Math.min(i, 62 + 5 * k) : i)), cuts)).toEqual([expect.stringMatching(new RegExp(`^drawn: c${n - 1} moves [\\d.]+ px between [\\d.]+ and [\\d.]+ ms but nothing changes on screen there$`))]);
  });

  it.each([6, 18])("a box that jumps over a still drawing fails beside %i cards that each take a new place at the cut and then set off in turn", async (n) => {
    const cuts = [60];
    const calm = (k: number, i: number) => 60 + (i > 60 ? 30 : 0) + 0.9 * Math.max(0, i - 62 - 2 * k);
    const jumps = (k: number, i: number) => calm(k, i) + (k === 0 && (i === 116 || i === 117) ? 200 : 0);
    expect(await lines(column(n, cuts, jumps), cuts)).toEqual([]);
    expect(await lines(column(n, cuts, jumps, calm), cuts)).toContainEqual(expect.stringMatching(GHOST));
  });
});

// Every listed cut excuses its two frame steps, and the cuts past the 16th, which get no pair of their own, do too.
describe("a ticker with more listed cuts than the check reads", () => {
  const rows = TICKERS.map((s) => [tickerName(s), s] as const);

  it.each(rows)("%s, passes", async (_, scene) => {
    expect(await drawn(scene)).toEqual([]);
  });

  it.each(rows)("%s, the card drawn still under its moving box, fails", async (_, scene) => {
    expect(await drawn({ ...scene, fault: "ghost" })).toEqual([expect.stringMatching(/^drawn: card moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/)]);
  });

  it.each(rows)("%s, a square that no object reports sliding below, fails", async (_, scene) => {
    expect(await drawn({ ...scene, fault: "stray" })).toEqual([expect.stringMatching(/^drawn: pixels change outside every object between [\d.]+ and [\d.]+ ms \(\d{1,4} px\); the objects do not cover what the page draws$/)]);
  });

  it("the 19th scene change of 24 fails when no cut lists it", async () => {
    const listed = TICKERS[3]!.cuts.filter((_, k) => k !== 18);
    expect(await lines(painted(TICKERS[3]!), listed)).toEqual([expect.stringMatching(/^drawn: pixels change outside every object between 2200 and 2216.667 ms \(\d+ px\); the objects do not cover what the page draws$/)]);
  });
});

it("a slow card drawn still under its moving box passes when a cut comes before each 2 px of its way (a known gap)", async () => {
  // It moves 1.44 px between two cuts. A stretch over a cut would show the new scene, not the card.
  const cuts = Array.from({ length: 15 }, (_, k) => 6 + 12 * k);
  expect(await drawn({ cuts, card: { drift: 0.12 }, fault: "ghost" })).toEqual([]);
});

// 16 cuts take the 16 pairs picked at events, so none is left for the slow card, however far it slides after the last one.
it.each([[15, true], [16, false], [24, false]])("a slow card drawn still, with %i cuts before it slides 50 px or more with none, fails: %s (a known gap from 16 on)", async (n, fails) => {
  const cuts = Array.from({ length: n }, (_, k) => 6 + 5 * k);
  const x = (i: number) => 0.9 * i;
  const page = (still: boolean): Painted => ({
    objects: { card: { moves: ["x"] } },
    frame: (i) => ({
      values: { x: x(i) },
      boxes: { card: [100 + x(i), 150, 80, 60] },
      paints: [
        [WHOLE, cuts.filter((f) => f < i).length % 2 ? [20, 20, 60] : [250, 240, 220]],
        [[100 + (still ? 0 : x(i)), 150, 80, 60], [200, 30, 30]],
      ],
    }),
  });
  expect(await lines(page(false), cuts)).toEqual([]);
  expect(await lines(page(true), cuts)).toEqual(fails ? [expect.stringMatching(/^drawn: card moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/)] : []);
});

// The step where a slow fade ends changes no pixel, so the check looks back for a frame where the object still showed. A cut
// in between is no reason to stop: the object was drawn on both sides of it.
it.each([30, 60])("a card that fades out over %i frames, gone 3 frames after a lamp flips at a listed cut, passes", async (fade) => {
  const [cut, gone] = [57, 60];
  const opacity = (i: number) => Math.min(1, Math.max(0, (gone - i) / fade)) ** 2;
  const page: Painted = {
    objects: { card: { moves: ["o"] }, lamp: { moves: ["on"] } },
    frame: (i) => ({
      values: { o: opacity(i), on: Number(i > cut) },
      boxes: { card: i < gone ? CARD : [CARD[0], CARD[1], 0, 0], lamp: [400, 100, 60, 60] },
      paints: [
        [WHOLE, [250, 240, 220]],
        [CARD, [250 - 50 * opacity(i), 240 - 210 * opacity(i), 220 - 190 * opacity(i)]],
        [[400, 100, 60, 60], i > cut ? [0, 200, 0] : [200, 0, 0]],
      ],
    }),
  };
  expect(await lines(page, [cut])).toEqual([]);
});
