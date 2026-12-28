import { describe, expect, it } from "vitest";
import { FAULTS, HONEST, jumpSweep, KNOWN } from "./jump-cases.ts";

/** Part 1 of the jump sweep (jump-cases.ts says what it covers), and the checks on the whole list of rows. */
jumpSweep(1);

describe("the jump sweep's own rows", () => {
  it("every row has its own name, and every known limit names a row", () => {
    const names = [...HONEST, ...FAULTS].map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...KNOWN.keys()].filter((n) => !names.includes(n))).toEqual([]);
  });
});
