import { describe, expect, it } from "vitest";
import type { Fault } from "../src/gate/faults.ts";
import type { Verdict } from "../src/gate/verdict.ts";
import { notCaught } from "./bars/bar-gate-suite.ts";

/**
 * A bar's fault test proves that the gate catches a fault only when the failure comes from the check that measures what
 * the fault changes. A page that the fault only broke fails too, so notCaught must refuse it. No browser: made verdicts.
 */

const failed = (...failures: string[]): Verdict => ({ status: "failed", failures });
const OWN: Fault = { own: "the ring never fades" };
/** What a page that throws while it loads, or draws none of what the trace names, fails with. */
const BROKEN = ["noHook: the page has no __seek hook", "zeroFrames: 0 of 90 frames hold a value", "missingChannel: ring", "emptySelector: no element matches .ring", "trace.json: no such file"];

describe("a planted fault counts as caught only by a check that measures it", () => {
  it.each<[Fault, string]>([
    ["linear", "trace: x is 12 px off at 200 ms"],
    ["linear", "events: land comes 90 ms late"],
    ["dial25", "trace: x is 12 px off at 200 ms"],
    ["reducedIgnored", "reducedMotion: x moves for 400 ms"],
    [OWN, "trace: ring is 1 off at 900 ms"],
    [OWN, "realClockGap: x moves 80 in the frame after a gap of 250 ms; its one-frame budget is 20"],
  ])("%j caught by '%s'", (fault, line) => {
    expect(notCaught(fault, failed(line))).toBeNull();
    // Beside a line of a page that could not be read, the right check still counts.
    expect(notCaught(fault, failed(BROKEN[0]!, line))).toBeNull();
  });

  const faults: Fault[] = ["linear", "dial25", "reducedIgnored", OWN];
  it.each(faults.flatMap((f) => BROKEN.map((line) => [f, line] as const)))("%j is not caught by '%s'", (fault, line) => {
    expect(notCaught(fault, failed(line))).toMatch(/^caught by [\w.]+, not by /);
  });

  it("a standard fault is not caught by another check than its own", () => {
    expect(notCaught("reducedIgnored", failed("trace: x is 12 px off at 200 ms"))).toBe("caught by trace, not by reducedMotion");
    expect(notCaught("linear", failed("reducedMotion: x moves for 400 ms"))).toBe("caught by reducedMotion, not by trace or events");
  });

  it("a page that passes, or whose check could not run, is not caught", () => {
    expect(notCaught(OWN, { status: "passed", failures: [] })).toBe("passed, caught by no check");
    expect(notCaught(OWN, { status: "partial", failures: ["trace: could not run: the page crashed"] })).toBe("partial, caught by trace");
  });
});
