import { mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * A choreo or sim page that starts by itself and answers no tap: two boxes slide in from load, 0.2 s apart, and a third one
 * moves `lateAtS` after the load for `lateS` (1 s), while the page's clock sleeps in between. It slides in, holds and slides out
 * again, as a toast does, or, with `stays`, it slides in as the first two do and rests there. `breathS`, when set, is the period of a glow that breathes from
 * load for ever, a loop: the page never stands still, so only its boxes say where the sequence ends. `jumpAtS`, when set, is
 * the planted fault: the first box, long at rest, stands 80 px further for half a second, there and back in one frame each.
 */
export type LoadStarted = { kind?: "choreo" | "sim"; lateAtS: number; lateS?: number; stays?: boolean; breathS?: number; jumpAtS?: number };

export function loadPage(dir: string, { kind = "choreo", lateAtS, lateS = 1, stays = false, breathS = 0, jumpAtS = 0 }: LoadStarted): string {
  const file = path.join(mkdtempSync(path.join(dir, `${kind}-from-load-`)), "index.html");
  writeFileSync(
    file,
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="motion-kit-kind" content="${kind}"><title>${kind}: boxes that move from load</title>
<style>html { background: #fff } body { margin: 0 } .b { position: fixed; left: 100px; width: 40px; height: 40px; background: #333 } #glow { position: fixed; left: 700px; top: 200px; width: 80px; height: 80px; background: #06c }</style></head>
<body>
<div class="b" style="top: 100px"></div><div class="b" style="top: 160px"></div><div class="b" style="top: 220px"></div><div id="glow"></div>
<script>
const MOTION = { slideS: 0.5, staggerS: 0.2, px: 160, lateAtS: ${lateAtS}, lateS: ${lateS}, stays: ${stays}, breathS: ${breathS}, glow: 0.3, jumpAtS: ${jumpAtS}, jumpS: 0.5, jumpPx: 80, maxStepS: 0.05 };
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const seekMode = new URLSearchParams(location.search).has("seek");
const boxes = document.querySelectorAll(".b");
const part = (t, at, length) => (reduced ? 1 : Math.min(1, Math.max(0, (t - at) / length)));
// A box slows to its rest from its first frame on, as a body under steady friction does.
const slide = (p) => MOTION.px * (1 - (1 - p) ** 2);
const visit = (p) => slide(Math.min(1, p / 0.35)) - slide(Math.max(0, (p - 0.65) / 0.35));
function valuesAt(t) {
  const late = part(t, MOTION.lateAtS, MOTION.lateS);
  const v = { x0: slide(part(t, 0, MOTION.slideS)), x1: slide(part(t, MOTION.staggerS, MOTION.slideS)), x2: (MOTION.stays ? slide : visit)(late) };
  if (MOTION.jumpAtS > 0 && !reduced && t >= MOTION.jumpAtS && t < MOTION.jumpAtS + MOTION.jumpS) v.x0 += MOTION.jumpPx;
  if (MOTION.breathS > 0) v.glow = 1 - (reduced ? 0 : (MOTION.glow * (1 - Math.cos((2 * Math.PI * t) / MOTION.breathS))) / 2);
  return v;
}
let now = 0;
function draw(t) {
  now = t;
  const v = valuesAt(t);
  for (let i = 0; i < 3; i++) boxes[i].style.transform = "translateX(" + v["x" + i] + "px)";
  if (MOTION.breathS > 0) document.getElementById("glow").style.opacity = String(v.glow);
}
window.__seek = (ms) => draw(ms / 1000);
window.__state = () => ({ values: valuesAt(now), events: {}, units: { x0: "px", x1: "px", x2: "px", ...(MOTION.breathS > 0 ? { glow: "opacity" } : {}) } });
draw(0);
if (!seekMode && !reduced) {
  // The clock runs through each of these spans, and for ever beside the glow. Between two of them it sleeps on a timer.
  const spans = [[0, MOTION.staggerS + MOTION.slideS], [MOTION.lateAtS, MOTION.lateAtS + MOTION.lateS]];
  if (MOTION.jumpAtS > 0) spans.push([MOTION.jumpAtS, MOTION.jumpAtS + MOTION.jumpS]);
  let raf = 0, timer = 0, last = null;
  const run = () => {
    if (MOTION.breathS > 0 || spans.some(([from, to]) => now >= from && now < to)) return void (raf = requestAnimationFrame(frame));
    last = null;
    const next = Math.min(...spans.map(([from]) => from).filter((from) => from > now));
    if (next < Infinity) timer = setTimeout(() => { draw(next); run(); }, (next - now) * 1000); // motion-kit:clock
  };
  const frame = (ts) => {
    draw(now + (last === null ? 0 : Math.min((ts - last) / 1000, MOTION.maxStepS)));
    last = ts;
    run();
  };
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    last = null;
    if (!document.hidden) run();
  });
  run();
}
</script>
</body></html>
`,
  );
  return file;
}

/** Third boxes that still move 15 s after the load, where the gate stops looking for the sequence's end: sliding in, sliding out again, and in the first third of a slow slide. */
export const PAST_READ: Pick<LoadStarted, "lateAtS" | "lateS">[] = [
  { lateAtS: 14.8, lateS: 1 },
  { lateAtS: 14.3, lateS: 1 },
  { lateAtS: 14, lateS: 3 },
];
/** Third boxes that land before that, the last one 100 ms before the end of the read. */
export const IN_READ: Pick<LoadStarted, "lateAtS" | "lateS">[] = [
  { lateAtS: 1.2, lateS: 1 },
  { lateAtS: 5.5, lateS: 1 },
  { lateAtS: 12, lateS: 1 },
  { lateAtS: 13.9, lateS: 1 },
];
