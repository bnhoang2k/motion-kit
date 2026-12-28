/**
 * Numbers and arithmetic that every gate file uses. It loads no browser code, so a file that only reads frames can use
 * them and still run without Playwright.
 */

export { median, round3 as round } from "../core/guards.ts";

/** One frame of the page's fixed clock, in ms. */
export const FRAME_MS = 1000 / 60;

/** Object lengths and speed ratios print to 2 decimals. */
export const roundLengths = (n: number) => Math.round(n * 100) / 100;
