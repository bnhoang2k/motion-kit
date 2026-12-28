import { describe, expect, it } from "vitest";
import { FRAME_MS, type Frame, type GatePage } from "../src/gate/harness.ts";
import { PERIODIC_SCAN_MS, periodicOf } from "../src/gate/periodic.ts";

/** periodicOf's answer for a value `f` of the time in seconds, and how many exact seeks it asked the page for. */
async function searched(f: (s: number) => number) {
  const at = (ms: number): Frame => ({ ms, values: { v: f(ms / 1000) } });
  let seeks = 0;
  const page = {
    framesAt: async (times: number[]) => {
      seeks += times.length;
      return times.map(at);
    },
  } as unknown as GatePage;
  const frames = Array.from({ length: Math.floor(PERIODIC_SCAN_MS / FRAME_MS) + 1 }, (_, i) => at(i * FRAME_MS));
  return { loop: await periodicOf(page, frames, "v", 0.5), seeks };
}

describe("the loop search", () => {
  // A swing that grows every 0.5 s beats like a loop, so periodicOf tries that period and each multiple up to 7.5 s. A
  // try read in full seeks some 900 frames; its probes rule each one out.
  it("asks a few seeks a period of a value that never repeats, not the whole read", async () => {
    const { loop, seeks } = await searched((s) => 6 * s * Math.sin((2 * Math.PI * s) / 0.5));
    expect(loop).toBeNull();
    expect(seeks).toBeGreaterThan(0);
    expect(seeks).toBeLessThanOrEqual(15 * 24);
  });

  // Each frame is off by up to 0.24, so two frames a period apart differ by up to 0.48, inside the 0.5 a loop is allowed.
  it("keeps a loop whose noise just fits the tolerance, and drops one whose noise does not", async () => {
    const noisy = (by: number) => (s: number) => 20 * Math.sin((2 * Math.PI * s) / 2) + (Math.sin(s * 1e5) > 0 ? by : -by);
    expect((await searched(noisy(0.24))).loop?.periodMs).toBeCloseTo(2000, 0);
    expect((await searched(noisy(0.4))).loop).toBeNull();
  });

  it("still reads a loop in full, and finds it", async () => {
    const { loop, seeks } = await searched((s) => 20 * Math.sin((2 * Math.PI * s) / 2));
    expect(loop?.periodMs).toBeCloseTo(2000, 0);
    expect(seeks).toBeGreaterThan(800);
  });
});
