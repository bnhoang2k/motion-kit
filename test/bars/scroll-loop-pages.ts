import { mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * A scroll page with a loop from load: `own` adds a dot `g` that only loops, beside a strip `x` the scroll moves 1:1;
 * `shared` puts both motions on the strip. The loop is a breath of `amp` px each `periodS`, or a drift of `driftPxS`.
 * `latched` is the fault: the strip keeps the farthest place the scroll took it to, so scrolling back does not reverse it.
 */
export type ScrollLoop = { on: "own" | "shared"; periodS?: number; amp?: number; driftPxS?: number; latched?: boolean };

export function scrollLoopPage(root: string, { on, periodS = 2, amp = 8, driftPxS = 0, latched = false }: ScrollLoop): string {
  const file = path.join(mkdtempSync(path.join(root, "scroll-loop-")), "index.html");
  writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><meta name="motion-kit-kind" content="scroll"><title>scroll loop</title>
<style>body{margin:0;height:3000px}div{position:fixed;left:300px;width:40px;height:40px;background:#333}</style></head><body><div id="x" style="top:240px"></div><div id="g" style="top:440px"></div><script>
const MOTION = { periodS: ${periodS}, amp: ${amp}, driftPxS: ${driftPxS} };
const loop = (t) => MOTION.driftPxS * t + (MOTION.driftPxS ? 0 : MOTION.amp * Math.sin((2 * Math.PI * t) / MOTION.periodS));
let x = 0, g = 0, far = 0;
const draw = (t, y) => {
  far = Math.max(far, y);
  const s = ${latched} ? far : y;
  x = s + (${on === "shared"} ? loop(t) : 0);
  g = ${on === "own"} ? loop(t) : 0;
  document.getElementById("x").style.transform = "translateX(" + x + "px)";
  document.getElementById("g").style.transform = "translateX(" + g + "px)";
};
window.__state = () => ({ values: ${on === "own" ? "{ x, g }" : "{ x }"}, units: { x: "px", g: "px" }, events: {} });
window.__seek = (ms) => {
  let y = 0;
  far = 0;
  for (const s of window.__input || []) if (s[0] <= ms + 1e-6) { y = s[1]; far = Math.max(far, y); }
  draw(ms / 1000, y);
};
</script></body></html>`);
  return file;
}
