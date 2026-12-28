import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * A choreo page that answers a tap `delayS` after it and sleeps its clock until then: two boxes slide, `staggerS` apart,
 * on a capped live loop that a timer wakes. `fault`: "error" logs a console error when the live run ends, "seek-error"
 * logs one on the `?seek` page 1 s after it loads, "no-cap" lets a long frame through whole, "dead" never starts the live loop.
 */
export type Late = { delayS: number; slideS?: number; staggerS?: number; fault?: "" | "error" | "seek-error" | "no-cap" | "dead" };

export function latePage(root: string, { delayS, slideS = 0.5, staggerS = 0.15, fault = "" }: Late): string {
  const dir = path.join(root, `late-${delayS}-${slideS}-${fault || "honest"}`);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "index.html");
  writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><meta name="motion-kit-kind" content="choreo"><title>late</title>
<style>html,body{margin:0;height:100%;overflow:hidden}.o{position:absolute;left:300px;width:40px;height:40px;background:#333}</style></head><body>
<div class="o" id="a" style="top:240px"></div><div class="o" id="b" style="top:440px"></div><script>
const MOTION = { delayS: ${delayS}, slideS: ${slideS}, staggerS: ${staggerS}, px: 200, maxStep: 0.05 };
const FAULT = "${fault}";
const red = matchMedia("(prefers-reduced-motion: reduce)").matches, seek = new URLSearchParams(location.search).has("seek");
const at = (t, i) => (red ? (t >= 0 ? MOTION.px : 0) : MOTION.px * (1 - (1 - Math.min(1, Math.max(0, (t - MOTION.delayS - i * MOTION.staggerS) / MOTION.slideS))) ** 3));
let a = 0, b = 0;
const draw = (t) => { a = at(t, 0); b = at(t, 1); document.getElementById("a").style.transform = "translateX(" + a + "px)"; document.getElementById("b").style.transform = "translateX(" + b + "px)"; };
window.__state = () => ({ values: { a, b }, units: { a: "px", b: "px" }, events: {}, objects: { a: { box: [300 + a, 240, 40, 40], moves: ["a"] }, b: { box: [300 + b, 440, 40, 40], moves: ["b"] } } });
window.__seek = (ms) => { const s = (window.__input || [])[0]; draw(s && ms >= s[0] - 1e-6 ? (ms - s[0]) / 1000 : -1); };
if (seek && FAULT === "seek-error") setTimeout(() => console.error("the seek run ends badly"), 1000); // motion-kit:clock
if (!seek) addEventListener("pointerdown", () => {
  if (red) return draw(0);
  if (FAULT === "dead") return;
  setTimeout(() => {
    let t = MOTION.delayS, last = null;
    const frame = (ts) => {
      const dt = last === null ? 0 : (ts - last) / 1000;
      t += FAULT === "no-cap" ? dt : Math.min(dt, MOTION.maxStep);
      last = ts;
      draw(t);
      if (b < MOTION.px) requestAnimationFrame(frame);
      else if (FAULT === "error") console.error("the live run ends badly");
    };
    requestAnimationFrame(frame);
  }, MOTION.delayS * 1000); // motion-kit:clock
}, { once: true });
</script></body></html>`);
  return file;
}
