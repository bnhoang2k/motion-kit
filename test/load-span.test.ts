import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeBrowser } from "../src/gate/harness.ts";
import { kindGate, pageInput } from "../src/gate/kind-gate.ts";
import { IN_READ, loadPage, PAST_READ, type LoadStarted } from "./bars/load-pages.ts";

// How far the gate reads a choreo or sim page that starts by itself: to 1000 ms past the end of its sequence, which it looks
// for up to 15 s after the load. In Chromium, with every rule: test/bars/caused-loop-sweep.test.ts.
vi.mock("playwright", () => import("./stand-in.ts"));

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-load-span-"));
afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

const STILL_MOVING = "span: a value still moves 15000 ms after the last cause stops at 0 ms; the rules read a sequence for 15 s at most";
const spanLines = async (file: string) => (await kindGate(file, { only: ["values"] })).failures.filter((f) => f.startsWith("span"));

/** The page as a copy of a bar whose original took no input, with a trace of 3 s. */
function asBar(file: string, edit: (html: string) => string = (html) => html): string {
  writeFileSync(file, edit(readFileSync(file, "utf8").replace('name="motion-kit-kind" content="choreo"', 'name="motion-kit-bar" content="late-box"')));
  writeFileSync(path.join(path.dirname(file), "bar.json"), JSON.stringify({ slug: "late-box", kinds: ["choreo"] }));
  writeFileSync(path.join(path.dirname(file), "trace.json"), JSON.stringify({ fps: 60, input: { kind: "none", samples: [] }, channels: ["x0"], samples: [[0, 0], [3000, 160]], events: {} }));
  return file;
}

describe("a page that starts by itself and still moves 15 s after the load fails span", () => {
  const pages: LoadStarted[] = [...PAST_READ, ...PAST_READ.map((p) => ({ ...p, breathS: 2.4 })), { kind: "sim", lateAtS: 14.8, stays: true }];
  it.each(pages.map((p) => [JSON.stringify(p), p] as const))("%s", async (_, p) => {
    expect(await spanLines(loadPage(dir, p))).toEqual([STILL_MOVING]);
  });

  it("a copied bar whose original took no input", async () => {
    expect(await spanLines(asBar(loadPage(dir, PAST_READ[0]!)))).toEqual([STILL_MOVING]);
  });
});

describe("a page that starts by itself and lands within the 15 s is read past its landing", () => {
  const pages: LoadStarted[] = IN_READ.flatMap((p) => [p, { ...p, stays: true }, { ...p, breathS: 2.4 }, { ...p, stays: true, breathS: 2.4 }]);
  it.each(pages.map((p) => [JSON.stringify(p), p] as const))("%s", async (_, p) => {
    const file = loadPage(dir, p);
    const { input, spanMs } = await pageInput(file);
    expect(input).toBeNull();
    // The box's last frames move less than a value may at rest, so its last move comes up to 2 frames before it lands.
    expect(spanMs).toBeGreaterThan((p.lateAtS + p.lateS! + 1) * 1000 - 40);
    expect(await spanLines(file)).toEqual([]);
  });

  it("a copied bar whose original took no input", async () => {
    const file = asBar(loadPage(dir, IN_READ[2]!));
    expect((await pageInput(file)).spanMs).toBeGreaterThan(13_960);
    expect(await spanLines(file)).toEqual([]);
  });
});

it("a copied bar whose original took no input, and with no clock hook, still gets a verdict: noHook says so", async () => {
  const file = asBar(loadPage(dir, IN_READ[0]!), (html) => html.replace("window.__seek =", "window.unhooked ="));
  expect((await kindGate(file, { only: ["values"] })).failures).toContainEqual(expect.stringMatching(/^noHook: /));
});

// A known limit (Reduced motion, in kinds/rules.md): with no input, no cause's held state is read, so a toast this page shows from
// 5.4 s to 6.6 s is a late change under reduced motion, and a page that never shows it there passes.
it.each([
  ["shown while it holds", "t >= 5.4 && t < 6.6 ? MOTION.px : 0", [expect.stringMatching(/^reducedMotion: x2 still moves at /)]],
  ["never shown", "0", []],
])("a toast on a page that starts by itself, %s under reduced motion: known limit", async (_, still, lines) => {
  const file = loadPage(dir, { lateAtS: 4, lateS: 4 });
  writeFileSync(file, readFileSync(file, "utf8").replace("x2: (MOTION.stays", `x2: reduced ? (${still}) : (MOTION.stays`));
  expect((await kindGate(file, { only: ["reducedMotion"] })).failures.filter((f) => f.startsWith("reducedMotion"))).toEqual(lines);
});
