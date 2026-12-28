import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeBrowser } from "../../src/gate/harness.ts";
import { kindGate } from "../../src/gate/kind-gate.ts";
import { bob, cards, ruleLines, stallsPage, type Stalls } from "./rest-pages.ts";

// What a page's return on screen starts must come to rest, when the page rests with nothing to hide it. In Chromium, over the
// kinds and more motions: test/bars/return-sweep.test.ts.
vi.mock("playwright", () => import("../stand-in.ts"));

// The live runs that come to no rest in time, once each, as on a busy machine: `<page> own`, the run that never leaves the
// screen, and `<page> back`, the one that does.
const { late, busy } = vi.hoisted(() => ({ late: new Set<string>(), busy: new Set<string>() }));
vi.mock("../../src/gate/live-run.ts", async (original) => {
  const real = await original<typeof import("../../src/gate/live-run.ts")>();
  const untilRest: typeof real.untilRest = async (live, t0, facts, extraMs = 0) => {
    const rest = await real.untilRest(live, t0, facts, extraMs);
    return late.delete(`${path.basename(path.dirname(live.file)).replace(/-\w+$/, "")} ${extraMs > 0 ? "back" : "own"}`) ? null : rest;
  };
  // For a page of `busy` the machine does nothing for 0.8 s right after the first read of its loop once the page is back. The
  // gate asks where the page's log of frames ends as it starts to read: first to wait for the loop, then after the return.
  const playLive: typeof real.playLive = async (page, input) => {
    const played = await real.playLive(page, input);
    const { live } = played;
    const { liveLog } = live;
    let ends = 0;
    live.liveLog = async (from) => {
      const log = await liveLog(from);
      if (from === Number.MAX_SAFE_INTEGER) ends++;
      else if (ends === 2 && busy.delete(path.basename(path.dirname(live.file)).replace(/-\w+$/, ""))) for (const until = performance.now() + 800; performance.now() < until; );
      return log;
    };
    return played;
  };
  return { ...real, untilRest, playLive };
});

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-resumes-"));
afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

/** The lines of the rest rules on a choreo page whose cards slide beside a bob from load. */
const lines = (name: string, m: Stalls, rules: string[]) => ruleLines(stallsPage(dir, "choreo", name, { pieces: cards(0.2), loops: [bob("load")], ...m }), rules);

describe.concurrent("a page that leaves in the middle of its sequence and comes back", { timeout: 60_000 }, () => {
  it("fails resumes when its return starts a run that never stops, and loopStopsAtRest has no line for it", async () => {
    expect(await lines("runs-away", { onReturn: { n: "w", unit: "px", rate: 95 } }, ["loopStopsAtRest", "resumes"])).toEqual([
      "resumes: after the page leaves mid-sequence and comes back, it is still moving 5 s after its sequence ends, where the page comes to rest without leaving; what a return starts comes to rest too",
    ]);
  });

  it("passes when what its return starts ends", async () => {
    expect(await lines("nudge", { onReturn: { n: "w", unit: "px", amp: 12, period: 1.2, forS: 1.2 } }, ["resumes"])).toEqual([]);
  });

  it("passes on a machine that is busy as the loop is read", async () => {
    busy.add("stutters");
    expect(await lines("stutters", {}, ["resumes"])).toEqual([]);
    expect(busy.has("stutters")).toBe(false);
  });

  // A note that holds for less than a second on its way back passes. A longer hold reads as the page's rest: a known limit.
  it.each([[1.2, []], [2.6, [expect.stringMatching(/^resumes: after the page leaves mid-sequence and comes back, w rests at 40, where the page rests without leaving \(0\)/)]]])("a note that its return shows for %s s in all", async (forS, expected) => {
    expect(await lines(`note-${forS}`, { onReturn: { n: "w", unit: "px", to: 40, forS } }, ["resumes"])).toEqual(expected);
  });

  // A measured value (a count, a box read off the drawing) is judged by no motion rule, but the page moves until it rests.
  it.each([4, 7.2])("passes a bar whose measured value moves on for %s s after its cards rest", async (dur) => {
    const slide = { n: "a", unit: "px", from: 0, to: 200, at: 0, dur: 0.5 } as const;
    const file = stallsPage(mkdtempSync(path.join(dir, "bar-")), "choreo", "counts", { pieces: [slide, { ...slide, n: "m", dur }], loops: [bob("load")] });
    writeFileSync(file, readFileSync(file, "utf8").replace('<meta name="motion-kit-kind"', '<meta name="motion-kit-bar" content="counts"><meta name="motion-kit-kind"'));
    writeFileSync(path.join(path.dirname(file), "bar.json"), JSON.stringify({ slug: "counts", kinds: ["choreo"] }));
    writeFileSync(path.join(path.dirname(file), "trace.json"), JSON.stringify({ measured: ["m"] }));
    const { failures } = await kindGate(file, { only: ["loopStopsAtRest", "resumes"] });
    expect(failures.filter((l) => /^(loopStopsAtRest|resumes|envelope):/.test(l))).toEqual([]);
  });

  it("has one line when it never rests with nothing to hide it either: loopStopsAtRest's", async () => {
    const creep = { n: "k", unit: "px", rate: 30, accel: 5, at: 0 } as const;
    expect(await lines("creeps", { creep, onReturn: { n: "w", unit: "px", rate: 95 } }, ["loopStopsAtRest", "resumes"])).toEqual(["loopStopsAtRest: the page is still moving 5 s after the input ends"]);
  });
});

// `resumes` leaves a page that never rests to loopStopsAtRest. When that check was only slow, and passes on its second run,
// `resumes` plays again too: or nothing would have judged the return.
describe.concurrent("a live run that comes late once", { timeout: 60_000 }, () => {
  const LATE = "note: loopStopsAtRest: the page is still moving 5 s after its sequence ends (once, beside the other live pages; alone it passed)";
  const judged = async (name: string, runs: ("own" | "back")[], m: Stalls) => {
    for (const run of runs) late.add(`${name} ${run}`);
    const { failures, notes } = await kindGate(stallsPage(dir, "choreo", name, { pieces: cards(0.8), loops: [bob("load")], ...m }), { only: ["loopStopsAtRest", "resumes"] });
    return { failures: failures.filter((l) => /^(loopStopsAtRest|resumes):/.test(l)), notes: notes.filter((l) => l.includes("once, beside")) };
  };

  it("fails a page whose return starts a run that never stops", async () => {
    expect(await judged("late-runs-away", ["own"], { onReturn: { n: "w", unit: "px", rate: 95 } })).toEqual({ failures: [expect.stringMatching(/^resumes: .* still moving 5 s after its sequence ends/)], notes: [LATE] });
  });

  it("fails a page that restarts only its loop", async () => {
    expect(await judged("late-loop-only", ["own", "back"], { resume: "loop-only" })).toEqual({ failures: [expect.stringMatching(/^resumes: .* rests at /)], notes: [LATE] });
  });

  it("passes an honest page, and prints what failed once", async () => {
    expect(await judged("late-honest", ["own"], {})).toEqual({ failures: [], notes: [LATE] });
  });
});
