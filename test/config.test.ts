import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/core/defaults.ts";
import { limitsFor, validate, validateOverrides } from "../src/core/validate.ts";
import { MotionConfigError, resolve } from "../src/core/merge.ts";
import { flatTx, feelFor, staggerOf, tx } from "../src/core/tx.ts";
import { MOVES } from "../src/core/types.ts";
import { TEST_PRESETS } from "./presets.ts";

describe("limitsFor", () => {
  it("gives a film feel its wider bounce, the range validate accepts, and every other feel the app range", () => {
    expect(limitsFor({ medium: "film" }).bounce).toEqual([0, 0.8]);
    expect(limitsFor({}).bounce).toEqual([0, 0.4]);
    for (const [medium, top] of [["film", 0.8], ["ui", 0.4]] as const) {
      const at = (bounce: number) => { const cfg = structuredClone(DEFAULTS); Object.assign(cfg.feels.default!, { medium }); cfg.feels.default!.moves.tap.bounce = bounce; return validate(cfg); };
      expect(limitsFor({ medium }).bounce[1]).toBe(top);
      expect(at(top)).toEqual([]);
      expect(at(top + 0.01)).toHaveLength(1);
    }
  });
});

describe("defaults", () => {
  it("are valid", () => expect(validate(DEFAULTS)).toEqual([]));

  it("keep exits flat, taps short and bounce at most 0.4", () => {
    for (const [name, feel] of Object.entries(DEFAULTS.feels)) {
      expect(feel.moves.exit.bounce, `${name} exit`).toBe(0);
      expect(feel.moves.tap.visualDuration, `${name} tap`).toBeLessThanOrEqual(0.15);
      expect(feel.moves.exit.visualDuration, `${name} exit`).toBeCloseTo(0.6 * feel.moves.enter.visualDuration, 1);
      for (const m of MOVES) expect(feel.moves[m].bounce).toBeLessThanOrEqual(0.4);
    }
  });
});

describe("validate", () => {
  const bad = (patch: (c: typeof DEFAULTS) => void): string[] => {
    const c = structuredClone(DEFAULTS);
    patch(c);
    return validate(c);
  };

  it("rejects bounce above 0.4 and names the path", () => {
    expect(bad((c) => (c.feels.default!.moves.tap.bounce = 0.5))).toEqual([
      "feels.default.moves.tap.bounce: must be a number from 0 to 0.4, got 0.5 (a feel with \"medium\": \"film\" allows up to 0.8)",
    ]);
  });

  it("rejects negative bounce", () => {
    expect(bad((c) => (c.feels.default!.moves.move.bounce = -0.1))[0]).toMatch(/^feels\.default\.moves\.move\.bounce/);
  });

  it("rejects a move without reduced", () => {
    expect(bad((c) => delete (c.feels.default!.moves.enter as Partial<{ reduced: string }>).reduced)).toEqual([
      'feels.default.moves.enter.reduced: must be "instant" or "fade"',
    ]);
  });

  it("rejects an unknown move and a missing move", () => {
    const errs = bad((c) => {
      const moves = c.feels.default!.moves as Record<string, unknown>;
      moves.wiggle = moves.tap;
      delete moves.celebrate;
    });
    expect(errs).toContain("feels.default.moves.wiggle: unknown move (allowed: tap, enter, exit, move, attention, celebrate)");
    expect(errs).toContain("feels.default.moves.celebrate: missing");
  });

  it("rejects visualDuration outside 0.05 to 1.5 s", () => {
    expect(bad((c) => (c.feels.default!.moves.move.visualDuration = 2))).toHaveLength(1);
    expect(bad((c) => (c.feels.default!.moves.move.visualDuration = 0.01))).toHaveLength(1);
  });

  it("rejects an unknown key on a move", () => {
    expect(bad((c) => ((c.feels.default!.moves.tap as unknown as Record<string, unknown>).bouce = 0.3))).toEqual(["feels.default.moves.tap.bouce: unknown key"]);
  });

  it("rejects a surface with the name of a feel, and a prototype member as a target", () => {
    expect(bad((c) => (c.use = { default: "default" }))).toEqual(["use.default: a surface cannot have the name of a feel"]);
    expect(bad((c) => (c.use = { s: "constructor" }))).toEqual(['use.s: unknown feel "constructor"']);
  });

  it("says a feel without describe or stagger is missing them", () => {
    const errs = bad((c) => {
      const f = c.feels.default as unknown as Record<string, unknown>;
      delete f.describe;
      delete f.stagger;
    });
    expect(errs).toEqual(["feels.default.describe: missing", "feels.default.stagger: missing"]);
  });

  it("rejects a surface that points at an unknown feel", () => {
    expect(bad((c) => (c.use = { sidebar: "nope" }))).toEqual(['use.sidebar: unknown feel "nope"']);
  });
});

describe("validateOverrides", () => {
  const parse = (json: string): unknown => JSON.parse(json);

  it("accepts a good override and an empty one", () => {
    expect(validateOverrides({})).toEqual([]);
    expect(validateOverrides({ version: 1, reducedFade: 0.2, feels: { default: { stagger: 0.05, moves: { tap: { bounce: 0.1 } } } }, use: { sidebar: "default" } })).toEqual([]);
  });

  it("names a misspelled move key", () => {
    expect(validateOverrides(parse('{"feels":{"default":{"moves":{"tap":{"bouce":0.3}}}}}'))).toEqual(["feels.default.moves.tap.bouce: unknown key"]);
  });

  it("names a misspelled feel key and a stray top-level key", () => {
    expect(validateOverrides({ feels: { default: { stager: 0.1 } } })).toEqual(["feels.default.stager: unknown key"]);
    expect(validateOverrides({ feel: {} })).toEqual(["feel: unknown key"]);
  });

  it("rejects an unknown move name", () => {
    expect(validateOverrides({ feels: { default: { moves: { wiggle: {} } } } })).toEqual([
      "feels.default.moves.wiggle: unknown move (allowed: tap, enter, exit, move, attention, celebrate)",
    ]);
  });

  it("rejects anything that is not a plain object where an object is needed", () => {
    expect(validateOverrides(null)).toEqual(["config: must be an object"]);
    expect(validateOverrides([])).toEqual(["config: must be an object"]);
    expect(validateOverrides({ feels: [] })).toEqual(["feels: must be an object"]);
    expect(validateOverrides({ feels: null })).toEqual(["feels: must be an object"]);
    expect(validateOverrides({ feels: { default: null } })).toEqual(["feels.default: must be an object"]);
    expect(validateOverrides({ feels: { default: [] } })).toEqual(["feels.default: must be an object"]);
    expect(validateOverrides({ feels: { default: { moves: [] } } })).toEqual(["feels.default.moves: must be an object"]);
    expect(validateOverrides({ feels: { default: { moves: { tap: null } } } })).toEqual(["feels.default.moves.tap: must be an object"]);
    expect(validateOverrides({ use: [] })).toEqual(["use: must be an object"]);
  });

  it("rejects a feel or surface name that could swap a prototype", () => {
    expect(validateOverrides(parse('{"feels":{"__proto__":{"stagger":0.1}}}'))).toEqual([
      "feels.__proto__: name must be lowercase letters, digits and dashes",
    ]);
    expect(validateOverrides(parse('{"use":{"__proto__":"default"}}'))).toEqual(["use.__proto__: name must be lowercase letters, digits and dashes"]);
    expect(validateOverrides(parse('{"feels":{"default":{"moves":{"__proto__":{}}}}}'))).toHaveLength(1);
  });

  it("rejects a surface that has the name of a feel", () => {
    expect(validateOverrides({ use: { default: "default" } })).toEqual(["use.default: a surface cannot have the name of a feel"]);
    expect(validateOverrides({ feels: { demo: { extends: "default" } }, use: { demo: "default" } })).toEqual([
      "use.demo: a surface cannot have the name of a feel",
    ]);
  });

  it("rejects values of the wrong type that a merge would swallow", () => {
    expect(validateOverrides({ reducedFade: null })).toEqual(["reducedFade: must be a number, got null"]);
    expect(validateOverrides({ feels: { default: { stagger: null } } })).toEqual(["feels.default.stagger: must be a number, got null"]);
    expect(validateOverrides({ feels: { default: { describe: 3 } } })).toEqual(["feels.default.describe: must be a string, got 3"]);
    expect(validateOverrides({ feels: { default: { extends: 3 } } })).toEqual(["feels.default.extends: must be a string, got 3"]);
    expect(validateOverrides({ version: 3 })).toEqual(["version: expected 1 or 2, got 3"]);
    expect(validateOverrides({ use: { sidebar: 3 } })).toEqual(["use.sidebar: must be a string, got 3"]);
    expect(validateOverrides({ feels: { default: { moves: { tap: { reduced: "slow" } } } } })).toEqual(['feels.default.moves.tap.reduced: must be "instant" or "fade"']);
  });

  it("lists every problem at once", () => {
    expect(validateOverrides({ x: 1, feels: { default: { stager: 1, moves: { tap: { bouce: 1 } } } } })).toEqual([
      "x: unknown key",
      "feels.default.stager: unknown key",
      "feels.default.moves.tap.bouce: unknown key",
    ]);
  });
});

describe("film feels", () => {
  // A rendered film, whose parts must visibly overshoot.
  const film = (bounce: number, medium?: string) => ({
    feels: { film: { extends: "default", ...(medium ? { medium } : {}), moves: { move: { visualDuration: 0.4, bounce } } } },
  });

  it("accepts bounce up to 0.8 on a feel with medium film", () => {
    for (const b of [0.55, 0.6, 0.8]) expect(resolve(film(b, "film")).feels.film!.moves.move.bounce).toBe(b);
  });

  it("rejects bounce 0.55 on a feel without medium film, and says how to opt in", () => {
    for (const cfg of [film(0.55), film(0.55, "ui")]) {
      expect(() => resolve(cfg)).toThrow('feels.film.moves.move.bounce: must be a number from 0 to 0.4, got 0.55 (a feel with "medium": "film" allows up to 0.8)');
    }
  });

  it("rejects bounce above 0.8 on a film feel", () => {
    expect(() => resolve(film(0.85, "film"))).toThrow("feels.film.moves.move.bounce: must be a number from 0 to 0.8, got 0.85");
  });

  it("rejects an unknown medium", () => {
    expect(validateOverrides(film(0.3, "video"))).toEqual(['feels.film.medium: must be "ui" or "film", got "video"']);
    expect(validate({ ...DEFAULTS, feels: { x: { ...DEFAULTS.feels.default, medium: 1 } } })).toEqual(['feels.x.medium: must be "ui" or "film", got 1']);
  });

  it("passes medium down through extends, and a child can set it back to ui", () => {
    const cfg = resolve({
      feels: {
        film: { extends: "default", medium: "film", moves: { move: { bounce: 0.6 } } },
        closeup: { extends: "film", moves: { tap: { bounce: 0.55 } } },
        calm: { extends: "film", medium: "ui", moves: { move: { bounce: 0.2 } } },
      },
    });
    expect(cfg.feels.closeup!.medium).toBe("film");
    expect(cfg.feels.closeup!.moves.move.bounce).toBe(0.6);
    expect(cfg.feels.calm!.medium).toBe("ui");
    expect(() => resolve({ feels: { film: { extends: "default", medium: "film" }, calm: { extends: "film", medium: "ui", moves: { move: { bounce: 0.6 } } } } })).toThrow(
      "feels.calm.moves.move.bounce: must be a number from 0 to 0.4, got 0.6",
    );
  });

  it("leaves UI feels without a medium key", () => {
    expect("medium" in resolve({}).feels.default!).toBe(false);
  });
});

describe("resolve", () => {
  const problemsOf = (o: unknown): string[] => {
    try {
      resolve(o);
    } catch (e) {
      return (e as MotionConfigError).problems;
    }
    throw new Error("resolve did not throw");
  };

  it("rejects malformed overrides before it merges them", () => {
    expect(problemsOf(null)).toEqual(["config: must be an object"]);
    expect(problemsOf({ feels: { default: null } })).toEqual(["feels.default: must be an object"]);
    expect(problemsOf({ feels: { default: { moves: { tap: { bouce: 0.3 } } } } })).toEqual(["feels.default.moves.tap.bouce: unknown key"]);
    expect(problemsOf({ feels: [] })).toEqual(["feels: must be an object"]);
  });

  it("does not let a use target be a prototype member", () => {
    expect(problemsOf({ use: { s: "constructor" } })).toEqual(['use.s: unknown feel "constructor"']);
  });

  it("reports extends of a prototype member as an unknown feel", () => {
    expect(problemsOf({ feels: { x: { extends: "constructor" } } })).toEqual(['feels.x.extends: unknown feel "constructor"']);
  });

  it("does not build a new feel on a prototype member", () => {
    const p = problemsOf({ feels: { constructor: { stagger: 0.05 } } });
    expect(p).toContain("feels.constructor.describe: missing");
  });

  it("says which part a new feel without a base lacks", () => {
    const p = problemsOf({ feels: { brand: { moves: {} } } });
    expect(p).toContain("feels.brand.describe: missing");
    expect(p).toContain("feels.brand.stagger: missing");
    expect(p).toContain("feels.brand.moves.tap: missing");
  });

  it("says which part of a new move is missing", () => {
    const p = problemsOf({ feels: { brand: { describe: "d", stagger: 0.05, moves: { tap: { bounce: 0.1 }, enter: { visualDuration: 0.2, bounce: 0, reduced: "fade" } } } } });
    expect(p).toContain("feels.brand.moves.tap.visualDuration: missing");
    expect(p).toContain('feels.brand.moves.tap.reduced: must be "instant" or "fade"');
  });

  it("returns the defaults with no overrides", () => expect(resolve()).toEqual(DEFAULTS));

  it("lets the project win, one value at a time", () => {
    const c = resolve({ feels: { default: { moves: { move: { visualDuration: 0.3 } } } } });
    expect(c.feels.default!.moves.move).toEqual({ ...DEFAULTS.feels.default!.moves.move, visualDuration: 0.3 });
    expect(c.feels.default!.moves.enter).toEqual(DEFAULTS.feels.default!.moves.enter);
  });

  it("builds a project feel from extends", () => {
    const c = resolve({ feels: { "demo-playful": { extends: "default", moves: { tap: { bounce: 0.25 } } } }, use: { dialog: "demo-playful" } });
    expect(c.feels["demo-playful"]!.moves.tap.bounce).toBe(0.25);
    expect(c.feels["demo-playful"]!.moves.enter).toEqual(DEFAULTS.feels.default!.moves.enter);
    expect(c.use).toEqual({ dialog: "demo-playful" });
  });

  it("throws with every problem listed", () => {
    expect(() => resolve({ feels: { default: { moves: { tap: { bounce: 0.9 } } } } }, "demo/motion.json")).toThrow(MotionConfigError);
    try {
      resolve({ feels: { default: { moves: { tap: { bounce: 0.9 } } } } }, "demo/motion.json");
    } catch (e) {
      expect((e as MotionConfigError).message).toBe(
        "demo/motion.json is not a valid motion config:\n- feels.default.moves.tap.bounce: must be a number from 0 to 0.4, got 0.9",
      );
    }
  });

  it("extends another project feel in either key order", () => {
    const b = { extends: "a", moves: { tap: { bounce: 0.1 } } };
    const a = { extends: "default", stagger: 0.05 };
    const one = resolve({ feels: { b, a } });
    const two = resolve({ feels: { a, b } });
    expect(one.feels).toEqual(two.feels);
    expect(one.feels.b!.stagger).toBe(0.05);
    expect(one.feels.b!.moves.tap.bounce).toBe(0.1);
  });

  it("extends sees the project's override of a default in either key order", () => {
    const p = { extends: "default" };
    const d = { stagger: 0.1 };
    expect(resolve({ feels: { p, default: d } }).feels.p!.stagger).toBe(0.1);
    expect(resolve({ feels: { default: d, p } }).feels.p!.stagger).toBe(0.1);
  });

  it("rejects an extends cycle", () => {
    const cfg = { feels: { a: { extends: "b" }, b: { extends: "a" } } };
    expect(() => resolve(cfg)).toThrow(MotionConfigError);
    try {
      resolve(cfg);
    } catch (e) {
      expect((e as MotionConfigError).problems).toEqual(["feels.a.extends: cycle a -> b -> a"]);
    }
  });

  it("reports a bad extends once, not also as a surface that names an unknown feel", () => {
    expect(problemsOf({ feels: { a: { extends: "defualt" }, b: { extends: "a" } }, use: { s: "a", t: "b", u: "nope" } })).toEqual([
      'feels.a.extends: unknown feel "defualt"',
      'use.u: unknown feel "nope"',
    ]);
    expect(problemsOf({ feels: { a: { extends: "b" }, b: { extends: "a" } }, use: { s: "a" } })).toEqual(["feels.a.extends: cycle a -> b -> a"]);
  });

  it("inherits a key that a JS config sets to undefined", () => {
    const tap = { visualDuration: undefined, bounce: undefined, amount: undefined, reduced: undefined };
    expect(resolve({ feels: { default: { stagger: undefined, moves: { tap } } } })).toEqual(DEFAULTS);
  });

  it("names NaN as NaN, and offers film only for a bounce above 0.4", () => {
    const bounce = (b: number) => problemsOf({ feels: { default: { moves: { tap: { bounce: b } } } } });
    expect(bounce(Number.NaN)).toEqual(["feels.default.moves.tap.bounce: must be a number from 0 to 0.4, got NaN"]);
    expect(bounce(-0.1)).toEqual(["feels.default.moves.tap.bounce: must be a number from 0 to 0.4, got -0.1"]);
  });

  it("rejects extends of an unknown feel", () => {
    expect(() => resolve({ feels: { x: { extends: "nope" } } })).toThrow(/feels\.x\.extends: unknown feel "nope"/);
  });
});

describe("tx", () => {
  const cfg = resolve({ feels: TEST_PRESETS, use: { sidebar: "flat", dialog: "bouncy" } });

  it("keeps bounce only when a touch caused the move", () => {
    expect(tx(cfg, "bouncy", "tap", { byTouch: true }).bounce).toBe(0.35);
    expect(tx(cfg, "bouncy", "tap", { byTouch: false }).bounce).toBe(0);
  });

  it("resolves a surface name through use", () => {
    expect(feelFor(cfg, "dialog")).toBe(cfg.feels.bouncy);
  });

  it("carries amount and reduced", () => {
    expect(tx(cfg, "flat", "attention", { byTouch: false })).toEqual({ visualDuration: 0.3, bounce: 0, amount: 1.08, reduced: "instant" });
  });

  it("gives opacity and color bounce 0", () => {
    expect(flatTx(cfg, "bouncy", "enter")).toEqual({ visualDuration: 0.48, bounce: 0 });
  });

  it("reads stagger", () => expect(staggerOf(cfg, "dialog")).toBe(0.065));

  it("throws on an unknown feel", () => {
    expect(() => tx(cfg, "nope", "tap", { byTouch: true })).toThrow('unknown feel or surface "nope"');
  });

  it("throws on an unknown move, a prototype member too", () => {
    for (const name of ["slide", "toString", "constructor"]) {
      const message = `unknown move "${name}" (allowed: tap, enter, exit, move, attention, celebrate)`;
      expect(() => tx(cfg, "flat", name as never, { byTouch: true }), name).toThrow(message);
      expect(() => flatTx(cfg, "flat", name as never), name).toThrow(message);
    }
  });

  it("does not read a prototype member as a feel or a surface", () => {
    for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
      expect(() => tx(cfg, name, "tap", { byTouch: true }), name).toThrow(`unknown feel or surface "${name}"`);
    }
    expect(() => feelFor({ ...cfg, use: undefined } as never, "constructor")).toThrow('unknown feel or surface "constructor"');
  });
});
