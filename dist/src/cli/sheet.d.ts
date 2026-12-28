import { type SheetOptions } from "../gate/sheet.ts";
import type { CliIo, GateDeps } from "./run.ts";
/** Parses `--samples`: a whole number from 2 to 24. Throws a usage line otherwise. */
export declare function parseSamples(raw: string | undefined): number;
/** Parses `--to`: the last frame's time in ms, above 0 and at most 60 s. Throws a usage line otherwise. */
export declare function parseTo(raw: string | undefined): number | undefined;
/**
 * `sheet <page.html> [--out sheet.png] [--samples 8] [--to ms] [--full]`: draws the page at evenly spaced times, with
 * the input the kind gate plays, as one labelled PNG grid for an agent to look at, cropped to where pixels change
 * unless `--full`. Exit 0 when written, 2 when the page cannot be read, Playwright or its Chromium is missing, or the
 * sheet cannot be drawn.
 */
export declare function sheetCommand(file: string, out: string, options: SheetOptions, io: CliIo, deps: GateDeps): Promise<number>;
