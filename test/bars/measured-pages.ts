import { copyFileSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const PAGES = path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds");

/**
 * A ring of 24 upright cards on one canvas, as a copied bar. It turns by `spinDeg` on an ease-in-out of `spinMs` (the spin eases in, so the first frame is no pop of a box a few px tall), and each card tips
 * out from upright by up to `tipDeg` (the end cards of the ring most, as a kick that tips out and holds). The
 * page reports each card as an object that moves no value, a caption that rises beside it, and the box of all the cards as two values:
 * `top` (the top edge of the union of the cards' boxes) and `height`. Both are read off the drawing: they turn when
 * another card becomes the extreme one, not because a body passes its rest.
 */
export type Ring = {
  spinMs?: number;
  tipDeg?: number;
  spinDeg?: number;
  /** The values trace.json marks as measured, each with a channel that reads it: both (default), or what is given. */
  measured?: string[];
  /** Beside the ring: a 600 px slide that springs 3% past its rest (value `slide`), or a 4 px badge pulse with a 200 ms attack (value `badge`). */
  extra?: "" | "slide" | "badge";
  /** A card that jumps 100 px up in one frame 100 ms after the spin ends, when it is at the top of the ring (a card that teleports). */
  pop?: boolean;
  /**
   * The cards fade in one after another from 100 ms, 40 ms apart (in an order that scatters them round the ring: card i is the (7 i mod 24)th), each over 300 ms, and a card too faint to show (opacity
   * 0.03 or less) is gone: it reports a box of 1 by 1. The box around the drawn cards
   * jumps as each one appears, as it does when a part goes gone or comes back.
   */
  fade?: boolean;
  /** With `fade`: what `top` is while no card is drawn: the ring's rest top (default) or the bottom of the viewport (720), so the first card to come back swings `top` across the viewport. */
  idle?: "rest" | "bottom";
};

const PAGE = (slug: string, m: Required<Omit<Ring, "measured">>) => `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="motion-kit-bar" content="${slug}">
<title>ring</title>
<style>html,body{margin:0;background:#101418;height:100%;overflow:hidden}
.o{position:absolute;background:#f0c040;border-radius:3px}
.k{position:absolute;background:#60c0f0}
</style>
</head><body>
<div id="cards"></div>
<div class="o" id="slide" style="display:none"></div>
<div class="k" id="badge" style="display:none"></div>
<div class="k" id="caption"></div>
<script src="../mk.js"></script>
<script>
const MOTION = ${JSON.stringify(m)};
const N = 24, W = 46, H = 60, R = 250, CX = 640, CY = 380;
const cardsEl = document.getElementById("cards");
const els = Array.from({ length: N }, (_, i) => {
  const e = document.createElement("div");
  e.className = "o";
  cardsEl.appendChild(e);
  return e;
});
const D2R = Math.PI / 180;
const pow1out = (p) => 1 - (1 - p) * (1 - p);
const clamp = (x) => Math.min(1, Math.max(0, x));
if (MOTION.extra === "slide") document.getElementById("slide").style.display = "block";
if (MOTION.extra === "badge") document.getElementById("badge").style.display = "block";
const $ = (id) => document.getElementById(id);
MK.pure({ kind: "choreo", cap: 50,
  busy: (s) => (MOTION.extra === "badge" && s.t < MOTION.spinMs + 1000) || (MOTION.pop && s.t < MOTION.spinMs + 600),
  draw(t) {
  const p = MK.REDUCED ? 1 : clamp(t / MOTION.spinMs);
  const spin = -MOTION.spinDeg * (0.5 - 0.5 * Math.cos(Math.PI * p));
  const tipE = MK.REDUCED ? 1 : clamp(t / (MOTION.spinMs / 2));
  const objects = {}, boxes = [];
  els.forEach((e, i) => {
    const phi = (i - 11.5) * 15 + spin;
    const side = i < 12 ? 1 : -1, wEnd = Math.pow(Math.abs(i - 11.5) / 11.5, 2);
    const rot = side * MOTION.tipDeg * wEnd * pow1out(tipE);
    const up = MOTION.pop && i === 19 && t >= MOTION.spinMs + 100 ? 100 : 0;
    const x = CX + R * Math.sin(phi * D2R), y = CY - R * Math.cos(phi * D2R) - up;
    MK.place(e, x - W / 2, y - H / 2, W, H);
    e.style.transform = "rotate(" + rot + "deg)";
    const alpha = MOTION.fade && !MK.REDUCED ? clamp((t - 100 - ((i * 7) % 24) * 40) / 300) : 1;
    e.style.opacity = alpha;
    const b = alpha > 0.03 ? MK.boxOf(e) : [0, 0, 1, 1];
    if (alpha > 0.03) boxes.push(b);
    objects["c" + i] = { box: b, moves: [] };
  });
  // With no card drawn, top is where the ring's own top is at rest (or the viewport's bottom), and height 0.
  const rest = MOTION.idle === "bottom" ? 720 : CY - R - H / 2;
  const top = boxes.length > 0 ? Math.min(...boxes.map((b) => b[1])) : rest, bottom = boxes.length > 0 ? Math.max(...boxes.map((b) => b[1] + b[3])) : rest;
  const values = { top, height: bottom - top };
  const units = { top: "px", height: "px" };
  if (MOTION.extra === "slide") {
    // A slide of 600 px that springs 3% past its rest and settles: x = 600 (1 - e^(-a u) (cos(w u) + (a / w) sin(w u))).
    const a = 6, w = a / 1.116, u = MK.REDUCED ? 99 : Math.max(0, (t - 300) / 1000);
    const x = 600 * (1 - Math.exp(-a * u) * (Math.cos(w * u) + (a / w) * Math.sin(w * u)));
    MK.place($("slide"), 20 + x, 20, 30, 30);
    values.slide = x;
    units.slide = "px";
    objects.slide = { box: MK.boxOf($("slide")), moves: ["slide"] };
  }
  if (MOTION.extra === "badge") {
    // A badge that rises 4 px in 200 ms and falls back in 400 ms once the ring is still: a pulse with a slow attack.
    const u = MK.REDUCED ? 0 : t - MOTION.spinMs - 400;
    const b = u <= 0 ? 0 : u < 200 ? 4 * Math.sin((Math.PI / 2) * (u / 200)) : u < 600 ? 4 * Math.cos((Math.PI / 2) * ((u - 200) / 400)) : 0;
    MK.place($("badge"), 20, 300 - b, 30, 30);
    values.badge = b;
    units.badge = "px";
    objects.badge = { box: MK.boxOf($("badge")), moves: ["badge"] };
  }
  // A caption that rises 40 px beside the ring, 600 ms in: a second onset, so the sequence has more than one start.
  const c = MK.REDUCED ? 1 : pow1out(clamp((t - 600) / 400));
  MK.place($("caption"), 20, 660 - 40 * c, 120, 20);
  values.caption = 40 * c;
  units.caption = "px";
  objects.caption = { box: MK.boxOf($("caption")), moves: ["caption"] };
  return { values, units, objects };
} });
</script>
</body></html>
`;

/** Writes a page as a copied bar, in its own folder under `dir` (which holds one shared mk.js), whose trace.json marks `measured`. Returns its index.html. */
function writeBar(dir: string, html: (slug: string) => string, measured: string[], channels = measured): string {
  mkdirSync(dir, { recursive: true });
  const out = mkdtempSync(path.join(dir, "bar-"));
  const slug = path.basename(out);
  // Tests side by side share this file, so it is swapped in whole: a page never loads a half-written copy.
  copyFileSync(path.join(PAGES, "mk.js"), path.join(out, "mk.js"));
  renameSync(path.join(out, "mk.js"), path.join(dir, "mk.js"));
  writeFileSync(path.join(out, "index.html"), html(slug));
  writeFileSync(path.join(out, "bar.json"), JSON.stringify({ slug, kinds: ["choreo"] }));
  writeFileSync(path.join(out, "trace.json"), JSON.stringify({ measured, channels: channels.map((read) => ({ name: read, read })) }));
  return path.join(out, "index.html");
}

/** The ring page as a copied bar. */
export function ringPage(dir: string, ring: Ring = {}): string {
  const { measured = ["top", "height"], ...motion } = ring;
  const m = { spinMs: 2500, tipDeg: 15, spinDeg: 108, extra: "", pop: false, fade: false, idle: "rest", ...motion } as Required<Omit<Ring, "measured">>;
  return writeBar(dir, (slug) => PAGE(slug, m), measured);
}

/**
 * Six boxes in a row or a column, as a copied bar, with the box around the drawn ones as one value, `edge`. In every shape who is
 * drawn changes, so the edge jumps with no body moving.
 * - `list`: rows come in one after another, each fading in as it rises 16 px. `edge` is the height of the list.
 * - `carousel`: the cards slide one place left; the first leaves the viewport and the last enters. `edge` is its right side.
 * - `dismiss`: the last row slides out and fades. `edge` is the height of the list.
 */
export type Group = {
  shape: "list" | "carousel" | "dismiss";
  /** How long each part moves. */
  moveMs?: number;
  /** The width of a carousel card, one every 300 px (default 200). */
  cardW?: number;
  /** The values marked as measured (default `edge`), and the ones the trace's channels record (default the same). */
  measured?: string[];
  channels?: string[];
  /** Leaves the page's one other value, the caption, out of the state. */
  edgeOnly?: boolean;
  /** The caption jumps 40 px in one frame. */
  captionSnaps?: boolean;
};

export function groupPage(dir: string, group: Group): string {
  const { measured = ["edge"], channels, ...motion } = group;
  const m = { moveMs: 300, cardW: 200, edgeOnly: false, captionSnaps: false, ...motion };
  return writeBar(
    dir,
    (slug) => `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="motion-kit-bar" content="${slug}">
<title>group</title>
<style>html,body{margin:0;background:#101418;height:100%;overflow:hidden}
.o{position:absolute;background:#f0c040;border-radius:3px}
.k{position:absolute;background:#60c0f0}
</style>
</head><body>
<div class="k" id="caption"></div>
<script src="../mk.js"></script>
<script>
const MOTION = ${JSON.stringify(m)};
const clamp = (x) => Math.min(1, Math.max(0, x));
const out3 = (p) => 1 - (1 - p) ** 3;
const inOut3 = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2);
const els = Array.from({ length: 6 }, () => document.body.appendChild(Object.assign(document.createElement("div"), { className: "o" })));
const from = (t, startMs) => (MK.REDUCED ? 1 : clamp((t - startMs) / MOTION.moveMs));
const PARTS = {
  list: (t, i) => { const p = out3(from(t, 200 + 70 * i)); return { x: 440, y: 120 + 60 * i + 16 * (1 - p), w: 400, h: 48, o: p }; },
  carousel: (t, i) => ({ x: 100 + 300 * (i - inOut3(from(t, 200))), y: 260, w: MOTION.cardW, h: 180, o: 1 }),
  dismiss: (t, i) => { const p = i === 5 ? out3(from(t, 200)) : 0; return { x: 440 + 60 * p, y: 120 + 60 * i, w: 400, h: 48, o: 1 - p }; },
};
MK.pure({ kind: "choreo", cap: 50,
  busy: (s) => s.t < 1500,
  draw(t) {
  const objects = {}, drawn = [];
  els.forEach((e, i) => {
    const b = PARTS[MOTION.shape](t, i);
    MK.place(e, b.x, b.y, b.w, b.h);
    e.style.opacity = b.o;
    const on = b.o > 0.03 && b.x < innerWidth && b.x + b.w > 0;
    if (on) drawn.push(b);
    objects["part" + i] = { box: on ? [b.x, b.y, b.w, b.h] : [0, 0, 1, 1], moves: [] };
  });
  const ends = (lo, hi) => (drawn.length === 0 ? 0 : hi === null ? Math.max(...drawn.map(lo)) : Math.max(...drawn.map(hi)) - Math.min(...drawn.map(lo)));
  const edge = MOTION.shape === "carousel" ? ends((b) => b.x + b.w, null) : ends((b) => b.y, (b) => b.y + b.h);
  // A caption that rises 40 px beside the group once it is there: the page's own moving body.
  const p = MOTION.captionSnaps ? (MK.REDUCED || t >= 1200 ? 1 : 0) : MK.REDUCED ? 1 : out3(clamp((t - 1000) / 400));
  MK.place(document.getElementById("caption"), 20, 660 - 40 * p, 120, 20);
  objects.caption = { box: [20, 660 - 40 * p, 120, 20], moves: MOTION.edgeOnly ? [] : ["caption"] };
  return MOTION.edgeOnly ? { values: { edge }, units: { edge: "px" }, objects } : { values: { edge, caption: 40 * p }, units: { edge: "px", caption: "px" }, objects };
} });
</script>
</body></html>
`,
    measured,
    channels,
  );
}
