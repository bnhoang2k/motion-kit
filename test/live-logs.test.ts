import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeBrowser } from "../src/gate/harness.ts";
import { LOGS, pressLines, releasePage } from "./bars/hover-pages.ts";

// A recording logs what its machine saw: few samples or many, times off the frames, and a lift that may come long after a hand
// stopped. The live rules give one verdict however the same drag was logged. In Chromium: test/bars/live-sweep.test.ts.
vi.mock("playwright", () => import("./stand-in.ts"));
const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-live-logs-"));
afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

const fixture = (name: string) => path.resolve(import.meta.dirname, "fixtures/gate-pages/kinds", `${name}.html`);

describe.each(LOGS)("a drag as a recorder logs it: $name", ({ held, input }) => {
  // Its press is grabbed only on the dot, so the regrab must land where the dot is.
  it("an honest page passes", async () => {
    expect(await pressLines(fixture("live-hit-test"), input)).toEqual([]);
  });

  it(`a release from rest ${held ? "passes: a held hand has no speed to keep" : "fails"}`, async () => {
    expect(await pressLines(fixture("live-zero-release"), input)).toEqual(held ? [] : [expect.stringMatching(/^releaseSpeed: at release, [xy] leaves at -?\d+% of its speed /)]);
  });

  it("a second press that picks up from the wrong place fails", async () => {
    expect(await pressLines(fixture("live-regrab-jump"), input)).toContainEqual(expect.stringMatching(/^regrab: /));
  });
});

// The hand's speed is that of its last move, not that of the pause before it: spread over the pause, a weak release looks strong.
it.each(["lifted 1 ms after the last move", "a pause of 200 ms before the last move"])("%s: a release at a third of the hand's speed fails, and one at all of it passes", async (name) => {
  const { input } = LOGS.find((l) => l.name === name)!;
  expect(await pressLines(releasePage(dir, 1 / 3), input)).toEqual([expect.stringMatching(/^releaseSpeed: at release, x leaves at -?\d+% of its speed /)]);
  expect(await pressLines(releasePage(dir, 1), input)).toEqual([]);
});
