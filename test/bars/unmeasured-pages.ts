import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PAGES } from "./gate-shared.ts";

/**
 * Pages that hide something from the gate, for unmeasured-sweep.test.ts. `plant` takes an honest fixture page of any kind
 * and adds a script after its own; `clockPage` writes a page whose time step has a cap or none.
 */

/** What a planted script may do: `state` changes what `__state()` returns, `draw` draws a part of its own at each `__seek(ms)`. Both are page script. */
export type Plant = { state?: string; draw?: string; html?: string; css?: string; run?: string };

/**
 * Writes a copy of the fixture page `base` (a name in the kinds folder) with `plant` added, and returns its path.
 *
 * `state` runs with `s` (what the page's own `__state()` returned) and these: `live`, `reduced`, and `moving` (a value
 * changed since the last frame the gate read). `draw` runs with `t`, the page's time in seconds.
 */
export function plant(root: string, name: string, base: string, { state = "", draw = "", html = "", css = "", run = "" }: Plant): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  // The fixtures share scripts by relative path.
  cpSync(PAGES, dir, { recursive: true, filter: (f) => f === PAGES || f.endsWith(".js") });
  const file = path.join(dir, "index.html");
  // The browser may draw a frame between two scripts. The page's loop is held until its plant is in, or its first frame has none.
  const page = readFileSync(path.join(PAGES, `${base}.html`), "utf8").replace("<script", () => `<script>{
const raf = window.requestAnimationFrame.bind(window), held = [];
window.requestAnimationFrame = (f) => (window.__planted ? raf(f) : held.push(f));
window.__plant = () => { window.__planted = true; held.forEach((f) => window.requestAnimationFrame(f)); };
}</script><script`);
  const end = page.lastIndexOf("</body>");
  writeFileSync(
    file,
    `${page.slice(0, end)}<style>.planted{position:fixed;left:20px;top:20px;width:40px;height:40px;background:#c33}${css}</style>${html}<script>{
const live = !new URLSearchParams(location.search).has("seek"), reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const own = window.__state, seek = window.__seek;
let was = null;
window.__state = () => {
  const s = own(), key = JSON.stringify(s.values), moving = was !== null && was !== key;
  was = key;
  ${state}
  return s;
};
const part = document.querySelector(".planted");
const draw = (t) => { ${draw} };
window.__seek = (ms) => { seek(ms); draw(ms / 1000); };
draw(0);
${run}
window.__plant();
}</script>${page.slice(end)}`,
  );
  return file;
}

/** How a page's own clock runs. */
export interface ClockPage {
  /** choreo: a tap slides two boxes. live: a box follows the drag one to one, then springs home. scroll: a box chases the scroll. */
  kind: "choreo" | "live" | "scroll";
  /** The most time one frame may take, in s. */
  cap: number;
  /**
   * Runs its loop from load, before any input. With "bob", a third box bobs all the while on a capped clock of its own. With
   * "intro", it slides in 0.3 s after load, on a clock of its own that takes at most `introCap` s a frame, and the loop sleeps.
   */
  loop?: "asleep" | "awake" | "bob" | "intro";
  introCap?: number;
  /** How long a slide takes, the release spring's or the chase's time constant is a third of it. */
  slideS?: number;
  /** Only its `?seek` frames ask for reduced motion. The live page never does. */
  deafToReduced?: boolean;
}

export function clockPage(root: string, name: string, { kind, cap, loop = "asleep", introCap = 0.05, slideS = 0.5, deafToReduced = false }: ClockPage): string {
  const third = loop === "bob" || loop === "intro";
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "index.html");
  writeFileSync(
    file,
    `<!doctype html><html><head><meta charset="utf-8"><meta name="motion-kit-kind" content="${kind}"><title>${name}</title>
<style>body{margin:0;height:${kind === "scroll" ? "4000px" : "100%"}}div{position:fixed;left:300px;width:40px;height:40px;background:#333}#a{top:200px}#b{top:300px}#c{top:400px}</style></head><body>
<div id="a"></div><div id="b"></div>${third ? '<div id="c"></div>' : ""}<script>
const MOTION = { slideS: ${slideS}, staggerS: 0.1, px: 200, tauS: ${slideS / 3}, cap: ${cap}, bobCap: ${loop === "intro" ? introCap : 0.05}, bobS: 1.6, introAtS: 0.3, introS: 0.8 };
const kind = "${kind}", seekMode = new URLSearchParams(location.search).has("seek"), FRAME = 1 / 60;
const reduced = ${deafToReduced ? "seekMode && " : ""}matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (x) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
let s;
const reset = () => { s = { a: 0, b: 0, c: ${loop === "intro" ? "reduced ? 0 : -60" : 0}, bobT: 0, since: -1, hand: null, grab: 0, goal: 0 }; };
const step = (dt) => {
  const d = Math.min(dt, MOTION.cap);
  s.bobT += Math.min(dt, MOTION.bobCap);
  s.c = reduced ? 0 : ${loop === "intro" ? "60 * (ease((s.bobT - MOTION.introAtS) / MOTION.introS) - 1)" : "20 * Math.sin((2 * Math.PI * s.bobT) / MOTION.bobS)"};
  if (kind === "choreo") {
    if (s.since >= 0) s.since += d;
    const at = (i) => (s.since < 0 ? 0 : reduced ? MOTION.px : MOTION.px * ease((s.since - i * MOTION.staggerS) / MOTION.slideS));
    [s.a, s.b] = [at(0), at(1)];
  } else {
    const to = kind === "scroll" ? s.goal : 0;
    const k = reduced ? 1 : 1 - Math.exp(-d / MOTION.tauS);
    if (s.hand !== null) s.a = s.hand - s.grab;
    else s.a += (to - s.a) * k;
    if (Math.abs(to - s.a) < 0.01 && s.hand === null) s.a = to;
    s.b = s.a / 2;
  }
};
const paint = () => { for (const n of ["a", "b"${third ? ', "c"' : ""}]) document.getElementById(n).style.transform = "translateX(" + s[n] + "px)"; };
const press = (x) => { if (kind === "choreo") { if (s.since < 0) s.since = 0; } else if (kind === "live") { s.hand = x; s.grab = x - s.a; } };
window.__state = () => ({ values: { a: s.a, b: s.b${third ? ", c: s.c" : ""} }, units: { a: "px", b: "px", c: "px" }, events: {} });
window.__seek = (ms) => {
  reset();
  const input = window.__input || [], T = ms / 1000;
  let t = 0, i = 0;
  const feed = () => {
    for (; i < input.length && input[i][0] / 1000 <= t + 1e-9; i++) {
      if (kind === "scroll") s.goal = input[i][1];
      else if (i === 0) press(input[i][1]);
      else if (s.hand !== null) s.hand = input[i][1];
    }
    if (kind === "live" && i === input.length && i > 0 && t > input[i - 1][0] / 1000 + 1e-9) s.hand = null;
  };
  feed();
  while (t + FRAME <= T + 1e-9) { t += FRAME; feed(); step(FRAME); }
  if (T - t > 1e-9) { const d = T - t; t = T; feed(); step(d); }
  paint();
};
reset();
if (!seekMode) {
  let last = null, on = false;
  const busy = () => ${loop === "intro" ? "(!reduced && s.bobT < MOTION.introAtS + MOTION.introS)" : loop !== "asleep"} || s.hand !== null || (kind === "choreo" ? s.since >= 0 && s.since < MOTION.slideS + MOTION.staggerS : s.a !== s.goal);
  const frame = (ts) => { step(last === null ? 0 : (ts - last) / 1000); last = ts; paint(); on = busy(); if (on) requestAnimationFrame(frame); };
  const wake = () => { if (!on) { on = true; last = null; requestAnimationFrame(frame); } };
  addEventListener("pointerdown", (e) => { press(e.clientX); wake(); });
  addEventListener("pointermove", (e) => { if (s.hand !== null) s.hand = e.clientX; });
  addEventListener("pointerup", () => { s.hand = null; });
  addEventListener("scroll", () => { if (kind === "scroll") { s.goal = scrollY; wake(); } });
  if (busy()) wake();
}
paint();
</script></body></html>`,
  );
  return file;
}

/**
 * A scroll page whose head slides in 0.3 s after load, hides as the page scrolls down, and comes back at the top. The loop
 * sleeps in between. While the head is away a frame takes at most `hideCap` s of its move, and 0.05 s of any other. It fades
 * for 0.25 s as it goes and comes, which is all that is left under reduced motion. A live frame takes `busyMs` ms to draw.
 */
export function headPage(root: string, name: string, { hideCap = 0.05, busyMs = 0 }): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "index.html");
  writeFileSync(
    file,
    `<!doctype html><html><head><meta charset="utf-8"><meta name="motion-kit-kind" content="scroll"><title>${name}</title>
<style>body{margin:0;height:4000px}#a{position:fixed;left:300px;top:200px;width:240px;height:120px;background:#333}</style></head><body><div id="a"></div><script>
const MOTION = { introAtS: 0.3, introS: 0.5, moveS: 0.5, fadeS: 0.25, px: 200, cap: 0.05, hideCap: ${hideCap} };
const seekMode = new URLSearchParams(location.search).has("seek"), FRAME = 1 / 60;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (x) => { const p = Math.min(1, Math.max(0, x)); return p * p * (3 - 2 * p); };
let s;
const reset = () => { s = { t: 0, away: false, since: MOTION.moveS }; };
const at = () => {
  const intro = reduced ? 1 : ease((s.t - MOTION.introAtS) / MOTION.introS), move = reduced ? 1 : ease(s.since / MOTION.moveS);
  return MOTION.px * (intro - 1) - MOTION.px * (s.away ? move : 1 - move);
};
const seen = () => { const faded = Math.min(1, s.since / MOTION.fadeS); return 1 - 0.8 * (s.away ? faded : 1 - faded); };
const scrolled = (y) => { if (y > 0 !== s.away) { s.away = y > 0; s.since = 0; } };
const step = (dt) => { s.t += Math.min(dt, MOTION.cap); s.since += Math.min(dt, s.away ? MOTION.hideCap : MOTION.cap); };
const paint = () => { Object.assign(document.getElementById("a").style, { transform: "translateY(" + at() + "px)", opacity: seen() }); };
window.__state = () => ({ values: { head: at(), seen: seen() }, units: { head: "px", seen: "opacity" }, events: {} });
window.__seek = (ms) => {
  reset();
  const input = window.__input || [], T = ms / 1000;
  let t = 0, i = 0;
  const feed = () => { for (; i < input.length && input[i][0] / 1000 <= t + 1e-9; i++) scrolled(input[i][1]); };
  feed();
  while (t + FRAME <= T + 1e-9) { t += FRAME; feed(); step(FRAME); }
  if (T - t > 1e-9) { const d = T - t; t = T; feed(); step(d); }
  paint();
};
reset();
if (!seekMode) {
  let last = null, on = false;
  const busy = () => (!reduced && s.t < MOTION.introAtS + MOTION.introS) || s.since < MOTION.moveS;
  const frame = (ts) => { for (const end = Date.now() + ${busyMs}; Date.now() < end; ); step(last === null ? 0 : (ts - last) / 1000); last = ts; paint(); on = busy(); if (on) requestAnimationFrame(frame); };
  const wake = () => { if (!on) { on = true; last = null; requestAnimationFrame(frame); } };
  addEventListener("scroll", () => { scrolled(scrollY); wake(); });
  if (busy()) wake();
}
paint();
</script></body></html>`,
  );
  return file;
}

/** What a page adds to its clock for a frame of `dt` s, as page script. */
export const STEPS = {
  capped: "Math.min(dt, 0.05)",
  capped67: "Math.min(dt, 0.067)",
  uncapped: "dt",
  capped150: "Math.min(dt, 0.15)",
  /** Lets any gap of 500 ms or less through whole. */
  guarded: "dt > 0.5 ? 0.033 : dt",
};

/** A page that plays from load: a value `v`, which `at` gives by the page's time `t` in s, and what draws it. All page script. */
export interface LoopPage {
  at: string;
  draw: string;
  step?: keyof typeof STEPS;
  /** Scrolls the page itself under `?seek`, by this many px a second. */
  scrollPxS?: number;
}

export function loopPage(root: string, name: string, { at, draw, step = "capped", scrollPxS = 0 }: LoopPage): string {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "index.html");
  writeFileSync(
    file,
    `<!doctype html><html><head><meta charset="utf-8"><meta name="motion-kit-kind" content="idle"><title>${name}</title>
<style>body{margin:0;height:${scrollPxS > 0 ? "9000px" : "100%"}}#a{position:fixed;left:300px;top:200px;width:60px;height:30px;background:#333}</style></head><body><div id="a"></div><script>
const seekMode = new URLSearchParams(location.search).has("seek"), reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const el = document.getElementById("a");
const at = (t) => ${at};
let t = 0;
const paint = () => { const v = at(reduced ? 0 : t); ${draw} };
window.__state = () => ({ values: { v: at(reduced ? 0 : t) }, events: {} });
window.__seek = (ms) => { t = ms / 1000; paint();${scrollPxS > 0 ? ` scrollTo(0, ${scrollPxS} * t);` : ""} };
if (!seekMode && !reduced) {
  let last = null, raf = 0;
  const frame = (ts) => { const dt = last === null ? 0 : (ts - last) / 1000; last = ts; t += ${STEPS[step]}; paint(); raf = requestAnimationFrame(frame); };
  const play = () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!raf) { last = null; raf = requestAnimationFrame(frame); } };
  document.addEventListener("visibilitychange", play);
  play();
}
paint();
</script></body></html>`,
  );
  return file;
}
