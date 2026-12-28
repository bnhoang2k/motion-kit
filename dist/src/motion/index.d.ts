import { staggerOf } from "../core/tx.ts";
import type { MotionConfig, MoveName } from "../core/types.ts";
export interface MotionSpring {
    type: "spring";
    visualDuration: number;
    bounce: number;
    /** Seconds. */
    delay?: number;
}
/** The keys that get the bounce-0 spring: opacity, color and shadow. */
export declare const FLAT_KEYS: readonly ["opacity", "color", "background", "backgroundColor", "borderColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "borderBlockColor", "borderBlockStartColor", "borderBlockEndColor", "borderInlineColor", "borderInlineStartColor", "borderInlineEndColor", "outlineColor", "textDecorationColor", "textEmphasisColor", "WebkitTextFillColor", "WebkitTextStrokeColor", "caretColor", "columnRuleColor", "accentColor", "fill", "fillOpacity", "stroke", "strokeOpacity", "stopColor", "stopOpacity", "floodColor", "floodOpacity", "lightingColor", "boxShadow", "textShadow"];
export type MotionTransition = MotionSpring & Record<(typeof FLAT_KEYS)[number], MotionSpring>;
/**
 * A Motion `transition` for one move. Pass it to `animate()` or a `motion` component.
 * Transforms get the feel's bounce only when a touch caused the move.
 * Opacity, color and shadow always settle without bounce.
 * In Motion, a per-value transition replaces the root for that value, so a `visualDuration` added to the root does not
 * reach these keys, and in a `motion` component a `delay` does not either. Pass the `delay` here: every key gets it.
 * Wrap the app in `<MotionConfig reducedMotion="user">`, so Motion drops travel and keeps fades.
 */
export declare function transition(cfg: MotionConfig, feel: string, move: MoveName, opts: {
    byTouch: boolean;
    delay?: number;
}): MotionTransition;
/** The fallback when the person asks for reduced motion: jump, or a short linear fade. */
export declare function reducedTransition(cfg: MotionConfig, feel: string, move: MoveName): {
    duration: number;
    ease: "linear";
};
export { staggerOf };
