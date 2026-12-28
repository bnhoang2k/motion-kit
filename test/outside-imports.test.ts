// A tool may load these files from a checkout, by path, and use these names. Some of them have no other user here than
// the tests, so a clean-up could remove one and nothing else would fail. Keep each name, in this file, with this
// extension.
import { describe, expect, it } from "vitest";
import * as bar from "../src/core/bar.ts";
import * as barGate from "../src/gate/bar-gate.ts";
import * as faults from "../src/gate/faults.ts";
import * as harness from "../src/gate/harness.ts";

const HELD: [file: string, module: Record<string, unknown>, names: Record<string, "function" | "string" | "object">][] = [
  ["src/gate/harness.ts", harness, { openPage: "function", closeBrowser: "function" }],
  ["src/gate/faults.ts", faults, { plantFault: "function", STANDARD_FAULTS: "object", LINEAR_FAULT: "string" }],
  ["src/gate/bar-gate.ts", barGate, { barGate: "function", toleranceFor: "function" }],
  ["src/core/bar.ts", bar, { motionRange: "function", evaluateMotion: "function" }],
];

describe("names that tools outside this repo import by path", () => {
  it.each(HELD)("%s keeps them", (_file, module, names) => {
    expect(Object.fromEntries(Object.keys(names).map((name) => [name, typeof module[name]]))).toEqual(names);
  });
});
