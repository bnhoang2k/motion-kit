import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser, openPage } from "../../src/gate/harness.ts";
import { syntheticInput } from "../../src/gate/synthetic-input.ts";
import { rules as liveRules } from "../../kinds/live/gate.ts";
import { commitInput, commitPage, earlyLift, STAY_PX } from "./commit-pages.ts";
import { driftPage } from "./drift-pages.ts";
import { HOVERS, hoverInput, LOGS, NO_HOVER, pressLines, shownByHoverPage } from "./hover-pages.ts";
import { type ScrollLoop, scrollLoopPage } from "./scroll-loop-pages.ts";
import { ruleLines } from "./rest-pages.ts";
import "./sweep-priority.ts";
import { page } from "./gate-shared.ts";

/**
 * The style sweep for the live follows rule (the class guard, as loop-sweep.test.ts is for idle loops). A hand logged
 * less often than once a frame (a pointer at 30 Hz, or every third or fourth frame, on or off the frame grid) holds its
 * place between samples, and a value that follows it 1:1 cannot move in those frames. Honest followers, one that
 * copies the hand and one that chases it through its own spring, must pass under every hand; a page that ignores
 * moves of the hand, or follows it 100 ms late, fails under every hand.
 *
 * And a recorded hand may hover before it presses: for one sample, for 10 frames at the press's spot, and for 14 frames on
 * its way there. Honest pages pass follows, releaseSpeed and regrab under each, a handle that shows only under the hover
 * too, and five planted faults (no follow, half of the moves ignored, a release with no speed, a jump on the regrab, a
 * regrab that grabs nothing) print what they print with no hover. test/live-press.test.ts runs the same rows with no browser.
 *
 * And for the live regrab rule: a drag that commits, as a swipe to dismiss or a pass slid through a reader, runs the
 * handle off at its own speed and it is gone by the release, so nothing settles and there is nothing to grab. Commits
 * that run off at 800 to 3000 px/s, with the hand lifting 0 to 200 ms after the handle is gone, must pass with a note;
 * each planted fault (a handle that stops on screen, one reported gone with no move, a spring-back that rests on screen,
 * a commit that reports no objects, a handle that blinks out at the release and comes back) must fail "cannot be checked"
 * at every one of those points. And a hand that lets go before the handle is gone (the dismiss most swipes make) lifts
 * 0 to 100 ms after the commit, while the handle runs: it passes, and the same faults fail there too.
 *
 * A strip that drifts at one steady speed is in live-drift-sweep.test.ts. The rules that wait for the page to stop on a designed pause, a value loop
 * or a sequence are in live-rest-sweep.test.ts and return-sweep.test.ts.
 */

const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-live-sweep-"));

afterAll(async () => {
  await closeBrowser();
  rmSync(dir, { recursive: true, force: true });
});

type Hand = { name: string; everyFrames: number; offsetMs: number };

/** The hands: one sample every 1, 2, 3 or 4 frames, with times on the frame grid and 5 ms off it. */
const hands: Hand[] = [
  { name: "every frame", everyFrames: 1, offsetMs: 0 },
  { name: "every 2nd frame (30 Hz)", everyFrames: 2, offsetMs: 0 },
  { name: "every 3rd frame (20 Hz)", everyFrames: 3, offsetMs: 0 },
  { name: "every 4th frame (15 Hz)", everyFrames: 4, offsetMs: 0 },
  { name: "every 2nd frame, 5 ms off the grid", everyFrames: 2, offsetMs: 5 },
  { name: "every 3rd frame, 5 ms off the grid", everyFrames: 3, offsetMs: 5 },
];

/** The synthetic drag's path (its first `frames` frames), logged once every `everyFrames` frames: only the logged samples exist. */
function logged({ everyFrames, offsetMs }: Hand, frames = 36): [number, number, number][] {
  const drag = syntheticInput("live")!.samples as [number, number, number][];
  const out: [number, number, number][] = [];
  for (let k = 0; k <= frames; k += everyFrames) out.push([drag[k]![0] + (k === 0 ? 0 : offsetMs), drag[k]![1], drag[k]![2]]);
  return out;
}

async function follows(name: string, samples: [number, number, number][]): Promise<string[]> {
  const p = await openPage(page(name), { input: samples });
  try {
    return await liveRules.find((r) => r.name === "follows")!.check(p, { kind: "live", input: { kind: "pointer", samples }, cuts: [] });
  } finally {
    await p.close();
  }
}

describe.concurrent("follows: honest followers pass under every hand", () => {
  const followers: [string, string][] = [
    ["a 1:1 follower", "live-good"],
    ["a smoothed follower", "live-springy"],
  ];
  for (const [label, name] of followers) {
    it.each(hands)(`${label} under a hand that moves $name`, async (hand) => {
      expect(await follows(name, logged(hand))).toEqual([]);
    });
  }
});

describe.concurrent("follows: a press held still", () => {
  // A hand that never changes place has no move to follow, so every frame of the drag counts: a value that moves on its
  // own under it passes, and one that does not fails as "no value moves". Held for as long as a flick and as the full drag.
  it.each([12, 36])("a value that moves under a press held for %i frames passes", async (frames) => {
    const held: [number, number, number][] = (syntheticInput("live")!.samples as [number, number, number][]).slice(0, frames + 1).map(([t]) => [t, 640, 360]);
    expect(await follows("live-drift", held)).toEqual([]);
    expect(await follows("live-good", held)).toEqual([expect.stringMatching(/^follows: no value moves while the pointer drags from \d+ to [\d.]+ ms$/)]);
  });
});

describe.concurrent("follows: planted faults fail under every hand", () => {
  // Half of the hand's moves are ignored.
  it.each(hands)("a page that ignores every second move fails under a hand that moves $name", async (hand) => {
    expect(await follows("live-skip-moves", logged(hand))).toEqual([expect.stringMatching(/^follows: the value that follows best, [xy], moves in only \d+% of the drag's frames; a live page follows the input in 80% or more$/)]);
  });

  // A 12-frame flick, so the 6 frames of lag are half of the drag or more: a slow hand leaves the dot at rest for all of it.
  it.each(hands)("a page that follows 100 ms late fails a 12-frame flick of a hand that moves $name", async (hand) => {
    expect(await follows("live-lag", logged(hand, 12))).toEqual([expect.stringMatching(/^follows: (the value that follows best, [xy], moves in only \d+% of the drag's frames|no value moves while the pointer drags from \d+ to \d+ ms)/)]);
  });

  it.each(hands)("a page that follows no move fails under a hand that moves $name", async (hand) => {
    expect(await follows("live-no-follow", logged(hand))).toEqual([expect.stringMatching(/^follows: no value moves while the pointer drags from \d+ to [\d.]+ ms$/)]);
  });
});

describe.concurrent("a hand that hovers before it presses", () => {
  for (const hover of HOVERS) {
    it.each(["live-good", "live-hit-test", "live-slider-x"])(`%s passes after a hover: ${hover.name}`, async (name) => {
      expect(await pressLines(page(name), hoverInput(hover))).toEqual([]);
    });

    it.each([
      ["live-no-follow", /^follows: no value moves while the pointer drags from 250 to 850 ms$/],
      ["live-skip-moves", /^follows: the value that follows best, [xy], moves in only \d+% of the drag's frames; /],
      ["live-zero-release", /^releaseSpeed: at release, [xy] leaves at -?\d+% of its speed in the drag's last frame; /],
      ["live-regrab-jump", /^regrab: [xy] jumps [\d.]+ in one frame on the press at /],
      ["live-regrab-ignored", /^regrab: the press at \(\d+, \d+\), 83 ms after the release grabs nothing: [xy] moves /],
    ])(`%s fails as with no hover: ${hover.name}`, async (name, line) => {
      const found = await pressLines(page(name), hoverInput(hover));
      expect(found).toContainEqual(expect.stringMatching(line));
      expect(found).toEqual(await pressLines(page(name), hoverInput(NO_HOVER)));
    });

    it(`a handle that shows only under the hover is grabbed: ${hover.name}`, async () => {
      expect(await pressLines(shownByHoverPage(dir), hoverInput(hover))).toEqual([]);
    });
  }
});

// The same drags in the page's own Chromium as in test/live-logs.test.ts, where each fault runs under each log too.
describe.concurrent("a drag as a recorder logs it", () => {
  for (const { name: log, held, input } of LOGS) {
    it.each(["live-good", "live-slider-x"])(`%s passes: ${log}`, async (name) => {
      expect(await pressLines(page(name), input)).toEqual([]);
    });
    it(`a release from rest ${held ? "passes" : "fails"}: ${log}`, async () => {
      expect(await pressLines(page("live-zero-release"), input)).toEqual(held ? [] : [expect.stringMatching(/^releaseSpeed: at release, [xy] leaves at /)]);
    });
  }
});

/** The commit's run-off speeds (px/s) and the ms the hand lifts after the handle is gone. */
const SPEEDS = [800, 1000, 1500, 2000, 3000];
const LIFTS = [0, 50, 100, 150, 200];
const points = SPEEDS.flatMap((speed, i) => LIFTS.map((lift, j) => ({ speed, lift, name: `a handle that runs off at ${speed} px/s, the hand lifting ${lift} ms later`, alt: (i + j) % 2 === 1 })));
/** The ms after the commit the hand lifts while the handle still runs: the press, 83 ms later, finds it on screen at 800 to 3000 px/s. */
const EARLY = [0, 20, 40, 60, 80];
const early = SPEEDS.flatMap((speed, i) =>
  EARLY.map((after, j) => ({ speed, after, lift: earlyLift(speed, after), name: `a handle that runs off at ${speed} px/s, the hand lifting ${after} ms after the commit`, alt: (i + j) % 2 === 1 })),
);

/** Each point behind its name, for `%s`: vitest cuts a `$name` at about 40 characters, and these names differ at their end. */
const named = <P extends { name: string }>(ps: P[]) => ps.map((p) => [p.name, p] as const);

/** The regrab rule on a commit page whose handle runs off at `speed`, and the notes it left. */
async function regrab(base: string, speed: number, lift: number, stopPx?: number): Promise<{ lines: string[]; notes: string[] }> {
  const samples = commitInput(speed, lift, stopPx);
  const input = { kind: "pointer" as const, samples };
  const p = await openPage(commitPage(dir, base, speed), { input: samples });
  const notes: string[] = [];
  try {
    const lines = await liveRules.find((r) => r.name === "regrab")!.check(p, { kind: "live", input, cuts: [], notes });
    return { lines, notes };
  } finally {
    await p.close();
  }
}

describe.concurrent("regrab: a commit that leaves the screen", () => {
  // A box wholly outside the viewport, and (every other point) a box of 1 by 1: both are gone.
  it.each(named(points))("passes with a note: %s", async (_, { speed, lift, alt }) => {
    const { lines, notes } = await regrab(alt ? "live-commit-hidden" : "live-commit", speed, lift);
    expect(lines).toEqual([]);
    expect(notes).toEqual([expect.stringMatching(/^regrab: dot, moved by x, is gone 83 ms after the release \(it left at [\d.]+ ms, in a frame where x moved\), so there is no handle to regrab mid-settle$/)]);
  });
});

describe.concurrent("regrab: a commit let go before the handle is gone", () => {
  it.each(named(early))("passes with a note: %s", async (_, { speed, lift, alt }) => {
    const { lines, notes } = await regrab(alt ? "live-commit-hidden" : "live-commit", speed, lift);
    expect(lines).toEqual([]);
    // The press, 83 ms on, finds the handle still running, or (the fastest runs, lifted last) just gone.
    expect(notes).toEqual([
      expect.stringMatching(
        /^regrab: dot, moved by x, (is still running 83 ms after the release and goes at [\d.]+ ms \(in a frame where x moved\), so the press grabs nothing and there is no handle to regrab mid-settle|is gone 83 ms after the release \(it left at [\d.]+ ms, in a frame where x moved\), so there is no handle to regrab mid-settle)$/,
      ),
    ]);
  });
});

describe.concurrent("regrab: what a commit must not excuse", () => {
  const CANNOT = /^regrab: x is at rest 83 ms after the release, so a regrab mid-settle cannot be checked$/;
  // A handle that stops on screen is let go that far along, 200 + STAY_PX px right of its rest; the others run the whole way.
  const faults: [string, string, number | undefined][] = [
    ["a handle that stops on screen, as one let go", "live-commit-stays", 200 + STAY_PX],
    ["a handle reported gone with no move of its value", "live-commit-vanish", 200 + STAY_PX],
    ["a spring-back whose handle rests on screen", "live-commit-springback", undefined],
    ["a commit whose page reports no objects", "live-commit-bare", undefined],
    ["a handle that blinks out at the release and is drawn again at rest", "live-commit-blink", undefined],
  ];
  for (const [label, base, stopPx] of faults) {
    it.each(named(points))(`${label} fails: %s`, async (_, { speed, lift }) => {
      const { lines, notes } = await regrab(base, speed, lift, stopPx);
      expect(lines).toEqual([expect.stringMatching(CANNOT)]);
      expect(notes).toEqual([]);
    });
  }
  // Let go while the handle still runs, the same faults do not pass: the press grabs nothing of a handle that is not gone.
  const NOT_GONE = /^regrab: (x is at rest 83 ms after the release, so a regrab mid-settle cannot be checked|the press at \(-?\d+, -?\d+\), 83 ms after the release grabs nothing: x moves [\d.]+ of its [\d.]+ to rest while the pointer holds still)$/;
  const earlyFaults = faults.filter(([, base]) => base !== "live-commit-blink");
  for (const [label, base, stopPx] of earlyFaults) {
    it.each(named(early))(`${label} fails when the hand lets go early: %s`, async (_, { speed, after }) => {
      const { lines, notes } = await regrab(base, speed, earlyLift(speed, after, stopPx), stopPx);
      expect(lines).toEqual([expect.stringMatching(NOT_GONE)]);
      expect(notes).toEqual([]);
    });
  }
});

// `reverses` judges what the scroll does to a value: the page with the scroll less the page without it. So a loop's phase when
// the scroll turns decides nothing, and a strip that both drifts and follows the scroll is still held to the scroll.
describe.concurrent("scrolling back reverses what the scroll did, on a page with a loop", { timeout: 120_000 }, () => {
  const PERIODS = [1.1, 1.3, 1.7, 2, 2.3, 2.7, 3.1, 3.5, 4, 5].map((periodS): Omit<ScrollLoop, "on"> => ({ periodS }));
  const SPEEDS = [5, 20, 95, 400].map((driftPxS): Omit<ScrollLoop, "on"> => ({ driftPxS }));
  const cases = [...PERIODS, ...SPEEDS].flatMap((m) => (["own", "shared"] as const).map((on): [string, ScrollLoop] => [`${m.driftPxS ? `a drift of ${m.driftPxS} px/s` : `a breath of ${m.periodS} s`}, ${on === "own" ? "beside the strip" : "on the strip itself"}`, { ...m, on }]));

  it.each(cases)("%s passes", async (_what, spec) => {
    expect(await ruleLines(scrollLoopPage(dir, spec), ["reverses"])).toEqual([]);
  });
  it.each(cases)("%s, with a strip that never comes back, fails", async (_what, spec) => {
    expect(await ruleLines(scrollLoopPage(dir, { ...spec, latched: true }), ["reverses"])).toEqual([expect.stringMatching(/^reverses: x moves /)]);
  });
  it.each([20, 95, 400])("a strip that drifts at %i px/s until the scroll holds it passes", async (speed) => {
    expect(await ruleLines(driftPage(dir, { kind: "scroll", speed }), ["reverses"])).toEqual([]);
  });
});
