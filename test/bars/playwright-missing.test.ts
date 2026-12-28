import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// Module mocks (`vi.resetModules`, `vi.doMock`) reach every test of their worker, so this block has a file of its own:
// harness.test.ts runs its tests side by side.

const page = (name: string) => path.resolve(import.meta.dirname, "../fixtures/gate-pages", `${name}.html`);

describe("playwrightOrNull", () => {
  it("returns null when playwright cannot be imported", async () => {
    vi.resetModules();
    vi.doMock("playwright", () => {
      throw new Error("Cannot find package 'playwright'");
    });
    try {
      const fresh = await import("../../src/gate/harness.ts");
      expect(await fresh.playwrightOrNull()).toBeNull();
      await expect(fresh.openPage(page("good-seek"), {})).rejects.toThrow(/pnpm add -D playwright/);
    } finally {
      vi.doUnmock("playwright");
      vi.resetModules();
    }
  });
});
