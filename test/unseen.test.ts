import { describe, expect, it } from "vitest";
import { betweenSteps, looksAt, roundedTo } from "../src/gate/unseen.ts";

/** Where the gate looks at a still page (unseen.ts `looksAt`): a part that is away for a second is caught away, however many still stretches the page has. */
describe("the looks at a page's still stretches", () => {
  const stretches = (n: number, frames: number) => Array.from({ length: n }, (_, i): [number, number] => [i * (frames + 20), i * (frames + 20) + frames]);
  it.each([1, 2, 3, 4, 5, 6].flatMap((n) => [70, 90, 110].map((frames): [number, number] => [n, frames])).filter(([n, frames]) => n * frames <= 600))("%d stretches of %d frames: no two looks are a second apart", (n, frames) => {
    for (const at of looksAt(stretches(n, frames))) for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeLessThanOrEqual(60);
  });

  it("starts and ends at each stretch's ends, and takes about 12 looks between them however long the page is still", () => {
    for (const [n, frames] of [[1, 40], [1, 3000], [6, 90], [12, 400]] as const) {
      const all = stretches(n, frames);
      const looks = looksAt(all);
      expect(looks.map((at) => [at[0], at[at.length - 1]])).toEqual(all);
      expect(looks.flat().length).toBeLessThanOrEqual(2 * n + 14);
    }
  });
});

/** Where a rounded value may still move with no number to show for it (unseen.ts `betweenSteps`). */
describe("a rounded value between two steps", () => {
  const frames = (n: number, at: (t: number) => number) => Array.from({ length: n }, (_, i) => at(i / 60));
  const round = (q: number) => (x: number) => Math.round(x / q) * q;
  /** The frames of `v` that are neither left out nor a change. */
  const still = (v: number[], floor: number) => betweenSteps(v, floor).flatMap((out, i) => (out || v[i] !== v[i - 1] ? [] : [i]));

  it.each([0.1, 0.17, 0.3].flatMap((tau) => [[1e-3, 0.2, 0.002], [0.1, 200, 0.5], [0.25, 200, 0.5], [0.5, 200, 0.5], [1e-3, 1, 0.01]].map(([q, far, floor]) => [tau, q!, far!, floor!] as const)))("an ease of time constant %f s, rounded to %f: no still frame while it has a twentieth of a step to go", (tau, q, far, floor) => {
    const path = (t: number) => (t < 1 ? 0 : far * (1 - Math.exp(-(t - 1) / tau)));
    const left = still(frames(360, path).map(round(q)), floor);
    expect(left.filter((i) => i > 60 && far - path(i / 60) > q / 20)).toEqual([]);
    // The page before the move, and most of the time after it, is looked at.
    expect(left.filter((i) => i < 60).length).toBeGreaterThan(50);
    expect(left).toContain(359);
  });

  it("a short move leaves out its own frames alone", () => {
    const v = frames(200, (t) => 100 * Math.min(1, Math.max(0, (t - 1) / 0.2))).map(round(0.1));
    expect(betweenSteps(v, 0.5).flatMap((out, i) => (out ? [i] : []))).toEqual(Array.from({ length: 13 }, (_, i) => 60 + i));
  });

  it("a slow drift is between two steps all the time", () => {
    expect(still(frames(200, (t) => 1 + 0.004 * t).map(round(1e-3)), 0.002)).toEqual([]);
  });

  it("a flag, a count, a value that is not rounded, and one rounded coarser than its floor are left as they are", () => {
    const ease = (t: number) => 200 * (1 - Math.exp(-t / 0.2));
    for (const [v, floor] of [[frames(100, (t) => (t > 1 ? 1 : 0)), 0.01], [frames(200, (t) => Math.floor(t * 4)), 0.13], [frames(200, ease), 0.5], [frames(200, ease).map(Math.round), 0.5]] as const) expect(betweenSteps(v, floor)).not.toContain(true);
  });

  it("knows the step a value is rounded to", () => {
    expect([[0, 1, 4], [0.5, 2], [0.125, 1], [0.3333, 0.6667], [1 / 3, 2 / 3], [Number.NaN, 0.25]].map(roundedTo)).toEqual([1, 1.5, 0.875, 0.3334, null, null].map((q) => q && expect.closeTo(q, 9)));
    expect([0.5, 0.25, 0.1, 0.02, 1e-3].map((q) => roundedTo(frames(200, (t) => 9.3 * Math.exp(-t)).map(round(q))))).toEqual([0.5, 0.25, 0.1, 0.02, 1e-3].map((q) => expect.closeTo(q, 9)));
  });
});
