import { readDials } from "../scripts/gen-knob-values.mjs";

/** The bar that set a knob's base (its dials.json entry), or null when this copy of the kit leaves the bar out. */
export function baseBar(knob: string): string | null {
  const entry = readDials().find((d) => d.knob === knob && d.base === true);
  if (!entry) throw new RangeError(`unknown knob: ${knob}`);
  return entry.bar ?? null;
}
