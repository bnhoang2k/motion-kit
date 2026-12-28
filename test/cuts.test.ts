import { describe, expect, it } from "vitest";
import { cutAt, cutFrame, cutInto } from "../src/gate/cuts.ts";
import { FRAME_MS } from "../src/gate/harness.ts";
import { suddenJumps } from "../src/gate/self-checks.ts";
import { functionPage } from "./jump-cases.ts";

/** A cut is one place for every rule (src/gate/cuts.ts): the step into its frame and the step out of it, however its time is written. */
describe("where a cut falls", () => {
  const rounds: [string, (ms: number) => number][] = [
    ["exact", (ms) => ms],
    ["to 3 decimals", (ms) => Math.round(ms * 1000) / 1000],
    ["cut short at 3 decimals", (ms) => Math.floor(ms * 1000) / 1000],
  ];

  it.each(rounds)("a cut written %s falls on its own frame, at any frame", (_, write) => {
    for (let k = 1; k <= 1200; k++) {
      const cut = write(k * FRAME_MS);
      expect(cutFrame(cut)).toBe(k);
      expect([k - 2, k - 1, k, k + 1].map((j) => cutAt([cut], j * FRAME_MS))).toEqual([false, true, true, false]);
      expect([k - 1, k].map((j) => cutInto([cut], j * FRAME_MS))).toEqual([true, false]);
    }
  });

  it("a cut between two frames covers the step the page can show it in", () => {
    expect(cutFrame(510)).toBe(30);
    expect(cutAt([510], 30 * FRAME_MS)).toBe(true);
  });

  it("a cut excuses a jump into its frame and out of it, and no other", async () => {
    const at = async (frame: number) => (await suddenJumps(functionPage((ms) => (ms >= frame * FRAME_MS - 1e-6 ? 300 : 0), "px"), ["x"], [60 * FRAME_MS], 2000)).length;
    expect(await Promise.all([58, 59, 60, 61, 62, 63].map(at))).toEqual([1, 1, 0, 0, 1, 1]);
  });
});
