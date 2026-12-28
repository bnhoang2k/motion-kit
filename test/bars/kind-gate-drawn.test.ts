import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { KindName } from "../../src/core/types.ts";
import { closeBrowser, FRAME_MS, openPage, type Frame, type GatePage } from "../../src/gate/harness.ts";
import { DRAWN_BOUNDARIES, DRAWN_EVEN, DRAWN_SAMPLES, drawnRead } from "../../src/gate/drawn.ts";
import { drawingsOf } from "../../src/gate/poses.ts";
import { series, stillTol } from "../../src/gate/series.ts";
import { kindGate, pageInput, SPAN_MS, tweens } from "../../src/gate/kind-gate.ts";
import { HONEST, writeSteppedBar } from "./stepped-pages.ts";
import { bobPage } from "./bob-pages.ts";
import { tweenPage } from "./tween-pages.ts";
import "./sweep-priority.ts";
import { groupPage, ringPage } from "./measured-pages.ts";
import { expectFault, failing, linesOf, page, readable } from "./gate-shared.ts";

// The kind gate on what a page draws: `drawn`, keyframe tweens, measured and stepped values, and the pages of the class
// reviews. The rest of the gate's own tests are in the other kind-gate*.test.ts files.

afterAll(async () => {
  await closeBrowser();
});

describe.concurrent("drawn: a page's objects cover what changes on screen", () => {
  const STRAY = /^drawn: pixels change outside every object between [\d.]+ and [\d.]+ ms \(\d+ px\); the objects do not cover what the page draws$/;
  const GHOST = /^drawn: dot moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/;
  const TIGHT = /^drawn: dot's box is bigger than what it draws between [\d.]+ and [\d.]+ ms$/;
  const CUT = /^drawn: the cut at 1000 ms changes [\d.]+% of the view; a cut is a scene change$/;
  const CUT_STRAY = /^drawn: the cut at 1000 ms changes [\d.]+% of the view, \d+ px of it outside every object; a cut that is not a scene change changes only what the objects cover$/;
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-drawn-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  /** drawnRead on a page opened as the kind gate opens it (its input, its span), with no cuts and nothing stepped unless given. */
  const read = async (name: string, kind: KindName, { pixelRatio = 1, stepped = [] as string[], cuts = [] as number[], file = page(name) } = {}) => {
    const { input, spanMs } = await pageInput(file);
    const p = await openPage(file, { ...(input ? { input: input.samples } : {}), stepped, pixelRatio });
    try {
      return { ...(await drawnRead(p, { kind, spanMs, cuts, stepped })), frames: await p.rawFrames(0, spanMs), view: await p.viewport() };
    } finally {
      await p.close();
    }
  };

  // drawn-honest: an anti-aliased dot with a soft shadow inside the default halo. drawn-ambient: a swaying gradient,
  // reported as an object that covers the viewport, behind an honest dot. Objects inside objects: drawn-blink, a lid
  // that closes over an eye inside a still head (every pixel it changes is in the head's and the eye's boxes too);
  // drawn-nod, a head that lifts with its eye inside it. The class pages (shadows, glows, fades) are in the style sweep.
  // drawn-cut-weak: a listed cut at 1 s where only the dot jumps 120 px: a small cut inside its own boxes.
  it.each(["drawn-honest", "drawn-ambient", "drawn-blink", "drawn-nod", "drawn-cut-weak/index.html"])("%s passes every rule", async (name) => {
    const v = await kindGate(page(name));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  // drawn-lies: a smooth y and box, drawn as a teleport. drawn-ghost: a box that moves over a dot drawn still.
  // drawn-ambient-hides: a background that covers the viewport cannot cover a square that jumps outside every other
  // box, nor (drawn-ambient-diagonal) one that jumps across most of the viewport. drawn-slow-ghost: a box that drifts
  // 1.3 px a frame at most over a dot drawn still. drawn-box-off: a box reported 30 px off for one frame while the dot
  // rests, and drawn-gone-lie: one reported gone for a frame while the dot is still drawn (drawn-gone-lie-2: for two
  // frames, early in the rest after the settle). drawn-still-card: a card
  // whose value never changes covers nothing, so a square sliding inside it is outside every object.
  // drawn-track: a 600 by 40 box (a track) whose dot slides over its middle half only and teleports back.
  // drawn-fat-jump: an honest dot drawn 60 px ahead for one frame of each lift, its box grown 200 px on every side in
  // that frame only. drawn-cut-glitch: a bar whose listed cut at 1 s moves the dot 120 px and shows a square no object
  // reports beside it, while a slab slides out and back each loop. drawn-cut-unowned: the same cut with only that square
  // appearing, so no object changes there. drawn-cut-none: a listed cut where nothing changes.
  // drawn-parallax: a moon no object reports, moved by the scroll at half its speed, so it changes
  // only across a scroll. On a flat background, where a pixel matches itself across a scroll: sf10, a fixed flipbook
  // whose box steps with the scroll over a dot drawn still; sf11, a card whose box moves at 0.6 times the scroll while
  // the card stays where the document carries it. Inside a mover's boxes a change in the document's frame alone
  // counts, so neither may show a change where its box went. Tightness is measured on what is drawn: cf30, a 40 px dot
  // reported as a 64 px box that claims a 16 px halo with nothing drawn in it, fails, since a halo adds no slack
  // inside the box; cf40, a bar half off the top whose box reaches 20 px below its ink, fails on the edge the viewport
  // leaves on screen.
  it.each([
    ["drawn-lies", STRAY],
    ["drawn-ghost", GHOST],
    ["drawn-ambient-hides", STRAY],
    ["drawn-ambient-diagonal", STRAY],
    ["drawn-slow-ghost", GHOST],
    ["drawn-box-off", GHOST],
    ["drawn-gone-lie", GHOST],
    ["drawn-gone-lie-2", GHOST],
    ["drawn-still-card", STRAY],
    ["drawn-track", TIGHT],
    ["drawn-fat-jump", TIGHT],
    ["drawn-cut-glitch/index.html", CUT_STRAY],
    ["drawn-cut-unowned/index.html", CUT_STRAY],
    ["drawn-cut-none/index.html", CUT],
    ["drawn-parallax", STRAY],
    ["object2-review/sf10-flipbook-ghost-flat/index.html", GHOST],
    ["object2-review/sf11-parallax-ghost-flat/index.html", /^drawn: k1 moves [\d.]+ px between [\d.]+ and [\d.]+ ms but nothing changes on screen there$/],
    ["object2-review/cf30-inflated-with-halo/index.html", TIGHT],
    ["object2-review/cf40-bar-half-off-top-box-too-tall/index.html", /^drawn: bar's box is bigger than what it draws between [\d.]+ and [\d.]+ ms$/],
  ] as const)("%s fails only drawn", async (name, line) => {
    const v = await kindGate(page(name));
    expect(v.status).toBe("failed");
    expect(failing(v)).toEqual(["drawn"]);
    expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(line)]));
  });

  // The slow ghost never moves more than 2 px in one frame: it is caught on a pair stretched to the first frame where
  // its box has moved more.
  it("drawn-slow-ghost is caught on a pair that spans more than one frame", async () => {
    const r = await read("drawn-slow-ghost", "idle");
    const slow = r.pairs.filter((q) => q.event === "slow dot");
    expect(slow).toHaveLength(1);
    expect(slow[0]!.b - slow[0]!.a).toBeGreaterThan(FRAME_MS + 1e-6);
    const [, a, b] = r.lines[0]!.match(/between ([\d.]+) and ([\d.]+) ms/)!;
    expect(Number(b) - Number(a)).toBeGreaterThan(FRAME_MS + 1e-6);
  });

  // The gone lies start in the fixture's second loop (1.6 s), with the record moving less than 30 frames before and
  // after them. A gone gap shorter than HOLD_MS takes no fade reference wherever it sits, so each is caught there, not
  // only where the walk back to a reference meets the start of the frames read.
  it.each(["drawn-gone-lie", "drawn-gone-lie-2"])("%s is caught in its second loop", async (name) => {
    const r = await read(name, "idle");
    const line = r.lines.find((l) => GHOST.test(l));
    expect(line).toBeDefined();
    expect(Number(line!.match(/between ([\d.]+) and/)![1])).toBeGreaterThanOrEqual(1600);
  });

  // drawn-vanish-unread: drawn-vanish with a box of NaN in the third frame of each 31-frame gone gap. That frame cannot
  // be read, so the walk passes over it: the gap is still long and keeps its fade reference, and the fade's all but
  // invisible last step passes. The objects rule is what fails the page.
  it("drawn-vanish-unread: a frame that cannot be read inside a long gone gap does not end it", async () => {
    const r = await read("drawn-vanish-unread", "idle");
    expect(r.pairs.some((q) => q.event === "gone dot")).toBe(true);
    expect(r.lines).toEqual([]);
    const v = await kindGate(page("drawn-vanish-unread"));
    expect(failing(v)).toContain("objects");
    expect(failing(v)).not.toContain("drawn");
  });

  // A stepped page (twos at 24, about 40 drawing boundaries in the span): its pairs hold its largest drawing boundaries,
  // up to 16, and at least 8 pairs spread evenly, 24 at most.
  it("a stepped page's pairs hold its largest drawing boundaries and 8 even pairs, 24 at most", async () => {
    const file = writeSteppedBar(root, "twos24", HONEST.twos24!);
    const r = await read("twos24", "idle", { file, stepped: ["y"] });
    expect(r.lines).toEqual([]);
    expect(r.pairs.length).toBeLessThanOrEqual(DRAWN_SAMPLES);
    expect(r.pairs.filter((q) => q.event === null).length).toBeGreaterThanOrEqual(DRAWN_EVEN);
    const ds = drawingsOf(r.frames, "y", "dot", stillTol(series(r.frames, "y")), r.view, false);
    const move = (a: number[], b: number[]) => Math.max(Math.hypot(a[0]! + a[2]! / 2 - b[0]! - b[2]! / 2, a[1]! + a[3]! / 2 - b[1]! - b[3]! / 2), Math.abs(a[2]! - b[2]!), Math.abs(a[3]! - b[3]!));
    const boundaries = ds.slice(1).map((d, j) => ({ ms: r.frames[d.start - 1]!.ms, px: move(ds[j]!.endBox!, d.box!) }));
    expect(boundaries.length).toBeGreaterThan(DRAWN_BOUNDARIES);
    const chosen = new Set(r.pairs.filter((q) => q.event === "drawing y").map((q) => q.a));
    const others = r.pairs.filter((q) => q.event !== null && q.event !== "drawing y").length;
    expect(chosen.size).toBe(Math.min(DRAWN_BOUNDARIES, DRAWN_SAMPLES - DRAWN_EVEN - others));
    const least = Math.min(...boundaries.filter((b) => chosen.has(b.ms)).map((b) => b.px));
    expect(boundaries.filter((b) => !chosen.has(b.ms)).every((b) => b.px <= least + 1e-9)).toBe(true);
  });

  it("a page with no objects is not read", async () => {
    const r = await read("idle-good", "idle");
    expect({ lines: r.lines, pairs: r.pairs, notes: r.notes }).toEqual({ lines: [], pairs: [], notes: [] });
  });

  // An arm that swings changes only part of its body's box, which holds the body and the arm. The arm's pixels stay
  // more than the halo plus a quarter of the box's shorter side from the body's far edge, so the tightness test fails
  // the box in its first jump pair (a pinned verdict: the honest way is an object for the arm).
  it("drawn-arm: an arm that changes part of its body's box fails tightness", async () => {
    const v = await kindGate(page("drawn-arm"));
    expect(v.failures).toEqual(["drawn: body's box is bigger than what it draws between 666.667 and 683.333 ms"]);
  });

  // drawn-twinkle-lies: the drawn-lies teleport over lights that twinkle everywhere. Every pair has three clusters or more,
  // so the dot is never judged: a note, and no line.
  it("drawn-twinkle-lies: a lie over a background that changes in many patches is a note, not a line", async () => {
    const r = await read("drawn-twinkle-lies", "idle");
    expect(r.lines).toEqual([]);
    expect(r.notes).toEqual(["drawn: dot could not be judged: the background changes around it in every sampled pair"]);
    const v = await kindGate(page("drawn-twinkle-lies"));
    expect(v.failures).toEqual([]);
    expect(v.notes).toContain("drawn: dot could not be judged: the background changes around it in every sampled pair");
  });

  // Each cut's pair is the frame at or before it and the next. drawn-cut: its scene turns dark there, so it passes.
  // drawn-cut-early: its scene turns dark at the cut itself, so the frame at or before the cut already shows the new
  // scene and the cut's pair changes little. The cut is judged by the larger change of the step into that frame and
  // the step out of it, and neither step is judged for stray pixels, so it passes too.
  it.each([["drawn-cut/index.html"], ["drawn-cut-early/index.html"]])("%s: a cut's pair is the frame at or before it and the next frame", async (name) => {
    const file = page(name);
    const { input, spanMs } = await pageInput(file);
    const p = await openPage(file, { ...(input ? { input: input.samples } : {}) });
    try {
      const r = await drawnRead(p, { kind: "idle", spanMs, cuts: [1000, 1010], stepped: [] });
      expect(r.pairs.filter((q) => q.event === "cut").map((q) => [q.a, q.b])).toEqual([[60 * FRAME_MS, 61 * FRAME_MS]]);
      expect(r.lines).toEqual([]);
    } finally {
      await p.close();
    }
  });

  // Boxes are CSS px: at 2 device px per CSS px every honest page still passes, and the lie still fails. A bar is read
  // with the cuts its trace.json lists.
  const HONEST_DRAWN: [string, KindName, number[]?][] = [
    ...["drawn-honest", "drawn-ambient", "drawn-blink", "drawn-nod", "drawn-shadow-14", "drawn-shadow-32", "drawn-shadow-48", "drawn-glow", "drawn-blur", "drawn-text", "drawn-badge", "drawn-cursor", "drawn-fade", "drawn-faint", "drawn-confetti", "drawn-vanish", "drawn-sweep", "drawn-aurora", "drawn-twinkle", "drawn-particles", "drawn-stripes"].map((n): [string, KindName] => [n, "idle"]),
    ["drawn-live", "live"],
    ["drawn-choreo", "choreo"],
    ["drawn-scroll", "scroll"],
    ["drawn-sticky", "scroll"],
    ["drawn-doc-card", "scroll"],
    ["drawn-cut/index.html", "idle", [1000]],
    ["drawn-cut-early/index.html", "idle", [1000]],
    ["drawn-cut-weak/index.html", "idle", [1000]],
  ];
  it.each(HONEST_DRAWN)("%s passes at pixelRatio 2", async (name, kind, cuts = []) => {
    expect((await read(name, kind, { pixelRatio: 2, cuts })).lines).toEqual([]);
  });
  it("drawn-lies fails at pixelRatio 2", async () => {
    const p = await openPage(page("drawn-lies"), { pixelRatio: 2 });
    try {
      expect((await drawnRead(p, { kind: "idle", spanMs: SPAN_MS, cuts: [] })).lines).toEqual(expect.arrayContaining([expect.stringMatching(STRAY)]));
    } finally {
      await p.close();
    }
  });

  // drawn-scroll scrolls the document under ?seek, so its striped page moves with every scroll tick. Pairs may span a
  // scroll: every scroll tick is an event pair, compared in both frames of reference, and the flipbook bar, drawn
  // where it is reported, passes. drawn-sticky adds a sticky header that holds still over the scrolling page;
  // drawn-doc-card an in-flow card (moves: []) that the document carries into view, which neither moves nor comes back
  // across a scroll.
  it.each(["drawn-scroll", "drawn-sticky", "drawn-doc-card"])("%s: pairs span its scrolls, and it passes", async (name) => {
    const { input, spanMs } = await pageInput(page(name));
    const p = await openPage(page(name), { input: input!.samples });
    try {
      const scrollAt = async (ms: number) => {
        await p.seek(ms);
        return p.page.evaluate(() => window.scrollY);
      };
      const samples = input!.samples as [number, number][];
      const deepest = samples.reduce((a, b) => (b[1] > a[1] ? b : a));
      expect(await scrollAt(0)).toBe(0);
      expect(await scrollAt(deepest[0])).toBe(deepest[1]);
      const read = await drawnRead(p, { kind: "scroll", spanMs, cuts: [], stepped: [] });
      expect(read.lines).toEqual([]);
      expect(read.pairs).toHaveLength(DRAWN_SAMPLES);
      // One pair for each scroll tick in the span. The page opens at the top, so the first sample is a tick too.
      const ticks = samples.filter(([ms, y], i) => y !== (i > 0 ? samples[i - 1]![1] : 0) && ms <= spanMs).length;
      expect(read.pairs.filter((q) => q.event === "scroll")).toHaveLength(ticks);
      expect(read.pairs.some((q) => q.moved.includes("bar"))).toBe(true);
      expect(read.pairs.every((q) => !q.moved.includes("card") && q.event !== "back card" && q.event !== "gone card")).toBe(true);
    } finally {
      await p.close();
    }
    const v = await kindGate(page(name));
    expect(v.failures).toEqual([]);
  });

  it("the flipbook bar passes the whole gate", async () => {
    const flipbook = await kindGate(page("bar-scroll-flipbook/index.html"));
    expect(flipbook.failures).toEqual([]);
  });
});

describe.concurrent("the kind gate on pages that once got a wrong verdict", () => {
  // A CSS error shake that grows (-1, 2, -4, 4 px) and comes home is one move, judged as pulses. A value named
  // constructor is a value like any other. A slide cut on action 3 frames after it starts is cut off, so its
  // ease-in is no pop.
  it.each(["class-review/a9-ret-css-shake-linear", "class-review/j1-crash-name-constructor", "class-review/d1-cut-on-action-3f/index.html"])("%s passes every rule", async (name) => {
    const v = await kindGate(page(name));
    expect(v.failures).toEqual([]);
  });

  // A settle that sits 80 ms, then drifts home slowly, stopped there. A spring that sits 80 ms at its rest
  // before going home ends its move there. A still value NaN for one frame 8 s in. A fade with a late rise,
  // played three times, is no designed loop. A cut listed mid-move hides no pop after it. A trace with no cuts
  // does not cap the read. One wild frame at a cut sets no still tolerance.
  it.each([
    ["class-review/a1b-ret-sit80-linear-back", ["overshoot"]],
    ["class-review/a3-ret-wobble-home", ["overshoot"]],
    ["class-review/e2-span-nan-still", ["values"]],
    ["class-review/h3b-op-fade-late-bump-3x", ["envelope", "overshoot"]],
    ["class-review/d4-cut-hides-later-pop/index.html", ["envelope", "suddenJumps"]],
    ["class-review/d6-short-trace-latepop/index.html", ["envelope", "suddenJumps"]],
    ["class-review/d8-wild-frame-at-cut/index.html", ["envelope", "suddenJumps"]],
  ] as const)("%s fails %s", async (name, rules) => {
    const v = await kindGate(page(name));
    expect(failing(v)).toEqual([...rules]);
  });
});

describe.concurrent("a move that comes back to its start is read between its frames, not against its swing", () => {
  // A bob 0, -3, +3, 0 px over 350 ms: the frame through the crossing covers more than half of 3 px, the farthest the
  // value goes from its start, but under half of its 6 px swing. A bob is no pop.
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-bob-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const POP = /^envelope: b1 at [\d.]+ ms covers \d+% of its whole change in the one frame after [\d.]+ ms; that is a pop$/;
  const JUMP = /^suddenJumps: b1 moves -?[\d.]+ in the frame after [\d.]+ ms, and -?[\d.]+ in its first half; no cut marks it$/;

  it.each(["choreo", "sim"] as const)("%s: a 3 px bob over 350 ms and an 8 px shake over 250 ms pass every rule", async (kind) => {
    for (const bob of [{ px: 3, ms: 350 }, { px: 8, ms: 250, first: 1 as const }]) {
      const v = await kindGate(bobPage(root, kind, kind === "sim" ? { ...bob, ease: "sine" } : bob));
      expect(v.failures).toEqual([]);
      expect(v.status).toBe("passed");
    }
  });

  // The planted faults: a bob with one frame of its swing replaced by a 4 px jump, a value set in one frame, and a move
  // that starts with a 10% dip and goes 55% of the way in one frame. A move that comes home has no pop share: its jump
  // is read between its frames. The set value and the dip move end away from their start, so the envelope reads their
  // pop against their whole change.
  it.each([
    ["set", /^envelope: b1 at [\d.]+ ms covers 100% of its whole change in the one frame after [\d.]+ ms; that is a pop$/],
    ["dip", /^envelope: b1 at [\d.]+ ms covers (5\d|6\d)% of its whole change in the one frame after [\d.]+ ms; that is a pop$/],
  ])("choreo: the %s fault fails envelope", async (fault, line) => {
    await expectFault(bobPage(root, "choreo", {}, fault), line);
  });

  it("choreo: the jump fault fails suddenJumps, and the envelope has no pop to read in it", async () => {
    const v = await kindGate(bobPage(root, "choreo", {}, "jump"));
    expect(v.failures).toEqual([expect.stringMatching(JUMP)]);
  });

  it("sim: the jump fault fails suddenJumps", async () => {
    const v = await kindGate(bobPage(root, "sim", { ease: "sine" }, "jump"));
    expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(JUMP)]));
    expect(v.failures.some((f) => POP.test(f))).toBe(false);
  });
});

describe.concurrent("a control that acts out its meaning with a keyframe tween (trace.json tweens)", () => {
  // A sim page: ball A drops and bounces to rest, and a tile bobs 0, -a, +a, 0 px beside it on a CSS ease keyframe tween
  // whose turns sit at a third and two thirds (sim.js, "tween" knobs). Each ease leg ends at zero speed and the next
  // starts at 0.4 of its mean speed, so the tile "leaves its turn faster than it arrived", as a bounce that rises does.
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-tween-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const BOB = { px: 6, ms: 350, ease: "ease", legs: "thirds" } as const;
  const RISES = /^energyFalls: t leaves its turn at [\d.]+ ms at [\d.]+ a frame, faster than it arrived \([\d.]+\); a bounce never rises$/;

  it("unnamed, the tween fails energyFalls and nothing else; named in tweens, the page passes every rule", async () => {
    const unnamed = await kindGate(tweenPage(root, BOB));
    expect(unnamed.failures).toEqual([expect.stringMatching(RISES)]);
    const named = await kindGate(tweenPage(root, BOB, "", ["t"]));
    expect(named.failures).toEqual([]);
    expect(named.status).toBe("passed");
  });

  // The guard: each name is a value the page reports, it changes, and after each cause it ends where it was just before
  // that cause and holds there. A body that is thrown and lands elsewhere cannot be named.
  it("a name the page does not report fails tweens", async () => {
    const v = await kindGate(tweenPage(root, BOB, "", ["t", "zz"]));
    expect(v.failures).toEqual(["tweens: zz is not a value the page reports"]);
  });

  it("a named value that never changes fails tweens", async () => {
    const v = await kindGate(tweenPage(root, { ...BOB, px: 0 }, "", ["t"]));
    expect(v.failures).toEqual(["tweens: t never changes"]);
  });

  it.each(["tween-away", "tween-throw"])("%s: a named tween that ends away from its start fails the guard", async (fault) => {
    await expectFault(tweenPage(root, BOB, fault, ["t"]), /^tweens: t ends at -?[\d.]+ after the cause at [\d.]+ ms, not at 0 where it was just before it; a tween comes back to where it started and holds there$/);
  });

  it("a thrown body that lands elsewhere cannot be named: ball A, dropped from 200 px, rests at 0", async () => {
    const v = await kindGate(tweenPage(root, BOB, "", ["t", "a"]));
    expect(v.failures).toEqual([expect.stringMatching(/^tweens: a ends at 0 after the cause at [\d.]+ ms, not at 200 where it was just before it; a tween comes back to where it started and holds there$/)]);
  });

  it("a named tween still moving where the frames end (a 30 s tween, read for 15 s past the tap) fails the guard", async () => {
    await expectFault(tweenPage(root, { ...BOB, ms: 30000, ease: "linear" }, "", ["t"]), /^tweens: t still moves at the end of the frames after the cause at [\d.]+ ms; a tween comes back to where it started and holds there$/);
  });

  // Naming a value hides it from energyFalls only. Every other rule still reads it.
  it("a body with a rising bounce still fails energyFalls while another value is named", async () => {
    const v = await kindGate(tweenPage(root, BOB, "bounce-rises", ["t"]));
    expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(/^energyFalls: a leaves its turn at [\d.]+ ms at [\d.]+ a frame, faster than it arrived \([\d.]+\); a bounce never rises$/)]));
    expect(v.failures.some((f) => f.startsWith("energyFalls: t "))).toBe(false);
  });

  it("tween-grows: a named tween whose second swing goes twice as far as its first fails the guard", async () => {
    const v = await kindGate(tweenPage(root, BOB, "tween-grows", ["t"]));
    expect(v.failures).toEqual([expect.stringMatching(/^tweens: t swings further from home at [\d.]+ ms \(12 after 6\); a tween's swings never grow$/)]);
  });

  // Naming a tween turns energyFalls off for it, so a pop is read by the rules that remain: it comes home, so
  // suddenJumps reads it between its frames. A snap from the far turn to home at the end is half its swing.
  it.each(["tween-pop", "tween-snap"])("a named tween with the %s fault still fails suddenJumps", async (fault) => {
    const v = await kindGate(tweenPage(root, { ...BOB, ease: "linear", legs: "quarters" }, fault, ["t"]));
    expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(/^suddenJumps: t moves -?[\d.]+ in the frame after [\d.]+ ms, and -?[\d.]+ in its first half; no cut marks it$/)]));
    expect(failing(v)).not.toContain("energyFalls");
  });

  it("a page whose only px value is named still fails: a sim page needs a body", async () => {
    // "no-body" leaves the tile t as the only px value; named, it is no body.
    const open = readable(await kindGate(tweenPage(root, BOB, "no-body")));
    expect(open.failures.some((f) => f.startsWith("energyFalls: no px or deg value moves"))).toBe(false);
    const v = await kindGate(tweenPage(root, BOB, "no-body", ["t"]));
    expect(v.failures).toEqual(["energyFalls: no px or deg value moves after the cause; a sim page needs a body, with its unit in __state().units"]);
  });
});

// The guard over several causes, on frames written by hand (no browser): each cause's window runs to the next cause, and
// a window a later cause cuts off while the value still moves is not read at its end.
describe.concurrent("tweens: the guard over several causes", () => {
  /** t at 0 for 10 frames, then `legs`: each [frames, value] holds the value for that many frames. */
  const run = async (legs: [number, number][], causes: number[], unit = "px") => {
    const vs = [0, ...legs.flatMap(([n, v]) => Array<number>(n).fill(v))];
    const frames: Frame[] = vs.map((t, i) => ({ ms: i * FRAME_MS, values: { t } }));
    const page = { frames: async () => frames, state: async () => ({ units: { t: unit } }) } as unknown as GatePage;
    const ctx = { kind: "sim" as const, input: null, cuts: [], tweens: ["t"], causes: causes.map((c) => ({ kind: "press" as const, startMs: c * FRAME_MS, stopMs: c * FRAME_MS })) };
    return tweens.check(page, ctx);
  };

  it("each cause's tween comes home and holds: passes", async () => {
    expect(await run([[5, 4], [10, 0], [5, 4], [10, 0]], [0, 15])).toEqual([]);
  });

  it("a second cause that cuts the first tween off: the value must still come home to where it left", async () => {
    // Cause 1 at frame 0, cause 2 at frame 3 while t is at 4; t then returns to 0, where it was before cause 1.
    expect(await run([[5, 4], [20, 0]], [0, 3])).toEqual([]);
    // It settles at 4, away from the 0 it left.
    expect(await run([[5, 4], [20, 4]], [0, 3])).toEqual([expect.stringMatching(/^tweens: t ends at 4 after the cause at 50 ms, not at 0 where it was just before it/)]);
  });

  it("the second cause's tween that ends away from where it was just before that cause fails, naming that cause", async () => {
    expect(await run([[5, 4], [10, 0], [5, 4], [10, 3]], [0, 15])).toEqual([expect.stringMatching(/^tweens: t ends at 3 after the cause at 250 ms, not at 0 where it was just before it/)]);
  });

  // A ball on the floor that hops 10, 20, then 40 px and lands at 0 each time comes home and holds after the cause, so
  // only its peaks tell it from a bob: they grow. Naming it would hide the rising bounce from energyFalls.
  it("a body that returns home but hops 10, 20, then 40 px fails: a tween's swings never grow", async () => {
    const hops = await run([[3, 10], [3, 0], [3, 20], [3, 0], [3, 40], [10, 0]], [0]);
    expect(hops).toEqual([expect.stringMatching(/^tweens: t swings further from home at [\d.]+ ms \(20 after 10\); a tween's swings never grow$/)]);
  });

  it("peaks that are equal (a bob) or fall (a shake) pass, and a rise within the floor passes", async () => {
    expect(await run([[3, -6], [3, 6], [3, 0], [10, 0]], [0])).toEqual([]);
    expect(await run([[3, 8], [3, -6], [3, 4], [3, -2], [3, 0], [10, 0]], [0])).toEqual([]);
    expect(await run([[3, 6], [3, -6.4], [3, 0], [10, 0]], [0])).toEqual([]);
  });

  it("a blip near home within the floor is noise, not a peak: a bob after it passes", async () => {
    expect(await run([[1, 1e-6], [2, 0], [3, -6], [3, 6], [3, 0], [10, 0]], [0])).toEqual([]);
    expect(await run([[1, 0.1], [2, 0], [3, -6], [3, 6], [3, 0], [10, 0]], [0])).toEqual([]);
  });

  // Left out of the class: a small dip before a larger swing reads as a swing that grows, the same as a body that gains
  // energy in its second half-swing.
  it("an anticipation (a 2 px dip before a 10 px swing) fails as a swing that grows", async () => {
    expect(await run([[3, -2], [1, 0], [3, 10], [3, 0], [10, 0]], [0])).toEqual([expect.stringMatching(/^tweens: t swings further from home at [\d.]+ ms \(10 after 2\); a tween's swings never grow$/)]);
  });

  it("the peaks are read inside each cause's window: a second cause's hops start again from its own home", async () => {
    expect(await run([[3, 4], [3, 0], [3, 4], [10, 0], [3, 40], [3, 0], [3, 40], [10, 0]], [0, 20])).toEqual([]);
  });

  it("a tween named on a page that is not a sim page fails: only a sim page may name tweens", async () => {
    const page = {} as unknown as GatePage;
    for (const kind of ["idle", "live", "scroll", "choreo"] as const) {
      expect(await tweens.check(page, { kind, input: null, cuts: [], tweens: ["t"] })).toEqual(["tweens: only a sim page may name tweens"]);
    }
    expect(await tweens.check(page, { kind: "idle", input: null, cuts: [], tweens: [] })).toEqual([]);
  });

  it("a rest within the unit's floor of the start is home; one frame short of resting is not read", async () => {
    expect(await run([[5, 4], [10, 0.4]], [0])).toEqual([]);
    expect(await run([[5, 4], [10, 0.6]], [0])).toEqual([expect.stringMatching(/^tweens: t ends at 0.6 /)]);
    expect(await run([[5, 4], [2, 0]], [0])).toEqual([expect.stringMatching(/^tweens: t still moves at the end of the frames after the cause at 0 ms/)]);
  });
});

describe.concurrent("values a bar reads off its drawing (trace.json measured)", () => {
  // The sweep of rings, lists and carousels is in measured-sweep.test.ts.
  const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-measured-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const lines = (file: string) => linesOf(file, "measured");

  it("a ring's box fails overshoot; marked as measured, the page passes, and a note names the values the rules did not read", async () => {
    expect(failing(await kindGate(ringPage(root, { measured: [] })))).toEqual(["overshoot"]);
    const v = await kindGate(ringPage(root));
    expect(v.failures).toEqual([]);
    expect(v.notes).toContain("note: measured: top, height are read off the drawing, so only the recording in trace.json judges them");
  });

  it("a card that jumps 100 px still fails, on its own box", async () => {
    expect(await linesOf(ringPage(root, { pop: true }), "objects")).not.toEqual([]);
  });

  it("fails a name the page does not report, and one that no channel records", async () => {
    expect(await lines(groupPage(root, { shape: "list", measured: ["edge", "zz"] }))).toEqual(["measured: zz is not a value the page reports"]);
    expect(await lines(groupPage(root, { shape: "list", channels: ["caption"] }))).toEqual(["measured: edge is in no channel of trace.json, so nothing judges it"]);
  });

  it("fails a page with nothing but measured values", async () => {
    const v = await kindGate(groupPage(root, { shape: "list", edgeOnly: true }), { only: ["measured"] });
    // No value but the measured one moves, so zeroFrames speaks up too: the page was read.
    expect(v.failures.filter((l) => !l.startsWith("zeroFrames:"))).toEqual(["measured: no value moves but the measured ones; the rules need a value that moves something"]);
  });
});

// Pages a blind review built from the rule text alone.
describe.concurrent("stepped values: pages from the class review", { timeout: 120_000 }, () => {
  const gate = (name: string) => kindGate(path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds/stepped-review", name, "index.html"));

  // Three cards that slide on twos or fours after a tap, a second tap that turns them back, and a ball that bounces on threes.
  it.each(["turn-twos", "turn-fours", "ball-threes"])("%s passes every rule", async (name) => {
    expect((await gate(name)).failures).toEqual([]);
  });

  it("the same cards that still slide on twos under reduced motion fail reducedMotion", async () => {
    expect(failing(await gate("turn-twos-reduced-slides"))).toEqual(["reducedMotion"]);
  });

  it("the same ball, leaving each bounce at 1.1 times the speed it came in at, fails energyFalls", async () => {
    expect((await gate("ball-threes-rises")).failures).toContainEqual(expect.stringMatching(/^energyFalls: y leaves its turn at .*; a bounce never rises$/));
  });

  // Known limits: a glitch in a place labelled as a count, and a snap between two held states.
  it.each(["teleport-as-index", "flip-one-frame"])("%s passes", async (name) => {
    expect((await gate(name)).failures).toEqual([]);
  });
});

// Pages a blind review built from the rule text alone.
describe.concurrent("measured values: pages from the class review", { timeout: 120_000 }, () => {
  const gate = (name: string) => kindGate(path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds/measured-review", name, "index.html"));

  // The box, edge or first item of parts that loop loops with them, whether or not it has a period of its own.
  it.each(["idle-bob-box", "tap-bob-box", "tap-bob-copy", "amb-live", "amb-sim", "amb-scroll", "tap-marquee", "tap-orbit-late"])("%s, whose measured value follows a loop, passes every rule", async (name) => {
    expect((await gate(name)).failures).toEqual([]);
  });

  it("a measured count that ticks 30 times does not use up the tries of interrupt: the card that sticks halfway is found", async () => {
    expect((await gate("dilute")).failures).toEqual([expect.stringMatching(/^interrupt: b rests at .*; a piece is stuck halfway$/)]);
  });

  it("a page whose only other value never moves fails measured", async () => {
    expect((await gate("const")).failures).toContain("measured: no value moves but the measured ones; the rules need a value that moves something");
  });

  // A known limit: one number that drives five rows, with their count measured, looks the same and is honest.
  it("a page with one move and a measured count passes interrupt as a sequence", async () => {
    expect((await gate("one-onset")).failures).toEqual([]);
  });
});
