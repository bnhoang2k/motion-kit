import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { run, type CliIo } from "../../src/cli/run.ts";
import { closeBrowser, FRAME_MS, openPage } from "../../src/gate/harness.ts";
import { BROWSER_NOTE, inputPastSpan, inputStartAfter, kindGate, recordedSpan, SETTLE_MS, SPAN_MS, sweepInput, type KindVerdict } from "../../src/gate/kind-gate.ts";
import { INPUT_START_MS, syntheticInput } from "../../src/gate/synthetic-input.ts";
import { rules as liveRules } from "../../kinds/live/gate.ts";
import { inputSlug, writeInputBar, type InputPage } from "./input-pages.ts";
import { baseBar } from "../knob-base.ts";
import { commitInput, commitPage, earlyLift } from "./commit-pages.ts";
import "./sweep-priority.ts";
import { clockGap, failing, linesOf, page, PAGES } from "./gate-shared.ts";

// The kind gate's verdicts: the browser's own console notes, the command, the synthetic input, and the planted faults of
// each rule. The rest is in kind-gate-drawn, kind-gate-jumps and kind-gate-rest.test.ts.

afterAll(async () => {
  await closeBrowser();
});

// The GL driver notes come only to the first WebGL context of a fresh browser, so these tests close the shared browser and
// start another. That must happen with no other test running in this file, and a block that is not concurrent runs alone
// only among the blocks at its own level: so it sits at the top of the file, as a sibling of the concurrent blocks, and runs
// first. (Its name is the same as the block it belongs to, so the tests keep their names.) Anything else that closes the
// browser sits up here too.
describe("the kind gate", { concurrent: false, timeout: 120_000 }, () => {
  // Chromium writes up to 4 GL driver notes in the first WebGL context of a fresh browser. The page cannot cause or
  // stop them, so consoleClean leaves out that one note and counts everything else.
  describe("consoleClean and the browser's GL driver notes", () => {
    const note = "warning: [.WebGL-0x12c00517e00]GL Driver Message (OpenGL, Performance, GL_CLOSE_PATH_NV, High): GPU stall due to ReadPixels";

    it("leaves out the real note, and counts near-misses: an error, a page warning, a driver message that is not Performance", () => {
      expect(BROWSER_NOTE.test(note)).toBe(true);
      expect(BROWSER_NOTE.test(note.replace(/^warning/, "error"))).toBe(false);
      expect(BROWSER_NOTE.test("warning: x")).toBe(false);
      expect(BROWSER_NOTE.test(note.replace("Performance", "Other"))).toBe(false);
    });

    it("a WebGL page that writes nothing itself passes in a fresh browser", async () => {
      await closeBrowser();
      const v = await kindGate(page("live-webgl-clear"));
      expect(failing(v)).toEqual([]);
    });

    it.each([
      ["live-webgl-warn", /^consoleClean: warning: x \(the (\?seek|live) run\)$/],
      ["live-webgl-own-error", /^consoleClean: error: GL error 1280 \(the (\?seek|live) run\)$/],
    ])("%s still fails consoleClean in a fresh browser", async (name, line) => {
      await closeBrowser();
      const v = await kindGate(page(name));
      expect(failing(v)).toContain("consoleClean");
      expect(v.failures.filter((f) => f.startsWith("consoleClean:"))).toEqual(expect.arrayContaining([expect.stringMatching(line)]));
      expect(v.failures.filter((f) => f.includes("GL Driver Message"))).toEqual([]);
    });
  });
});

// `motion-kit gate` closes the shared browser when it ends, as the command should, so it runs alone too.
describe("motion-kit gate", { concurrent: false }, () => {
  function io() {
    const out: string[] = [];
    const err: string[] = [];
    const api: CliIo = {
      cwd: PAGES,
      out: (s) => out.push(s),
      err: (s) => err.push(s),
      read: (p) => (existsSync(p) ? readFileSync(p, "utf8") : undefined),
      write: () => undefined,
    };
    return { api, out, err };
  }

  it("exits 0 and prints passed for a good page, with the distance lines as information", async () => {
    const t = io();
    expect(await run(["gate", "idle-good.html"], t.api)).toBe(0);
    expect(t.out.join("")).toBe(
      ["note: drawn: the page reports no objects, so a part that moves only while a reported value does is not checked", "idle.period 1.6 s, 60% below base 4.0 s", "passed", ""].join("\n"),
    );
    expect(t.err.join("")).toBe("");
  });

  it("exits 1 and prints failed: n for a fault page", async () => {
    const t = io();
    expect(await run(["gate", "scroll-one-way.html"], t.api)).toBe(1);
    expect(t.out.join("")).toMatch(/(^|\n)failed: 1\n$/);
    expect(t.err.join("")).toMatch(/^reverses: p moves /);
  });
});

describe.concurrent("the synthetic input", () => {
  it("live: a 300 px curve over 600 ms from the viewport center, one sample per frame, x and y not in proportion", () => {
    const input = syntheticInput("live");
    expect(input?.kind).toBe("pointer");
    const s = input!.samples as [number, number, number][];
    expect(s).toHaveLength(37);
    const [first, mid, last] = [s[0]!, s[18]!, s[s.length - 1]!];
    expect(first.slice(1)).toEqual([640, 360]);
    expect(last[0] - first[0]).toBeCloseTo(600, 6);
    const length = s.slice(1).reduce((sum, q, i) => sum + Math.hypot(q[1] - s[i]![1], q[2] - s[i]![2]), 0);
    expect(length).toBeCloseTo(300, 6);
    // Right at a steady speed, while the curve dips down and comes back up.
    expect(mid[1] - first[1]).toBeCloseTo((last[1] - first[1]) / 2, 6);
    expect(mid[2]).toBeGreaterThan(first[2] + 50);
    expect(last[2]).toBeCloseTo(first[2], 6);
  });

  it("scroll: 3 ticks of 100 px down 50 ms apart, then 3 up; idle: none", () => {
    const s = syntheticInput("scroll")!.samples as [number, number][];
    const changes = s.filter((q, i) => q[1] !== (i === 0 ? 0 : s[i - 1]![1])).map((q) => q[1]);
    expect(changes).toEqual([100, 200, 300, 200, 100, 0]);
    expect(syntheticInput("idle")).toBeNull();
  });

  it("choreo and sim: a tap at the viewport center, lifted one frame later", () => {
    for (const kind of ["choreo", "sim"] as const) {
      expect(syntheticInput(kind)).toEqual({ kind: "pointer", samples: [[INPUT_START_MS, 640, 360, 1], [INPUT_START_MS + FRAME_MS, 640, 360, 0]] });
    }
  });

  it("starts at a later frame time when asked, with the same shape", () => {
    const at = (kind: "live" | "scroll", start?: number) => syntheticInput(kind, start)!.samples as number[][];
    const later = 120 * FRAME_MS;
    for (const kind of ["live", "scroll"] as const) {
      const [base, moved] = [at(kind), at(kind, later)];
      expect(moved[0]![0]).toBeCloseTo(later, 9);
      expect(moved.map((q) => [q[0]! - later, ...q.slice(1)])).toEqual(base.map((q) => [expect.closeTo(q[0]! - INPUT_START_MS, 9), ...q.slice(1)]));
    }
  });

  /** Frames every 1/60 s to `toMs`, with one value v(ms). */
  const framesOf = (toMs: number, v: (ms: number) => number) => Array.from({ length: Math.round(toMs / FRAME_MS) + 1 }, (_, i) => ({ ms: i * FRAME_MS, values: { v: v(i * FRAME_MS) } }));

  it("waits for the page's load motion: 250 ms in, or 250 ms after the load motion ends when it ends later", () => {
    // No load motion, and a load motion that ends before 250 ms: the input starts 250 ms in.
    expect(inputStartAfter(framesOf(3000, () => 0))).toBeCloseTo(INPUT_START_MS, 9);
    expect(inputStartAfter(framesOf(3000, (ms) => Math.min(ms, 200)))).toBeCloseTo(INPUT_START_MS, 9);
    // A load motion that ends at 600 ms: the input starts 250 ms later, on the frame grid.
    const after = inputStartAfter(framesOf(3000, (ms) => Math.min(ms, 600)));
    expect(after).toBeCloseTo(51 * FRAME_MS, 9);
    // A page still moving at the end of the scan (a loop) never settles, so the input keeps 250 ms.
    expect(inputStartAfter(framesOf(3000, (ms) => Math.sin(ms / 100)))).toBeCloseTo(INPUT_START_MS, 9);
  });

  it("a recorded input's span reaches its last trace row and its last sample plus the settle window", () => {
    const at = (end: number) => ({ kind: "pointer" as const, samples: [[250, 0, 0], [end, 10, 0]] as [number, number, number][] });
    expect(recordedSpan(at(850), [])).toBe(SPAN_MS);
    expect(recordedSpan(at(2933), [])).toBeCloseTo(2933 + SETTLE_MS, 9);
    expect(recordedSpan(at(2933), [0, 4616.666666666667])).toBeCloseTo(Math.max(4616.666666666667, 2933 + SETTLE_MS), 9);
  });

  it("an input that runs past the span is a failure line", () => {
    const input = { kind: "pointer" as const, samples: [[250, 0, 0], [3500, 10, 0]] as [number, number, number][] };
    expect(inputPastSpan(input, 4000)).toEqual([]);
    expect(inputPastSpan(null, 3000)).toEqual([]);
    expect(inputPastSpan(input, 3000)).toEqual(["span: the input runs to 3500 ms, past the 3000 ms the rules read"]);
  });

  it("the reduced-motion sweep scrolls down in 50 px steps to the page's end, holds, and comes back up", () => {
    const s = sweepInput(INPUT_START_MS, 220).samples;
    expect(s[0]![1]).toBe(0);
    const ys = s.map((q) => q[1]);
    expect(Math.max(...ys)).toBe(200);
    expect(ys[ys.length - 1]).toBe(0);
    expect([...new Set(ys)]).toEqual([0, 50, 100, 150, 200]);
    s.forEach((q, i) => expect(q[0]).toBeCloseTo(INPUT_START_MS + i * FRAME_MS, 9));
  });
});

describe.concurrent("the kind gate", { timeout: 120_000 }, () => {
  // idle-rise-50ms: a 50 ms eased rise is no pop. moves-*: a 600 ms ease-in-out, a 1 s spring with no bounce and a
  // 600 ms easeInBack (its dip is not the move) have no attack bound; a 1.2 s loop with a 480 ms bump
  // is a loop, not a pulse. bar-cut-move: a slide that starts before a cut and jumps at it is two moves, the cut's
  // jump no pop. live-hit-test: a press grabs only on the dot, so the regrab must aim at
  // it; live-slider-x does the same for a knob that follows only x. bar-cut: a bar's one-frame jump
  // at a cut in its trace.json is no pop.
  // choreo-good: a second tap turns the bars back; choreo: it is ignored; choreo-cycle: it sends them on to the next of
  // three stops, a rest only a later tap reaches; choreo-load: the sequence starts on load and a tap does nothing, so
  // the gate judges the load sequence. choreo-pause: bars 2.4 s apart, so the sequence holds still between them and
  // runs past 5 s; choreo-shake: a there-and-back shake, which reduced motion may skip, since it ends where it began,
  // and whose 200 ms rise is no flash; choreo-toast: bars slide out, hold 1.5 s and slide back, and reduced motion
  // shows the hold, then leaves it in one frame. choreo-rider: a close button rides a bar and the tap's spot crosses
  // it mid-move, so the repeated tap lands on it and the page docks the bars at a rest no tap reaches; that rest is the
  // one a press on the button at rest also reaches, so the page passes.
  // sim-good: a dropped ball bounces to rest, a rolled ball stops past the edge, and a ring loops and pauses off
  // screen; sim-load: the same started on load, with no bounce; sim-tap-loop: the same, with no live loop until the
  // tap lifts.
  // scroll-intro: a value that eases in over 1.5 s at load; the input waits for it, so the scroll rules judge only
  // what the scroll moves. scroll-snap05: a 0.05 px rest snap after a still stretch is below the px floor, so no pop.
  // bar-stepped: a lift held in drawings on purpose (trace.json "stepped") is judged at its drawing rate.
  // bar-live-grid: a dot dragged on a 20 px grid, and bar-scroll-flipbook: a flipbook drawn by the scroll. While the
  // input drives them their stepped values read as drawings, so the input rules judge what the hand sees.
  it.each(["bar-stepped/index.html", "bar-live-grid/index.html", "bar-scroll-flipbook/index.html", "idle-good", "live-good", "scroll-good", "scroll-intro", "scroll-snap05", "idle-rise-50ms", "moves-ease600", "moves-spring1s", "moves-back600", "moves-bump-loop", "live-hit-test", "live-slider-x", "bar-cut/index.html", "bar-cut-move/index.html", "scroll-stepped", "choreo-good", "choreo", "choreo-cycle", "choreo-load", "choreo-pause", "choreo-shake", "choreo-toast", "choreo-rider", "sim-good", "sim-load", "sim-tap-loop"])("%s passes every rule", async (name) => {
    const v = await kindGate(page(name));
    expect(v.failures).toEqual([]);
    expect(v.status).toBe("passed");
  });

  it("choreo: tries every piece start on a short sequence in under 30 s", async () => {
    const t0 = performance.now();
    await kindGate(page("choreo-good"));
    expect(performance.now() - t0).toBeLessThan(30_000);
  });

  it("reports an idle KNOBS value's distance from its base, as information", async () => {
    const idle = await kindGate(page("idle-good"));
    expect(idle.distances).toEqual([`idle.period 1.6 s, 60% below base 4.0 s`]);
  });

  it("reports each scroll KNOBS value's distance from its base, as information", async () => {
    const scroll = await kindGate(page("scroll-good"));
    expect(scroll.distances).toEqual([
      `scroll.smooth 0.167 s, at base 0.167 s`,
      `scroll.maxStep 0.05 s, at base 0.05 s`,
    ]);
  });

  /** Each fault page, the one rule it fails, and the line that rule prints when the line is worth pinning. */
  const faults: [string, string | string[], RegExp?][] = [
    ["idle-pop", ["envelope", "suddenJumps"], /^envelope: y at 600 ms covers 100% of its whole change in the one frame after 600 ms; that is a pop$/],
    ["scroll-pop06", ["envelope", "suddenJumps"], /^envelope: q at 83.333 ms covers 100% of its whole change in the one frame after 83.333 ms; that is a pop$/],
    ["bar-uncut/index.html", ["envelope", "suddenJumps"], /^envelope: y at 600 ms covers 100% of its whole change in the one frame after 600 ms; that is a pop$/],
    // The slide goes out and comes home, so the jump at the cut is read between frames (suddenJumps), and the envelope has only its pulse attack.
    ["bar-cut-move-uncut/index.html", ["envelope", "suddenJumps"], /^envelope: x at 850 ms is a pulse that peaks \d+ ms after it starts; a pulse's attack is 40 to 120 ms$/],
    // Stepped motion: unmarked, each pose change is a pop; marked, a lift of 1.5 dot lengths set in one pose is still a
    // pop.
    ["bar-stepped-unmarked/index.html", ["envelope", "suddenJumps"], /^envelope: y at [\d.]+ ms covers 100% of its whole change in the one frame after [\d.]+ ms; that is a pop$/],
    ["bar-stepped-set/index.html", "envelope", /^envelope: y at [\d.]+ ms jumps 1.5 (of its object's length in 1 drawing, [\d.]+ times the drawings around it; that is a pop|object lengths between two rests; that is a teleport)$/],
    // A pop whose middle frame is NaN or missing: no other rule sees it, so values fails it.
    ["idle-value-nan", "values", /^values: y is NaN at 616.667 ms; a value the page reports is a finite number in every frame once it appears$/],
    ["idle-value-missing", "values", /^values: y is missing at 616.667 ms; a value the page reports is a finite number in every frame once it appears$/],
    // The attack of 10 to 29 ms is also a snap between frames: an eased leg that short is no square-root cusp.
    ["idle-pulse-short", "envelope", /^envelope: f at 50 ms is a pulse that peaks (1\d|2\d) ms after it starts; a pulse's attack is 40 to 120 ms$/],
    ["idle-pulse-slow", "envelope", /^envelope: f at 50 ms is a pulse that peaks (19\d|20\d) ms after it starts; a pulse's attack is 40 to 120 ms$/],
    ["idle-fade-rises", ["envelope", "overshoot"], /^envelope: o rises at [\d.]+ ms, during the fade that starts at 1000 ms; fades only fall$/],
    ["scroll-no-cap", "envelope", /^envelope: time step: p moves [\d.]+ in the frame after a gap of \d+ ms; its one-frame budget is [\d.]+; cap the loop's time step at 67 ms or less$/],
    ["live-loop-forever", "loopStopsAtRest", /^loopStopsAtRest: \d+ rAF callbacks ran in the second after the page came to rest$/],
    ["scroll-console", "consoleClean", /^consoleClean: error: a console error at load \(the \?seek run\)$/],
    ["live-reduced-slow", "reducedMotion", /^reducedMotion: [xy] still moves at [\d.]+ ms, more than one frame after the input last changed/],
    ["live-reduced-blank", "reducedMotion", /^reducedMotion: the still frame under reduced motion is the blank start state; show the end state instead$/],
    ["scroll-reduced-zoom", "reducedMotion", /^reducedMotion: z takes \d+ still values as the page scrolls \d+ px under reduced motion; a scroll page moves between a few still states \(6 or fewer\), with no continuous scroll-linked change$/],
    ["scroll-reduced-ignored", "reducedMotion", /^reducedMotion: [pzo] answers the input without reduced motion, but not with it; input still answers under reduced motion$/],
    ["idle-no-pause", "pausesOffScreen", /^pausesOffScreen: \d+ rAF callbacks ran in the 500 ms after the page went off screen/],
    ["idle-no-resume", "resumes", /^resumes: no frame ran in the 50 ms after the page came back on screen/],
    ["live-no-follow", ["follows", "regrab"], /^follows: no value moves while the pointer drags from 250 to 850 ms$/],
    ["live-zero-release", "releaseSpeed", /^releaseSpeed: at release, [xy] leaves at -?\d+% of its speed in the drag's last frame; a release starts from the hand's speed \(50% or more\)$/],
    ["live-regrab-jump", "regrab", /^regrab: [xy] jumps [\d.]+ in one frame on the press at \(\d+, \d+\), 83 ms after the release/],
    ["live-regrab-ignored", "regrab", /^regrab: the press at \(\d+, \d+\), 83 ms after the release grabs nothing: [xy] moves [\d.]+ of its [\d.]+ to rest while the pointer holds still$/],
    // A two-press bar: the regrab reads the page's rest from the first press alone, not from a second press that ends far away.
    ["bar-two-press/index.html", "regrab", /^regrab: the press at \(\d+, \d+\), 83 ms after the release grabs nothing: x moves [\d.]+ of its [\d.]+ to rest while the pointer holds still$/],
    // A spring the page starts on its own may not bounce; a release may, but its opacity may not.
    ["moves-spring-bounce", "overshoot", /^overshoot: y passes its rest by [\d.]+ at [\d.]+ ms and comes back; only motion a person caused may overshoot$/],
    ["live-opacity-overshoot", "overshoot", /^overshoot: o passes its rest by 0\.0\d+ at [\d.]+ ms and comes back; opacity never overshoots$/],
    ["choreo-snap-back", "interrupt", /^interrupt: b0 jumps [\d.]+ in one frame after the second trigger at [\d.]+ ms; its largest frame step without it is [\d.]+$/],
    ["choreo-freeze", "interrupt", /^interrupt: b0 rests at [\d.]+ after the second trigger at [\d.]+ ms, a state the page never rests at without it; a piece is stuck halfway$/],
    // The same close button that freezes the bars where they are when it is pressed mid-move, though at rest it sends them back to the start:
    // the start is a reference, the frozen halfway is not.
    ["choreo-rider-freeze", "interrupt", /^interrupt: b0 rests at [\d.]+ after the second trigger at [\d.]+ ms, a state the page never rests at without it; a piece is stuck halfway$/],
    ["choreo-one-onset", "interrupt", /^interrupt: every value starts at [\d.]+ ms; one onset is not a sequence$/],
    ["choreo-raf-forever", "loopStopsAtRest", /^loopStopsAtRest: \d+ rAF callbacks ran in the second after the page came to rest$/],
    ["choreo-reduced-ignored", "reducedMotion", /^reducedMotion: b0 rests at 0 after the cause at [\d.]+ ms under reduced motion, and at 200 without it; reduced motion shows the sequence's end state$/],
    // A tap's sequence is judged by envelope, however late a piece starts: a set piece pops, at 233 ms or 4.8 s in. A pop
    // is a jump between frames too, so suddenJumps fails it as well (as it does every fault page below that sets a value in one frame).
    ["choreo-set-piece", ["envelope", "suddenJumps"], /^envelope: b2 at [\d.]+ ms covers 100% of its whole change in the one frame after [\d.]+ ms; that is a pop$/],
    ["choreo-late-pop", ["envelope", "suddenJumps"], /^envelope: b2 at 5050 ms covers 100% of its whole change in the one frame after 5050 ms; that is a pop$/],
    ["choreo-fade-rises", ["envelope", "overshoot"], /^envelope: o rises at [\d.]+ ms, during the fade that starts at [\d.]+ ms; fades only fall$/],
    ["choreo-live-stalls", ["envelope", "loopStopsAtRest", "reducedMotion"], /^loopStopsAtRest: the live page comes to rest with b1 at 0, where its \?seek frames end at 200; the live page stopped before its sequence ended, or ran past it$/],
    ["choreo-creep", ["loopStopsAtRest", "span"], /^span: a value still moves 15000 ms after the last cause stops at [\d.]+ ms; the rules read a sequence for 15 s at most$/],
    // Under reduced motion a page that shows the tap's end from load, or answers only the first tap, fails on the
    // repeat; one that skips a toast's hold fails the held state.
    ["choreo-reduced-preset", "reducedMotion", /^reducedMotion: b0 rests at 200 after the cause played again at [\d.]+ ms under reduced motion, and at 0 without it; reduced motion shows the sequence's end state$/],
    ["choreo-reduced-once", "reducedMotion", /^reducedMotion: b0 rests at 200 after the cause played again at [\d.]+ ms under reduced motion, and at 0 without it; reduced motion shows the sequence's end state$/],
    ["choreo-reduced-toast-skipped", "reducedMotion", /^reducedMotion: b0 holds at 199\.\d+ from [\d.]+ to [\d.]+ ms after the cause at [\d.]+ ms and comes back, but not under reduced motion; reduced motion shows a held state too$/],
    ["sim-bounce-rises", "energyFalls", /^energyFalls: a leaves its turn at [\d.]+ ms at [\d.]+ a frame, faster than it arrived \([\d.]+\); a bounce never rises$/],
    ["sim-mid-kick", "energyFalls", /^energyFalls: a speeds up by [\d.]+ in one frame at [\d.]+ ms, \d+x its steady pull; only a steady pull adds speed$/],
    ["sim-restart", "energyFalls", /^energyFalls: a moves again at [\d.]+ ms after resting at [\d.]+ ms, with no new cause$/],
    ["sim-slow-damping", "restsInTime", /^restsInTime: a still moves at [\d.]+ ms, more than 4000 ms after the cause stopped at [\d.]+ ms$/],
    ["sim-no-body", "energyFalls", /^energyFalls: no px or deg value moves after the cause; a sim page needs a body, with its unit in __state\(\)\.units$/],
    ["sim-glow-pop", ["envelope", "suddenJumps"], /^envelope: fade at [\d.]+ ms covers 100% of its whole change in the one frame after [\d.]+ ms; that is a pop$/],
    ["sim-loop-no-pause", "pausesOffScreen", /^pausesOffScreen: \d+ rAF callbacks ran in the 500 ms after the page went off screen/],
    // A sim loop that starts only when the tap lifts has its first live frame after the input ends: the gap lands in the
    // caused motion, and an uncapped time step fails there.
    ["sim-tap-loop-no-cap", "envelope", /^envelope: time step: [ab] moves [\d.]+ (in the frame after a gap of \d+ ms|in live frame \d+); its one-frame budget is [\d.]+(; cap the loop's time step at 67 ms or less)?$/],
    ["scroll-one-way", "reverses", /^reverses: p moves [\d.]+ while the page scrolls down, then [\d.]+ when it scrolls back; scrolling back reverses it$/],
  ];

  // Inside the input window a stepped value the input drives is held to the input in its own drawing steps (leads.ts):
  // follows on a live page, scroll on a scroll page. Each page here is a copied bar on the shared fixtures (input-pages.ts).
  // Every fault sits on a base whose honest twin passes in this block (the 40 px grid with a 40 px dot, the 48 px grid
  // with a 12 px handle, the 25 px flipbook with a 40 px bar), and fails only its own line, at the drawing it lands.
  describe("follows and scroll: stepped values the input drives (input-pages.ts)", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-leads-"));
    afterAll(() => rmSync(root, { recursive: true, force: true }));
    const verdicts = new Map<string, Promise<KindVerdict>>();
    const gate = (p: InputPage) => {
      const slug = inputSlug(p);
      if (!verdicts.has(slug)) verdicts.set(slug, kindGate(writeInputBar(root, p, slug)));
      return verdicts.get(slug)!;
    };
    /** A rule gap on a page: the row pins the wrong verdict it gets today, so a fix turns it red. */
    const ruleGap = (name: string, p: InputPage, today: string[]) => {
      it(`RULE GAP: ${name}: today it gets ${today.length === 0 ? "no line" : today.join(" | ")}`, async () => expect((await gate(p)).failures).toEqual(today));
    };
    const AHEAD_OR_OFF = (rule: string, name: string) => new RegExp(`^${rule}: ${name} at [\\d.]+ ms (runs [\\d.]+ of its drawing steps ahead of the input|jumps [\\d.]+ of its drawing steps off the input in one drawing)$`);

    // Honest: the fault bases; a 12 px handle on a 48 px grid, where a grid cell is 4 handle lengths; a slider thumb
    // that rests 120 px right of the press and jumps to it (the press moves the anchor there, and the jump is not
    // judged; the jump goes against the drag, so without the new anchor the thumb would read as behind the hand, which
    // passes too: the page shows the press step is exempt, not that the anchor moves); a badge that hops on twos
    // when the dot is first grabbed, a stepped value that does not follow the hand (no gain), so the envelope rule's
    // stepped pop checks judge it inside the input window.
    it.each(([
      { kind: "live", stepPx: 40, sizePx: 40 },
      { kind: "live", stepPx: 48, sizePx: 12 },
      { kind: "live", stepPx: 40, sizePx: 40, variant: "thumb" },
      { kind: "live", stepPx: 40, sizePx: 40, variant: "badge" },
      { kind: "scroll", stepPx: 25, sizePx: 40 },
    ] satisfies InputPage[]).map((p) => [inputSlug(p), p] as const))("%s passes every rule", async (_, p) => {
      expect((await gate(p)).failures).toEqual([]);
    });

    it.each(([
      // A dot on a 20 px grid jumps 100 px ahead of the hand 300 ms into the drag and stays there: the jump is off.
      [{ kind: "live", stepPx: 20, sizePx: 40, fault: "jump-ahead" }, AHEAD_OR_OFF("follows", "x")],
      // A flipbook jumps 200 px ahead and stays there; glitch: it jumps 200 px ahead for one drawing and comes back.
      [{ kind: "scroll", stepPx: 25, sizePx: 40, fault: "jump-ahead" }, AHEAD_OR_OFF("scroll", "f")],
      [{ kind: "scroll", stepPx: 25, sizePx: 40, fault: "glitch" }, AHEAD_OR_OFF("scroll", "f")],
    ] satisfies [InputPage, RegExp][]).map(([p, line]) => [inputSlug(p), p, line] as const))("%s fails only its input line", async (_, p, line) => {
      expect((await gate(p)).failures).toEqual([expect.stringMatching(line)]);
    });

    it.each(([
      // The 3rd frame after the release draws the dot 100 px off its place: a glitch in the release settle.
      [{ kind: "live", stepPx: 40, sizePx: 40, fault: "settle-glitch" }, "follows: x at 916.667 ms jumps 3 of its drawing steps off the input in one drawing"],
      // The 12 px handle is drawn one 48 px cell further for one frame mid-drag: under the off bound, it is an excursion.
      [{ kind: "live", stepPx: 48, sizePx: 12, fault: "blip" }, "follows: x at 533.333 ms jumps 4 object lengths and back in one drawing; that is a teleport"],
      // The flipbook jumps 200 px once it has rested 200 ms at the far end of the scroll, and sits there until it moves.
      [{ kind: "scroll", stepPx: 25, sizePx: 40, fault: "far-jump" }, "scroll: f at 916.667 ms jumps 8 of its drawing steps off the input in one drawing"],
      // The flipbook skips 12 drawings ahead and stays that far ahead until the page scrolls back.
      [{ kind: "scroll", stepPx: 25, sizePx: 40, fault: "skip" }, "scroll: f at 416.667 ms jumps 13 of its drawing steps off the input in one drawing"],
      // The flipbook jumps 4 drawings back for one drawing.
      [{ kind: "scroll", stepPx: 25, sizePx: 40, fault: "glitch-back" }, "scroll: f at 416.667 ms jumps 3 of its drawing steps off the input in one drawing"],
      // The forward glitch, at the drawing it lands, in the value's drawing steps.
      [{ kind: "scroll", stepPx: 25, sizePx: 40, fault: "glitch" }, "scroll: f at 416.667 ms jumps 9 of its drawing steps off the input in one drawing"],
      // The badge, which follows no input, is drawn 3 of its lengths higher for one drawing: the envelope rule judges it
      // inside the input window, since the follows rule does not.
      [{ kind: "live", stepPx: 40, sizePx: 40, variant: "badge", fault: "badge-pop" }, "envelope: b at 300 ms jumps 6.08 of its object's length in 2 drawings, 37.68 times the drawings around it; that is a pop"],
    ] satisfies [InputPage, string][]).map(([p, line]) => [inputSlug(p), p, line] as const))("%s fails with only its line", async (_, p, line) => {
      expect((await gate(p)).failures).toEqual([line]);
    });

    // The dot is drawn 100 px further down than the hand from 300 ms into the drag, and stays: y's fit over the whole
    // drag no longer tracks the pointer (|r| 0.54 on y, under 0.9; the honest twin's is 0.94), so y has no gain and the
    // follows rule leaves it to the stepped pop checks, where its one 120 px step among 40 px steps is no pop.
    // A rule that catches it gives one follows line for y (AHEAD_OR_OFF).
    ruleGap("a minor-axis jump that stays fails follows", { kind: "live", stepPx: 40, sizePx: 40, fault: "minor-jump" }, []);
    // A dot that chases the hand through its own spring (2 Hz, damping ratio 0.5), drawn on twos, passes follows. The
    // regrab rule fails it: on twos the frame before the press still shows the drawing before it, so the first drawing
    // after the press shows how far the dot went in between, read as a move while the pointer holds still.
    ruleGap("a springy follower on twos passes every rule", { kind: "live", stepPx: 0, twos: true, sizePx: 40, variant: "springy" }, [
      "regrab: the press at (867, 360), 83 ms after the release grabs nothing: x moves 4.17 of its 7.345 to rest while the pointer holds still",
    ]);
  });

  it.each(faults)("%s fails only %s", async (name, rule, line) => {
    const v = await kindGate(page(name));
    expect(v.status).toBe("failed");
    expect(failing(v)).toEqual([rule].flat());
    if (line) expect(v.failures).toEqual(expect.arrayContaining([expect.stringMatching(line)]));
  });

  // A page whose loop starts only when the tap lifts, with an input that ends at the lift, has no live frame yet when the
  // drive returns. Late in the page's life (the tap at 2 s, past the 1.5 s the quiet test waits for a first frame) the
  // live run used to read 0 frames and report the loop stopped before the gap. It waits for the first live frame.
  describe("realClockGap on a loop that starts at a tap's lift", () => {
    const tapAt = 120 * FRAME_MS;
    const input = { kind: "pointer" as const, samples: [[tapAt, 640, 360, 1], [tapAt + FRAME_MS, 640, 360, 0]] as [number, number, number, 0 | 1][] };
    const gapOf = async (name: string) => {
      const p = await openPage(page(name), { input: input.samples });
      try {
        return await clockGap(p, { input });
      } finally {
        await p.close();
      }
    };

    it("puts the gap inside the caused motion, so a capped time step passes", async () => {
      expect(await gapOf("sim-tap-loop")).toEqual([]);
    });

    it("an uncapped time step fails there", async () => {
      expect(await gapOf("sim-tap-loop-no-cap")).toEqual(expect.arrayContaining([expect.stringMatching(/^realClockGap: [ab] moves [\d.]+ in the frame after a gap of \d+ ms; its one-frame budget is [\d.]+; cap the loop's time step at 67 ms or less$/)]));
    });
  });

  // A hand logged less often than once a frame (a pointer at 30 Hz) holds its place between samples, and a 1:1 follower
  // cannot move in a frame where the hand does not: follows counts the steps where the hand moves.
  describe("follows: a hand that moves less often than once a frame", () => {
    /** The synthetic drag with the hand's place held for `every` frames at a time (every 2 is a 30 Hz hand), or its first `frames` frames. */
    const heldHand = (every: number, frames = 36): [number, number, number][] =>
      (syntheticInput("live")!.samples as [number, number, number][]).slice(0, frames + 1).map(([t], k, all) => [t, all[Math.floor(k / every) * every]![1], all[Math.floor(k / every) * every]![2]]);
    const follows = async (name: string, samples: [number, number, number][]) => {
      const p = await openPage(page(name), { input: samples });
      try {
        return await liveRules.find((r) => r.name === "follows")!.check(p, { kind: "live", input: { kind: "pointer", samples }, cuts: [] });
      } finally {
        await p.close();
      }
    };

    it("a 1:1 follower passes under a 30 Hz hand", async () => {
      expect(await follows("live-good", heldHand(2))).toEqual([]);
    });

    it("a page that ignores every second move of a 30 Hz hand fails", async () => {
      expect(await follows("live-skip-moves", heldHand(2))).toEqual([expect.stringMatching(/^follows: the value that follows best, [xy], moves in only 50% of the drag's frames; a live page follows the input in 80% or more$/)]);
    });

    it("a page that follows 100 ms late fails a 12-frame flick", async () => {
      // A 12-frame flick: the 6 frames of lag are half of it.
      expect(await follows("live-lag", heldHand(2, 12))).toEqual([expect.stringMatching(/^follows: the value that follows best, [xy], moves in only \d+% of the drag's frames/)]);
    });

    // RULE GAP: follows counts the steps where a value moves, not when. On the gate's own 36-frame drag, 100 ms of lag is 6
    // frames, so the value still moves in 30 of 36 steps (83%, over the 80% share) and the page passes. The row pins that
    // pass and turns red when a rule catches the lag on the full drag. The share stays at 0.8: it is not raised for one page.
    it("RULE GAP: a page that follows 100 ms late passes the full drag", async () => {
      expect(await follows("live-lag", heldHand(1))).toEqual([]);
    });

    // A press held still never changes the hand's place, so no step holds a move of the hand. There is nothing to
    // follow, and every frame of the drag counts: a value that moves on its own under the held hand still passes.
    it("a page whose value moves under a press held still passes", async () => {
      expect(await follows("live-drift", heldHand(100, 12))).toEqual([]);
    });

    it("a page that does not move under a press held still fails as 'no value moves'", async () => {
      expect(await follows("live-good", heldHand(100, 12))).toEqual([expect.stringMatching(/^follows: no value moves while the pointer drags from \d+ to \d+ ms$/)]);
    });

    it("a page that follows no move still fails as pinned under a 30 Hz hand", async () => {
      expect(await follows("live-no-follow", heldHand(2))).toEqual([expect.stringMatching(/^follows: no value moves while the pointer drags from 250 to 850 ms$/)]);
    });
  });

  it("releaseSpeed: a hand that holds still before the release has no speed to keep", async () => {
    // The synthetic drag, then 2 frames where the hand creeps 0.1 px: the spring then pulls back from rest speed.
    const drag = syntheticInput("live")!.samples as [number, number, number][];
    const [t, x, y] = drag[drag.length - 1]!;
    const samples: [number, number, number][] = [...drag, [t + FRAME_MS, x + 0.1, y], [t + 2 * FRAME_MS, x + 0.2, y]];
    const input = { kind: "pointer" as const, samples };
    const releaseSpeed = liveRules.find((r) => r.name === "releaseSpeed")!;
    const p = await openPage(page("live-good"), { input: samples });
    try {
      expect(await releaseSpeed.check(p, { kind: "live", input, cuts: [] })).toEqual([]);
    } finally {
      await p.close();
    }
  });

  it("releaseSpeed: a creep above 5% of the drag's step is a hand still moving, so a zero-speed release still fails", async () => {
    // The synthetic drag moves x about 6 px a frame; 2 more frames of 1 px each are a slow hand, not a held one.
    const drag = syntheticInput("live")!.samples as [number, number, number][];
    const [t, x, y] = drag[drag.length - 1]!;
    const samples: [number, number, number][] = [...drag, [t + FRAME_MS, x + 1, y], [t + 2 * FRAME_MS, x + 2, y]];
    const releaseSpeed = liveRules.find((r) => r.name === "releaseSpeed")!;
    const p = await openPage(page("live-zero-release"), { input: samples });
    try {
      const out = await releaseSpeed.check(p, { kind: "live", input: { kind: "pointer", samples }, cuts: [] });
      expect(out).toEqual([expect.stringMatching(/^releaseSpeed: at release, x leaves at -?\d+% of its speed/)]);
    } finally {
      await p.close();
    }
  });

  it("releaseSpeed: a step with a cut in it does not set the hand's pace", async () => {
    // The synthetic drag with a 200 px jump in x at sample 10, then a 1 px creep for 2 frames, then a zero-speed release.
    // With the jump counted, the creep is under 5% of the peak and reads as a held hand; with the jump at a cut, it does not.
    const drag = (syntheticInput("live")!.samples as [number, number, number][]).map(([t, x, y], i): [number, number, number] => [t, i >= 10 ? x + 200 : x, y]);
    const [t, x, y] = drag[drag.length - 1]!;
    const samples: [number, number, number][] = [...drag, [t + FRAME_MS, x + 1, y], [t + 2 * FRAME_MS, x + 2, y]];
    const input = { kind: "pointer" as const, samples };
    const releaseSpeed = liveRules.find((r) => r.name === "releaseSpeed")!;
    const p = await openPage(page("live-zero-release"), { input: samples });
    try {
      expect(await releaseSpeed.check(p, { kind: "live", input, cuts: [] })).toEqual([]);
      expect(await releaseSpeed.check(p, { kind: "live", input, cuts: [drag[10]![0]] })).toEqual([expect.stringMatching(/^releaseSpeed: at release, x leaves at /)]);
    } finally {
      await p.close();
    }
  });

  it("follows, releaseSpeed and regrab judge the first press of a two-press input", async () => {
    // The synthetic drag, a lift, then a second short drag 650 ms later.
    const drag = syntheticInput("live")!.samples as [number, number, number][];
    const [t, x, y] = drag[drag.length - 1]!;
    const second = Array.from({ length: 12 }, (_, i): [number, number, number, 1] => [t + 650 + i * FRAME_MS, 640 + 8 * i, 360, 1]);
    const samples = [...drag.map(([a, b, c]): [number, number, number, 1] => [a, b, c, 1]), [t + 1, x, y, 0] as [number, number, number, 0], ...second];
    const input = { kind: "pointer" as const, samples };
    const p = await openPage(page("live-good"), { input: samples });
    try {
      for (const name of ["follows", "releaseSpeed", "regrab"]) {
        expect(await liveRules.find((r) => r.name === name)!.check(p, { kind: "live", input, cuts: [] }), name).toEqual([]);
      }
    } finally {
      await p.close();
    }
  });

  it("regrab: a page where no value tracks the pointer cannot be aimed, so the rule fails", async () => {
    const input = syntheticInput("live")!;
    const regrab = liveRules.find((r) => r.name === "regrab")!;
    const p = await openPage(page("live-no-follow"), { input: input.samples });
    try {
      expect(await regrab.check(p, { kind: "live", input, cuts: [] })).toEqual(["regrab: cannot aim a regrab: no value tracks the pointer"]);
    } finally {
      await p.close();
    }
  });

  describe("regrab: a drag that commits and leaves the screen (commit-pages.ts)", () => {
    // A swipe whose handle runs off at 1500 px/s and is gone by the release leaves nothing to settle and nothing to grab. The
    // sweep (live-sweep.test.ts) holds the rule across run-off speeds and lifts; these pin each fault once, through the
    // rule's own line.
    const root = mkdtempSync(path.join(os.tmpdir(), "motion-kit-commit-"));
    afterAll(() => rmSync(root, { recursive: true, force: true }));
    const regrabOn = async (base: string, stopPx?: number, liftMs = 100) => {
      const samples = commitInput(1500, liftMs, stopPx);
      const p = await openPage(commitPage(root, base, 1500), { input: samples });
      const notes: string[] = [];
      try {
        const lines = await liveRules.find((r) => r.name === "regrab")!.check(p, { kind: "live", input: { kind: "pointer", samples }, cuts: [], notes });
        return { lines, notes };
      } finally {
        await p.close();
      }
    };
    const CANNOT = "regrab: x is at rest 83 ms after the release, so a regrab mid-settle cannot be checked";

    it.each(["live-commit", "live-commit-hidden"])("%s: a handle gone by the press, carried off by its value, passes with a note", async (base) => {
      const { lines, notes } = await regrabOn(base);
      expect(lines).toEqual([]);
      expect(notes).toEqual([expect.stringMatching(/^regrab: dot, moved by x, is gone 83 ms after the release \(it left at [\d.]+ ms, in a frame where x moved\), so there is no handle to regrab mid-settle$/)]);
    });

    it("a swipe let go while the handle still runs, which grabs nothing of it and goes for good, passes with a note", async () => {
      // The hand lifts 40 ms after the commit; the press, 83 ms later, finds the handle at 1500 px/s still on screen.
      const { lines, notes } = await regrabOn("live-commit", undefined, earlyLift(1500, 40));
      expect(lines).toEqual([]);
      expect(notes).toEqual([expect.stringMatching(/^regrab: dot, moved by x, is still running 83 ms after the release and goes at [\d.]+ ms \(in a frame where x moved\), so the press grabs nothing and there is no handle to regrab mid-settle$/)]);
    });

    it("a handle that blinks out at the release and is drawn again at rest still cannot be checked", async () => {
      expect((await regrabOn("live-commit-blink")).lines).toEqual([CANNOT]);
    });

    it("a handle that stops on screen, as one let go, and is let go early, still fails", async () => {
      // Its 120 px run takes 80 ms at 1500 px/s: the press, 83 ms after the release, finds it still running to its stop on screen.
      const { lines, notes } = await regrabOn("live-commit-stays", 320, earlyLift(1500, 0, 320));
      expect(lines).toEqual([expect.stringMatching(/^regrab: the press at \(-?\d+, -?\d+\), 83 ms after the release grabs nothing: x moves [\d.]+ of its [\d.]+ to rest while the pointer holds still$/)]);
      expect(notes).toEqual([]);
    });

    it("a handle that stops on screen, as one let go, still cannot be checked", async () => {
      expect((await regrabOn("live-commit-stays", 320)).lines).toEqual([CANNOT]);
    });

    it("a handle reported gone after its value stopped, with no move of its value, still cannot be checked", async () => {
      expect((await regrabOn("live-commit-vanish", 320)).lines).toEqual([CANNOT]);
    });

    it("a spring-back whose handle rests on screen still cannot be checked", async () => {
      expect((await regrabOn("live-commit-springback")).lines).toEqual([CANNOT]);
    });

    it("a commit whose page reports no objects still cannot be checked", async () => {
      expect((await regrabOn("live-commit-bare")).lines).toEqual([CANNOT]);
    });
  });

  it("fails a page with no marker or an unknown kind", async () => {
    expect(await kindGate(page("no-marker"))).toMatchObject({
      status: "failed",
      failures: ['kind: the page has no marker; add <meta name="motion-kit-kind" content="<kind>"> (or motion-kit-bar on a copied bar)'],
    });
    expect((await kindGate(page("unknown-kind"))).failures).toEqual(["kind: spin is not a kind; the kinds are live, idle, scroll, choreo, sim"]);
  });

  it("a run of named rules reads only those, never passes, and throws on a rule the kind does not have", async () => {
    const good = await kindGate(page("choreo-good"), { only: ["envelope"] });
    expect(good).toMatchObject({ status: "partial", failures: [] });
    // choreo-late-pop breaks envelope and suddenJumps, so another rule's run says nothing of it, and does not vouch for the page.
    expect(await kindGate(page("choreo-late-pop"), { only: ["interrupt"] })).toMatchObject({ status: "partial", failures: [] });
    expect(failing(await kindGate(page("choreo-late-pop"), { only: ["envelope"] }))).toEqual(["envelope"]);
    await expect(kindGate(page("choreo-good"), { only: ["energyFalls"] })).rejects.toThrow("the choreo gate has no rule named energyFalls");
  });

  it("a page that the gate cannot read fails a run of named rules too", async () => {
    const lines = (await kindGate(page("idle-value-nan"), { only: ["overshoot"] })).failures;
    expect(lines).toContainEqual(expect.stringMatching(/^values: /));
    await expect(linesOf(page("idle-value-nan"), "overshoot")).rejects.toThrow("the gate could not read the page: values: ");
  });

  it("reads a copied bar's main kind from its bar.json; a bar that is not in the kit gets the literal check", async () => {
    const v = await kindGate(page("bar-idle/index.html"));
    expect(v.kind).toBe("idle");
    expect(v.failures).toEqual(["audit: line 16: measuredFadeMs = 193 is a duration typed as a literal outside MOTION and KNOBS"]);
    expect(v.notes).toContain("note: the literal check runs: the page names bar bar-idle, and motion-kit has no bars/bar-idle/");
    expect((await kindGate(page("bar-missing/index.html"))).failures).toEqual([
      "kind: the page names bar bar-missing, but there is no bar.json next to it",
      "audit: line 15: measuredFadeMs = 193 is a duration typed as a literal outside MOTION and KNOBS",
    ]);
  });

  // A kit bar is needed here: the scroll base bar, whose MOTION holds lambda: 6.0. The case is skipped when that bar has
  // no folder.
  const SCROLL_SLUG = baseBar("scroll.smooth");
  const SCROLL_BAR = path.resolve(import.meta.dirname, "../../bars", SCROLL_SLUG ?? "");
  it.skipIf(SCROLL_SLUG === null || !existsSync(SCROLL_BAR))("skips the literal check only for the kit's own bar: an adapted copy with a changed MOTION gets it", async () => {
    const BAR = SCROLL_BAR;
    const html = readFileSync(path.join(BAR, "index.html"), "utf8");
    const adapted = html.replace("lambda: 6.0,", "lambda: 7.0,");
    expect(adapted).not.toBe(html);
    const copy = mkdtempSync(path.join(os.tmpdir(), "motion-kit-adapted-"));
    try {
      cpSync(BAR, copy, { recursive: true });
      writeFileSync(path.join(copy, "index.html"), adapted);
      const v = await kindGate(path.join(copy, "index.html"));
      expect(v.failures.filter((f) => f.startsWith("audit:"))).toEqual([
        expect.stringMatching(/^audit: line \d+: 48s is a duration typed as a literal outside MOTION and KNOBS$/),
        expect.stringMatching(/^audit: line \d+: 48s is a duration typed as a literal outside MOTION and KNOBS$/),
      ]);
      expect(v.notes).toContain(`note: the literal check runs: the page's MOTION block differs from bars/${SCROLL_SLUG}/index.html, so the page is adapted, not a copy`);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it("a page with no clock hooks does not pass", async () => {
    const v = await kindGate(path.resolve(PAGES, "../no-hook.html"));
    expect(v.status).not.toBe("passed");
    expect(v.failures).toContain("noHook: the page has no window.__seek");
  });
});
