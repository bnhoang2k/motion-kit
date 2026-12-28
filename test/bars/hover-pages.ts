import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { rules as liveRules } from "../../kinds/live/gate.ts";
import { openPage, type InputSamples } from "../../src/gate/harness.ts";
import { FRAME_MS } from "../../src/gate/numbers.ts";
import { syntheticInput } from "../../src/gate/synthetic-input.ts";

/**
 * Recorded live input whose hand hovers before it presses: pointer samples with `down` 0, then the gate's own drag, then its
 * lift. A page that meets that press as it meets one with no hover before it gets the same lines for both.
 */

type Sample = [ms: number, x: number, y: number, down: 0 | 1];

/** `frames` samples of hover, one a frame, right before the press: at its spot, or on a straight way to it from `fromPx` left of it. */
export type Hover = { name: string; frames: number; fromPx: number };
export const HOVERS: Hover[] = [
  { name: "one sample", frames: 1, fromPx: 0 },
  { name: "10 frames at the spot", frames: 10, fromPx: 0 },
  { name: "14 frames on the way to the spot", frames: 14, fromPx: 300 },
];
export const NO_HOVER: Hover = { name: "no hover", frames: 0, fromPx: 0 };

/** The gate's drag, pressed and lifted by `down` flags, after `hover`. It lifts `liftMs` after its last move: by default 1 ms, so the hand's last frame is still a move. */
export function hoverInput({ frames, fromPx }: Hover, liftMs = 1): Extract<InputSamples, { kind: "pointer" }> {
  const drag = syntheticInput("live")!.samples as [number, number, number][];
  const [first, last] = [drag[0]!, drag[drag.length - 1]!];
  const before = Array.from({ length: frames }, (_, k): Sample => [first[0] - (frames - k) * FRAME_MS, first[1] - fromPx * ((frames - k) / frames), first[2], 0]);
  return { kind: "pointer", samples: [...before, ...drag.map(([ms, x, y]): Sample => [ms, x, y, 1]), [last[0] + liftMs, last[1], last[2], 0]] };
}

type Recorded = ReturnType<typeof hoverInput>;

/** The lines of the live rules that read the first press, on `file` under `input`. */
export async function pressLines(file: string, input: Recorded): Promise<string[]> {
  const page = await openPage(file, { input: input.samples });
  try {
    const out: string[] = [];
    for (const name of ["follows", "releaseSpeed", "regrab"]) out.push(...(await liveRules.find((r) => r.name === name)!.check(page, { kind: "live", input, cuts: [] })));
    return out;
  } finally {
    await page.close();
  }
}

/** The down samples of `input` as a recorder logs them: `keep` picks them by index and `ms` moves a sample's time. The lift comes `liftMs` after the last one kept. */
function relogged({ samples }: Recorded, liftMs: number, keep: (i: number) => boolean = () => true, ms: (at: number, i: number) => number = (at) => at): Recorded {
  const down = (samples as Sample[]).filter((s) => s[3] === 1).filter((_, i) => keep(i)).map((s, i): Sample => [ms(s[0], i), s[1], s[2], 1]);
  const last = down.at(-1)!;
  return { kind: "pointer", samples: [...down, [last[0] + liftMs, last[1], last[2], 0]] };
}

/** The index of the drag's last down sample. */
const DRAG_END = hoverInput(NO_HOVER).samples.length - 2;

/**
 * The drag as real recorders log it, each with how the hand lets go: `moving`, or after it `held` its place. Lifts of 1 to
 * 400 ms after the last move, on a frame and off it, logs of one sample every 2 or 3 frames, and times that are off the frames.
 */
export const LOGS: { name: string; held: boolean; input: Recorded }[] = [
  ...[1, FRAME_MS, 18, 25].map((ms) => ({ name: `lifted ${Math.round(ms)} ms after the last move`, held: false, input: hoverInput(NO_HOVER, ms) })),
  ...[30, 2 * FRAME_MS, 40, 75, 155, 400].map((ms) => ({ name: `lifted ${Math.round(ms)} ms after the last move`, held: true, input: hoverInput(NO_HOVER, ms) })),
  ...[2, 3].map((n) => ({ name: `one sample every ${n} frames, lifted one sample later`, held: false, input: relogged(hoverInput(NO_HOVER), n * FRAME_MS, (i) => i % n === 0) })),
  { name: "one sample every 2 frames, lifted 200 ms later", held: true, input: relogged(hoverInput(NO_HOVER), 200, (i) => i % 2 === 0) },
  ...[0.03, 5, 12].map((off) => ({ name: `every time ${off} ms off the frames`, held: false, input: relogged(hoverInput(NO_HOVER), 1, undefined, (ms) => ms + off) })),
  { name: "a pause of 200 ms before the last move", held: false, input: relogged(hoverInput(NO_HOVER), 1, undefined, (ms, i) => ms + (i === DRAG_END ? 200 : 0)) },
  { name: "times that wander by up to 8 ms", held: false, input: relogged(hoverInput(NO_HOVER), 22, undefined, (ms, i) => Math.round(10 * (ms + 4 + 4 * Math.sin(7 * i))) / 10) },
];

/**
 * A live page whose handle shows only under a hand that hovers, and is grabbed only once it shows: a press with no hover
 * before it grabs nothing. It follows the hand 1:1, and springs back from the hand's speed on release.
 */
export function shownByHoverPage(dir: string): string {
  const file = path.join(mkdtempSync(path.join(dir, "shown-by-hover-")), "index.html");
  writeFileSync(
    file,
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="motion-kit-kind" content="live"><title>a handle that shows under a hovering hand</title></head><body>
<script>
const MOTION = { omega: 22, stepS: 1 / 60 };
let S;
const sampleAt = (ms) => (window.__input || []).filter((q) => q[0] <= ms + 1e-6).pop();
function step(h) {
  S.t += h;
  const s = sampleAt(S.t * 1000);
  const down = s !== undefined && s[3] !== 0;
  if (s && !down) S.shown = true;
  if (down && !S.down && S.shown) S.grab = { hand: s[1], x: S.x };
  if (down && S.grab) {
    const x = S.grab.x + s[1] - S.grab.hand;
    if (h > 0) S.v = (x - S.x) / h;
    S.x = x;
  }
  if (!down) {
    if (S.grab) S.rel = { t: S.t - h, x: S.x, v: S.v };
    S.grab = null;
  }
  if (!S.grab && S.rel) {
    const u = S.t - S.rel.t, w = MOTION.omega;
    S.x = Math.exp(-w * u) * (S.rel.x + (S.rel.v + w * S.rel.x) * u);
  }
  S.down = down;
}
window.__seek = (ms) => {
  S = { t: 0, x: 0, v: 0, down: false, shown: false, grab: null, rel: null };
  const n = Math.floor(ms / 1000 / MOTION.stepS + 1e-6);
  for (let i = 0; i < n; i++) step(MOTION.stepS);
  const rest = ms / 1000 - n * MOTION.stepS;
  if (rest > 1e-9) step(rest);
};
window.__state = () => ({ values: { x: S.x }, events: {}, units: { x: "px" } });
window.__seek(0);
</script>
</body></html>
`,
  );
  return file;
}

/** A knob that turns 1.2 deg per px of the hand's way right, grabbed only within 56 px of its centre, where the drag presses it. It springs back from the hand's speed. */
export function knobPage(dir: string): string {
  const file = shownByHoverPage(dir);
  const html = readFileSync(file, "utf8");
  const knob = html
    .replace("if (s && !down) S.shown = true;", "S.shown = s !== undefined && Math.hypot(s[1] - 640, s[2] - 360) <= 56;")
    .replace("S.grab.x + s[1] - S.grab.hand", "S.grab.x + 1.2 * (s[1] - S.grab.hand)")
    .replace('units: { x: "px" }', 'units: { x: "deg" }');
  writeFileSync(file, knob);
  return file;
}

/** The dot of shownByHoverPage, grabbed by any press, that keeps `share` of the hand's speed when it is let go. */
export function releasePage(dir: string, share: number): string {
  const file = shownByHoverPage(dir);
  writeFileSync(file, readFileSync(file, "utf8").replace("if (s && !down) S.shown = true;", "S.shown = true;").replace("v: S.v }", `v: ${share} * S.v }`));
  return file;
}
