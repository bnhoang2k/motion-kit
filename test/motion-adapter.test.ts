import { describe, expect, it } from "vitest";
import { getValueTransition, spring } from "motion";
import { resolve } from "../src/core/merge.ts";
import { TEST_PRESETS } from "./presets.ts";
import { springProgress } from "../src/core/spring.ts";
import { FLAT_KEYS, reducedTransition, staggerOf, transition } from "../src/motion/index.ts";

const cfg = resolve({ feels: TEST_PRESETS });

describe("motion adapter", () => {
  it("passes duration and bounce for a touch", () => {
    const t = transition(cfg, "bouncy", "move", { byTouch: true });
    expect(t).toMatchObject({ type: "spring", visualDuration: 0.48, bounce: 0.35 });
  });

  it("forces bounce 0 without a touch", () => {
    expect(transition(cfg, "bouncy", "move", { byTouch: false }).bounce).toBe(0);
  });

  it("never bounces opacity or color", () => {
    const t = transition(cfg, "bouncy", "move", { byTouch: true });
    for (const k of FLAT_KEYS) {
      expect(t[k]).toEqual({ type: "spring", visualDuration: 0.48, bounce: 0 });
    }
  });

  it("gives a delay to every key, by Motion's own rule, and names none when there is none", () => {
    const t = transition(cfg, "bouncy", "move", { byTouch: true, delay: 0.05 });
    expect(getValueTransition(t, "x")).toMatchObject({ bounce: 0.35, delay: 0.05 });
    for (const k of FLAT_KEYS) expect(getValueTransition(t, k)).toEqual({ type: "spring", visualDuration: 0.48, bounce: 0, delay: 0.05 });
    // Motion puts a parent's stagger under the value's own transition, so a delay that is there but undefined would hide it.
    const none = transition(cfg, "bouncy", "move", { byTouch: true });
    expect("delay" in none || "delay" in none.opacity).toBe(false);
  });

  it("lets nothing else on the whole transition reach opacity", () => {
    const t = { ...transition(cfg, "bouncy", "move", { byTouch: true }), stiffness: 300, damping: 5, mass: 1, restDelta: 1, restSpeed: 10, repeat: 2, onUpdate: () => {} };
    for (const k of FLAT_KEYS) expect(getValueTransition(t, k)).toEqual({ type: "spring", visualDuration: 0.48, bounce: 0 });
  });

  it("keeps every opacity, color and shadow key flat", () => {
    expect([...FLAT_KEYS].sort()).toEqual([
      "WebkitTextFillColor",
      "WebkitTextStrokeColor",
      "accentColor",
      "background",
      "backgroundColor",
      "borderBlockColor",
      "borderBlockEndColor",
      "borderBlockStartColor",
      "borderBottomColor",
      "borderColor",
      "borderInlineColor",
      "borderInlineEndColor",
      "borderInlineStartColor",
      "borderLeftColor",
      "borderRightColor",
      "borderTopColor",
      "boxShadow",
      "caretColor",
      "color",
      "columnRuleColor",
      "fill",
      "fillOpacity",
      "floodColor",
      "floodOpacity",
      "lightingColor",
      "opacity",
      "outlineColor",
      "stopColor",
      "stopOpacity",
      "stroke",
      "strokeOpacity",
      "textDecorationColor",
      "textEmphasisColor",
      "textShadow",
    ]);
  });

  it("gives each flat key its own object", () => {
    const t = transition(cfg, "bouncy", "move", { byTouch: true });
    t.opacity.bounce = 0.9;
    expect(t.color.bounce).toBe(0);
  });

  it("gives the reduced-motion fallback", () => {
    expect(reducedTransition(cfg, "flat", "tap")).toEqual({ duration: 0, ease: "linear" });
    expect(reducedTransition(cfg, "flat", "enter")).toEqual({ duration: 0.15, ease: "linear" });
  });

  it("reads stagger", () => expect(staggerOf(cfg, "default")).toBe(0.025));

  it("drives Motion's spring along motion-kit's curve", () => {
    const t = transition(cfg, "bouncy", "enter", { byTouch: true });
    const gen = spring({ keyframes: [0, 1000], visualDuration: t.visualDuration, bounce: t.bounce });
    const ours = springProgress(t.visualDuration, t.bounce);
    for (let s = 0; s < 0.4; s += 1 / 30) expect(gen.next(s * 1000).value / 1000).toBeCloseTo(ours(s), 3);
  });
});
