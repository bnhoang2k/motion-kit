import { type GatePage } from "./harness.ts";
import type { RuleContext } from "./kind-gate.ts";
/** The step a value is rounded to: the largest that every change in `v` is a whole count of, ROUNDED_UNIT or more. Null for one that is not rounded, or never changes. */
export declare function roundedTo(v: number[]): number | null;
/**
 * For each frame, whether a rounded value may still move there with no number to show for it. An ease that slows down goes on
 * for some frames after its last rounded step, and one that starts slowly is under way before its first. A part closing in at
 * a steady rate takes as long from half a step to nothing on screen as it took over its last ROUNDED_STEPS steps, so that
 * long is left out on each side of a move. Only a value rounded finer than its unit's floor is: a coarser one hides motion that a person can see.
 */
export declare function betweenSteps(v: number[], floor: number): boolean[];
/** The frames to look at in each still stretch, `[first, last]`: its ends, and some between. */
export declare function looksAt(stretches: [number, number][]): number[][];
/**
 * What moves on the live page `live` now, when it should rest. `values`: how far each value goes meanwhile. `screen`: whether a
 * part of the screen moves while none of them does: a CSS animation or a video runs on when the page's own loop has stopped,
 * and `?seek` may not show it. Never so on a page that names a part in `unjudged`.
 */
export declare function stillMoving(live: GatePage): Promise<{
    values: Map<string, number>;
    screen: boolean;
}>;
/**
 * What the page says itself that the gate cannot judge, its `__state().unjudged`: parts that move with no value behind
 * them, and values that only `?seek` moves. Null when it is not a list of names.
 */
export declare function unjudgedIn({ unjudged }: {
    unjudged?: unknown;
}): string[] | null;
/** The values a page names in `unjudged`: only `?seek` moves them, so no live run is held to them. */
export declare const seekOnlyOf: (state: {
    values: Record<string, number>;
    unjudged?: unknown;
}) => Set<string>;
/**
 * The `drawn:` lines for what the screen shows and the values do not say, or the other way round. On a page that names a
 * part in `unjudged`, a still page need not be still. A note says what the list holds.
 */
export declare function unseen(page: GatePage, ctx: Pick<RuleContext, "input" | "notes"> & {
    spanMs: number;
}): Promise<string[]>;
