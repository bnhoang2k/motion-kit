import { afterAll, describe, expect, it, vi } from "vitest";
import { closeBrowser, FRAME_MS, openPage } from "../src/gate/harness.ts";

// openPage over a stand-in for Chromium: `evaluate` runs the harness's callback here, against a `window.__gate` that
// reads a function of time, so what `framesAt` and `state` hand back is checked with no browser.
vi.mock("playwright", () => {
  const move = async () => {};
  const page = { on: () => {}, goto: async () => {}, evaluate: async (run: (arg: unknown) => unknown, arg: unknown) => run(arg), mouse: { move, down: move, up: move, wheel: move }, context: () => context };
  const context = { addInitScript: async () => {}, newPage: async () => page, newCDPSession: async () => ({}), close: async () => {} };
  return { chromium: { launch: async () => ({ newContext: async () => context, isConnected: () => true, close: async () => {} }) } };
});

/** x snaps from 0 to 1 at frame 60; s is held in drawings, ten frames each. */
const values = (ms: number) => ({ x: ms >= 60 * FRAME_MS ? 1 : 0, s: Math.floor(ms / (10 * FRAME_MS) + 1e-6) });
let now = 0;
vi.stubGlobal("window", {
  __gate: {
    baseline: () => {},
    seek: (ms: number) => void (now = ms),
    state: () => ({ values: values(now), events: {}, units: {}, objects: {} }),
    framesAt: (times: number[]) => JSON.stringify(times.map((ms) => ({ ms, values: values((now = ms)) }))),
  },
});

afterAll(async () => {
  await closeBrowser();
  vi.unstubAllGlobals();
});

describe("framesAt on a page with stepped values", () => {
  it("gives what seek and state give, however close to a frame the time is", async () => {
    const page = await openPage("page.html", { stepped: ["s"] });
    const snap = 60 * FRAME_MS;
    const times = [snap - 1e-3, snap - 1e-7, snap - 1e-9, snap, snap + 1e-7];
    const together = (await page.framesAt(times)).map((f) => f.values.x);
    const oneByOne: number[] = [];
    for (const ms of times) {
      await page.seek(ms);
      oneByOne.push((await page.state()).values.x!);
    }
    expect(together).toEqual(oneByOne);
    expect(together).toEqual([0, 0, 0, 1, 1]);
  });
});
