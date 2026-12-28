import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import barsConfig, { poolFor, poolHere, SWEEPS as BIG } from "../vitest.bars.config.ts";
import { readable } from "./bars/gate-shared.ts";

/**
 * The browser suites wait on the real clock more than they use the CPU (a gate of one page keeps about half a core busy).
 * One test at a time leaves the machine idle, so the big files run their tests side by side, and
 * `poolFor` in vitest.bars.config.ts says how many. This guard reads the sources, so `pnpm test` checks it
 * without a browser:
 *
 * - every top-level `describe` of a big file is `describe.concurrent` (or `{ concurrent: false }`, with a reason), so a block added
 *   later does not quietly run one test at a time, or not at all (`describe.sequential`, `.skip` and `.only` do not pass);
 * - a test that closes the shared browser (`closeBrowser()`, or the `gate` and `sheet` commands, which close it when they end) sits in a top-level describe with `{ concurrent: false }`.
 *   vitest runs such a block alone, between the concurrent blocks at its own level, and a block deeper down would still
 *   run beside the other top-level blocks and close the browser under them.
 *
 * - every big file imports `./sweep-priority.ts`, which lowers the priority of its worker and the browser it starts. The
 *   sweeps take as much CPU as they are given; this covers a bar's gate run by hand beside one, and other work on the
 *   machine.
 *
 * - the big files run as a project of their own, in a later group than every other file (`sequence.groupOrder`), so a bar's
 *   gate, which keeps its 60 s only on a machine with free cores, never runs beside a sweep.
 *
 * - no two tests of one file share a full name: runs are compared by name, and a red row has to say which case failed.
 *
 * The other files of the first group are free to choose. harness.test.ts runs side by side too; the one block that mocks
 * modules (`vi.resetModules`), which no sibling test may share a worker with, is in playwright-missing.test.ts. Each bar's
 * gate.test.ts and bar-gate.test.ts run one test at a time.
 */

const ROOT = path.resolve(import.meta.dirname, "..");
const source = (name: string) => readFileSync(path.join(ROOT, "test/bars", `${name}.test.ts`), "utf8").split("\n");

/** True for a line that opens a top-level block whose tests run one at a time, or not at all, and does not say why. */
const unexplained = (line: string) =>
  /^describe\b/.test(line) && !/^describe\.concurrent(\.each)?\(/.test(line) && !(/^describe(\.each)?\(/.test(line) && /concurrent: false/.test(line));

describe("the browser suites run their tests side by side", () => {
  it("vitest.bars.config.ts sizes the run by the machine: about two gates a core in the big files, and no more than 5 files of 8", () => {
    const at = (cores: number) => [poolFor(cores).gates.maxWorkers, poolFor(cores).sweeps.maxWorkers, poolFor(cores).sweeps.maxConcurrency];
    expect([1, 2, 4, 6, 8, 10, 12, 16, 64].map(at)).toEqual([[1, 1, 2], [1, 1, 4], [2, 2, 4], [4, 3, 4], [5, 4, 4], [6, 5, 4], [8, 5, 5], [8, 5, 7], [8, 5, 8]]);
    const { projects } = barsConfig.test as unknown as { projects: { test: object }[] };
    const pool = poolHere();
    expect(projects.map((p) => p.test)).toMatchObject([{ name: "gates", ...pool.gates }, { name: "sweeps", ...pool.sweeps }]);
  });

  it("vitest.bars.config.ts keeps to the cores a job queue gives the run, with two gates a core at any number of workers", () => {
    const at = (env: Record<string, string>, machine: number) => {
      const { gates, sweeps } = poolHere(env, machine);
      return [gates.maxWorkers, sweeps.maxWorkers, sweeps.maxConcurrency];
    };
    // A share of a 16-core machine is sized as a machine of that many cores.
    expect(at({ HEAVY_CORES: "6" }, 16)).toEqual([4, 3, 4]);
    expect(at({ HEAVY_CORES: "6", VITEST_MAX_WORKERS: "4" }, 16)).toEqual([4, 4, 3]);
    expect(at({ HEAVY_CORES: "6", VITEST_MAX_WORKERS: "6" }, 16)).toEqual([6, 6, 2]);
    expect(at({ HEAVY_CORES: "2", VITEST_MAX_WORKERS: "1" }, 16)).toEqual([1, 1, 4]);
    // More cores than the machine has, or no number, change nothing.
    for (const HEAVY_CORES of ["64", "", "0", "many"]) expect(at({ HEAVY_CORES }, 16)).toEqual(at({}, 16));
  });

  it("vitest.bars.config.ts runs with the pool of the job queue it is loaded in", async () => {
    vi.stubEnv("HEAVY_CORES", "1");
    vi.stubEnv("VITEST_MAX_WORKERS", "3");
    vi.resetModules();
    try {
      const { default: config } = await import("../vitest.bars.config.ts");
      const { projects } = config.test as unknown as { projects: { test: object }[] };
      expect(projects.map((p) => p.test)).toMatchObject([{ name: "gates", maxWorkers: 3 }, { name: "sweeps", maxWorkers: 3, maxConcurrency: 1 }]);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("vitest.bars.config.ts keeps the 60 s test timeout", () => {
    const config = readFileSync(path.join(ROOT, "vitest.bars.config.ts"), "utf8");
    expect(config).toMatch(/testTimeout:\s*60_000/);
    expect(config).toMatch(/hookTimeout:\s*60_000/);
  });

  // The other way round from the checks below, so a file cannot drop out of the list and out of them with it.
  it("every test file that lowers its priority is in the list of big files", () => {
    const files = readdirSync(path.join(ROOT, "test/bars")).filter((f) => f.endsWith(".test.ts")).map((f) => f.slice(0, -".test.ts".length));
    expect(files.filter((name) => source(name).includes('import "./sweep-priority.ts";')).sort()).toEqual([...BIG].sort());
  });

  it.each(BIG)("%s: runs at a lower priority than the bars' gates", (name) => {
    expect(source(name).filter((line) => line === 'import "./sweep-priority.ts";')).toHaveLength(1);
  });

  it("a top-level describe passes when it is concurrent, or says concurrent: false; a sequential, skipped or only one does not", () => {
    const pass = ['describe.concurrent("a", () => {', "describe.concurrent.each(KINDS)(", 'describe("a", { concurrent: false }, () => {', 'describe.each(KINDS)("%s", { concurrent: false }, () => {', '  describe("nested", () => {'];
    const fail = ['describe("a", () => {', "describe.each(KINDS)(", 'describe.sequential("a", () => {', "describe.sequential.each(KINDS)(", 'describe.skip("a", () => {', 'describe.only("a", { concurrent: false }, () => {', 'describe.concurrent.skip("a", () => {'];
    expect(pass.filter(unexplained)).toEqual([]);
    expect(fail.filter((line) => !unexplained(line))).toEqual([]);
  });

  it.each(BIG)("%s: every top-level describe is concurrent or says why not", (name) => {
    const plain = source(name)
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => unexplained(line));
    expect(plain.map(({ n, line }) => `${name}.test.ts:${n} ${line.slice(0, 60)}`)).toEqual([]);
  });

  it.each(BIG)("%s: a test that closes the shared browser sits in a top-level describe with concurrent: false", (name) => {
    const lines = source(name);
    const stray: string[] = [];
    lines.forEach((line, i) => {
      if (!/closeBrowser\(\)|\brun\(\["(gate|sheet)"/.test(line) || /^\s*import /.test(line)) return;
      // The lines that open the blocks around this one, found by indent, innermost first.
      const openers: { at: number; text: string }[] = [];
      let indent = line.search(/\S/);
      for (let j = i - 1; j >= 0; j--) {
        const at = lines[j]!.search(/\S/);
        if (at >= 0 && at < indent) {
          openers.push({ at, text: lines[j]!.trim() });
          indent = at;
        }
      }
      const inHook = /^(afterAll|beforeAll)\(/.test(openers[0]?.text ?? "");
      const alone = openers.some((o) => o.at === 0 && /^describe\b.*\{ concurrent: false/.test(o.text));
      if (!inHook && !alone) stray.push(`${name}.test.ts:${i + 1}`);
    });
    expect(stray).toEqual([]);
  });

  it("the big files are a project that runs after every other file, so no bar's gate runs beside a sweep", () => {
    type Project = { test: { name: string; include: string[]; sequence?: { groupOrder?: number } } };
    const projects = (barsConfig.test as unknown as { projects?: Project[] }).projects ?? [];
    const sweeps = projects.filter((p) => BIG.every((name) => p.test.include.includes(`test/bars/${name}.test.ts`)));
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0]!.test.include).toHaveLength(BIG.length);
    const others = projects.filter((p) => p !== sweeps[0]);
    expect(others.length).toBeGreaterThan(0);
    const order = (p: Project) => p.test.sequence?.groupOrder ?? 0;
    for (const p of others) expect(order(p)).toBeLessThan(order(sweeps[0]!));
  });

  it("a browser test file that is not a big file runs in the first group, so a new file does not fall out", () => {
    type Project = { test: { include: string[]; exclude?: string[] } };
    const projects = (barsConfig.test as unknown as { projects?: Project[] }).projects ?? [];
    const rest = projects.find((p) => !BIG.every((name) => p.test.include.includes(`test/bars/${name}.test.ts`)));
    expect(rest?.test.include).toEqual(expect.arrayContaining(["test/bars/**/*.test.ts", "bars/*/gate.test.ts", "test/fixtures/bars/*/gate.test.ts"]));
    expect([...(rest?.test.exclude ?? [])].sort()).toEqual(BIG.map((name) => `test/bars/${name}.test.ts`).sort());
  });
});

describe("a browser test that keeps one rule's lines throws on a page the gate could not read", () => {
  it.each(["kind: the page names no kind", "noHook: the page has no window.__seek", "zeroFrames: 0 of 60 frames hold a value", "values: x is missing at 0 ms", "span: could not run: boom"])("throws on %s", (line) => {
    expect(() => readable({ failures: ["audit: a literal", line] })).toThrow(line);
  });

  it("gives back a verdict whose lines are all rule verdicts", () => {
    const v = { failures: ["audit: a literal", "span: a value still moves", "reducedMotion: the page moves"] };
    expect(readable(v)).toBe(v);
  });
});

type Listed = { name: string; file: string };

/** The full names that more than one test of one file has, as "file: name". */
function sharedNames(tests: Listed[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const t of tests) {
    const key = `${path.relative(ROOT, t.file)}: ${t.name}`;
    (seen.has(key) ? twice : seen).add(key);
  }
  return [...twice];
}

describe("every browser test has a name of its own", () => {
  it("a name two tests of one file have is found, and one that two files have is not", () => {
    const [a, b] = [path.join(ROOT, "a.ts"), path.join(ROOT, "b.ts")];
    expect(sharedNames([{ file: a, name: "x" }, { file: a, name: "y" }, { file: b, name: "x" }, { file: a, name: "x" }])).toEqual(["a.ts: x"]);
  });

  // `vitest list` collects the names, so tables and templates read as they run. It starts no browser.
  it("no two tests of one file share a full name", async () => {
    // Collecting runs each file's describe blocks, which make temp folders that only a run removes: give them one to go.
    const tmp = mkdtempSync(path.join(os.tmpdir(), "motion-kit-names-"));
    try {
      const out = path.join(tmp, "list.json");
      const args = [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "list", "--config", "vitest.bars.config.ts", "--staticParse=false", `--json=${out}`];
      await promisify(execFile)(process.execPath, args, { cwd: ROOT, env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp } });
      const tests = JSON.parse(readFileSync(out, "utf8")) as Listed[];
      expect(tests.length).toBeGreaterThan(1000);
      expect(sharedNames(tests)).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 120_000);
});
