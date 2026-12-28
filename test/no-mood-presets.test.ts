import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/core/defaults.ts";

// Removed in 0.6.0: a page takes its motion from the example it copies, never a mood word.
const REMOVED = /\b(calm|sleek|snappy|whimsical)\b/;
const SCANNED = ["src", "lab", "blender", "AGENTS.md", "REFERENCE.md", "README.md"];

function files(p: string): string[] {
  if (!statSync(p).isDirectory()) return [p];
  return readdirSync(p).flatMap((n) => (n === "node_modules" || n === "__pycache__" ? [] : files(path.join(p, n))));
}

describe("the four mood presets stay gone", () => {
  it("ships exactly one built-in preset, named default", () => {
    expect(Object.keys(DEFAULTS.feels)).toEqual(["default"]);
  });

  it("names none of them in code or docs", () => {
    const hits = SCANNED.flatMap(files).flatMap((f) =>
      readFileSync(f, "utf8").split("\n").flatMap((line, i) => (REMOVED.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [])),
    );
    expect(hits).toEqual([]);
  });
});
