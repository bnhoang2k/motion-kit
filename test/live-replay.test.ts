import { beforeEach, expect, it, vi } from "vitest";
import type { GatePage } from "../src/gate/harness.ts";
import { ALL_RULES, checkOf, type RuleContext } from "../src/gate/kind-gate.ts";
import { runChecks } from "../src/gate/verdict.ts";

// How the rules that share one live run (loopStopsAtRest, consoleClean) take the second run a busy machine earns them
// (runChecks). Each live page a rule opens takes the next answer from `script`: no browser runs.
type Answer = { rafs?: number; console?: string[]; throws?: string };
const { script, opened } = vi.hoisted(() => ({ script: [] as Answer[], opened: [] as Answer[] }));
vi.mock("../src/gate/harness.ts", async (original) => ({
  ...(await original<typeof import("../src/gate/harness.ts")>()),
  openPage: async () => {
    const a = script.shift() ?? {};
    opened.push(a);
    if (a.throws) throw new Error(a.throws);
    return {
      state: async () => ({ values: { x: 1 }, units: {}, events: {} }),
      // Every screenshot is the same: nothing on screen moves.
      page: { evaluate: async () => 0, context: () => ({ newCDPSession: async () => ({ send: async () => ({ data: "" }), detach: async () => {} }) }) },
      viewport: async () => ({ width: 1280, height: 720 }),
      rafCountAfter: async () => a.rafs ?? 0,
      console: () => a.console ?? [],
      close: async () => {},
    };
  },
}));

beforeEach(() => {
  script.length = 0;
  opened.length = 0;
});

/** The verdict of `names` on a still page whose live pages give `answers`, beside one more live run. */
async function judged(names: string[], answers: Answer[]) {
  script.push(...answers);
  const page = { file: "x", options: {}, frames: async () => [], state: async () => ({ values: {}, units: {}, events: {} }), console: () => [] } as unknown as GatePage;
  const ctx: RuleContext = { kind: "live", input: null, cuts: [], spanMs: 100 };
  Object.assign(page, { everyFrame: async () => [], rawFrames: async () => [], framesAt: async () => [] });
  const notes: string[] = [];
  const checks = Object.fromEntries(names.map((n) => [n, checkOf(ALL_RULES.find((r) => r.name === n)!, page, ctx)]));
  const verdict = await runChecks({ ...checks, other: () => async () => [] }, { notes });
  return { ...verdict, notes, opened: opened.length };
}

const RAFS = "loopStopsAtRest: 60 rAF callbacks ran in the second after the page came to rest";
const TIMEOUT = "page.goto: Timeout 30000ms exceeded";
const once = (line: string) => `note: ${line} (once, beside the other live pages; alone it passed)`;

it("loopStopsAtRest plays a new page for its second run, and the first failure stays as a note", async () => {
  expect(await judged(["loopStopsAtRest"], [{ rafs: 60 }, {}])).toEqual({ status: "passed", failures: [], notes: [once(RAFS)], opened: 2 });
  expect(await judged(["loopStopsAtRest"], [{ rafs: 60 }, { rafs: 60 }])).toMatchObject({ status: "failed", failures: [RAFS], notes: [] });
});

it("a page that did not open in time is opened again, for both rules that read it", async () => {
  const v = await judged(["loopStopsAtRest", "consoleClean"], [{ throws: TIMEOUT }, {}]);
  expect(v).toMatchObject({ status: "passed", failures: [], opened: 2 });
  expect(v.notes).toEqual([once(`loopStopsAtRest: could not run: ${TIMEOUT}`), once(`consoleClean: could not run: ${TIMEOUT}`)]);
});

it("consoleClean alone opens the page again too: a run that threw is not kept", async () => {
  expect(await judged(["consoleClean"], [{ throws: TIMEOUT }, {}])).toMatchObject({ status: "passed", failures: [], opened: 2 });
});

it("consoleClean does not play again for an error it read", async () => {
  expect(await judged(["consoleClean"], [{ console: ["error: boom"] }, {}])).toEqual({ status: "failed", failures: ["consoleClean: error: boom (the live run)"], notes: [], opened: 1 });
});

it("a failure stays when the second run throws", async () => {
  expect(await judged(["loopStopsAtRest"], [{ rafs: 60 }, { throws: TIMEOUT }])).toEqual({ status: "partial", failures: [RAFS, `loopStopsAtRest: could not run: ${TIMEOUT}`], notes: [], opened: 2 });
});
