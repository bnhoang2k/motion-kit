import path from "node:path";
import { expect } from "vitest";
import { kindGate, type KindVerdict } from "../../src/gate/kind-gate.ts";
import { clockGapRun } from "../../src/gate/self-checks.ts";

// What more than one of the browser suite's files reads.

export const PAGES = path.resolve(import.meta.dirname, "../fixtures/gate-pages/kinds");
export const LOOP_PAGES = path.resolve(import.meta.dirname, "../fixtures/gate-pages/loops");
/** A fixture page of PAGES, by its name. */
export const page = (name: string) => path.join(PAGES, name.endsWith(".html") ? name : `${name}.html`);

/** The names of the checks that report a failure: each line starts with its check's name. */
export const failing = (v: KindVerdict) => [...new Set(v.failures.map((f) => f.slice(0, f.indexOf(":"))))].sort();

/** A line that says the gate did not read the page, so the rules it would be judged by did not run. */
const UNREAD = /^(kind|noHook|zeroFrames|values):|could not run/;
/**
 * `v`, or a throw when the gate could not read the page. A test that keeps one rule's lines and expects none goes through
 * it: on a page that was never read, that list is empty too.
 */
export function readable<V extends { failures: string[] }>(v: V): V {
  const unread = v.failures.filter((f) => UNREAD.test(f));
  if (unread.length > 0) throw new Error(`the gate could not read the page: ${unread.join("; ")}`);
  return v;
}

/**
 * The lines of the named rules on `file`: the gate runs those rules alone (kindGate's `only`). For a test that reads one
 * rule's lines, so the other rules' live runs are not played for nothing. It says nothing of the other rules: a row that
 * claims "fails only" or "passes" runs the whole gate.
 */
export async function linesOf(file: string, ...rules: string[]): Promise<string[]> {
  const v = readable(await kindGate(file, { only: rules.filter((r) => r !== "span") }));
  return v.failures.filter((f) => rules.includes(f.slice(0, f.indexOf(":"))));
}

/** The clock-gap check on `page`, both parts at once. */
export const clockGap = async (...args: Parameters<typeof clockGapRun>) => (await clockGapRun(...args))();

/** The rules a failure line's pattern names: `/^envelope: ...$/`, or `/^(span|loopStopsAtRest): .../`. */
function rulesIn(line: RegExp): string[] {
  const names = /^\^(?:(\w+)|\((\w+(?:\|\w+)*)\)):/.exec(line.source)?.slice(1).find(Boolean)?.split("|");
  if (!names) throw new Error(`the pattern ${String(line)} does not start with a rule's name`);
  return names;
}

/** Expects a failure line that matches `line` on `file`, from the rule that `line` names, or from one of `rules`. */
export async function expectFault(file: string, line: RegExp, rules = rulesIn(line)): Promise<void> {
  expect(await linesOf(file, ...rules)).toEqual(expect.arrayContaining([expect.stringMatching(line)]));
}

export const KINDS = ["live", "scroll"] as const;
export const STILL_MOVING = /^loopStopsAtRest: the page is still moving 5 s after (its sequence|the input) ends$/;
export const RAF = /^loopStopsAtRest: \d+ rAF callbacks ran in the second after the page came to rest$/;
export const NO_PAUSE = /^pausesOffScreen: \d+ rAF callbacks ran in the 500 ms after the page went off screen; the loop pauses off screen$/;
