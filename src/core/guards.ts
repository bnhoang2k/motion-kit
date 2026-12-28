/**
 * Small checks and formatting shared inside the kit. Not exported from the index. The Lab loads src/core in the browser,
 * so this file imports nothing.
 */

export type Obj = Record<string, unknown>;

/** A plain object: not null and not a list. */
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A string with something other than space in it. */
export const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** A value as an error message writes it: JSON, but NaN and Infinity by name. */
export const show = (v: unknown): string => (typeof v === "number" ? String(v) : JSON.stringify(v));

/** To 3 decimals. */
export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Equal but for float noise: within 1e-9 of the larger of the two, however small they are. */
export const sameRelative = (a: number, b: number): boolean => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** As sameRelative, but two values under 1 need only be within 1e-9 of each other. Looser near 0. */
export const sameOrBothNearZero = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** The middle value, or the mean of the two middle ones. NaN for none. */
export function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
