/**
 * The fixed verdict every gate check ends with. `passed` means every check ran and none failed.
 * `failed` means a check reported a failure. `partial` means a check could not run, so the run
 * cannot vouch for the page. A partial run never passes.
 */
export type Verdict = { status: "passed" | "partial" | "failed"; failures: string[] };

/**
 * A wait on a live page that a check has set up: it returns the failures the page shows. Each call plays a fresh page.
 * `found` holds what the check found before it, which no live run changes. With `once` a failure it returns stands after
 * one run: what the run reads does not hang on the pace of the machine (the console). `leansOn` names an earlier check
 * whose failure this run leaves to it: when that check fails first and then passes, this one has judged nothing.
 */
export type LiveRun = (() => Promise<string[]>) & { found?: string[]; once?: boolean; leansOn?: string };

/**
 * One check: it returns its failures, one line each, and an empty list when it passes. A check that waits on a live page
 * returns the wait instead, and runChecks plays it beside the others.
 */
export type Check = () => string[] | LiveRun | Promise<string[] | LiveRun>;

/** The live runs played at once. A live page mostly waits, so on most machines three keep the pace of one. */
const LIVE_AT_ONCE = 3;

interface VerdictIo {
  out(s: string): void;
  err(s: string): void;
}

const STD_IO: VerdictIo = {
  out: (s) => void process.stdout.write(s),
  err: (s) => void process.stderr.write(s),
};

/** Exit codes: 0 passed, 1 failed or partial. Exit 2 stays free for "cannot start" (usage, Playwright missing). */
const EXIT = { passed: 0, failed: 1, partial: 1 } as const;

/**
 * Prints each failure line to `err`, then exactly one verdict line to `out`: `passed`, `partial`
 * or `failed: n`. Returns the exit code, which is 0 only for `passed`. A verdict marked `passed`
 * that holds failures prints and exits as `failed`.
 */
export function printVerdict(v: Verdict, io: VerdictIo = STD_IO): number {
  const status = v.status === "passed" && v.failures.length > 0 ? "failed" : v.status;
  for (const f of v.failures) io.err(`${f}\n`);
  io.out(status === "failed" ? `failed: ${v.failures.length}\n` : `${status}\n`);
  return EXIT[status];
}

/**
 * Runs every check in order, then the live runs they set up, LIVE_AT_ONCE at a time, and collects the failures in the
 * order of the checks. The live runs wait until the other checks are done, so no work of the gate's own slows a page that
 * is judged on the real clock. The runs beside it can: so a live run that fails or throws beside others is played once
 * more, alone, and that run counts. When it passes, the first run's failures go to `notes`: they may be the machine's, or a
 * fault that shows on some loads only. A check that throws adds the line `<name>: could not run: <first line of its message>` and makes the
 * run `partial`, whatever the other checks found. A run with no checks is `partial` too: it cannot pass on nothing.
 *
 * With `untilFailed` it plays the live runs one at a time and stops at the first check that fails. The page has failed,
 * but the lines are only that check's, and a later check that could not run goes unseen.
 */
export async function runChecks(checks: Record<string, Check>, { untilFailed = false, notes = [] }: { untilFailed?: boolean; notes?: string[] } = {}): Promise<Verdict> {
  const names = Object.keys(checks);
  if (names.length === 0) return { status: "partial", failures: ["no checks ran"] };
  const results = new Map<string, { lines: string[]; threw: boolean }>();
  const isDone = () => untilFailed && [...results.values()].some((r) => r.lines.length > 0);
  /** What `fn` returns, or null when it threw: the line in `results` then stands for the check. */
  const attempt = async <T>(name: string, fn: () => T | Promise<T>, found: string[] = []): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).split("\n")[0];
      results.set(name, { lines: [...found, `${name}: could not run: ${message}`], threw: true });
      return null;
    }
  };
  const live: [name: string, run: LiveRun][] = [];
  for (const name of names) {
    if (isDone()) break;
    const got = await attempt(name, checks[name]!);
    if (typeof got === "function") live.push([name, got]);
    else if (got) results.set(name, { lines: got, threw: false });
  }
  /** Plays one live run. `kept` stands beside the line of a run that throws. */
  const play = async ([name, run]: [string, LiveRun], kept = run.found) => {
    const lines = await attempt(name, run, kept);
    if (lines) results.set(name, { lines: [...(run.found ?? []), ...lines], threw: false });
  };
  const atOnce = untilFailed ? 1 : LIVE_AT_ONCE;
  const waiting = [...live];
  const player = async () => {
    for (let next = waiting.shift(); next && !isDone(); next = waiting.shift()) await play(next);
  };
  await Promise.all(Array.from({ length: atOnce }, player));
  if (atOnce > 1 && live.length > 1) {
    const cleared = new Set<string>();
    for (const [name, run] of live) {
      const first = results.get(name)!;
      const own = run.found?.length ?? 0;
      const failed = first.lines.length > own && (!run.once || first.threw);
      if (!failed && !cleared.has(run.leansOn!)) continue;
      await play([name, run], first.threw ? run.found : first.lines);
      if (!failed || results.get(name)!.lines.length > own) continue;
      cleared.add(name);
      notes.push(...first.lines.slice(own).map((l) => `note: ${l} (once, beside the other live pages; alone it passed)`));
    }
  }
  const all = names.flatMap((name) => results.get(name) ?? []);
  const failures = all.flatMap((r) => r.lines);
  const status = all.some((r) => r.threw) ? "partial" : failures.length > 0 ? "failed" : "passed";
  return { status, failures };
}
