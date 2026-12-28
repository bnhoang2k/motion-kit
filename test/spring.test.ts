import { describe, expect, it } from "vitest";
import { spring } from "motion";
import { fromAppleDuration, fromPhysics, toAppleDuration, toPhysics } from "../src/core/convert.ts";
import { peakOvershoot, settleTime, springProgress, springState } from "../src/core/spring.ts";

describe("convert", () => {
  it("matches Apple's Spring(duration: 0.5, bounce: 0.3) example", () => {
    const p = toPhysics(fromAppleDuration(0.5), 0.3);
    expect(p.stiffness).toBeCloseTo(157.91, 1);
    expect(p.damping).toBeCloseTo(17.59, 1);
  });

  it("matches Apple's Spring(mass: 1, stiffness: 100, damping: 10) example", () => {
    const s = fromPhysics(100, 10);
    expect(toAppleDuration(s.visualDuration)).toBeCloseTo(0.628, 3);
    expect(s.bounce).toBeCloseTo(0.5, 6);
  });

  it("rejects an overdamped preset", () => {
    expect(() => fromPhysics(100, 25)).toThrow(RangeError);
    expect(() => fromPhysics(100, 25)).toThrow("overdamped spring (damping ratio 1.250 > 1)");
  });

  it("treats a critically damped preset as bounce 0", () => {
    expect(fromPhysics(100, 20).bounce).toBe(0);
  });

  it("round-trips duration and bounce", () => {
    const p = toPhysics(0.35, 0.25);
    const s = fromPhysics(p.stiffness, p.damping);
    expect(s.visualDuration).toBeCloseTo(0.35, 9);
    expect(s.bounce).toBeCloseTo(0.25, 9);
  });
});

describe("spring", () => {
  it("matches Motion's own spring generator", () => {
    for (const [vd, b] of [[0.3, 0], [0.3, 0.25], [0.5, 0.4], [0.12, 0.15]] as const) {
      const gen = spring({ keyframes: [0, 1000], visualDuration: vd, bounce: b });
      const ours = springProgress(vd, b);
      for (let t = 0; t <= settleTime(vd); t += 1 / 60) {
        expect(gen.next(t * 1000).value / 1000).toBeCloseTo(ours(t), 3);
      }
    }
  });

  it("rejects a negative bounce", () => {
    expect(() => springState(0.3, -0.1)).toThrow(RangeError);
    expect(() => toPhysics(0.3, -0.1)).toThrow(RangeError);
  });

  it.each([0, -0.3, Number.NaN, Number.POSITIVE_INFINITY])("rejects a visualDuration of %s", (vd) => {
    expect(() => toPhysics(vd, 0.3)).toThrow(RangeError);
    expect(() => springState(vd, 0.3)).toThrow(`visualDuration must be a finite number above 0, got ${vd}`);
    expect(() => springProgress(vd, 0.3)).toThrow(RangeError);
  });

  it("reports velocity as the derivative of position", () => {
    const s = springState(0.3, 0.3);
    const h = 1e-6;
    for (const t of [0, 0.05, 0.1, 0.2]) {
      const numeric = (s(t + h, 1, 2).x - s(t - h, 1, 2).x) / (2 * h);
      expect(s(t, 1, 2).v).toBeCloseTo(numeric, 4);
    }
  });

  it("settles within 0.5% of the distance by settleTime for bounce 0 to 0.4", () => {
    for (const b of [0, 0.15, 0.3, 0.4]) {
      expect(Math.abs(1 - springProgress(0.3, b)(settleTime(0.3)))).toBeLessThan(0.005);
    }
  });

  it("stays within 0.5% after settleTime, for UI and film bounce up to 0.8", () => {
    for (const vd of [0.1, 0.35, 0.4, 1.5]) {
      for (const b of [0, 0.2, 0.4, 0.45, 0.55, 0.6, 0.7, 0.8]) {
        const p = springProgress(vd, b);
        const end = settleTime(vd, b);
        let worst = 0;
        // Every later time, not only the instant: an oscillation can come back above the line.
        for (let t = end; t <= end + 6 * vd; t += vd / 200) worst = Math.max(worst, Math.abs(1 - p(t)));
        expect(worst, `vd ${vd} bounce ${b}`).toBeLessThan(0.005);
      }
    }
  });

  it("keeps the UI settle time for bounce up to 0.4, and grows it with film bounce", () => {
    for (const b of [0, 0.2, 0.4]) expect(settleTime(0.3, b)).toBe(settleTime(0.3));
    expect(settleTime(0.4, 0.6)).toBeGreaterThan(settleTime(0.4, 0.5));
    expect(settleTime(0.4, 0.8)).toBeGreaterThan(settleTime(0.4, 0.6));
    expect(settleTime(0.4, 0.6)).toBeGreaterThan(1.8 * 0.4);
  });

  it("predicts peak overshoot", () => {
    expect(peakOvershoot(0.3, 0)).toBe(0);
    expect(peakOvershoot(0.3, 0.15)).toBeCloseTo(0.0063, 3);
    expect(peakOvershoot(0.3, 0.4)).toBeCloseTo(0.095, 2);
    const f = springProgress(0.3, 0.3);
    let peak = 0;
    for (let t = 0; t < 1; t += 0.0005) peak = Math.max(peak, f(t) - 1);
    expect(peak).toBeCloseTo(peakOvershoot(0.3, 0.3), 3);
  });
});
