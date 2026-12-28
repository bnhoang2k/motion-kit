/**
 * The fixed verdict every gate check ends with. `passed` means every check ran and none failed.
 * `failed` means a check reported a failure. `partial` means a check could not run, so the run
 * cannot vouch for the page. A partial run never passes.
 */
export type Verdict = {
    status: "passed" | "partial" | "failed";
    failures: string[];
};
/**
 * A wait on a live page that a check has set up: it returns the failures the page shows. Each call plays a fresh page.
 * `found` holds what the check found before it, which no live run changes. With `once` a failure it returns stands after
 * one run: what the run reads does not hang on the pace of the machine (the console). `leansOn` names an earlier check
 * whose failure this run leaves to it: when that check fails first and then passes, this one has judged nothing.
 */
export type LiveRun = (() => Promise<string[]>) & {
    found?: string[];
    once?: boolean;
    leansOn?: string;
};
/**
 * One check: it returns its failures, one line each, and an empty list when it passes. A check that waits on a live page
 * returns the wait instead, and runChecks plays it beside the others.
 */
export type Check = () => string[] | LiveRun | Promise<string[] | LiveRun>;
interface VerdictIo {
    out(s: string): void;
    err(s: string): void;
}
/**
 * Prints each failure line to `err`, then exactly one verdict line to `out`: `passed`, `partial`
 * or `failed: n`. Returns the exit code, which is 0 only for `passed`. A verdict marked `passed`
 * that holds failures prints and exits as `failed`.
 */
export declare function printVerdict(v: Verdict, io?: VerdictIo): number;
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
export declare function runChecks(checks: Record<string, Check>, { untilFailed, notes }?: {
    untilFailed?: boolean;
    notes?: string[];
}): Promise<Verdict>;
export {};
