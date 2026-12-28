import { describe, expect, it } from "vitest";
import { settleTime } from "../src/core/spring.ts";
import { tween, type Scheduler, type Tween } from "../src/three/index.ts";

function fake(reduced = false) {
  let now = 0;
  let id = 0;
  const frames = new Map<number, (n: number) => void>();
  const timers = new Map<number, { at: number; cb: () => void }>();
  const fire = () => {
    for (const [i, t] of [...timers]) if (t.at <= now) {
      timers.delete(i);
      t.cb();
    }
  };
  const sched: Scheduler = {
    now: () => now,
    frame: (cb) => (frames.set(++id, cb), id),
    cancelFrame: (i) => void frames.delete(i),
    timeout: (cb, ms) => (timers.set(++id, { at: now + ms, cb }), id),
    clearTimeout: (i) => void timers.delete(i as number),
    reduced: () => reduced,
  };
  return {
    sched,
    tick(ms = 16) {
      now += ms;
      const fs = [...frames.values()];
      frames.clear();
      for (const f of fs) f(now);
      fire();
    },
    /** Run queued frame callbacks with a chosen timestamp, without moving the clock. */
    frameAt(stamp: number) {
      const fs = [...frames.values()];
      frames.clear();
      for (const f of fs) f(stamp);
    },
    now: () => now,
    /** Frames and timers still waiting to run. */
    queued: () => frames.size + timers.size,
    advance(ms: number) {
      now += ms;
      fire();
    },
  };
}

const springOf = (visualDuration: number, bounce: number) => ({ visualDuration, bounce, reduced: "fade" as const });

describe("three tween", () => {
  it("reaches the target and calls onDone once", () => {
    const f = fake();
    const seen: number[] = [];
    let done = 0;
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => seen.push(x), onDone: () => done++ }, f.sched);
    for (let i = 0; i < 60; i++) f.tick();
    expect(t.done).toBe(true);
    expect(seen.at(-1)).toBe(100);
    expect(done).toBe(1);
  });

  it("never passes the target when bounce is 0", () => {
    const f = fake();
    const seen: number[] = [];
    tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => seen.push(x) }, f.sched);
    for (let i = 0; i < 60; i++) f.tick();
    expect(Math.max(...seen)).toBeLessThanOrEqual(100);
  });

  it("overshoots when bounce is 0.3", () => {
    const f = fake();
    const seen: number[] = [];
    tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => seen.push(x) }, f.sched);
    for (let i = 0; i < 60; i++) f.tick();
    expect(Math.max(...seen)).toBeGreaterThan(102);
  });

  it("lands with no frames (hidden page)", () => {
    const f = fake();
    let last = Number.NaN;
    let done = 0;
    tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => (last = x), onDone: () => done++ }, f.sched);
    f.advance(2000);
    expect(last).toBe(100);
    expect(done).toBe(1);
  });

  it("retarget keeps position and velocity", () => {
    const f = fake();
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: () => {} }, f.sched);
    for (let i = 0; i < 9; i++) f.tick();
    const x = t.value;
    const v = t.velocity;
    t.retarget(0);
    expect(t.value).toBeCloseTo(x, 9);
    expect(t.velocity).toBeCloseTo(v, 6);
    for (let i = 0; i < 80; i++) f.tick();
    expect(t.value).toBe(0);
  });

  it("restarts from rest when retargeted after it finished", () => {
    const f = fake();
    const t = tween({ from: 0, to: 10, spring: springOf(0.2, 0), reducedFade: 0.15, onUpdate: () => {} }, f.sched);
    for (let i = 0; i < 60; i++) f.tick();
    t.retarget(20);
    expect(t.done).toBe(false);
    expect(t.value).toBeCloseTo(10, 9);
    for (let i = 0; i < 60; i++) f.tick();
    expect(t.value).toBe(20);
  });

  it("jumps under reduced motion, and asks for a fade when the move says fade", () => {
    const f = fake(true);
    let last = Number.NaN;
    let fade = 0;
    tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => (last = x), onReducedFade: (s) => (fade = s) }, f.sched);
    expect(last).toBe(100);
    expect(fade).toBe(0.15);

    let fade2 = 0;
    tween({ from: 0, to: 1, spring: { visualDuration: 0.1, bounce: 0, reduced: "instant" }, reducedFade: 0.15, onUpdate: () => {}, onReducedFade: (s) => (fade2 = s) }, f.sched);
    expect(fade2).toBe(0);
  });

  it("stop() halts without calling onDone", () => {
    const f = fake();
    let done = 0;
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: () => {}, onDone: () => done++ }, f.sched);
    f.tick();
    t.stop();
    f.advance(5000);
    expect(done).toBe(0);
  });

  it("honors reduced motion on every retarget, not just the first move", () => {
    const f = fake(true);
    const seen: number[] = [];
    let fades = 0;
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => seen.push(x), onReducedFade: () => fades++ }, f.sched);
    t.retarget(0);
    expect(seen.at(-1)).toBe(0);
    expect(fades).toBe(2);
    const n = seen.length;
    f.tick();
    expect(seen.length).toBe(n);
    f.advance(5000);
    expect(t.done).toBe(true);
  });

  it("stop() freezes value and velocity", () => {
    const f = fake();
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: () => {} }, f.sched);
    f.tick();
    f.tick();
    t.stop();
    const x = t.value;
    f.advance(200);
    expect(t.value).toBe(x);
    expect(t.velocity).toBe(0);
  });

  it("retarget after stop() starts from the held position at rest", () => {
    const f = fake();
    const seen: number[] = [];
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => seen.push(x) }, f.sched);
    f.tick();
    t.stop();
    const held = t.value;
    f.advance(200);
    seen.length = 0;
    t.retarget(held + 10);
    f.tick();
    expect(Math.abs(seen[0]! - held)).toBeLessThan(1);
  });

  it("never steps backwards when a frame stamp predates a retarget", () => {
    const f = fake();
    const seen: number[] = [];
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => seen.push(x) }, f.sched);
    for (let i = 0; i < 5; i++) f.tick();
    const x = t.value;
    t.retarget(0);
    seen.length = 0;
    f.frameAt(f.now() - 4);
    expect(seen[0]).toBeCloseTo(x, 9);
  });

  it("retarget with a bounce-0 spring does not overshoot, and velocity carries", () => {
    const f = fake();
    const seen: number[] = [];
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => seen.push(x) }, f.sched);
    for (let i = 0; i < 6; i++) f.tick();
    const x = t.value;
    const v = t.velocity;
    t.retarget(0, springOf(0.3, 0));
    expect(t.value).toBeCloseTo(x, 9);
    expect(t.velocity).toBeCloseTo(v, 6);
    seen.length = 0;
    for (let i = 0; i < 80; i++) f.tick();
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
    expect(t.value).toBe(0);
  });

  it("retarget without a spring keeps the first spring (bounces again)", () => {
    const f = fake();
    const seen: number[] = [];
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => seen.push(x) }, f.sched);
    for (let i = 0; i < 6; i++) f.tick();
    t.retarget(0);
    seen.length = 0;
    for (let i = 0; i < 80; i++) f.tick();
    expect(Math.min(...seen)).toBeLessThan(-2);
  });

  it("retarget reads reduced motion at that moment, not at the start", () => {
    let reduced = false;
    const f = fake();
    const sched = { ...f.sched, reduced: () => reduced };
    const seen: number[] = [];
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0.3), reducedFade: 0.15, onUpdate: (x) => seen.push(x) }, sched);
    f.tick();
    reduced = true;
    t.retarget(0, springOf(0.3, 0.3));
    expect(seen.at(-1)).toBe(0);
    expect(t.value).toBe(0);
    const n = seen.length;
    f.tick();
    expect(seen.length).toBe(n);
  });

  it("keeps one frame loop when onUpdate retargets on every frame", () => {
    const f = fake();
    let calls = 0;
    let target = 100;
    const t: Tween = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: () => (calls++, t.retarget(++target)) }, f.sched);
    const perFrame: number[] = [];
    for (let i = 0; i < 10; i++) {
      calls = 0;
      f.tick();
      perFrame.push(calls);
    }
    expect(perFrame).toEqual(Array(10).fill(1));
  });

  it("leaves nothing queued when onUpdate calls stop()", () => {
    const f = fake();
    const t: Tween = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: () => t.stop() }, f.sched);
    f.tick();
    expect(f.queued()).toBe(0);
  });

  const SETTLE_MS = settleTime(0.3, 0) * 1000;

  it("under reduced motion, calls onDone after the settle time, so it may use the handle", () => {
    const f = fake(true);
    const seen: number[] = [];
    const done: number[] = [];
    const t: Tween = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => seen.push(x), onDone: () => done.push(t.value) }, f.sched);
    expect(seen).toEqual([100]);
    f.advance(SETTLE_MS - 1);
    expect(done).toEqual([]);
    expect(t.done).toBe(false);
    f.advance(2);
    expect(done).toEqual([100]);
    expect(t.done).toBe(true);
    expect(seen).toEqual([100, 100]);
  });

  it("under reduced motion, a back-and-forth loop in onDone keeps the move's pace", () => {
    const f = fake(true);
    const seen: number[] = [];
    let count = 0;
    const t: Tween = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => seen.push(x), onDone: () => t.retarget(++count % 2 ? 0 : 100) }, f.sched);
    expect(count).toBe(0);
    for (let i = 1; i <= 4; i++) {
      f.advance(SETTLE_MS + 1);
      expect(count).toBe(i);
    }
    expect(seen).toEqual([100, 100, 0, 0, 100, 100, 0, 0, 100]);
  });

  it("under reduced motion, stop() before onDone cancels it", () => {
    const f = fake(true);
    let done = 0;
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: () => {}, onDone: () => done++ }, f.sched);
    t.stop();
    f.advance(5000);
    expect(done).toBe(0);
    expect(t.value).toBe(100);
  });

  it("under reduced motion, retarget() before onDone cancels it and starts a new wait", () => {
    const f = fake(true);
    let done = 0;
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: () => {}, onDone: () => done++ }, f.sched);
    f.advance(SETTLE_MS / 2);
    t.retarget(0);
    f.advance(SETTLE_MS / 2 + 1);
    expect(done).toBe(0);
    f.advance(SETTLE_MS / 2);
    expect(done).toBe(1);
    expect(f.queued()).toBe(0);
  });

  it.each(["stop", "retarget"] as const)("under reduced motion, %s() inside onUpdate also cancels the pending onDone", (call) => {
    const f = fake(true);
    let done = 0;
    let act = false;
    const t: Tween = tween({
      from: 0,
      to: 100,
      spring: springOf(0.3, 0),
      reducedFade: 0.15,
      onUpdate: () => {
        if (!act) return;
        act = false;
        if (call === "stop") t.stop();
        else t.retarget(7);
      },
      onDone: () => done++,
    }, f.sched);
    act = true;
    t.retarget(50);
    f.advance(5000);
    expect(done).toBe(call === "stop" ? 0 : 1);
  });

  it("under reduced motion, a target that moves in every onUpdate moves once a frame", () => {
    const f = fake(true);
    const seen: number[] = [];
    let t: Tween | undefined;
    let done = 0;
    t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => (seen.push(x), t?.retarget(x + 1)), onDone: () => done++ }, f.sched);
    expect(seen).toEqual([100]);
    t.retarget(0);
    for (let i = 0; i < 3; i++) f.tick();
    expect(seen).toEqual([100, 0, 1, 2, 3]);
    expect(done).toBe(0);
  });

  it("under reduced motion, a retarget() in onReducedFade draws only the new target", () => {
    const f = fake(true);
    const seen: number[] = [];
    let t: Tween | undefined;
    let done = 0;
    t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => seen.push(x), onReducedFade: () => { if (t && t.value !== 7) t.retarget(7); }, onDone: () => done++ }, f.sched);
    t.retarget(50);
    f.tick();
    expect(seen).toEqual([100, 7]);
    f.advance(5000);
    expect(done).toBe(1);
  });

  it("under reduced motion on a hidden page, the last target fades and is drawn before onDone, whatever stop() the fade calls", () => {
    const f = fake(true);
    const log: string[] = [];
    let t: Tween | undefined;
    t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { log.push(`at ${x}`); if (x === 50) t!.retarget(7); }, onReducedFade: () => { log.push("fade"); if (t?.done) t.stop(); }, onDone: () => log.push("done") }, { ...f.sched, frame: () => -1, cancelFrame: () => {} });
    t.retarget(50);
    f.advance(5000);
    expect(log).toEqual(["fade", "at 100", "fade", "at 50", "fade", "at 7", "done"]);
  });

  it.each([true, false])("a retarget() in the last onUpdate cancels onDone, and a stop() there does nothing (reduced motion: %s)", (reduced) => {
    for (const call of ["stop", "retarget"] as const) {
      const f = fake(reduced);
      const seen: number[] = [];
      let done = 0;
      let t: Tween | undefined;
      t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { seen.push(x); if (t?.done && x === 100) t[call](200); }, onDone: () => done++ }, f.sched);
      f.advance(5000);
      expect(done).toBe(call === "stop" ? 1 : 0);
      for (let i = 0; i < 120; i++) f.tick();
      expect(done).toBe(1);
      expect(seen.at(-1)).toBe(call === "stop" ? 100 : 200);
    }
  });

  /** A scheduler whose reduced-motion setting the test turns on and off. */
  function switchable(reduced: boolean) {
    const f = fake();
    const setting = { reduced };
    return { ...f, setting, sched: { ...f.sched, reduced: () => setting.reduced } };
  }

  it.each([true, false])("`if (!t.done) t.stop()` stops a move before the next one starts, so its onDone never comes (reduced motion: %s)", (reduced) => {
    const f = fake(reduced);
    let visible = true;
    const move = (to: number, onDone?: () => void) => tween({ from: 100 - to, to, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: () => {}, ...(onDone ? { onDone } : {}) }, f.sched);
    const close = move(0, () => (visible = false));
    f.tick(100);
    if (!close.done) close.stop();
    move(100);
    f.advance(5000);
    expect(visible).toBe(true);
  });

  it("calls onDone once when reduced motion turns on during a move whose last onUpdate retargets", () => {
    const f = switchable(false);
    let done = 0;
    const t: Tween = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { if (x === 100) t.retarget(7); }, onDone: () => done++ }, f.sched);
    f.tick();
    f.setting.reduced = true;
    f.advance(SETTLE_MS + 60);
    expect(done).toBe(0);
    f.advance(5000);
    expect(done).toBe(1);
  });

  it("asks for one fade when reduced motion turns on and onUpdate then retargets once", () => {
    const f = switchable(false);
    const log: string[] = [];
    const t: Tween = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { log.push(x === 20 ? "at 20" : "moves"); if (x > 30) t.retarget(20); }, onReducedFade: () => log.push("fade"), onDone: () => log.push("done") }, f.sched);
    while (log.length < 2) f.tick();
    f.setting.reduced = true;
    log.length = 0;
    for (let i = 0; i < 120; i++) f.tick();
    expect(log.filter((l) => l !== "moves")).toEqual(["fade", "at 20", "at 20", "done"]);
    expect(t.velocity).toBe(0);
  });

  it("under reduced motion, a move that starts at speed stands still at its target", () => {
    const f = switchable(false);
    const t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: () => {}, velocity: 500 }, f.sched);
    f.tick(80);
    f.setting.reduced = true;
    t.retarget(50);
    f.tick(80);
    expect([t.value, t.velocity, t.done]).toEqual([50, 0, false]);
  });

  it("animates the next move when reduced motion turns off while a jump still waits for its frame", () => {
    const f = switchable(true);
    const seen: number[] = [];
    let t: Tween | undefined;
    t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { seen.push(x); if (x === 50) t!.retarget(60); } }, f.sched);
    t.retarget(50);
    f.setting.reduced = false;
    t.retarget(0);
    seen.length = 0;
    for (let i = 0; i < 10; i++) f.tick();
    expect(seen).toHaveLength(10);
    expect(seen[0]).toBeGreaterThan(50);
    expect(seen[9]).toBeLessThan(seen[0]!);
  });

  it("under reduced motion, stop() before a jump is drawn holds what is on screen", () => {
    const f = fake(true);
    const seen: number[] = [];
    let t: Tween | undefined;
    t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { seen.push(x); if (x === 50) t!.retarget(9); } }, f.sched);
    t.retarget(50);
    t.stop();
    expect(t.value).toBe(50);
    f.tick();
    f.advance(5000);
    expect(seen).toEqual([100, 50]);
  });

  it("under reduced motion, stop() in onReducedFade draws nothing", () => {
    const f = fake(true);
    const seen: number[] = [];
    let t: Tween | undefined;
    t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => seen.push(x), onReducedFade: () => t?.stop() }, f.sched);
    t.retarget(50);
    f.advance(5000);
    expect(seen).toEqual([100]);
    expect(f.queued()).toBe(0);
  });

  it.each(["stop", "retarget"] as const)("under reduced motion on a hidden page, %s() in the late draw decides if onDone comes", (call) => {
    const f = fake(true);
    const log: string[] = [];
    let t: Tween | undefined;
    t = tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { log.push(`at ${x}`); if (x === 50) t!.retarget(7); if (x === 7) t![call](8); }, onDone: () => log.push("done") }, { ...f.sched, frame: () => -1, cancelFrame: () => {} });
    t.retarget(50);
    f.advance(5000);
    // The late draw is the move's last one, so a stop() there has nothing left to stop.
    expect(log).toEqual(["at 100", "at 50", "at 7", ...(call === "stop" ? ["done"] : [])]);
    f.advance(5000);
    expect(log.slice(3)).toEqual(call === "stop" ? ["done"] : ["at 8", "done"]);
  });

  it.each(["onUpdate", "onReducedFade"] as const)("under reduced motion, a first %s that throws leaves nothing to run later, and one in a retarget() leaves the tween usable", (name) => {
    const f = fake(true);
    let fail = true;
    let done = 0;
    const seen: number[] = [];
    const act = () => { if (fail) throw new Error("no"); };
    const make = () => tween({ from: 0, to: 100, spring: springOf(0.3, 0), reducedFade: 0.15, onUpdate: (x) => { if (name === "onUpdate") act(); seen.push(x); }, onReducedFade: () => { if (name === "onReducedFade") act(); }, onDone: () => done++ }, f.sched);
    expect(make).toThrow("no");
    expect(f.queued()).toBe(0);
    fail = false;
    const t = make();
    fail = true;
    expect(() => t.retarget(5)).toThrow("no");
    fail = false;
    t.retarget(6);
    expect(seen).toEqual([100, 6]);
    f.advance(5000);
    expect(done).toBe(1);
  });
});
