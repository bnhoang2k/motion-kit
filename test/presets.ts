import type { Feel } from "../src/core/types.ts";

/**
 * Two presets the tests define for themselves, so a test that needs distinct curves
 * does not lean on the kit's one built-in preset. Pass them as project overrides:
 * `resolve({ feels: TEST_PRESETS })`.
 */
export const TEST_PRESETS: Record<"flat" | "bouncy", Feel> = {
  flat: {
    describe: "Test preset: no bounce, unhurried.",
    stagger: 0.04,
    moves: {
      tap: { visualDuration: 0.15, bounce: 0, amount: 0.97, reduced: "instant" },
      enter: { visualDuration: 0.38, bounce: 0, reduced: "fade" },
      exit: { visualDuration: 0.23, bounce: 0, reduced: "fade" },
      move: { visualDuration: 0.38, bounce: 0, reduced: "fade" },
      attention: { visualDuration: 0.3, bounce: 0, amount: 1.08, reduced: "instant" },
      celebrate: { visualDuration: 0.53, bounce: 0, reduced: "fade" },
    },
  },
  bouncy: {
    describe: "Test preset: a clear bounce on touch, staggered arrivals.",
    stagger: 0.065,
    moves: {
      tap: { visualDuration: 0.15, bounce: 0.35, amount: 0.95, reduced: "instant" },
      enter: { visualDuration: 0.48, bounce: 0.35, reduced: "fade" },
      exit: { visualDuration: 0.29, bounce: 0, reduced: "fade" },
      move: { visualDuration: 0.48, bounce: 0.35, reduced: "fade" },
      attention: { visualDuration: 0.38, bounce: 0.35, amount: 1.1, reduced: "instant" },
      celebrate: { visualDuration: 0.67, bounce: 0.35, reduced: "fade" },
    },
  },
};
