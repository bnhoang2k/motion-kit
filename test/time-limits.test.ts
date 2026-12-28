import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import barsConfig from "../vitest.bars.config.ts";
import { FILE_LIMIT_S, overLimits, TEST_LIMIT_S, TimeLimits } from "./bars/time-limits.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("the browser run's time limits (test/bars/time-limits.ts)", () => {
  it("names each test and file over its limit, the slowest first, and none at it", () => {
    const at = (name: string, s: number) => ({ name, s });
    expect(overLimits([at("a", TEST_LIMIT_S), at("b", 45.4), at("c", 51.26)], [at("f", FILE_LIMIT_S), at("g", 514)])).toEqual([
      "too slow: the file g took 514.0 s; the limit is 360 s",
      "too slow: the test c took 51.3 s; the limit is 45 s",
      "too slow: the test b took 45.4 s; the limit is 45 s",
    ]);
  });

  it("the browser run uses them", () => {
    expect((barsConfig.test as { reporters: unknown[] }).reporters).toEqual(["default", expect.any(TimeLimits)]);
  });

  // The planted fault: a run whose every test passes, one of them over a limit of 0.05 s, must exit 1 and name it.
  it.each([
    [0.05, 1, ["too slow: the file slow.test.ts took", "too slow: the test slow.test.ts > waits took"]],
    [30, 0, []],
  ])("a run with a limit of %f s ends with exit code %i", async (limit, code, lines) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "motion-kit-limits-"));
    try {
      symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"));
      writeFileSync(path.join(dir, "slow.test.ts"), 'import { it } from "vitest";\nit("waits", () => new Promise((done) => setTimeout(done, 200)));\nit("is quick", () => {});\n');
      writeFileSync(
        path.join(dir, "vitest.config.ts"),
        `import { TimeLimits } from ${JSON.stringify(path.join(ROOT, "test/bars/time-limits.ts"))};\nexport default { test: { reporters: [new TimeLimits({ testS: ${limit}, fileS: ${limit} })] } };\n`,
      );
      const run = await promisify(execFile)(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run"], { cwd: dir }).then(
        (r) => ({ code: 0, out: r.stdout }),
        (e: { code: number; stdout: string }) => ({ code: e.code, out: e.stdout }),
      );
      expect(run.out).toContain("The slowest tests:\n");
      expect(run.out.split("\n").filter((l) => l.startsWith("too slow:"))).toEqual(lines.map((l) => expect.stringContaining(l)));
      expect(run.code).toBe(code);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
