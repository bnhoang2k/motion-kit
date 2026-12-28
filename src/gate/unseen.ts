import type { CDPSession, Page } from "playwright";
import { sleep, type Frame, type GatePage } from "./harness.ts";
import { DIFF_PIXELS } from "./pixel-diff.ts";
import { haloOf, isGone, type ObjectRecord } from "./objects.ts";
import { round } from "./numbers.ts";
import type { RuleContext } from "./kind-gate.ts";
import { rangeOf, series, unitFloor, valueIn, valueNames } from "./series.ts";
import { inputChanges } from "./synthetic-input.ts";

/**
 * What the page draws and none of its values report. Every rule reads the page's values, so a part that moves with no
 * value behind it is judged by nothing, and so is a page whose values move while its screen stays blank. Two checks
 * compare the values with the screen, and need no box:
 *
 * - **A still page is still.** While no reported value moves and the input holds, nothing on screen may move. Motion changes
 *   the same place several steps in a row: a part leaves where it just came to, and a fade goes on. Changes that come
 *   at once (a label that swaps its text, a reply that streams in word by word, lights that flip) each have a place of their
 *   own, and pass. So does a change inside the box of an object with `moves: []`: the page says itself that no value moves
 *   it. A page may name such parts in `unjudged` too. The live page at rest is held to the same (`stillMoving`).
 * - **A moving page shows it.** On a page that reports no `objects`, the screen changes where a value moves. A page
 *   that reports them has each object checked by drawn.ts.
 *
 * Known limits: a part that moves only while some reported value moves too, such as anything on a page with a loop that
 * never rests, is not seen here. Neither is one held in drawings, or that creeps by whole pixels (each change is a swap).
 */

/** A value is still over a stretch when it changes by no more than this share of its range, or of its unit's floor: too little to change a pixel. */
const STILL_SHARE = 1e-5;
const STILL_FLOOR = 0.02;
/** A still stretch is this many frames long or more. */
const STRETCH = 8;
/** A window of up to this many frames is read every STEP frames... */
const WINDOW = 12;
const STEP = 2;
/** ...and the screen moves in it when this many steps in a row change it, each in a place the one before changed too. */
const MOVING_STEPS = 3;
/** Two steps change the same place when they share this many pixels. */
const SHARED_PX = 4;
/** The finest step a value is taken to be rounded to. */
const ROUNDED_UNIT = 1e-4;
/** How many of its last rounded steps show how fast a value closes in, and the most frames that says it still moves for. */
const ROUNDED_STEPS = 8;
const ROUNDED_FRAMES = 60;
/** The frames between two looks at a still stretch, in turn: uneven, so a loop cannot hide by coming round with them. */
const LOOKS = [19, 29];
/** At most about this many looks at a page between the ends of its still stretches. On a page still for longer they lie further apart. */
const MOST_LOOKS = 12;
/** How many changes between two looks are followed up, the largest first. */
const FOLLOWED = 3;
/** The screen changes between two looks when more than this many pixels do, each by more than TOL of 255: a soft glow that drifts changes them little. */
const CHANGED_PX = 64;
const TOL = 2;
/** Between two frames of the `?seek` page any change counts: the same frame is drawn the same. */
const SEEK_TOL = 0;
/** A part that the page reports gone may show for this many frames more, or before it comes: a fade too faint to report. */
const FADES = 30;
/** How many moving values are looked at before the screen is called blank, and where on their way else: a turn is back where it began at its farthest. */
const VALUES_SHOWN = 6;
const ON_THE_WAY = [0.13, 0.31, 0.47, 0.62, 0.83];
/** The live page at rest is shot this many times, LIVE_GAP_MS apart or more. */
const LIVE_SHOTS = 5;
const LIVE_GAP_MS = 30;

/** Whether pixel centre (x, y) lies in one of `rects` (`[x, y, w, h]`). Script text, for the two reads below. */
const INSIDE = "(rects, x, y) => rects.some((r) => x + 0.5 >= r[0] && x + 0.5 <= r[0] + r[2] && y + 0.5 >= r[1] && y + 0.5 <= r[1] + r[3])";
/** Whether two pixels differ by more than `tol` in a channel. */
const OVER = "(tol) => (p, q, o) => Math.abs(p[o] - q[o]) > tol || Math.abs(p[o + 1] - q[o + 1]) > tol || Math.abs(p[o + 2] - q[o + 2]) > tol";

/** Runs in a page: how many pixels of the two shots differ, outside `rects`. */
const COUNT = String.raw`async (a, b, tol, rects, size) => {
  let n = 0;
  const inside = ${INSIDE};
  await (${DIFF_PIXELS})([[a, b]], (${OVER})(tol), (k, x, y) => { if (!inside(rects, x, y)) n++; }, size);
  return n;
}`;

/** Runs in a page: the most steps in a row, from one of `shots` to the next, that change the picture, each at SHARED_PX pixels or more that the one before changed too. */
const CHAIN = String.raw`async (shots, tol, rects, size, shared) => {
  const steps = shots.slice(1).map(() => new Uint8Array(size[0] * size[1]));
  const count = steps.map(() => 0);
  const inside = ${INSIDE};
  await (${DIFF_PIXELS})(shots.slice(1).map((s, k) => [shots[k], s]), (${OVER})(tol), (k, x, y) => { if (!inside(rects, x, y)) { steps[k][y * size[0] + x] = 1; count[k]++; } }, size);
  let best = 0, run = 0;
  for (let k = 0; k < steps.length; k++) {
    let both = 0;
    if (k > 0 && count[k] > 0 && count[k - 1] > 0) for (let i = 0; i < steps[k].length && both < shared; i++) both += steps[k][i] & steps[k - 1][i];
    run = count[k] === 0 ? 0 : both >= shared ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}`;

/** Ends a session. One on a page that died cannot end, and why the page died is what the caller should hear. */
const done = (cdp: CDPSession) => cdp.detach().catch(() => undefined);

const url = (png: string) => `data:image/png;base64,${png}`;

/** The step a value is rounded to: the largest that every change in `v` is a whole count of, ROUNDED_UNIT or more. Null for one that is not rounded, or never changes. */
export function roundedTo(v: number[]): number | null {
  const counts = v.filter(Number.isFinite).map((x) => x / ROUNDED_UNIT);
  if (counts.some((x) => Math.abs(x - Math.round(x)) > 1e-4)) return null;
  let step = 0;
  for (const x of counts) for (let rest = Math.abs(Math.round(x) - Math.round(counts[0]!)); rest > 0; ) [step, rest] = [rest, step % rest];
  return step === 0 ? null : step * ROUNDED_UNIT;
}

/**
 * For each frame, whether a rounded value may still move there with no number to show for it. An ease that slows down goes on
 * for some frames after its last rounded step, and one that starts slowly is under way before its first. A part closing in at
 * a steady rate takes as long from half a step to nothing on screen as it took over its last ROUNDED_STEPS steps, so that
 * long is left out on each side of a move. Only a value rounded finer than its unit's floor is: a coarser one hides motion that a person can see.
 */
export function betweenSteps(v: number[], floor: number): boolean[] {
  const out = v.map(() => false);
  const q = roundedTo(v);
  if (q === null || q > floor * (1 + 1e-6) || !(rangeOf(v) > ROUNDED_STEPS * q)) return out;
  /** How many frames `v` stays within ROUNDED_STEPS steps of `rest`, from frame `i` on in direction `by`; null when it does so for ROUNDED_FRAMES, or to the end. */
  const near = (i: number, by: 1 | -1, rest: number) => {
    for (let k = 0; k < ROUNDED_FRAMES; k++) {
      const x = v[i + k * by];
      if (x === undefined) return null;
      if (!(Math.abs(x - rest) <= ROUNDED_STEPS * q * (1 + 1e-6))) return k;
    }
    return null;
  };
  for (let i = 1; i < v.length; i++) {
    if (v[i] === v[i - 1] || !Number.isFinite(v[i]) || !Number.isFinite(v[i - 1])) continue;
    // A step near no other is a slow drift, which is between two steps all the time.
    const [came, goes] = [near(i - 1, -1, v[i]!), near(i, 1, v[i - 1]!)];
    const after = came ?? (goes === null ? ROUNDED_FRAMES : 0);
    const before = goes ?? (came === null ? ROUNDED_FRAMES : 0);
    out.fill(true, Math.max(0, i - 1 - before), i + after + 1);
  }
  return out;
}

/** The stretches of frames, `[first, last]`, in which every value is still and the input does not change, STRETCH frames long or more. */
function stillStretches(reads: Frame[][], units: Record<string, string>, changes: number[]): [number, number][] {
  const tracks = reads.flatMap((frames) =>
    valueNames(frames).map((n) => {
      const v = series(frames, n);
      const range = rangeOf(v);
      const floor = unitFloor(units[n], range);
      return { v, tol: Math.min(STILL_SHARE * range, STILL_FLOOR * floor), under: betweenSteps(v, floor) };
    }),
  );
  const frames = reads[0]!;
  const out: [number, number][] = [];
  let from = 0;
  const lows = tracks.map((t) => t.v[0]!);
  const highs = [...lows];
  for (let i = 1; i <= frames.length; i++) {
    let holds = i < frames.length && !tracks.some((t) => t.under[i]) && !changes.some((c) => c > frames[i - 1]!.ms - 1e-6 && c <= frames[i]!.ms + 1e-6);
    for (let t = 0; t < tracks.length && holds; t++) {
      const x = tracks[t]!.v[i]!;
      // A frame that lacks the value says nothing of it, so it ends the stretch, unless the value has not appeared yet.
      if (Number.isNaN(x) && Number.isNaN(lows[t]!)) continue;
      [lows[t], highs[t]] = [Math.min(lows[t]!, x), Math.max(highs[t]!, x)];
      holds = highs[t]! - lows[t]! <= tracks[t]!.tol;
    }
    if (holds) continue;
    if (i - 1 - from >= STRETCH) out.push([from, i - 1]);
    from = i;
    tracks.forEach((t, k) => (lows[k] = highs[k] = t.v[i] ?? Number.NaN));
  }
  return out;
}

/** The frames to look at in each still stretch, `[first, last]`: its ends, and some between. */
export function looksAt(stretches: [number, number][]): number[][] {
  const total = stretches.reduce((sum, [a, b]) => sum + (b - a), 0);
  const mean = (LOOKS[0]! + LOOKS[1]!) / 2;
  const wider = Math.max(1, total / mean / MOST_LOOKS);
  return stretches.map(([a, b]) => {
    const at = [a];
    for (let k = a, turn = 0; ; turn++) {
      k += Math.round(LOOKS[turn % 2]! * wider);
      if (k >= b - STRETCH / 2) break;
      at.push(k);
    }
    return [...at, b];
  });
}

/** Screenshots of `page`'s frames, each taken once, and their pixel counts. */
class Shots {
  private readonly page: GatePage;
  private readonly frames: Frame[];
  private readonly cdp: CDPSession;
  private readonly taken = new Map<number, { png: string; scroll: number }>();
  private readonly unmoved: [string, ObjectRecord][];
  private readonly size: [number, number];
  private counter: Page | undefined;
  private constructor(page: GatePage, frames: Frame[], cdp: CDPSession, unmoved: [string, ObjectRecord][], size: [number, number]) {
    [this.page, this.frames, this.cdp, this.unmoved, this.size] = [page, frames, cdp, unmoved, size];
  }
  /** `unmoved` are the objects that no value moves: what changes inside their boxes is not counted. */
  static async of(page: GatePage, frames: Frame[], unmoved: [string, ObjectRecord][]): Promise<Shots> {
    await page.page.evaluate(() => document.fonts.ready.then(() => undefined));
    const { width, height } = await page.viewport();
    return new Shots(page, frames, await page.page.context().newCDPSession(page.page), unmoved, [width, height]);
  }
  /** The page at frame `k`, shot after its next frame: the first after a scale change may be drawn from the old raster. */
  private async at(k: number) {
    let shot = this.taken.get(k);
    if (!shot) {
      await this.page.seek(this.frames[k]!.ms);
      const scroll = await this.page.page.evaluate(() => new Promise<number>((done) => requestAnimationFrame(() => done(window.scrollY))));
      const { data } = await this.cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
      this.taken.set(k, (shot = { png: data, scroll }));
    }
    return shot;
  }
  /** The boxes at frames `ks` of the objects that no value moves. One that is gone there may still fade out, or in: its nearest box up to FADES frames away counts. */
  private covered(ks: number[]) {
    const boxAt = (k: number, name: string) => {
      for (let d = 0; d <= FADES; d++) for (const i of [k - d, k + d]) {
        const box = this.frames[i]?.boxes?.[name];
        if (box && !isGone(box)) return box;
      }
      return undefined;
    };
    return ks.flatMap((k) => this.unmoved.flatMap(([name, o]) => grown(o, boxAt(k, name))));
  }
  /** Runs in a blank page of its own, so nothing the page under test sets up reaches it. */
  private async read(script: string, args: unknown[]): Promise<number> {
    this.counter ??= await this.page.page.context().newPage();
    return (await this.counter.evaluate(`(${script})(...${JSON.stringify(args)})`)) as number;
  }
  /** How many pixels differ between frames `a` and `b` by more than `tol`. */
  async changed(a: number, b: number, tol: number): Promise<number> {
    const [x, y] = [await this.at(a), await this.at(b)];
    return x.png === y.png ? 0 : this.read(COUNT, [url(x.png), url(y.png), tol, this.covered([a, b]), this.size]);
  }
  /** Whether a part of the screen moves over frames `ks`. Never across a scroll, which moves everything. */
  async moves(ks: number[]): Promise<boolean> {
    const shots: { png: string; scroll: number }[] = [];
    for (const k of ks) shots.push(await this.at(k));
    if (new Set(shots.map((x) => x.scroll)).size > 1 || shots.slice(1).filter((x, i) => x.png !== shots[i]!.png).length < MOVING_STEPS) return false;
    return (await this.read(CHAIN, [shots.map((x) => url(x.png)), SEEK_TOL, this.covered(ks), this.size, SHARED_PX])) >= MOVING_STEPS;
  }
  async close(): Promise<void> {
    await done(this.cdp);
    await this.counter?.close();
  }
}

/** An object's box grown by its halo, or nothing when it is gone. */
function grown(o: ObjectRecord, box: ObjectRecord["box"] | undefined): number[][] {
  if (!box || isGone(box)) return [];
  const h = haloOf({ ...o, box });
  return [[box[0] - h, box[1] - h, box[2] + 2 * h, box[3] + 2 * h]];
}

/** The window inside frames `a` to `b` of the still stretch `[from, to]` in which the screen moves, or null when what changes there is no motion. */
async function movingIn(shots: Shots, [a, b]: [number, number], [from, to]: [number, number]): Promise<[number, number] | null> {
  let [lo, hi] = [a, b];
  while (hi - lo > WINDOW / 2) {
    const mid = Math.round((lo + hi) / 2);
    const [left, right] = [await shots.changed(lo, mid, SEEK_TOL), await shots.changed(mid, hi, SEEK_TOL)];
    if (left === 0 && right === 0) return null;
    if (left >= right) hi = mid;
    else lo = mid;
  }
  // The change may go on past either end of what is left, so the window lies around its middle, inside the stretch.
  const len = Math.min(WINDOW, Math.floor((to - from) / STEP) * STEP);
  const first = Math.max(from, Math.min(to - len, Math.round((lo + hi - len) / 2)));
  return (await shots.moves(Array.from({ length: len / STEP + 1 }, (_, i) => first + i * STEP))) ? [first, first + len] : null;
}

/** The objects of a page that no value moves: what changes inside their boxes is not counted. */
const unmovedOf = (objects: Record<string, ObjectRecord>) => Object.entries(objects).filter(([, o]) => Array.isArray(o?.moves) && o.moves.length === 0);

/**
 * What moves on the live page `live` now, when it should rest. `values`: how far each value goes meanwhile. `screen`: whether a
 * part of the screen moves while none of them does: a CSS animation or a video runs on when the page's own loop has stopped,
 * and `?seek` may not show it. Never so on a page that names a part in `unjudged`.
 */
export async function stillMoving(live: GatePage): Promise<{ values: Map<string, number>; screen: boolean }> {
  const state = await live.state();
  /** How far each value has gone since. */
  const gone = async () => {
    const { values } = await live.state();
    return new Map(valueNames([{ ms: 0, values: state.values }, { ms: 0, values }]).map((n) => [n, Math.abs((valueIn(values, n) ?? Number.NaN) - (valueIn(state.values, n) ?? Number.NaN))]));
  };
  if ((unjudgedIn(state) ?? []).some((n) => !Object.hasOwn(state.values, n))) {
    await sleep(LIVE_SHOTS * LIVE_GAP_MS);
    return { values: await gone(), screen: false };
  }
  const { width, height } = await live.viewport();
  const cdp = await live.page.context().newCDPSession(live.page);
  const shots: string[] = [];
  try {
    for (let i = 0; i < LIVE_SHOTS; i++) {
      if (i > 0) await sleep(LIVE_GAP_MS);
      shots.push((await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true })).data);
    }
  } finally {
    await done(cdp);
  }
  const values = await gone();
  if ([...values.values()].some((d) => d !== 0) || shots.slice(1).filter((s, i) => s !== shots[i]).length < MOVING_STEPS) return { values, screen: false };
  const counter = await live.page.context().newPage();
  const covered = unmovedOf(state.objects).flatMap(([, o]) => grown(o, o.box));
  const steps = (await counter.evaluate(`(${CHAIN})(...${JSON.stringify([shots.map(url), TOL, covered, [width, height], SHARED_PX])})`)) as number;
  return { values, screen: steps >= MOVING_STEPS };
}

/**
 * What the page says itself that the gate cannot judge, its `__state().unjudged`: parts that move with no value behind
 * them, and values that only `?seek` moves. Null when it is not a list of names.
 */
export function unjudgedIn({ unjudged = [] }: { unjudged?: unknown }): string[] | null {
  return Array.isArray(unjudged) && unjudged.every((n) => typeof n === "string" && n.trim() !== "") ? unjudged : null;
}

/** The values a page names in `unjudged`: only `?seek` moves them, so no live run is held to them. */
export const seekOnlyOf = (state: { values: Record<string, number>; unjudged?: unknown }): Set<string> => new Set((unjudgedIn(state) ?? []).filter((n) => Object.hasOwn(state.values, n)));

/**
 * The `drawn:` lines for what the screen shows and the values do not say, or the other way round. On a page that names a
 * part in `unjudged`, a still page need not be still. A note says what the list holds.
 */
export async function unseen(page: GatePage, ctx: Pick<RuleContext, "input" | "notes"> & { spanMs: number }): Promise<string[]> {
  // A stepped value rests with its drawings, and a measured one is left out of the raw read: the page is still when both reads are.
  const frames = await page.rawFrames(0, ctx.spanMs);
  const every = await page.everyFrame(0, ctx.spanMs);
  const state = await page.state();
  const { units, objects } = state;
  const unjudged = unjudgedIn(state);
  if (!unjudged) return ["drawn: __state().unjudged is not a list of names"];
  if (unjudged.length > 0) ctx.notes?.push(`note: the page lists what nothing judges: ${unjudged.join(", ")}`);
  const reported = valueNames(every);
  const shots = await Shots.of(page, frames, unmovedOf(objects));
  try {
    if (Object.keys(objects).length === 0) {
      const line = await blank(shots, frames, units);
      if (line) return [line];
    }
    if (unjudged.some((n) => !reported.includes(n))) return [];
    const stretches = stillStretches([frames, every], units, inputChanges(ctx.input));
    const changes: { pair: [number, number]; stretch: [number, number]; px: number }[] = [];
    for (const [k, at] of looksAt(stretches).entries()) {
      for (let i = 1; i < at.length; i++) {
        const pair: [number, number] = [at[i - 1]!, at[i]!];
        const px = await shots.changed(...pair, TOL);
        if (px > CHANGED_PX) changes.push({ pair, stretch: stretches[k]!, px });
      }
    }
    const moving: [number, number][] = [];
    for (const { pair, stretch } of changes.sort((x, y) => y.px - x.px).slice(0, FOLLOWED)) {
      const window = await movingIn(shots, pair, stretch);
      if (window) moving.push(window);
    }
    if (moving.length === 0) return [];
    const windows: [number, number][] = [];
    for (const [a, b] of moving.sort((x, y) => x[0] - y[0])) {
      const last = windows[windows.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else windows.push([a, b]);
    }
    const times = windows.map(([a, b]) => `from ${round(frames[a]!.ms)} to ${round(frames[b]!.ms)} ms`);
    return [`drawn: the screen moves ${times.join(", and ")}, while no value the page reports does; report a value for each part that moves, or name the part in unjudged`];
  } finally {
    await shots.close();
  }
}

/** The line for a page whose values move and whose screen never changes, looked at where each value is farthest from its start and on the way there; null when it changes. */
async function blank(shots: Shots, frames: Frame[], units: Record<string, string>): Promise<string | null> {
  const moving = valueNames(frames).flatMap((name) => {
    const v = series(frames, name);
    const first = v.findIndex(Number.isFinite);
    const off = v.map((x) => (Number.isFinite(x) ? Math.abs(x - v[first]!) : 0));
    const far = off.indexOf(Math.max(...off));
    return off[far]! > unitFloor(units[name], rangeOf(v)) ? [{ name, first, far }] : [];
  });
  if (moving.length === 0) return null;
  for (const m of moving.slice(0, VALUES_SHOWN)) if ((await shots.changed(m.first, m.far, SEEK_TOL)) > 0) return null;
  for (const part of ON_THE_WAY) if ((await shots.changed(moving[0]!.first, Math.round(part * (frames.length - 1)), SEEK_TOL)) > 0) return null;
  const { name, first, far } = moving[0]!;
  return `drawn: ${name} moves between ${round(frames[first]!.ms)} and ${round(frames[far]!.ms)} ms, but nothing on screen changes`;
}
