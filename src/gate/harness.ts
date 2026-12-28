import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, CDPSession, Page } from "playwright";
import type { InputSamples } from "../core/trace.ts";
import type { GapPlan } from "./gap-plan.ts";
import type { Box, ObjectRecord } from "./objects.ts";
import { lineAt, poses, restsOf, type Pose } from "./poses.ts";
import { FRAME_MS } from "./numbers.ts";
import { REST_FRAMES, stillTol } from "./series.ts";

/**
 * The fixed-clock harness. It opens a page from file:// in headless Chromium and drives it
 * through the page hooks.
 *
 * Page hook contract:
 * - Under `?seek` the page starts no live loop.
 * - `window.__seek(ms)` re-runs the page from 0 to `ms`: whole 1/60 s steps, then one shorter
 *   step for the remainder, so a time between two frames (t + dt/2) is reachable. On the way it
 *   feeds the page `window.__input`, which the harness sets before the page loads.
 * - `window.__state()` returns `{ values, events, units? }` read from the page's own state object,
 *   never from computed styles: `values` holds the traced numbers, `events` the named times in ms,
 *   and the optional `units` names the unit of a value (`px`, `deg`, `ratio`, `opacity`, `scale`, `s`). The optional
 *   `objects` names the things on screen: `{ [name]: { box: [x, y, w, h], moves: [value names], halo? } }` (objects.ts).
 *   The box is the one of the frame `__seek` just drew. The optional `stepped` lists the values the page holds in
 *   drawings on purpose (a sprite, a ticking hand). The optional `unjudged` names what the gate
 *   cannot judge: a part that moves with no value behind it, or a value that only `?seek` moves.
 *
 * The harness reads computed styles in one place only: `changedElements()`, for coverage.
 */

type GateState = {
  values: Record<string, number>;
  /** The values the page has reported, in any read so far, as something else than a number (null, "12px"). `values` leaves them out. */
  notNumbers: string[];
  events: Record<string, number>;
  units: Record<string, string>;
  /**
   * The page's object record; `{}` when it reports none. An entry that is not `{ box, moves }` passes through as it
   * came, for `checkObjects` to name, and so does a `halo` that is not a number.
   */
  objects: Record<string, ObjectRecord>;
  /** The values the page itself says it holds in drawings on purpose, as it reports them (`declaredSteps` in kind-gate.ts reads the list). */
  stepped?: unknown;
  /** What the page itself says the gate cannot judge, as it names it (unseen.ts `unjudgedIn` reads the list). */
  unjudged?: unknown;
};
/**
 * `boxes` is present only when the page reports objects, and `scroll` (`window.scrollY`, CSS px) on exactly the frames
 * that carry `boxes`.
 */
export type Frame = { ms: number; values: Record<string, number>; boxes?: Record<string, Box>; scroll?: number };

export interface OpenOptions {
  /** Set as `window.__input` before the page loads: the recorded input samples. */
  input?: unknown[];
  /** Opens with `prefers-reduced-motion: reduce`. */
  reducedMotion?: boolean;
  /** Adds `?seek` to the URL (the default). False opens the page on its live rAF loop. */
  seek?: boolean;
  /** Device pixels per CSS px for screenshots (default 1). The frame sheet uses 2, so a crop stays sharp. */
  pixelRatio?: number;
  /** The viewport in CSS px (default: the browser's). Pages the gate opens from this one in its context share it. */
  viewport?: { width: number; height: number };
  /**
   * Live pages only: once a value of `moves` starts to move, and its plan's `frames` more have run, adds the plan's `ms` to every
   * rAF timestamp and to `performance.now()` from the next frame on. `least` is the least step of the value that counts. A
   * value gets one such gap in each stage of the run, by the plan for that stage: before the input, while it plays, and after it.
   */
  clockGap?: { moves: Record<string, { least: number; plans: GapPlan[] }> };
  /** How long the page may take to answer one call, in ms (default ANSWER_MS). Then it is closed, and that call and every later one throw. */
  answerMs?: number;
  /**
   * Values held in drawings on purpose (a bar's trace.json `stepped`, or the page's own `__state().stepped`). Under `?seek`, `state()`, `frames()` and
   * `framesAt()` report each as its pose line (poses.ts `lineAt`); `rawFrames()` reports what the page holds. The
   * harness reads the page's 1/60 s grid from 0 once and keeps it, reading up to 4 s past the last frame asked for.
   */
  stepped?: string[];
  /**
   * Live and scroll pages: the stepped values read raw inside the input window, from the input's first sample until
   * every stepped value's pose line rests after its last one. The input drives them there, and the input rules judge
   * what the hand sees. The line rests where the drawings rest, so it meets them at both ends of the window.
   */
  steppedInputRaw?: boolean;
  /**
   * Values a bar reads off its drawing (trace.json `measured`): the box around a group, the centre of a cloud. The reads the
   * motion rules judge leave them out: `state()`, `frames()`, `framesAt()` and `rawFrames()` under `?seek`, and `liveFrames()`.
   * `everyFrame()`, and a live page's `state()` and `liveLog()`, keep them: they say when the page moves and rests.
   */
  measured?: string[];
  /**
   * Compares every element's look with its load-time look after each seek, for `changedElements()`. It reads the computed
   * style of the whole page each time, so only a caller that asks for coverage turns it on.
   */
  coverage?: boolean;
}

export interface GatePage {
  readonly file: string;
  /** What another page of the same file is opened with to show the same thing. `coverage` is this page's own, so it is left out. */
  readonly options: Readonly<Omit<OpenOptions, "coverage">>;
  /** The Playwright page, for the kind rules that drive a pointer, a scroll or the page visibility. */
  readonly page: Page;
  /** Which of the two clock hooks the page defines. */
  hooks(): Promise<{ seek: boolean; state: boolean }>;
  seek(ms: number): Promise<void>;
  state(): Promise<GateState>;
  /** Seeks every `stepMs` from `fromMs` to `toMs`, both ends included, and reads the values at each. */
  frames(fromMs: number, toMs: number, stepMs?: number): Promise<Frame[]>;
  /** Seeks each time in `times` (ms), in order, and reads the values at each. */
  framesAt(times: number[]): Promise<Frame[]>;
  /** As `frames`, with every value as the page holds it: a stepped value as its drawings, not its pose line. */
  rawFrames(fromMs: number, toMs: number, stepMs?: number): Promise<Frame[]>;
  /** As `frames`, with the measured values too (OpenOptions.measured): for when the page moves, starts and rests. */
  everyFrame(fromMs: number, toMs: number, stepMs?: number): Promise<Frame[]>;
  /** The viewport in CSS px: what a box is wholly outside of when it is off screen (objects.ts `goneIn`). */
  viewport(): Promise<{ width: number; height: number }>;
  /** A CSS selector for each element whose transform, opacity or filter differs from its load-time look at any seek so far. Throws unless the page was opened with `coverage`. */
  changedElements(): Promise<string[]>;
  /** Console messages as `<type>: <text>`, and uncaught errors as `pageerror: <message>`. */
  console(): string[];
  /** Live pages: rAF callbacks the page ran from `ms` to `ms + windowMs` after the page's time origin, on the real clock. */
  rafCountAfter(ms: number, windowMs: number): Promise<number>;
  /**
   * Live pages with a `clockGap`: waits until every value of the gap's `moves` got its gap, those in `afterInput` one
   * after the input too, and 10 frames ran after the last. Or until the loop went quiet for 300 ms once `untilMs` more have passed (when
   * the page's sequence ends: a loop that sleeps between two moves is not over), or 5 s passed after that. Returns the
   * values after each frame (`ms` is the rAF timestamp the page saw), the gaps that came, the values that moved, and those whose gap had not come when the loop stopped, with the stage it was for (the place of its plan in `plans`).
   */
  liveFrames(untilMs?: number, afterInput?: string[]): Promise<{ frames: Frame[]; gaps: ClockGap[]; moved: string[]; missed: { name: string; stage: number }[] }>;
  /**
   * Live pages: the values after each frame the page logged from index `from` on, and the index to read from next. A read
   * every few dozen ms can step over a value that moves for a frame or two; this one sees every frame.
   */
  liveLog(from: number): Promise<{ frames: Frame[]; next: number }>;
  close(): Promise<void>;
}

/** A gap that came in a live run's frame clock: the index of the first frame after it, its length, and the values whose moves it was for. */
export type ClockGap = { at: number; ms: number; of: string[] };

export { FRAME_MS };

export type { InputSamples };

/** Waits `ms` on the wall clock. */
export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * A live press lasts at least this many frames. A page that sleeps its loop wakes on the press, and its first frame has no
 * time step; a page that reads the pointer in its steps sees the press in the second. No finger lifts sooner.
 */
const PRESS_FRAMES = 2;

/** Tells a live page with a clock gap that its input starts or ends (OpenOptions.clockGap). A pointer's replay frees the clock at the end, which does the same. */
export const newStage = (live: GatePage) => live.page.evaluate(() => (window as unknown as GateWindow).__gate.clock.stage());

/**
 * Replays recorded input on a live page with real Playwright input, about as fast as the wall clock.
 *
 * Pointer samples become mouse down, moves and up, and each reaches the page before the frame it belongs to, as it does on
 * the `?seek` page: while they play, the gate holds the page's rAF and its clock, hands over the samples due by frame k,
 * then runs frame k at k/60 s. So a late timer can neither merge two samples into one frame nor push one into the next.
 * After the last sample's frame and the release the rAF runs on by itself, on the same clock. Timers, CSS transitions and
 * observers keep real time throughout.
 *
 * Scroll samples become `scrollTo` steps at their wall-clock times, which fire real scroll events at exact positions (a
 * wheel would smooth-scroll past them).
 */
export async function replayInput(live: GatePage, input: InputSamples): Promise<void> {
  const start = performance.now();
  const at = async (ms: number) => {
    const wait = start + ms - performance.now();
    if (wait > 0) await sleep(wait);
  };
  if (input.kind === "scroll") {
    await at(input.samples[0]?.[0] ?? 0);
    await newStage(live);
    for (const [ms, y] of input.samples) {
      await at(ms);
      await live.page.evaluate((top) => window.scrollTo(0, top), y);
    }
    return newStage(live);
  }
  const { mouse } = live.page;
  const clock = (step: "hold" | "tick" | "free") => live.page.evaluate((s) => (window as unknown as GateWindow).__gate.clock[s](), step);
  const last = input.samples[input.samples.length - 1]?.[0] ?? 0;
  let down = false;
  let pressedAt = 0;
  let next = 0;
  await clock("hold");
  // One frame past the last sample shows its place, and the next the release, as a `?seek` page shows them.
  for (let k = 1; next < input.samples.length || down || k * FRAME_MS <= last + 2 * FRAME_MS + 1e-6; k++) {
    await at(k * FRAME_MS);
    for (; next < input.samples.length && input.samples[next]![0] <= k * FRAME_MS + 1e-6; next++) {
      if (next === 0) await newStage(live);
      const [, x, y, flag] = input.samples[next]!;
      const press = flag !== 0;
      if (down && !press && k < pressedAt + PRESS_FRAMES) break;
      await mouse.move(x, y);
      if (press !== down) await (press ? mouse.down() : mouse.up());
      if (press && !down) pressedAt = k;
      down = press;
    }
    if (down && (k - 1) * FRAME_MS >= last - 1e-6 && k >= pressedAt + PRESS_FRAMES) {
      await mouse.up();
      down = false;
    }
    await clock("tick");
  }
  await clock("free");
}

const PLAYWRIGHT_MISSING =
  "The gate needs Playwright's Chromium. Install it with: pnpm add -D playwright && pnpm exec playwright install chromium";

/** Playwright, or null when it cannot be imported. Never throws. */
export async function playwrightOrNull(): Promise<typeof import("playwright") | null> {
  try {
    return await import("playwright");
  } catch {
    return null;
  }
}

let browser: Promise<Browser> | undefined;

const served = new Map<string, string>();

/**
 * From now on, pages the gate opens get every URL that starts with `prefix` from the folder `dir`, not from the network.
 * The kit's own tests use it, so a page that loads a library from a CDN is judged the same with no network.
 */
export function serveFrom(prefix: string, dir: string): void {
  served.set(prefix, dir);
}

async function launch(): Promise<Browser> {
  const pw = await playwrightOrNull();
  if (!pw) throw new Error(PLAYWRIGHT_MISSING);
  return pw.chromium.launch({ headless: true });
}

/** The shared browser, started again when it did not start or has crashed. */
async function sharedBrowser(): Promise<Browser> {
  const mine = (browser ??= launch());
  let b: Browser | undefined;
  try {
    b = await mine;
    if (b.isConnected()) return b;
  } catch (e) {
    if (browser === mine) browser = undefined;
    throw e;
  }
  if (browser === mine) browser = undefined;
  return sharedBrowser();
}

/** A page that takes this long to answer one call never will: an endless loop in its `__seek` would hold the gate for ever. */
const ANSWER_MS = 300_000;

/** Gives each call the gate makes in `page` a time limit. After one that runs out, the page is closed and every call says why. */
function limitAnswers(page: Page, ms: number): void {
  let dead: Error | undefined;
  const limited = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    if (dead) throw dead;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => {
        dead = new Error(`the page did not answer in ${ms / 1000} s; an endless loop?`);
        no(dead);
        void page.context().close().catch(() => undefined);
      }, ms);
    });
    try {
      return await Promise.race([call(...args), late]);
    } catch (e) {
      // A call that waited beside the one that ran out fails as the page closes. It says why too.
      throw dead ?? e;
    } finally {
      clearTimeout(timer);
    }
  };
  const { mouse } = page;
  const context = page.context();
  const openSession = context.newCDPSession.bind(context);
  context.newCDPSession = async (of) => {
    const session = await openSession(of);
    session.send = limited(session.send.bind(session) as (...args: unknown[]) => Promise<unknown>) as CDPSession["send"];
    return session;
  };
  page.evaluate = limited(page.evaluate.bind(page) as (...args: unknown[]) => Promise<unknown>) as Page["evaluate"];
  for (const does of ["move", "down", "up", "wheel"] as const) mouse[does] = limited((mouse[does] as (...args: unknown[]) => Promise<void>).bind(mouse));
}

/** Closes the shared browser. The next `openPage` starts a new one. */
export async function closeBrowser(): Promise<void> {
  const b = browser;
  browser = undefined;
  if (b) await (await b).close();
}

/**
 * Installed before any page script. It wraps `requestAnimationFrame` to log each live frame (and
 * to inject the clock gap), and defines `window.__gate`, the in-page side of the harness. Kept as
 * plain JS source so that nothing a test runner adds to compiled functions reaches the page.
 */
const GATE_INIT = String.raw`(function (cfg) {
  if (cfg.input !== undefined) window.__input = cfg.input;
  const realNow = performance.now.bind(performance);
  const rAF = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  const clock = { offset: 0, lastTs: null, lastT: 0, lastReal: null, calls: [], log: [] };
  // The clock gap: the ones to come and the time of each on the page's clock without gaps, the ones that came and their length in all,
  // the stage of the run, the values that moved, in this stage and in any, and the values before the first frame.
  const gap = { due: [], done: [], total: 0, stage: 0, now: new Set(), moved: new Set(), before: null };
  // While the gate holds the clock, no frame runs by itself and the page's time stands at the last frame the gate ran.
  const held = { on: false, ts: 0 };
  // The callbacks that wait for a frame, by the id the page got: "real" is the browser's own id, null while the clock is held.
  const waiting = new Map();
  let lastId = 0;
  performance.now = () => (held.on ? held.ts : realNow()) + clock.offset;
  const readValues = () => {
    if (typeof window.__state !== "function") return {};
    try {
      const s = window.__state();
      const out = {};
      if (s && typeof s.values === "object" && s.values !== null)
        for (const [k, v] of Object.entries(s.values)) if (typeof v === "number") out[k] = v;
      return out;
    } catch (e) {
      return {};
    }
  };
  const book = (id, w) => { w.real = rAF((ts) => run(id, ts)); };
  const run = (id, ts) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    frame(w.cb, ts);
  };
  window.requestAnimationFrame = (cb) => {
    const id = ++lastId;
    const w = { cb, real: null };
    waiting.set(id, w);
    if (!held.on) book(id, w);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (w.real !== null) cancel(w.real);
  };
  // A new stage of the run: each value's next move gets a gap of its own.
  clock.stage = () => { gap.before ??= readValues(); gap.stage++; gap.now.clear(); };
  clock.hold = () => {
    held.ts = realNow();
    held.on = true;
    for (const w of waiting.values()) { cancel(w.real); w.real = null; }
  };
  clock.tick = () => {
    held.ts += 1000 / 60;
    for (const id of [...waiting.keys()]) {
      // One callback that throws does not stop the others, as in a frame of the browser's own.
      try { run(id, held.ts); } catch (e) { reportError(e); }
    }
  };
  clock.free = () => {
    clock.stage();
    clock.offset += held.ts - realNow();
    held.on = false;
    for (const [id, w] of waiting) book(id, w);
  };
  const frame = (cb, ts) => {
    if (ts !== clock.lastTs) {
      clock.lastTs = ts;
      const now = ts + clock.offset - gap.total;
      const next = gap.due.find((g) => g.at <= now);
      if (next) {
        // Values whose gaps are as long share one. A gap of another length comes a frame later.
        clock.offset += next.ms;
        gap.total += next.ms;
        const here = gap.due.filter((g) => g.at <= now && g.ms === next.ms);
        gap.done.push({ at: clock.log.length, ms: next.ms, of: here.map((g) => g.name) });
        gap.due = gap.due.filter((g) => !here.includes(g));
      }
    }
    // A frame's own time can be a few ms old when it runs, so the first one after the clock is freed must not go back.
    const t = clock.lastT = Math.max(clock.lastT, ts + clock.offset);
    clock.calls.push(realNow());
    clock.lastReal = realNow();
    if (cfg.gap) gap.before ??= readValues();
    cb(t);
    const last = clock.log[clock.log.length - 1];
    if (last && last.ms === t) last.values = readValues();
    else clock.log.push({ ms: t, values: readValues() });
    if (cfg.gap) findMoves();
  };
  const findMoves = () => {
    const now = clock.log[clock.log.length - 1];
    const was = clock.log[clock.log.length - 2] ?? { values: gap.before };
    for (const [name, { least, plans }] of Object.entries(cfg.gap.moves)) {
      if (gap.now.has(name) || !(Math.abs(now.values[name] - was.values[name]) > least)) continue;
      gap.now.add(name);
      gap.moved.add(name);
      const stage = Math.min(gap.stage, plans.length - 1);
      const plan = plans[stage];
      // In the first frame from half a frame before its time on: frames come a little early or late.
      if (plan) gap.due.push({ name, stage, at: now.ms - gap.total + (plan.frames + 0.5) * (1000 / 60), ms: plan.ms });
    }
  };
  clock.gapped = () => ({ gaps: gap.done, moved: Array.from(gap.moved), missed: gap.due.map(({ name, stage }) => ({ name, stage })) });
  clock.settled = (afterInput, over) => {
    const all = Object.keys(cfg.gap.moves).every((n) => gap.moved.has(n)) && afterInput.every((n) => gap.now.has(n));
    const last = gap.done[gap.done.length - 1];
    // With no gap to come the frames count from the first, so that a page is never read before it ran one.
    const from = last ? last.at : Object.values(cfg.gap.moves).every((m) => m.plans.length === 0) ? 0 : Infinity;
    if (all && gap.due.length === 0 && clock.log.length >= from + 10) return true;
    return over && (clock.lastReal === null || realNow() - clock.lastReal > 300);
  };
  clock.rafCount = (at, windowMs) => new Promise((done) => {
    // The page's clock runs apart from the real one by the offset; the calls are logged in real time.
    const from = at - clock.offset;
    const end = from + windowMs;
    const wait = () => {
      if (realNow() >= end) done(clock.calls.filter((c) => c >= from && c < end).length);
      else setTimeout(wait, Math.max(1, end - realNow()));
    };
    wait();
  });

  const KEYS = ["transform", "opacity", "filter"];
  const PLAIN = "none|1|none";
  const look = (el) => { const cs = getComputedStyle(el); return KEYS.map((k) => cs.getPropertyValue(k)).join("|"); };
  let base = null;
  const changed = new Set();
  const baseline = () => { base = new Map(); for (const el of document.querySelectorAll("body *")) base.set(el, look(el)); };
  const note = () => {
    if (base === null) return;
    for (const el of document.querySelectorAll("body *")) if (look(el) !== (base.has(el) ? base.get(el) : PLAIN)) changed.add(el);
  };
  const selector = (el) => {
    const parts = [];
    let e = el;
    while (e && e !== document.body && !e.id) {
      const p = e.parentElement;
      const tag = e.tagName.toLowerCase();
      const same = p ? Array.from(p.children).filter((c) => c.tagName === e.tagName) : [e];
      parts.unshift(same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(e) + 1) + ")" : tag);
      e = p;
    }
    const root = e && e.id ? "#" + CSS.escape(e.id) : "body";
    return parts.length === 0 ? root : root + " > " + parts.join(" > ");
  };
  const isBox = (b) => Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number");
  const need = (name) => { if (typeof window[name] !== "function") throw new Error("the page has no window." + name); };
  const notNumbers = new Set();
  const state = () => {
    need("__state");
    const s = window.__state();
    const pick = (o, other) => {
      const out = {};
      for (const [k, v] of Object.entries(o && typeof o === "object" ? o : {})) {
        if (typeof v === "number") out[k] = v;
        // A key set to undefined is one the page leaves out, as a toast that has not come yet.
        else if (other && v !== undefined) other.add(k);
      }
      return out;
    };
    const units = {};
    if (s && typeof s.units === "object" && s.units !== null)
      for (const [k, u] of Object.entries(s.units)) if (typeof u === "string") units[k] = u;
    const objects = {};
    if (s && typeof s.objects === "object" && s.objects !== null && !Array.isArray(s.objects)) {
      const shaped = Object.values(s.objects).every((o) => o && typeof o === "object" && isBox(o.box) && Array.isArray(o.moves) && o.moves.every((m) => typeof m === "string"));
      const copy = (o) => Object.assign({ box: Array.from(o.box), moves: Array.from(o.moves) }, o.halo !== undefined ? { halo: o.halo } : {});
      for (const [k, o] of Object.entries(s.objects)) objects[k] = shaped ? copy(o) : o;
    }
    return { values: pick(s && s.values, notNumbers), events: pick(s && s.events), notNumbers: Array.from(notNumbers), units, objects, ...(s && s.stepped !== undefined ? { stepped: s.stepped } : {}), ...(s && s.unjudged !== undefined ? { unjudged: s.unjudged } : {}) };
  };
  const read = (ms) => {
    const s = state();
    const f = { ms, values: s.values };
    const names = Object.keys(s.objects);
    if (names.length > 0) {
      f.boxes = {};
      for (const k of names) {
        const o = s.objects[k];
        if (o && isBox(o.box)) f.boxes[k] = Array.from(o.box);
      }
      f.scroll = window.scrollY;
    }
    return f;
  };
  const seek = (ms) => { need("__seek"); window.__seek(ms); note(); };
  const frames = (from, to, step) => {
    need("__seek");
    need("__state");
    const out = [];
    for (let i = 0; from + i * step <= to + 1e-9; i++) {
      const ms = from + i * step;
      seek(ms);
      out.push(read(ms));
    }
    return out;
  };
  const framesAt = (times) => {
    need("__seek");
    need("__state");
    return times.map((ms) => { seek(ms); return read(ms); });
  };
  // Frames cross to the gate as one JSON string: Playwright would wrap and check each number of the thousands by itself.
  // JSON has no NaN or Infinity, and the rules judge both, so each crosses as its name (unwire reads it back).
  const wire = (fs) => JSON.stringify(fs, (k, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v));
  window.__gate = {
    clock, baseline, seek, state,
    frames: (from, to, step) => wire(frames(from, to, step)),
    framesAt: (times) => wire(framesAt(times)),
    hooks: () => ({ seek: typeof window.__seek === "function", state: typeof window.__state === "function" }),
    changed: () => Array.from(changed).filter((el) => el.isConnected).map(selector),
  };
})`;

interface GateWindow {
  __gate: {
    clock: {
      log: Frame[];
      lastReal: number | null;
      settled(afterInput: string[], over: boolean): boolean;
      gapped(): { gaps: ClockGap[]; moved: string[]; missed: { name: string; stage: number }[] };
      stage(): void;
      hold(): void;
      tick(): void;
      free(): void;
      rafCount(from: number, windowMs: number): Promise<number>;
    };
    baseline(): void;
    seek(ms: number): void;
    state(): GateState;
    /** The frames as JSON (unwire). */
    frames(from: number, to: number, step: number): string;
    framesAt(times: number[]): string;
    hooks(): { seek: boolean; state: boolean };
    changed(): string[];
  };
}

type RawReads = Pick<GatePage, "seek" | "state" | "frames" | "framesAt">;

/** A frame's numbers as the page sent them: NaN and Infinity come by name. */
type Sent = Record<string, number | "NaN" | "Infinity" | "-Infinity">;

/** The frames in the JSON a page sent. */
function unwire(json: string): Frame[] {
  const frames = JSON.parse(json) as Frame[];
  for (const f of frames) {
    for (const [k, v] of Object.entries(f.values as Sent)) if (typeof v === "string") f.values[k] = Number(v);
    for (const box of Object.values(f.boxes ?? {})) box.forEach((n: unknown, i) => typeof n === "string" && (box[i] = Number(n)));
  }
  return frames;
}

/** A copy of `f` that shares nothing with it. */
const copyFrame = (f: Frame): Frame => ({
  ms: f.ms,
  values: { ...f.values },
  ...(f.boxes ? { boxes: Object.fromEntries(Object.entries(f.boxes).map(([n, b]) => [n, [...b] as Box])) } : {}),
  ...(f.scroll === undefined ? {} : { scroll: f.scroll }),
});

/** The times `from`, `from + step`, ... through `to`, as the page's `frames` steps them. */
function gridTimes(from: number, to: number, step: number): number[] {
  const times: number[] = [];
  for (let i = 0; from + i * step <= to + 1e-9; i++) times.push(from + i * step);
  return times;
}

/**
 * The reads of a `?seek` page, each time read once. The page is a pure function of time and its fixed input, so its
 * frame at a time is the same whenever it is read, and a gate that reads the same stretch again (each rule reads the
 * whole span, and a rule re-reads a stretch to look closer) need not render it again: a frame costs the page its whole
 * render, and the repeats were most of the time a heavy page took. A frame comes back as a copy, so a caller may change
 * it. A read still leaves the page where it would have left it, at the last time asked for. A live page is not a
 * function of time, and is not wrapped.
 */
function onceEach(reads: RawReads): RawReads {
  const seen = new Map<number, Frame>();
  /** The time the page stands at: the last it was seeked to, or null before any seek. */
  let at: number | null = null;
  const framesAt = async (times: number[]): Promise<Frame[]> => {
    const missing = [...new Set(times.filter((t) => !seen.has(t)))];
    if (missing.length > 0) {
      const read = await reads.framesAt(missing);
      missing.forEach((t, i) => seen.set(t, read[i]!));
      at = missing[missing.length - 1]!;
    }
    const last = times[times.length - 1];
    if (last !== undefined && at !== last) {
      await reads.seek(last);
      at = last;
    }
    return times.map((t) => copyFrame(seen.get(t)!));
  };
  return {
    seek: async (ms) => {
      await reads.seek(ms);
      at = ms;
    },
    state: reads.state,
    frames: (fromMs, toMs, stepMs = FRAME_MS) => framesAt(gridTimes(fromMs, toMs, stepMs)),
    framesAt,
  };
}

/** After the last frame asked for, the harness reads ahead until each stepped value has started this many more drawings... */
const LOOKAHEAD_DRAWINGS = 4;
/** ...or this many frames (4 s), in steps of LOOKAHEAD_STEP frames. */
const LOOKAHEAD_FRAMES = 240;
const LOOKAHEAD_STEP = 30;

/**
 * The reads of a `?seek` page with stepped values. The page is a pure function of time and its fixed input, so its
 * raw values on the 1/60 s grid are read once, from frame 0, and kept. A stepped value then reads as its pose line
 * (poses.ts), except inside the input window when `input` is given (OpenOptions.steppedInputRaw); every other value
 * reads as the page reports it. The pose line at a frame depends on the drawings around it, so the harness reads
 * ahead (LOOKAHEAD_DRAWINGS) past the last frame asked for.
 */
function steppedReads(raw: RawReads, names: string[], input: number[][] | null): RawReads & Pick<GatePage, "rawFrames"> {
  const grid: Record<string, number>[] = [];
  const boxGrid: (Record<string, Box> | undefined)[] = [];
  const scrollGrid: (number | undefined)[] = [];
  const memo = new Map<string, { ps: Pose[]; rests: boolean[] }>();
  let now = 0;
  let rawWindow: [number, number] | null | undefined = input ? undefined : null;
  const posesOf = (name: string) => {
    let m = memo.get(name);
    if (!m) {
      const v = grid.map((g) => g[name] ?? Number.NaN);
      const ps = poses(v, stillTol(v));
      m = { ps, rests: restsOf(ps) };
      memo.set(name, m);
    }
    return m;
  };
  const fill = async (to: number) => {
    if (grid.length > to) return;
    const times = Array.from({ length: to + 1 - grid.length }, (_, k) => (grid.length + k) * FRAME_MS);
    for (const f of await raw.framesAt(times)) {
      grid.push(f.values);
      boxGrid.push(f.boxes);
      scrollGrid.push(f.scroll);
    }
    memo.clear();
  };
  /** The grid through frame `hi`, and far enough past it that each stepped value's poses around `hi` are whole. */
  const ensure = async (hi: number) => {
    await fill(hi);
    const short = () => names.some((n) => posesOf(n).ps.filter((p) => p.start > hi).length < LOOKAHEAD_DRAWINGS);
    while (grid.length - 1 < hi + LOOKAHEAD_FRAMES && short()) await fill(Math.min(hi + LOOKAHEAD_FRAMES, grid.length - 1 + LOOKAHEAD_STEP));
  };
  // A time is a frame of the grid only up to float noise: suddenJumps places a snap far finer than a frame, and reads just
  // beside one through framesAt, so a looser match would answer with the frame on the other side of it.
  const onGrid = (ms: number) => {
    const i = Math.round(ms / FRAME_MS);
    return Math.abs(i * FRAME_MS - ms) < 1e-10 ? i : null;
  };
  /** The input window: from the first sample until every stepped value's line holds still REST_FRAMES steps after the last. */
  const inputWindow = async (): Promise<[number, number] | null> => {
    if (rawWindow !== undefined) return rawWindow;
    const [start, end] = [input![0]![0]!, input![input!.length - 1]![0]!];
    const i0 = Math.ceil(end / FRAME_MS - 1e-6);
    await fill(i0 + LOOKAHEAD_FRAMES + REST_FRAMES);
    const still = (n: string, i: number) => {
      const { ps, rests } = posesOf(n);
      const at = (k: number) => lineAt(ps, rests, k) ?? grid[k]![n] ?? Number.NaN;
      const v = grid.map((g) => g[n] ?? Number.NaN);
      const eps = stillTol(v);
      for (let k = i; k < i + REST_FRAMES; k++) if (!(Math.abs(at(k + 1) - at(k)) <= eps)) return false;
      return true;
    };
    let i = i0;
    while (i < i0 + LOOKAHEAD_FRAMES && !names.every((n) => still(n, i))) i++;
    rawWindow = [start, i * FRAME_MS];
    return rawWindow;
  };
  const lined = (ms: number, values: Record<string, number>) => {
    if (rawWindow && ms >= rawWindow[0] - 1e-6 && ms <= rawWindow[1] + 1e-6) return values;
    const out = { ...values };
    for (const n of names) {
      if (!(n in out)) continue;
      const { ps, rests } = posesOf(n);
      const x = lineAt(ps, rests, ms / FRAME_MS);
      if (x !== null) out[n] = x;
    }
    return out;
  };
  /** The raw values at each time: from the grid where it can, by seeking elsewhere. The page is left at the last time. */
  const rawAt = async (times: number[], ahead: boolean): Promise<Frame[]> => {
    if (times.length === 0) return [];
    const hi = Math.ceil(Math.max(...times) / FRAME_MS - 1e-6);
    await (ahead ? ensure(hi) : fill(hi));
    const off = times.filter((t) => onGrid(t) === null);
    const sought = new Map((off.length > 0 ? await raw.framesAt(off) : []).map((f) => [f.ms, f]));
    now = times[times.length - 1]!;
    await raw.seek(now);
    return times.map((ms) => {
      const i = onGrid(ms);
      const [values, boxes, scroll] = i !== null ? [grid[i]!, boxGrid[i], scrollGrid[i]] : [sought.get(ms)!.values, sought.get(ms)!.boxes, sought.get(ms)!.scroll];
      return { ms, values: { ...values }, ...(boxes ? { boxes: { ...boxes }, scroll: scroll! } : {}) };
    });
  };
  const framesAt = async (times: number[]) => {
    const fs = await rawAt(times, true);
    if (input) await inputWindow();
    return fs.map((f) => ({ ...f, values: lined(f.ms, f.values) }));
  };
  return {
    seek: async (ms) => {
      now = ms;
      await raw.seek(ms);
    },
    state: async () => {
      const s = await raw.state();
      await ensure(Math.ceil(now / FRAME_MS - 1e-6));
      if (input) await inputWindow();
      return { ...s, values: lined(now, s.values) };
    },
    frames: (fromMs, toMs, stepMs = FRAME_MS) => framesAt(gridTimes(fromMs, toMs, stepMs)),
    framesAt,
    rawFrames: (fromMs, toMs, stepMs = FRAME_MS) => rawAt(gridTimes(fromMs, toMs, stepMs), false),
  };
}

/** What takes the measured values out of a read: out of each frame, and out of the values and the objects' `moves` of a state. */
function without(names: string[]) {
  const gone = new Set(names);
  const frame = (f: Frame): Frame => (gone.size === 0 ? f : { ...f, values: Object.fromEntries(Object.entries(f.values).filter(([n]) => !gone.has(n))) });
  const object = (o: unknown) => (typeof o === "object" && o !== null && Array.isArray((o as { moves?: unknown }).moves) ? { ...o, moves: (o as { moves: unknown[] }).moves.filter((m) => !gone.has(m as string)) } : o);
  const state = (s: GateState): GateState =>
    gone.size === 0 ? s : { ...s, values: frame({ ms: 0, values: s.values }).values, objects: Object.fromEntries(Object.entries(s.objects ?? {}).map(([n, o]) => [n, object(o)])) as GateState["objects"] };
  const reads = (r: RawReads): RawReads => ({
    seek: r.seek,
    state: async () => state(await r.state()),
    frames: async (fromMs, toMs, stepMs) => (await r.frames(fromMs, toMs, stepMs)).map(frame),
    framesAt: async (times) => (await r.framesAt(times)).map(frame),
  });
  return { frame, reads };
}

/** Opens `file` (a path) from file:// in a fresh browser context, with the gate hooks installed. */
export async function openPage(file: string, { coverage = false, ...options }: OpenOptions = {}): Promise<GatePage> {
  const b = await sharedBrowser();
  const context = await b.newContext({ reducedMotion: options.reducedMotion ? "reduce" : "no-preference", deviceScaleFactor: options.pixelRatio ?? 1, ...(options.viewport ? { viewport: options.viewport } : {}) });
  const cfg = { input: options.input, gap: options.clockGap ?? null };
  await context.addInitScript({ content: `${GATE_INIT}(${JSON.stringify(cfg)});` });
  for (const [prefix, dir] of served)
    await context.route(
      (url) => url.href.startsWith(prefix),
      // A module script asks across origins, so the answer allows it, as a CDN's does.
      (route) => route.fulfill({ path: path.join(dir, new URL(route.request().url()).pathname.slice(new URL(prefix).pathname.length)), headers: { "access-control-allow-origin": "*" } }),
    );
  const page = await context.newPage();
  limitAnswers(page, options.answerMs ?? ANSWER_MS);
  const messages: string[] = [];
  page.on("console", (m) => void messages.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => void messages.push(`pageerror: ${e.message}`));
  const url = pathToFileURL(path.resolve(file));
  if (options.seek !== false) url.search = "seek";
  try {
    await page.goto(url.href, { waitUntil: "load" });
    if (coverage) await page.evaluate(() => (window as unknown as GateWindow).__gate.baseline());
  } catch (e) {
    await context.close();
    throw e;
  }
  // Each callback below runs in the page, so it reaches the gate through `window`, not a closure.
  const pageReads: RawReads = {
    seek: (ms) => page.evaluate((t) => (window as unknown as GateWindow).__gate.seek(t), ms),
    state: () => page.evaluate(() => (window as unknown as GateWindow).__gate.state()),
    frames: async (fromMs, toMs, stepMs = FRAME_MS) => unwire(await page.evaluate(([a, z, s]) => (window as unknown as GateWindow).__gate.frames(a, z, s), [fromMs, toMs, stepMs] as const)),
    framesAt: async (times) => unwire(await page.evaluate((ts) => (window as unknown as GateWindow).__gate.framesAt(ts), times)),
  };
  const every = options.seek === false ? pageReads : onceEach(pageReads);
  const gone = (options.measured ?? []).length > 0;
  const judged = without(options.measured ?? []);
  const raw = options.seek === false ? every : judged.reads(every);
  const inputRaw = options.steppedInputRaw && Array.isArray(options.input) && options.input.length > 0 ? (options.input as number[][]) : null;
  const stepped = options.seek !== false && (options.stepped ?? []).length > 0 ? steppedReads(raw, options.stepped!, inputRaw) : null;
  return {
    file,
    options: { ...options },
    page,
    hooks: () => page.evaluate(() => (window as unknown as GateWindow).__gate.hooks()),
    ...(stepped ?? { ...raw, rawFrames: raw.frames }),
    everyFrame: stepped && gone ? steppedReads(every, options.stepped!, inputRaw).frames : (stepped ?? every).frames,
    viewport: () => page.evaluate(() => ({ width: innerWidth, height: innerHeight })),
    async changedElements() {
      if (!coverage) throw new Error("changedElements needs a page opened with coverage: true");
      return page.evaluate(() => (window as unknown as GateWindow).__gate.changed());
    },
    console: () => [...messages],
    rafCountAfter: (ms, windowMs) => page.evaluate(([a, w]) => (window as unknown as GateWindow).__gate.clock.rafCount(a, w), [ms, windowMs] as const),
    async liveFrames(untilMs = 0, afterInput = []) {
      const overAt = Date.now() + Math.max(0, untilMs);
      // A loop that never settles is read as it stands at the end. Any other error is real. The wait
      // polls on a timer: its default rAF polling would run through the wrapped rAF and count as frames.
      await page
        .waitForFunction(([names, over]) => (window as unknown as GateWindow).__gate.clock.settled(names, Date.now() >= over), [afterInput, overAt] as const, { timeout: Math.max(0, untilMs) + 5000, polling: 50 })
        .catch((e: unknown) => {
          if (!(e instanceof Error && e.name === "TimeoutError")) throw e;
        });
      const read = await page.evaluate(() => {
        const c = (window as unknown as GateWindow).__gate.clock;
        return { frames: c.log, ...c.gapped() };
      });
      return { ...read, frames: read.frames.map(judged.frame) };
    },
    liveLog: (from) =>
      page.evaluate((i) => {
        const log = (window as unknown as GateWindow).__gate.clock.log;
        return { frames: log.slice(i), next: log.length };
      }, from),
    close: () => context.close(),
  };
}
