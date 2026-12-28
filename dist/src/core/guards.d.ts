/**
 * Small checks and formatting shared inside the kit. Not exported from the index. The Lab loads src/core in the browser,
 * so this file imports nothing.
 */
export type Obj = Record<string, unknown>;
/** A plain object: not null and not a list. */
export declare const isObj: (v: unknown) => v is Obj;
/** A string with something other than space in it. */
export declare const isText: (v: unknown) => v is string;
/** A value as an error message writes it: JSON, but NaN and Infinity by name. */
export declare const show: (v: unknown) => string;
/** To 3 decimals. */
export declare const round3: (n: number) => number;
/** Equal but for float noise: within 1e-9 of the larger of the two, however small they are. */
export declare const sameRelative: (a: number, b: number) => boolean;
/** As sameRelative, but two values under 1 need only be within 1e-9 of each other. Looser near 0. */
export declare const sameOrBothNearZero: (a: number, b: number) => boolean;
/** The middle value, or the mean of the two middle ones. NaN for none. */
export declare function median(values: number[]): number;
