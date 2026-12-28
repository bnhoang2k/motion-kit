import type { Reporter, TestModule } from "vitest/node";

/**
 * Holds the browser run to its time. Each whole run ends with its slowest tests, and fails, by name, for a test or a file
 * that takes too long, so a slow one is found on the day it lands and not when the run has doubled. The limits are for a
 * machine of 4 cores with nothing else to do, with room above the slowest of today.
 *
 * When a file is over: cut it by whole top-level describe blocks and name the new one in SWEEPS (vitest.bars.config.ts).
 * When a test is over: run the rules it reads alone (linesOf in gate-shared.ts), or make its page end sooner.
 */

/** The longest one test may take, in s. */
export const TEST_LIMIT_S = 45;
/** The longest one file may take, in s: files run side by side, so a longer one holds the whole run while the others idle. */
export const FILE_LIMIT_S = 360;
const LIMITS = { testS: TEST_LIMIT_S, fileS: FILE_LIMIT_S };
/** How many of the slowest tests a run prints. */
const SHOWN = 10;

/** How long one test or file took, in s. */
export type Took = { name: string; s: number };

/** The lines for the tests and files over their limit, the slowest first. */
export function overLimits(tests: Took[], files: Took[], { testS, fileS } = LIMITS): string[] {
  const over = (what: string, all: Took[], limit: number) =>
    all.filter((t) => t.s > limit).sort((a, b) => b.s - a.s).map((t) => `too slow: the ${what} ${t.name} took ${t.s.toFixed(1)} s; the limit is ${limit} s`);
  return [...over("file", files, fileS), ...over("test", tests, testS)];
}

export class TimeLimits implements Reporter {
  private readonly limits: typeof LIMITS;
  constructor(limits = LIMITS) {
    this.limits = limits;
  }
  onTestRunEnd(modules: ReadonlyArray<TestModule>): void {
    const files = modules.map((m) => ({ name: m.relativeModuleId, s: m.diagnostic().duration / 1000 }));
    const tests = modules.flatMap((m) => [...m.children.allTests()].map((t) => ({ name: `${m.relativeModuleId} > ${t.fullName}`, s: (t.diagnostic()?.duration ?? 0) / 1000 })));
    if (tests.length === 0) return;
    const slowest = [...tests].sort((a, b) => b.s - a.s).slice(0, SHOWN);
    console.log(`\nThe slowest tests:\n${slowest.map((t) => `  ${t.s.toFixed(1).padStart(5)} s  ${t.name}`).join("\n")}`);
    const over = overLimits(tests, files, this.limits);
    if (over.length === 0) return;
    console.log(`\n${over.join("\n")}\n`);
    process.exitCode = 1;
  }
}
