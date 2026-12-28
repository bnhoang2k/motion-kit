import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { spring } from "motion";
import { resolve } from "../src/core/merge.ts";
import { TEST_PRESETS } from "./presets.ts";
import { settleTime, springProgress, springState } from "../src/core/spring.ts";
import { tx } from "../src/core/tx.ts";
import { transition } from "../src/motion/index.ts";
import { tween, type Scheduler } from "../src/three/index.ts";
import { findBlender } from "../scripts/blender-path.mjs";
import { readTranslationX } from "./glb.ts";

const BLENDER = findBlender() ?? ""; // "" when none is found: the Blender tests skip
const TOL = 0.01; // 1 % of the distance: how close every engine must stay
const cfg = resolve({ feels: TEST_PRESETS });
const CASES = [["bouncy", "move"], ["default", "enter"], ["flat", "move"]] as const;

/** The clock and frames of test/three.test.ts's fake scheduler. A move that runs its frames needs no timer. */
function fakeFrames(): { sched: Scheduler; tick(ms: number): void } {
  let now = 0;
  let id = 0;
  const frames = new Map<number, (n: number) => void>();
  const sched: Scheduler = {
    now: () => now,
    frame: (cb) => (frames.set(++id, cb), id),
    cancelFrame: (i) => void frames.delete(i),
    timeout: () => 0,
    clearTimeout: () => {},
    reduced: () => false,
  };
  return {
    sched,
    tick(ms) {
      now += ms;
      const due = [...frames.values()];
      frames.clear();
      for (const f of due) f(now);
    },
  };
}

describe("same curve in every engine", () => {
  it.each([...CASES, ["bouncy", "enter"]] as const)("Motion and three.js agree for %s %s", (feel, move) => {
    const t = transition(cfg, feel, move, { byTouch: true });
    const gen = spring({ keyframes: [0, 1000], visualDuration: t.visualDuration, bounce: t.bounce });
    const { sched, tick } = fakeFrames();
    const seen: [ms: number, x: number][] = [];
    const run = tween({ from: 0, to: 1000, spring: tx(cfg, feel, move, { byTouch: true }), reducedFade: cfg.reducedFade, onUpdate: (x) => seen.push([sched.now(), x]) }, sched);
    for (let i = 0; i < 600 && !run.done; i++) tick(1000 / 60);
    const [landedAt, landed] = seen.pop()!;
    expect(seen.length).toBeGreaterThan(t.visualDuration * 60);
    // Every frame on the way: Motion's generator rounds to the target within 0.5 of the 1000.
    for (const [ms, x] of seen) expect(Math.abs(gen.next(ms).value - x), `at ${ms} ms`).toBeLessThanOrEqual(0.5);
    // The landing frame: the tween jumps to the target once Motion is within the settle tolerance of it.
    expect(landed).toBe(1000);
    expect(Math.abs(gen.next(landedAt).value - landed)).toBeLessThanOrEqual(5);
  });
});

const PYTHON = spawnSync("python3", ["--version"]).status === 0;
const NO_PYTHON = "no python3 on this machine, so blender/motion_bake.py is not compared with spring.ts";

describe("same curve in Python", () => {
  it("motion_bake.py's spring_offset and settle_time match spring.ts", (ctx) => {
    if (!PYTHON) console.warn(`skipped: ${NO_PYTHON}`);
    ctx.skip(!PYTHON, NO_PYTHON);
    const cases = [0.1, 0.35, 1.5].flatMap((vd) => [0, 0.35, 0.4, 0.55, 0.8, 0.99].map((bounce) => [vd, bounce] as const));
    const shares = [0, 0.1, 0.25, 0.5, 1]; // of the settle time
    const code = [
      "import json, sys",
      "sys.path.insert(0, sys.argv[1])",
      "from motion_bake import settle_time, spring_offset",
      "cases, shares = json.loads(sys.argv[2])",
      "out = []",
      "for vd, bounce in cases:",
      "    end = settle_time(vd, bounce)",
      "    out.append([end] + [spring_offset(vd, bounce)(s * end, 1.0) for s in shares])",
      "print(json.dumps(out))",
    ].join("\n");
    const blender = path.resolve(import.meta.dirname, "../blender");
    const python = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", code, blender, JSON.stringify([cases, shares])], { encoding: "utf8" })) as number[][];
    cases.forEach(([vd, bounce], i) => {
      const end = settleTime(vd, bounce);
      const offset = springState(vd, bounce);
      const ours = [end, ...shares.map((s) => offset(s * end, 1).x)];
      expect(python[i]).toHaveLength(ours.length);
      ours.forEach((v, k) => expect(python[i]![k], `vd ${vd} bounce ${bounce}, ${k === 0 ? "settle time" : `offset at ${shares[k - 1]} of it`}`).toBeCloseTo(v, 12));
    });
  });
});

describe.skipIf(!existsSync(BLENDER))("same curve in Blender", () => {
  it.each(CASES)(
    "Blender's baked clip agrees for %s %s",
    (feel, move) => {
      const dir = mkdtempSync(path.join(tmpdir(), "motion-kit-"));
      const resolved = path.join(dir, "motion.resolved.json");
      const glb = path.join(dir, "probe.glb");
      writeFileSync(resolved, JSON.stringify(cfg));
      execFileSync(BLENDER, ["-b", "--factory-startup", "--python", "blender/bake_probe.py", "--", resolved, glb, feel, move], { stdio: "pipe", timeout: 120_000 });
      const { times, x } = readTranslationX(readFileSync(glb), "probe");
      const s = tx(cfg, feel, move, { byTouch: true });
      const ref = springProgress(s.visualDuration, s.bounce);
      expect(times.length).toBeGreaterThan(3);
      times.forEach((t, i) => expect(Math.abs(x[i]! - ref(t - times[0]!))).toBeLessThanOrEqual(TOL));
    },
    180_000,
  );

  it("bakes no overshoot when no touch caused the move (bouncy move, notouch)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "motion-kit-"));
    const resolved = path.join(dir, "motion.resolved.json");
    const glb = path.join(dir, "probe.glb");
    writeFileSync(resolved, JSON.stringify(cfg));
    execFileSync(BLENDER, ["-b", "--factory-startup", "--python", "blender/bake_probe.py", "--", resolved, glb, "bouncy", "move", "notouch"], { stdio: "pipe", timeout: 120_000 });
    const { times, x } = readTranslationX(readFileSync(glb), "probe");
    const s = tx(cfg, "bouncy", "move", { byTouch: false });
    const ref = springProgress(s.visualDuration, s.bounce);
    expect(Math.max(...x)).toBeLessThanOrEqual(1 + 1e-6);
    times.forEach((t, i) => expect(Math.abs(x[i]! - ref(t - times[0]!))).toBeLessThanOrEqual(TOL));
  }, 180_000);

  it("bake_probe exits with an error for a fifth argument that is not touch or notouch", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "motion-kit-"));
    const resolved = path.join(dir, "motion.resolved.json");
    const glb = path.join(dir, "probe.glb");
    writeFileSync(resolved, JSON.stringify(cfg));
    let status: number | null = 0;
    let stderr = "";
    try {
      execFileSync(BLENDER, ["-b", "--factory-startup", "--python", "blender/bake_probe.py", "--", resolved, glb, "flat", "tap", "bogus"], { stdio: "pipe", timeout: 120_000 });
    } catch (e) {
      status = (e as { status: number | null }).status;
      stderr = String((e as { stderr: Buffer }).stderr);
    }
    expect(status).not.toBe(0);
    expect(stderr).toMatch(/\[touch\|notouch\]/);
    expect(existsSync(glb)).toBe(false);
  }, 180_000);
});
