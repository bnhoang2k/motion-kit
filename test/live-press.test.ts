import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeBrowser, openPage } from "../src/gate/harness.ts";
import { inputSpan } from "../src/gate/synthetic-input.ts";
import { inputLeads } from "../kinds/live/gate.ts";
import { HOVERS, hoverInput, knobPage, NO_HOVER, pressLines, shownByHoverPage, type Hover } from "./bars/hover-pages.ts";

// The live rules read the first press of a recorded input. A recording may hover before it presses, and that hover changes
// no line: each fault below prints what it prints with no hover before the press. How a recorder logs the drag: test/live-logs.test.ts. In Chromium: test/bars/live-sweep.test.ts.
vi.mock("playwright", () => import("./stand-in.ts"));

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-live-press-"));
afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

const fixture = (name: string) => path.resolve(import.meta.dirname, "fixtures/gate-pages/kinds", `${name}.html`);

/** The lines of the live rules that read the press, on `file` under a hand that hovers as `hover` says and then drags. */
const lines = (file: string, hover: Hover) => pressLines(file, hoverInput(hover));

const FAULTS: [name: string, line: RegExp][] = [
  ["live-no-follow", /^follows: no value moves while the pointer drags from 250 to 850 ms$/],
  ["live-skip-moves", /^follows: the value that follows best, [xy], moves in only 50% of the drag's frames; /],
  ["live-zero-release", /^releaseSpeed: at release, [xy] leaves at -?\d+% of its speed in the drag's last frame; /],
  ["live-regrab-jump", /^regrab: [xy] jumps [\d.]+ in one frame on the press at \(\d+, \d+\), 83 ms after the release/],
  ["live-regrab-ignored", /^regrab: the press at \(\d+, \d+\), 83 ms after the release grabs nothing: [xy] moves /],
];

describe.each(HOVERS)("a hand that hovers before it presses: $name", (hover) => {
  it.each(["live-good", "live-hit-test", "live-slider-x"])("%s passes", async (name) => {
    expect(await lines(fixture(name), hover)).toEqual([]);
  });

  it.each(FAULTS)("%s fails as it does with no hover", async (name, line) => {
    const found = await lines(fixture(name), hover);
    expect(found).toContainEqual(expect.stringMatching(line));
    expect(found).toEqual(await lines(fixture(name), NO_HOVER));
  });

  it("a handle that shows only under a hovering hand is grabbed, and grabbed again as it settles", async () => {
    expect(await lines(shownByHoverPage(dir), hover)).toEqual([]);
  });
});

it("a knob that is grabbed only where it is drawn fails the second press: known limit, the press is aimed as if it moved with its value", async () => {
  expect(await lines(knobPage(dir), NO_HOVER)).toEqual([expect.stringMatching(/^regrab: the press at \(\d+, \d+\), 83 ms after the release grabs nothing: x moves /)]);
});

it("a hand that hovers and never presses gives nothing to judge, and the gate says so once", async () => {
  const input = hoverInput(HOVERS[2]!);
  expect(await pressLines(fixture("live-good"), { ...input, samples: input.samples.filter((s) => s[3] === 0) })).toEqual(["follows: the input never presses, so there is no drag to judge"]);
});

it("the window the envelope rule leaves to follows starts at the press, not at the hover: nothing holds a value to a hand that is not down", async () => {
  const input = hoverInput(HOVERS[1]!);
  const page = await openPage(fixture("live-good"), { input: input.samples });
  const { window } = await inputLeads(page, { kind: "live", input, cuts: [] });
  await page.close();
  expect(window[0]).toBeCloseTo(inputSpan(hoverInput(NO_HOVER)).start, 6);
  expect(window[0]).toBeGreaterThan(inputSpan(input).start);
});

it("a handle that shows only under a hovering hand is not grabbed by a press with no hover before it", async () => {
  expect(await lines(shownByHoverPage(dir), NO_HOVER)).toContainEqual(expect.stringMatching(/^follows: no value moves /));
});
