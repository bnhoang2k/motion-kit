import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";
import { TimeLimits } from "./test/bars/time-limits.ts";

// The browser suites: the gate harness and its self-checks, each bar's gate, and the gate of each
// test bar under test/fixtures/bars. They need Playwright's Chromium, so they run under
// `pnpm test:bars`, apart from `pnpm test`.
//
// A gate of one page takes 3 to 60 s and keeps about half a core busy: the rest is waiting on the real clock (input
// replayed at speed, off-screen and resume windows, frames the page draws live). So the big files run their tests side by
// side (test/bars-concurrency.test.ts holds them to it), at most `maxConcurrency` at once per file, and `maxWorkers` files
// at a time (`poolFor`).
//
// Two projects run one after the other (`sequence.groupOrder`). A bar's gate plays its live pages, up to three
// at once, at the real clock: they keep their pace (and the test its 60 s) only while no sweep takes the cores, and the
// slowest needs most of the 60 even then. So the
// bars' gates, the harness checks and every other file run first, and the big files (the sweeps) run after them.
// A file added under test/bars lands in the first group unless it is named in `SWEEPS`. One file runs in one worker, so
// the sweeps are cut into files of about equal test time: a much longer one holds the whole run while the others idle.
// Each run prints its slowest tests, and fails when a test or a file is over its limit (test/bars/time-limits.ts).

/**
 * The big files of test/bars, by name, the longest first: they start in this order (`LongestFirst`).
 * test/bars-concurrency.test.ts holds each to the rules of a big file.
 */
export const SWEEPS = [
  "measured-sweep", "kind-gate", "unmeasured-sweep", "live-drift-sweep", "return-sweep", "live-rest-sweep", "style-sweep",
  "caused-loop-sweep", "kind-gate-jumps", "kind-gate-drawn", "caused-sweep", "style-input-sweep", "object-fix-sweep",
  "kind-gate-rest", "object-sweep", "loop-sweep", "declared-sweep", "live-sweep",
];
const sweeps = SWEEPS.map((name) => `test/bars/${name}.test.ts`);

/**
 * How many files at a time each project runs, and how many tests at a time each of the sweeps' files does, on a machine of
 * `cores` cores. The sweeps get two gates a core, in 5 files at most (there are few more). A gate times out when the cores
 * are busy, so neither grows past what the cores carry. A bar's file runs one test at a time, so more of
 * those go at once, and a third of the cores stays free for the live pages of its gate.
 * `workers` is how many files Vitest runs at a time whatever this says, when `VITEST_MAX_WORKERS` is set: the sweeps then
 * run fewer or more tests a file, so there are still two gates a core.
 */
export function poolFor(cores: number, workers?: number) {
  const files = workers ?? Math.max(1, Math.min(5, Math.floor(cores / 2)));
  return {
    gates: { maxWorkers: workers ?? Math.max(1, Math.min(8, Math.floor((cores * 2) / 3))) },
    sweeps: { maxWorkers: files, maxConcurrency: Math.max(1, Math.min(8, Math.ceil((cores * 2) / files))) },
  };
}

const count = (given: string | undefined) => (/^[1-9]\d*$/.test(given ?? "") ? Number(given) : undefined);

/**
 * The pool for this run. A job queue that shares the machine out says how many cores the run may use in `HEAVY_CORES`, and
 * how many workers in `VITEST_MAX_WORKERS`. With neither, the run takes the whole machine.
 */
export function poolHere(env: Record<string, string | undefined> = process.env, machine = os.availableParallelism()) {
  return poolFor(Math.min(machine, count(env.HEAVY_CORES) ?? machine), count(env.VITEST_MAX_WORKERS));
}

/**
 * Starts the sweeps longest first. A long file that starts last runs on alone while the other workers stand idle, and
 * in a fresh checkout vitest knows no times: it goes by file size, which says little about a sweep.
 */
class LongestFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]) {
    const rank = (f: TestSpecification) => SWEEPS.indexOf(path.basename(f.moduleId, ".test.ts"));
    return (await super.sort(files)).sort((a, b) => rank(a) - rank(b));
  }
}

const pool = poolHere();

export default defineConfig({
  test: {
    environment: "node",
    reporters: ["default", new TimeLimits()],
    sequence: { sequencer: LongestFirst },
    testTimeout: 60_000,
    hookTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: "gates",
          ...pool.gates,
          include: ["test/bars/**/*.test.ts", "bars/*/gate.test.ts", "test/fixtures/bars/*/gate.test.ts"],
          exclude: sweeps,
          sequence: { groupOrder: 1 },
        },
      },
      { extends: true, test: { name: "sweeps", ...pool.sweeps, include: sweeps, sequence: { groupOrder: 2 } } },
    ],
  },
});
