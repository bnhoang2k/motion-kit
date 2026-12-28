import { describe, expect, it } from "vitest";
import type { Frame, GatePage } from "../src/gate/harness.ts";
import { loopNames, loopScanEnd, loopSet } from "../src/gate/motion.ts";
import { neverFasterThan, steadyStep } from "../src/gate/series.ts";

// The loop sort (src/gate/motion.ts) and the steady speed it sorts by (src/gate/series.ts), on frames written by hand: no
// browser. The browser suites (test/bars/) hold the same rules on pages.

// Some rows try hundreds of pages and take seconds on a busy machine: each block keeps a 60 s timeout.
const F = 1000 / 60;
const frames = (endMs: number, f: (s: number) => number): Frame[] => Array.from({ length: Math.round(endMs / F) + 1 }, (_, i) => ({ ms: i * F, values: { v: f((i * F) / 1000) } }));
/** A page whose value is `f` of the time in seconds, in `unit`: the seek frames and the exact seeks periodicOf asks for. */
const fakePage = (f: (s: number) => number, unit?: string) => {
  const at = (ms: number): Frame => ({ ms, values: { v: f(ms / 1000) } });
  const frames = async (from: number, to: number) => Array.from({ length: Math.floor((to - from) / F + 1e-6) + 1 }, (_, i) => at(from + i * F));
  return {
    frames,
    everyFrame: frames,
    framesAt: async (times: number[]) => times.map(at),
    state: async () => ({ values: {}, events: {}, units: unit ? { v: unit } : {}, objects: {} }),
  } as unknown as GatePage;
};
const loops = async (endMs: number, f: (s: number) => number, unit?: string) => [...(await loopSet(fakePage(f, unit), frames(endMs, f), [], undefined)).keys()];
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

describe("loops: one sort (loopSet): what periodicOf finds, a run of equal onsets, or one steady speed", { timeout: 60_000 }, () => {
  const sine = (periodS: number, amp: number, startS = 0, fadeS = 0) => (s: number) => {
    const d = s - startS;
    const fade = fadeS > 0 ? Math.min(1, Math.max(0, d / fadeS)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, d / fadeS))) : 1;
    return d < 0 ? 1 : 1 + amp * Math.sin((2 * Math.PI * d) / periodS) * fade;
  };

  // Off the frame grid a sine's top frame rises by less than the still threshold at some peaks, and a crest half way
  // between two frames is a tie of float noise: a sort that reads crests on frames misses them. periodicOf reads the
  // value one period later by an exact seek, so it finds the loop at any phase.
  it("a sine is a loop at any period off the frame grid, however small its swing and wherever it starts", async () => {
    for (const [periodS, amp, startS] of [[3.33, 0.005, 0], [3.33, 0.05, 1.1], [Math.PI, 0.005, 0], [Math.PI, 0.05, 2.3]] as const) {
      expect(await loops(15000, (s) => 1 + amp * Math.sin((2 * Math.PI * (s - startS)) / periodS), "scale"), `${periodS} s, ${amp}, ${startS}`).toEqual(["v"]);
    }
  });

  it("a sine is a loop at every period from 0.3 to 7.5 s and every phase against the frame grid, crests half way between frames included", async () => {
    for (const periodS of [0.3, 0.5, 0.625, 0.875, 1.1, 1.5, 2, 3, 4.4, 5.5, 7, 7.5]) {
      for (const startS of [0, F / 2000, 0.25, 0.25 + F / 2000, 0.6, 1.3]) {
        expect(await loops(15000 + startS * 1000, (s) => 1 + 0.03 * Math.sin((2 * Math.PI * (s - startS)) / periodS), "scale"), `${periodS} s from ${startS} s`).toEqual(["v"]);
      }
    }
  });

  it("a breath a tap starts, faded in over 0.5 s, is a loop from its tap at any time, over the read that ends past the cause", async () => {
    for (const [periodS, startS] of [[2.9, 0.5], [Math.PI, 3.25], [3.33, 6], [4.1, 6]] as const) {
      expect(await loops(loopScanEnd([{ kind: "press", startMs: startS * 1000, stopMs: startS * 1000 + F }]), sine(periodS, 0.02, startS, 0.5), "scale"), `${periodS} s from ${startS} s`).toEqual(["v"]);
    }
  });

  // A tap scales the item up, then it breathes on top of the new size. The lead-in is counted from when the value first
  // moves, so a loop a late tap starts has the lead-in a loop at load has.
  it("a breath on top of a lead-in move is a loop: a scale-up to 1.05, or a 200 px slide, then a small breath", async () => {
    for (const [periodS, amp] of [[2.5, 0.01], [3, 0.01], [2.5, 0.005], [3, 0.02], [4.1, 0.005]] as const) {
      const scale = (s: number) => 1 + 0.05 * smooth((s - 1) / 0.4) + amp * Math.sin((2 * Math.PI * (s - 1.4)) / periodS) * smooth((s - 1.4) / 0.5);
      expect(await loops(16000, scale, "scale"), `scale ${periodS} s, ${amp}`).toEqual(["v"]);
    }
    for (const [periodS, px] of [[2.5, 1], [3.33, 2], [Math.PI, 0.6]] as const) {
      const slide = (s: number) => 200 * smooth((s - 1) / 0.4) + px * Math.sin((2 * Math.PI * (s - 1.4)) / periodS) * smooth((s - 1.4) / 0.5);
      expect(await loops(16000, slide, "px"), `slide ${periodS} s, ${px} px`).toEqual(["v"]);
    }
  });

  it("a breath whose swing ramps in over 2 s, or after a spring that overshoots, is a loop", async () => {
    const ramp = (s: number) => 1 + 0.03 * Math.min(1, s / 2) * Math.sin((2 * Math.PI * s) / 4);
    const spring = (s: number) => 1 - 0.4 * Math.exp(-6 * s) * Math.cos((2 * Math.PI * s) / 0.5) + 0.02 * Math.sin((2 * Math.PI * s) / 4.4);
    expect(await loops(16000, ramp, "scale")).toEqual(["v"]);
    expect(await loops(16000, spring, "scale")).toEqual(["v"]);
  });

  it("a keyframe heartbeat with two highs a cycle and no hold is a loop; so is a bounce reported with up as negative", async () => {
    const keys: [number, number][] = [[0, 1], [0.2, 1.2], [0.4, 1.05], [0.6, 1.15], [1, 1]];
    const heartbeat = (s: number) => {
      const u = (s / 1.2) % 1;
      const k = keys.findIndex((_, i) => i + 1 < keys.length && u < keys[i + 1]![0]);
      const p = (u - keys[k]![0]) / (keys[k + 1]![0] - keys[k]![0]);
      return keys[k]![1] + (keys[k + 1]![1] - keys[k]![1]) * smooth(p);
    };
    expect(await loops(15000, heartbeat, "scale")).toEqual(["v"]);
    for (const sign of [1, -1]) expect(await loops(15000, (s) => sign * 40 * Math.abs(Math.sin((Math.PI * s) / 0.875)), "px"), `up is ${sign}`).toEqual(["v"]);
  });

  // The fundamental of a loop is LOOP_BEAT_MS (250 ms) or more: a pair of equal beats makes the 500 ms period. A value
  // whose cycle is shorter repeats at 500 ms too, as every multiple of its cycle does, but it is a buzz.
  it("a buzz of 2 frames, 4 frames or 8 frames a cycle after a slide is no loop; a 250 ms cycle is", async () => {
    const slide = (s: number) => 200 * smooth((s - 0.4) / 0.4);
    const buzz = (frames: number, px: number) => (s: number) => slide(s) + (s > 0.8 ? px * Math.sin((2 * Math.PI * (s - 0.8)) / ((frames * F) / 1000)) : 0);
    expect(await loops(16000, (s) => slide(s) + (s > 0.8 ? Math.round(s * 60) % 2 : 0), "px"), "flip-flop 1 px every frame").toEqual([]);
    expect(await loops(16000, buzz(4, 3), "px"), "4 frames a cycle").toEqual([]);
    expect(await loops(16000, buzz(8, 3), "px"), "8 frames a cycle").toEqual([]);
    expect(await loops(16000, buzz(15, 3), "px"), "15 frames a cycle").toEqual(["v"]);
  });

  it("crests pinned at the top while the troughs deepen without end is no loop", async () => {
    expect(await loops(16000, (s) => -4 * s * (1 - Math.cos((2 * Math.PI * s) / 1.2)) / 2, "px")).toEqual([]);
  });

  // The onset branch: a value that starts the same way every period, with holds between (a ticking hand, pulses).
  describe("a run of equal onsets", () => {
    /** A pulse of height `peak(k)` every `everyS`, 0.3 s up and back, held at `base(k)` between. */
    const pulses = (everyS: number, peak: (k: number) => number, base: (k: number) => number = () => 0) => (s: number) => {
      const k = Math.floor((s - 0.5) / everyS);
      if (k < 0) return 0;
      const u = s - 0.5 - k * everyS;
      return base(k) + (u < 0.3 ? peak(k) * Math.sin((Math.PI * u) / 0.3) : 0);
    };
    const bare = (endMs: number, f: (s: number) => number, units: Record<string, string> = {}) => [...loopNames(frames(endMs, f), [], undefined, units).keys()];

    it("pulses of one height every period are a loop, at 500 ms or more; at 400 ms they are not", () => {
      expect(bare(15000, pulses(1, () => 20), { v: "px" })).toEqual(["v"]);
      expect(bare(15000, pulses(0.5, () => 20), { v: "px" })).toEqual(["v"]);
      expect(bare(15000, pulses(0.4, () => 20), { v: "px" })).toEqual([]);
    });

    it("pulses that grow 6 px each beat are no loop", () => {
      expect(bare(15000, pulses(1, (k) => 6 * (k + 1)), { v: "px" })).toEqual([]);
    });

    it("a px staircase with no wrap is no loop; a hand that ticks round in deg is, with the same steps", () => {
      const stairs = pulses(1.2, () => 3, (k) => 20 * k);
      expect(bare(15000, stairs, { v: "px" })).toEqual([]);
      expect(bare(15000, stairs, { v: "deg" })).toEqual(["v"]);
    });

    it("a staircase whose steps shrink, or whose pulses fall each period, is no loop in deg either", () => {
      expect(bare(15000, pulses(1.2, (k) => 20 / (k + 1)), { v: "deg" })).toEqual([]);
    });
  });

  // The same-height test is the unit's floor: over a slide, a breath that decays by less than the floor each period is a
  // loop, and one that decays faster is not.
  it("a lead-in move and a damped breath: a loop when the decay each period is under the unit floor, no loop above it", async () => {
    for (const tau of [3, 4]) {
      const slide = (s: number) => 200 * smooth((s - 1) / 0.4) + (s < 1.4 ? 0 : 2 * Math.sin((2 * Math.PI * (s - 1.4)) / 2.5) * smooth((s - 1.4) / 0.5) * Math.exp(-(s - 1.4) / tau));
      expect(await loops(16000, slide, "px"), `slide, tau ${tau} s`).toEqual([]);
    }
    for (const tau of [3, 4]) {
      const scale = (s: number) => 1 + 0.05 * smooth((s - 1) / 0.4) + (s < 1.4 ? 0 : 0.01 * Math.sin((2 * Math.PI * (s - 1.4)) / 2.5) * smooth((s - 1.4) / 0.5) * Math.exp(-(s - 1.4) / tau));
      expect(await loops(16000, scale, "scale"), `scale, tau ${tau} s`).toEqual([]);
    }
  });

  it("a lead-in move and a breath that stops after three cycles is no loop", async () => {
    expect(await loops(16000, (s) => 1 + 0.05 * smooth((s - 1) / 0.4) + (s > 6 ? 0 : 0.01 * Math.sin((2 * Math.PI * (s - 1.4)) / 1.5) * smooth((s - 1.4) / 0.5)), "scale")).toEqual([]);
  });

  it("a piece that steps three times at a fixed period and then holds is no loop, smooth or instant; one that keeps stepping is a loop only in deg", async () => {
    const stairs = (steps: number, riseS: number) => (s: number) => {
      let y = 0;
      for (let k = 0; k < steps; k++) y += 10 * (riseS === 0 ? (s >= 1 + k ? 1 : 0) : smooth((s - 1 - k) / riseS));
      return y;
    };
    for (const riseS of [0, 0.3]) {
      expect(await loops(15000, stairs(3, riseS), "px"), `3 steps, rise ${riseS} s`).toEqual([]);
      expect(await loops(15000, stairs(14, riseS), "px"), `14 steps in px, rise ${riseS} s`).toEqual([]);
      expect(await loops(15000, stairs(14, riseS), "deg"), `14 steps in deg, rise ${riseS} s`).toEqual(["v"]);
    }
  });

  it("a slow breath is a loop: 5.5 s a cycle shows 3 peaks in a read that ends 6 s past the tap's lift", async () => {
    expect(await loops(21000, sine(5.5, 0.02, 6, 0.5), "scale")).toEqual(["v"]);
  });

  it("a flat-topped repeat is a loop", async () => {
    expect(await loops(15000, (s) => 1 + Math.min(0.01, 0.02 * Math.sin((2 * Math.PI * s) / 3.33)), "scale")).toEqual(["v"]);
  });

  it("the read reaches 15 s past the last cause's stop, or 15 s from load", () => {
    expect(loopScanEnd([])).toBe(15000);
    expect(loopScanEnd([{ kind: "press", startMs: 5000, stopMs: 5017 }])).toBe(20017);
  });

  it("a damped spring (peaks shrink) is no loop", async () => {
    expect(await loops(15000, (s) => 1 + 0.02 * Math.sin((2 * Math.PI * s) / 3) * Math.exp(-s / 1.5), "scale")).toEqual([]);
  });

  it("a value whose period grows each cycle has no fixed period: no loop", async () => {
    const drift = (s: number) => {
      let [start, P] = [0, 3];
      while (start + P <= s) [start, P] = [start + P, P * 1.2];
      return 1 + 0.02 * Math.sin((2 * Math.PI * (s - start)) / P);
    };
    expect(await loops(15000, drift, "scale")).toEqual([]);
  });

  it("a piece that breathes three cycles after a tap and then holds is no loop", async () => {
    expect(await loops(15000, (s) => (s < 1 || s > 1 + 3 * 1.5 ? 1 : 1 + 0.02 * Math.sin((2 * Math.PI * (s - 1)) / 1.5)), "scale")).toEqual([]);
  });

  it("a value that rises with ripples of uneven height is no loop", async () => {
    expect(await loops(15000, (s) => 0.1 * s + 0.01 * Math.sin(5 * s) * (1 + Math.sin(0.7 * s)))).toEqual([]);
  });
});

describe("a steady drift is a loop on every kind (series.ts steadyStep, drift-pages.ts)", { timeout: 60_000 }, () => {
  // The position of a value whose speed eases in over easeS (smoothstep) and then holds at pxPerS.
  const drift = (pxPerS: number, easeS = 0) => (s: number) => (easeS > 0 && s < easeS ? pxPerS * easeS * ((s / easeS) ** 3 - (s / easeS) ** 4 / 2) : pxPerS * (s - easeS / 2));

  describe("steadyStep: the frame step when the last 500 ms move at one steady speed", () => {
    it("a drift of 20, 95 and 400 px/s has its frame step, with or without an ease-in that has ended", () => {
      for (const px of [20, 95, 400]) {
        expect(steadyStep(frames(15000, drift(px)), "v"), `${px} px/s`).toBeCloseTo(px / 60, 6);
        expect(steadyStep(frames(15000, (s) => -px * s), "v"), `${px} px/s leftward`).toBeCloseTo(px / 60, 6);
        expect(steadyStep(frames(15000, (s) => (s < 1.5 ? (px * s * s) / 3 : px * (s - 0.75))), "v"), `${px} px/s after a 1.5 s ramp`).toBeCloseTo(px / 60, 6);
      }
    });

    it("only the last 500 ms are read: a move before them does not matter, and a speed that changes inside them does", () => {
      expect(steadyStep(frames(5000, (s) => (s < 4.4 ? 300 * s : 1320 + 40 * (s - 4.4))), "v")).toBeCloseTo(40 / 60, 6);
      expect(steadyStep(frames(5000, (s) => (s < 4.6 ? 40 * s : 184 + 400 * (s - 4.6))), "v")).toBeNull();
    });

    it("a speed that slows with a 3 s time constant, or wobbles by 20%, or stops, has none", () => {
      expect(steadyStep(frames(15000, (s) => 95 * 3 * (1 - Math.exp(-s / 3))), "v")).toBeNull();
      expect(steadyStep(frames(5000, (s) => 95 * 3 * (1 - Math.exp(-s / 3))), "v")).toBeNull();
      expect(steadyStep(frames(15000, (s) => 95 * s + (95 * 0.2 * 1.1 * (1 - Math.cos((2 * Math.PI * s) / 1.1))) / (2 * Math.PI)), "v")).toBeNull();
      expect(steadyStep(frames(15000, (s) => 95 * Math.min(s, 2)), "v")).toBeNull();
      expect(steadyStep(frames(15000, () => 7), "v")).toBeNull();
    });

    // The slowing is judged on the last 500 ms alone. A value that slows with a time constant of tau loses 0.5/tau of
    // its speed across the window, so every tau up to about 25 s is seen; the whole-series range, which grows with tau,
    // does not give it room.
    it("a speed that slows with a time constant of 4, 6, 10 or 15 s has none, however long the read", () => {
      for (const tau of [3, 4, 6, 10, 15]) {
        for (const endMs of [5000, 15000, 17000, 30000]) {
          expect(steadyStep(frames(endMs, (s) => 95 * tau * (1 - Math.exp(-s / tau))), "v"), `tau ${tau} s, ${endMs} ms read`).toBeNull();
        }
      }
    });

    it("the room a step has does not grow with the length of the read: a speed that wobbles by 3% is none at 5, 15 or 30 s", () => {
      const wobble = (share: number) => (s: number) => 95 * s + (95 * share * 1.1 * (1 - Math.cos((2 * Math.PI * s) / 1.1))) / (2 * Math.PI);
      for (const endMs of [5000, 15000, 17000, 30000]) expect(steadyStep(frames(endMs, wobble(0.03)), "v"), `${endMs} ms read`).toBeNull();
    });

    // A step may differ from the median by 1% of the median (or stillEps of the last 500 ms' own range, when that is more).
    it("a speed that wobbles by 0.5% is steady; one that wobbles by 3%, 5% or 20% is not", () => {
      const wobble = (share: number) => (s: number) => 95 * s + (95 * share * 1.1 * (1 - Math.cos((2 * Math.PI * s) / 1.1))) / (2 * Math.PI);
      expect(steadyStep(frames(15000, wobble(0.005)), "v")).not.toBeNull();
      for (const share of [0.03, 0.05, 0.2]) expect(steadyStep(frames(15000, wobble(share)), "v"), `${share}`).toBeNull();
    });
  });

  describe("neverFasterThan: a value that came to its speed from rest", () => {
    it("a ramp-in to the drift and a hold that lets go never move faster than the drift; a slide-on does", () => {
      const px = 30;
      expect(neverFasterThan(frames(15000, (s) => (s < 1.5 ? (px * s * s) / 3 : px * (s - 0.75))), "v", px / 60)).toBe(true);
      expect(neverFasterThan(frames(15000, drift(px, 1.5)), "v", px / 60)).toBe(true);
      expect(neverFasterThan(frames(15000, (s) => -px * s), "v", px / 60)).toBe(true);
      // Slides on from -800 px over 1 s (smoothstep), then drifts at 30 px/s.
      expect(neverFasterThan(frames(15000, (s) => -800 * (1 - smooth(s)) + px * s), "v", px / 60)).toBe(false);
    });
  });

  describe("loopNames sorts a steady value as a loop", () => {
    const loops = (endMs: number, f: (s: number) => number) => [...loopNames(frames(endMs, f), []).keys()];
    it.each([5, 10, 40].flatMap((speed) => [0, 200, 1000, 1600, 4000].map((entrance) => [speed, entrance])))("a drift of %i px/s, after an entrance of %i px in 0.8 s", (speed, entrance) => {
      expect(loops(17000, (t) => entrance * (1 - (1 - Math.min(1, t / 0.8)) ** 3) + speed * t)).toEqual(["v"]);
    });
    it("a drift of 20, 95 and 400 px/s is a loop, after a hold and an ease back", () => {
      for (const px of [20, 95, 400]) {
        // Held until 1 s (a hand), then the speed eases back over 0.8 s (cubic out).
        const held = (s: number) => {
          const p = Math.min(1, Math.max(0, (s - 1) / 0.8));
          return s < 1 ? 0 : px * (0.8 * (p - (1 - (1 - p) ** 4) / 4) + Math.max(0, s - 1.8));
        };
        expect(loops(15000, drift(px)), `${px} px/s`).toEqual(["v"]);
        expect(loops(15000, drift(px, 1.5)), `${px} px/s eased in`).toEqual(["v"]);
        expect(loops(15000, held), `${px} px/s held then released`).toEqual(["v"]);
      }
    });
    it("a drift that slows with a 3 s time constant, wobbles by 20%, or stops is no loop", () => {
      expect(loops(15000, (s) => 95 * 3 * (1 - Math.exp(-s / 3)))).toEqual([]);
      expect(loops(15000, (s) => 95 * s + (95 * 0.2 * 1.1 * (1 - Math.cos((2 * Math.PI * s) / 1.1))) / (2 * Math.PI))).toEqual([]);
      expect(loops(15000, (s) => 95 * Math.min(s, 3))).toEqual([]);
    });
    it("a drift that slows with a time constant of 4, 6 or 10 s is no loop, at 15 s and 17 s reads", () => {
      for (const tau of [4, 6, 10]) for (const endMs of [15000, 17000]) expect(loops(endMs, (s) => 95 * tau * (1 - Math.exp(-s / tau))), `tau ${tau} s, ${endMs} ms`).toEqual([]);
    });
  });

  // With a first cause (a tap on a choreo or sim page, the first input sample on a live or scroll page) a steady value is a
  // loop only when it moves the same with no input (a marquee that starts a little after load is one). A
  // value that starts at a cause and never stops looks the same at the end of the read: a tween with no clamp (300 px/s
  // from a tap at 250 ms, read 15.25 s) and a body thrown with too little friction (800 px/s, a 6 s time constant, read 16 s).
  describe("loopNames, with a first cause: a steady value that a cause starts is no loop", () => {
    const runaway = (pxPerS: number, atS: number) => (s: number) => (s < atS ? 0 : pxPerS * (s - atS));
    const glide = (v0: number, tau: number, atS: number) => (s: number) => (s < atS ? 0 : v0 * tau * (1 - Math.exp(-(s - atS) / tau)));
    const loopsAfter = (endMs: number, f: (s: number) => number, causeMs?: number) => [...loopNames(frames(endMs, f), [], causeMs).keys()];
    it("a tween that runs on from a tap at 250 ms, and a body thrown with a 6 s friction, are no loop", () => {
      expect(loopsAfter(15250, runaway(300, 0.25), 250)).toEqual([]);
      expect(loopsAfter(16000, glide(800, 6, 0.25), 250)).toEqual([]);
      expect(loopsAfter(16000, glide(800, 60, 0.25), 250), "a friction of 60 s").toEqual([]);
    });
    it("the same values are a loop where no cause is named (an idle page, or a page that starts on load): the creep begins within the lead-in", () => {
      expect(loopsAfter(15250, runaway(300, 0.25))).toEqual(["v"]);
    });
    it("a drift that was moving before the first cause stays a loop, and so does one on a page that starts on load", () => {
      expect(loopsAfter(15000, drift(95, 0.5), 2000)).toEqual(["v"]);
      expect(loopsAfter(15000, drift(95, 1.5), 3000)).toEqual(["v"]);
      expect(loopsAfter(15000, drift(95), 0)).toEqual(["v"]);
    });
  });
});

// A loop that moves on a little each period is no loop, and a value at one steady speed is a loop only if it moves the same
// with no input (or, with no cause, holds that speed from the end of its lead-in). Frames written by hand, no browser.
describe("loop sort: drift under the floor each period adds up, and a creep the input starts is no loop", { timeout: 60_000 }, () => {
  const cos = (s: number, periodS: number) => (1 - Math.cos((2 * Math.PI * s) / periodS)) / 2;
  /** A drift of `pxPerS` whose speed eases in over `easeS` (smoothstep), after `startS` of stillness. */
  const marquee = (pxPerS: number, easeS = 0, startS = 0) => (s: number) => {
    const t = s - startS;
    if (t <= 0) return 0;
    return easeS > 0 && t < easeS ? pxPerS * easeS * ((t / easeS) ** 3 - (t / easeS) ** 4 / 2) : pxPerS * (t - easeS / 2);
  };

  describe("loopSet: the same shape that drifts by less than the floor each period", () => {
    it("a bob that sinks 0.2, 0.4 or 0.5 px a cycle is no loop, at periods from 0.5 to 3 s", async () => {
      for (const periodS of [0.5, 0.6, 1.2, 3]) {
        for (const sink of [0.2, 0.4, 0.5]) {
          expect(await loops(17000, (s) => -12 * cos(s, periodS) + (sink * s) / periodS, "px"), `${sink} px a ${periodS} s cycle`).toEqual([]);
        }
      }
    });

    it("a pulse that grows by 1% of its swing a beat is no loop; one that shrinks by 1% a beat is none either", async () => {
      for (const periodS of [0.6, 0.8, 1.5]) {
        for (const grow of [0.01, -0.01]) {
          expect(await loops(17000, (s) => 1 + 0.04 * (1 + (grow * s) / periodS) * cos(s, periodS), "scale"), `${grow} a ${periodS} s beat`).toEqual([]);
        }
      }
    });

    it("an opacity loop that fades 0.002 a cycle is no loop", async () => {
      for (const periodS of [0.5, 0.8, 2]) {
        expect(await loops(17000, (s) => 0.7 + 0.3 * Math.cos((2 * Math.PI * s) / periodS) - (0.002 * s) / periodS, "opacity"), `${periodS} s`).toEqual([]);
      }
    });

    it("a loop that keeps its crest and sinks its trough by 0.4 px a hop is no loop", async () => {
      expect(await loops(17000, (s) => -20 * cos(s, 1.2) * (1 + (0.4 / 20) * (s / 1.2)), "px")).toEqual([]);
    });

    it("the same shapes that hold their level are loops: float jitter of 1e-5, a sub-frame phase, the whole 15 s read", async () => {
      for (const [periodS, phaseS] of [[0.6, 0], [0.7103, F / 2000], [1.237, 0.0041], [3.33, 0.25 + F / 4000]] as const) {
        const jitter = (s: number) => 1e-5 * Math.sin(s * 977.3);
        expect(await loops(17000, (s) => -12 * cos(s - phaseS, periodS) + jitter(s), "px"), `bob ${periodS} s`).toEqual(["v"]);
        expect(await loops(17000, (s) => 1 + 0.04 * cos(s - phaseS, periodS) + jitter(s), "scale"), `breath ${periodS} s`).toEqual(["v"]);
        expect(await loops(17000, (s) => 0.6 + 0.3 * Math.cos((2 * Math.PI * (s - phaseS)) / periodS) + jitter(s), "opacity"), `shimmer ${periodS} s`).toEqual(["v"]);
      }
    });

    it("a drift of 0.005 px a cycle (0.1 px over the read) is under the floor: a loop", async () => {
      expect(await loops(17000, (s) => -12 * cos(s, 0.6) + (0.005 * s) / 0.6, "px")).toEqual(["v"]);
    });

    it("a hand that ticks round in deg keeps its step each period, and a px value with that step is no loop", async () => {
      const tick = (s: number) => 6 * Math.floor(s) + 6 * smooth((s % 1) / 0.1);
      expect(await loops(17000, tick, "deg")).toEqual(["v"]);
      expect(await loops(17000, tick, "px")).toEqual([]);
    });
  });

  describe("loopNames, the onset branch: pulses whose dip deepens each beat", () => {
    /** A dip of `depth(k)` px every `everyS`, 0.15 s down and back (a sine squared), held at 0 between. */
    const dips = (everyS: number, depth: (k: number) => number) => (s: number) => {
      const k = Math.floor((s - 0.4) / everyS);
      const u = s - 0.4 - k * everyS;
      return k < 0 || u >= 0.15 ? 0 : depth(k) * Math.sin((Math.PI * u) / 0.15) ** 2;
    };
    const bare = (endMs: number, f: (s: number) => number, unit: string) => [...loopNames(frames(endMs, f), [], undefined, { v: unit }).keys()];
    // A crest known to a frame is off by up to 22 px here (a 0.15 s dip is 9 frames), so the onset branch tells a deepening
    // of 52 px over the read from the frames alone; the periodic branch, which seeks exact times, tells the finer ones.
    it("a 200 px dip that deepens by 4 or 6 px a beat is no loop; a dip that holds its depth is", () => {
      for (const grow of [4, 6]) expect(bare(15000, dips(1, (k) => 200 + grow * k), "px"), `${grow} px a beat`).toEqual([]);
      expect(bare(15000, dips(1, () => 200), "px")).toEqual(["v"]);
    });
    it("a dip that deepens by 0.01 px a beat (0.15 px over the read) is under the floor: a loop", () => {
      expect(bare(15000, dips(1, (k) => 200 + 0.01 * k), "px")).toEqual(["v"]);
    });
  });

  describe("loopNames: a value at one steady speed, with no cause named (an idle page, or a page that starts on load)", () => {
    const breathThenCreep = (breathS: number, creepPxS: number) => (s: number) => -6 * cos(Math.min(s, breathS), 1.2) + (s > breathS ? creepPxS * (s - breathS) : 0);
    const bare = (endMs: number, f: (s: number) => number, causeMs?: number) => [...loopNames(frames(endMs, f), [], causeMs, { v: "px" }).keys()];

    it("a marquee that eases in over 1 s on load is a loop, at 20, 95 and 400 px/s", () => {
      for (const px of [20, 95, 400]) expect(bare(15000, marquee(px, 1)), `${px} px/s`).toEqual(["v"]);
    });

    it("a drift that starts late, within the lead-in, is a loop", () => {
      expect(bare(15250, marquee(300, 0, 0.25))).toEqual(["v"]);
      expect(bare(15000, marquee(95, 0.5, 1.5))).toEqual(["v"]);
    });

    it("a breath that runs for 3 s and then turns into a creep is no loop: the speed must hold from the end of the lead-in", () => {
      for (const px of [12, 25, 95]) expect(bare(15000, breathThenCreep(3, px)), `${px} px/s`).toEqual([]);
    });

    it("a value that moves at load, holds, and creeps from 2.5 s (past its lead-in) is no loop; one that first moves at 2.5 s is", () => {
      expect(bare(15000, (s) => (s < 0.3 ? 4 * s : 1.2) + marquee(95, 0, 2.5)(s))).toEqual([]);
      expect(bare(15000, marquee(95, 0, 2.5))).toEqual(["v"]);
    });
  });

  describe("loopNames: a value at one steady speed, with a first cause at causeMs (a tap, or the first input sample)", () => {
    /** At rest until `atS`, then a fling of `v0` px/s that decays at 4 a second to a floor of `minPxS`, and creeps on at it. */
    const fling = (v0: number, minPxS: number, atS: number) => (s: number) => {
      const t = s - atS;
      if (t <= 0) return 0;
      const tFloor = Math.log(v0 / minPxS) / 4;
      return t < tFloor ? (v0 / 4) * (1 - Math.exp(-4 * t)) : (v0 / 4) * (1 - minPxS / v0) + minPxS * (t - tFloor);
    };
    const breath = (s: number) => -6 * cos(Math.min(s, 1.2), 1.2);
    const breathThenCreep = (creepPxS: number, atS: number) => (s: number) => -6 * cos(s, 1.2) + (s > atS ? creepPxS * (s - atS) : 0);
    /** `f` read with the cause, and `quiet` (the page read with no input; none: loopNames' own fallback). */
    const withCause = (endMs: number, f: (s: number) => number, causeMs: number, quiet?: (s: number) => number) => [...loopNames(frames(endMs, f), [], causeMs, { v: "px" }, quiet ? frames(endMs, quiet) : undefined).keys()];
    const atRest = () => 0;

    it("a fling that decays to a floor speed and creeps on, from a value that was at rest, is no loop (a live page)", () => {
      for (const minPxS of [15, 30, 95]) {
        expect(withCause(16000, fling(600, minPxS, 0.25), 250, atRest), `${minPxS} px/s`).toEqual([]);
        expect(withCause(16000, fling(600, minPxS, 0.25), 250), `${minPxS} px/s, no quiet read`).toEqual([]);
      }
    });

    it("an unclamped creep after a breath is no loop, whichever way the breath was going when the cause came", () => {
      // The breath goes down (a negative step) for its first 600 ms, so at 250 ms a creep of -px/s goes the way the breath goes.
      for (const px of [12, 25, 95, -12, -25, -95]) {
        expect(withCause(15250, breathThenCreep(px, 0.25), 250, (s) => -6 * cos(s, 1.2)), `${px} px/s`).toEqual([]);
        expect(withCause(15250, breathThenCreep(px, 0.25), 250), `${px} px/s, no quiet read`).toEqual([]);
      }
    });

    it("a drift that moves the same with no input is a loop: it was moving, easing in, or not yet started when the cause came", () => {
      for (const px of [20, 95, 400]) {
        for (const [easeS, startS] of [[0, 0], [0.5, 0], [1, 0], [0, 0.2], [0, 0.3], [0, 0.6], [0.5, 1], [0, 2.5]]) {
          const f = marquee(px, easeS, startS);
          expect(withCause(15000, f, 250, f), `${px} px/s, eased in over ${easeS} s, from ${startS} s`).toEqual(["v"]);
        }
        expect(withCause(15000, marquee(px, 1), 3000, marquee(px, 1)), `${px} px/s, cause after the ease`).toEqual(["v"]);
      }
    });

    it("with no quiet read, a value must itself be moving at the steady speed in the frame before the cause", () => {
      for (const px of [20, 95, 400]) {
        expect(withCause(15000, marquee(px), 250), `${px} px/s`).toEqual(["v"]);
        expect(withCause(15000, marquee(px, 0.5), 250), `${px} px/s, still easing in`).toEqual([]);
        expect(withCause(15000, marquee(px, 1), 3000), `${px} px/s, cause after the ease`).toEqual(["v"]);
      }
    });

    it("a value the input turns to another speed, or another way, than it had alone is no loop", () => {
      // Alone it drifts back at 40 px/s; with the input it ends going on at 95 px/s the other way.
      const alone = (s: number) => -40 * s;
      expect(withCause(15250, (s) => (s < 0.25 ? -40 * s : -10 + 95 * (s - 0.25)), 250, alone)).toEqual([]);
      expect(withCause(15250, (s) => (s < 0.25 ? 400 * s : 100 + 20 * (s - 0.25)), 250, (s) => 400 * s)).toEqual([]);
      // Alone it drifts at 20 px/s; with the input it ends going on at 95.
      expect(withCause(15250, (s) => (s < 0.25 ? 20 * s : 5 + 95 * (s - 0.25)), 250, (s) => 20 * s)).toEqual([]);
    });

    it("a breath that turns into a creep from load is no loop on a page that also answers a tap, with or without a quiet read", () => {
      // The page's own value starts on load and does the same with no input, so the quiet read is the frames themselves.
      for (const px of [12, 25, 95, -25]) {
        // One breath of 1.2 s from load, then rest, then a creep from 3 s.
        const f = (t: number) => breath(t) + (t > 3 ? px * (t - 3) : 0);
        expect(withCause(15250, f, 250, f), `${px} px/s, quiet read`).toEqual([]);
        expect(withCause(15250, f, 250), `${px} px/s, no quiet read`).toEqual([]);
        expect(withCause(15250, f, 0), `${px} px/s, no cause`).toEqual([]);
      }
    });

    it("a marquee that starts on load and eases in is still a loop on a page that also answers a tap", () => {
      const f = marquee(95, 1);
      expect(withCause(15250, f, 250, f)).toEqual(["v"]);
    });

    it("a value that breathes alone and then creeps with the input is no loop", () => {
      expect(withCause(15250, breathThenCreep(25, 0.25), 250, breath)).toEqual([]);
    });

    it("a cause at 0 is a page that starts on load: the lead-in rule applies", () => {
      expect(withCause(15000, breathThenCreep(25, 3), 0)).toEqual([]);
      expect(withCause(15000, marquee(95, 1), 0)).toEqual(["v"]);
    });
  });
});
