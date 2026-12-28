/**
 * Numbers and arithmetic that every gate file uses. It loads no browser code, so a file that only reads frames can use
 * them and still run without Playwright.
 */
export { median, round3 as round } from "../core/guards.ts";
/** One frame of the page's fixed clock, in ms. */
export declare const FRAME_MS: number;
/** Object lengths and speed ratios print to 2 decimals. */
export declare const roundLengths: (n: number) => number;
