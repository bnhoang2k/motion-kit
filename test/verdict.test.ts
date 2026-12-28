import { describe, expect, it } from "vitest";
import { printVerdict, runChecks, type Verdict } from "../src/gate/verdict.ts";

describe("the verdict", () => {
  const lines = (v: Verdict) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = printVerdict(v, { out: (s) => out.push(s), err: (s) => err.push(s) });
    return { code, out: out.join(""), err: err.join("") };
  };

  it("prints passed and exits 0", () => {
    expect(lines({ status: "passed", failures: [] })).toEqual({ code: 0, out: "passed\n", err: "" });
  });

  it("prints failed: n with each failure, and exits non-zero", () => {
    const r = lines({ status: "failed", failures: ["a: one", "b: two"] });
    expect(r.out).toBe("failed: 2\n");
    expect(r.err).toBe("a: one\nb: two\n");
    expect(r.code).toBe(1);
  });

  it("never prints passed for a verdict that holds failures", () => {
    expect(lines({ status: "passed", failures: ["a: one"] })).toMatchObject({ out: "failed: 1\n", code: 1 });
  });

  it("a partial run (one check throws) is partial, with a non-zero exit", async () => {
    const v = await runChecks({ ok: () => [], broken: () => { throw new Error("no browser"); } });
    expect(v).toEqual({ status: "partial", failures: ["broken: could not run: no browser"] });
    const r = lines(v);
    expect(r.out).toBe("partial\n");
    expect(r.code).toBe(1);
  });

  it("a run with no checks is partial, never passed", async () => {
    expect((await runChecks({})).status).toBe("partial");
  });

  it("collects failures from every check", async () => {
    expect(await runChecks({ a: () => ["a: one"], b: async () => ["b: two"], c: () => [] })).toEqual({ status: "failed", failures: ["a: one", "b: two"] });
  });

  describe("live runs", () => {
    const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

    it("start after every other check is done, three at a time, and report in the order of the checks", async () => {
      const log: string[] = [];
      let on = 0;
      let most = 0;
      const live = (name: string, ms: number) => () => {
        log.push(`set up ${name}`);
        return async () => {
          most = Math.max(most, ++on);
          log.push(`play ${name}`);
          await wait(ms);
          on--;
          return [`${name}: seen`];
        };
      };
      const v = await runChecks({ a: live("a", 30), b: () => ["b: one"], c: live("c", 5), d: live("d", 5), e: live("e", 5), f: async () => (log.push("f"), []) });
      expect(v).toEqual({ status: "failed", failures: ["a: seen", "b: one", "c: seen", "d: seen", "e: seen"] });
      expect(log.slice(0, 5)).toEqual(["set up a", "set up c", "set up d", "set up e", "f"]);
      expect(most).toBe(3);
    });

    /** A live run that returns each of `answers` in turn, and says in `log` when it plays and how many others play with it. */
    let on = 0;
    const answers = (log: string[], name: string, ...lines: string[][]) => {
      let n = 0;
      return async () => {
        on++;
        await wait(5);
        log.push(`${name}: ${on} at once`);
        await wait(5);
        on--;
        return lines[Math.min(n++, lines.length - 1)]!;
      };
    };

    it("one that fails beside others plays once more, alone, and that run counts", async () => {
      const log: string[] = [];
      const v = await runChecks({
        late: () => answers(log, "late", ["late: a slow frame"], []),
        broken: () => answers(log, "broken", ["broken: once"], ["broken: twice"]),
        fine: () => answers(log, "fine", []),
      });
      expect(v).toEqual({ status: "failed", failures: ["broken: twice"] });
      expect(log.slice(3)).toEqual(["late: 1 at once", "broken: 1 at once"]);
      expect(log.slice(0, 3)).toEqual(["late: 3 at once", "broken: 3 at once", "fine: 3 at once"]);
    });

    it("one that throws beside others gets its second run too", async () => {
      let n = 0;
      const flaky = async () => {
        if (n++ === 0) throw new Error("the page took too long");
        return [];
      };
      const notes: string[] = [];
      expect(await runChecks({ flaky: () => flaky, fine: () => async () => [] }, { notes })).toEqual({ status: "passed", failures: [] });
      expect(notes).toEqual(["note: flaky: could not run: the page took too long (once, beside the other live pages; alone it passed)"]);
    });

    it("no second run for one that played alone, one whose failure stands, or a check that failed before its run", async () => {
      const log: string[] = [];
      expect(await runChecks({ a: () => ["a: one"], b: () => answers(log, "b", ["b: one"], []) })).toEqual({ status: "failed", failures: ["a: one", "b: one"] });
      expect(log).toEqual(["b: 1 at once"]);
      log.length = 0;
      const v = await runChecks({
        console: () => Object.assign(answers(log, "console", ["console: an error"], []), { once: true }),
        seen: () => Object.assign(answers(log, "seen", []), { found: ["seen: a pop"] }),
      });
      expect(v).toEqual({ status: "failed", failures: ["console: an error", "seen: a pop"] });
      expect(log).toEqual(["console: 2 at once", "seen: 2 at once"]);
    });

    it("one that leans on a check plays again when that check fails first and then passes", async () => {
      const log: string[] = [];
      const notes: string[] = [];
      // `return` leaves a page that never rests to `rest`; in its second run the page rests, and the fault is there to see.
      const v = await runChecks({
        rest: () => answers(log, "rest", ["rest: a moves on", "rest: b moves on"], []),
        back: () => Object.assign(answers(log, "back", [], ["back: it runs away"]), { leansOn: "rest" }),
        other: () => Object.assign(answers(log, "other", []), { leansOn: "back" }),
      }, { notes });
      expect(v).toEqual({ status: "failed", failures: ["back: it runs away"] });
      expect(log.slice(3)).toEqual(["rest: 1 at once", "back: 1 at once"]);
      expect(notes).toEqual(["a", "b"].map((n) => `note: rest: ${n} moves on (once, beside the other live pages; alone it passed)`));

      log.length = 0;
      await runChecks({ rest: () => answers(log, "rest", ["rest: a moves on"]), back: () => Object.assign(answers(log, "back", []), { leansOn: "rest" }) });
      expect(log.slice(2)).toEqual(["rest: 1 at once"]);
    });

    it("one that throws makes the run partial, and the others still report", async () => {
      const v = await runChecks({ a: () => async () => { throw new Error("the page is gone\nat x"); }, b: () => async () => ["b: one"] });
      expect(v).toEqual({ status: "partial", failures: ["a: could not run: the page is gone", "b: one"] });
    });

    it("do not play once a check has failed, with untilFailed, and neither do the checks after it", async () => {
      const played: string[] = [];
      const note = (name: string, lines: string[]) => () => (played.push(name), lines);
      const live = () => async () => note("live", ["live: one"])();
      expect(await runChecks({ live, a: note("a", []), b: note("b", ["b: one"]), c: note("c", ["c: one"]) }, { untilFailed: true })).toEqual({ status: "failed", failures: ["b: one"] });
      expect(played).toEqual(["a", "b"]);
      expect(await runChecks({ live, a: note("a", []) }, { untilFailed: true })).toEqual({ status: "failed", failures: ["live: one"] });
    });
  });
});
