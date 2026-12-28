import { cutAt, cutInto } from "./cuts.ts";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { TOLERANCE_FLOORS } from "../core/bar.ts";
import { KINDS } from "../core/kinds.ts";
import type { KindName } from "../core/types.ts";
import { kitRoot, readTextFile } from "../core/kit-root.ts";
import { audit, literalExemption, type PageScript } from "./audit.ts";
import { openPage, sleep, type Frame, type GatePage, type InputSamples, type OpenOptions } from "./harness.ts";
import { FRAME_MS, round, roundLengths } from "./numbers.ts";
import { drawnRead } from "./drawn.ts";
import type { LeadWindow } from "./leads.ts";
import { LIVE_STILL, playLive, untilRest } from "./live-run.ts";
import { checkObjects, objectOf } from "./objects.ts";
import { heldPoses, poses } from "./poses.ts";
import { clockGapRun, drawingJumps, noHook, suddenJumps, zeroFrames } from "./self-checks.ts";
import { driveInput, INPUT_START_MS, inputChanges, inputSpan, syntheticInput } from "./synthetic-input.ts";
import { seekOnlyOf, stillMoving, unseen } from "./unseen.ts";
import { runChecks, type Check, type LiveRun, type Verdict } from "./verdict.ts";
import { badFrame, HOLD_MS, lastMoveMs, moves, neverFasterThan, rangeOf, REST_FRAMES, series, stillEps, stillTol, unitFloor, valueIn, valueNames } from "./series.ts";
import { causedWindows, causesOf, repeatCause, type Cause } from "./causes.ts";
import { firstMoveMs, LOOP_LEAD_MS, PERIODIC_SCAN_MS } from "./periodic.ts";
import { ENDLESS_HOLD_MS, ENDLESS_MIN_MS, ENDLESS_SLACK, loopScanEnd, loopsIn, motionOf, motionScanMs, onsets, quietRead, SEQUENCE_SCAN_MS, type Loop, type MotionRead, type Onset, type StillRead } from "./motion.ts";

export { rangeOf, REST_FRAMES, series, stillEps, unitFloor, valueNames };

/**
 * Gate B, the kind gate. It needs no trace: it runs the static audit, then the rules every
 * page must meet (`kinds/rules.md` and its kind's `kinds/<kind>/rules.md`). The rules for every kind live here; each
 * `kinds/<kind>/gate.ts` exports the rules of its own kind.
 *
 * Each rule returns its failures, one line each, starting with its own name. A rule reports only
 * its own cause: when a value a rule needs never moves, the rule that owns that cause reports it.
 * One exception: a rule that cannot aim at all (regrab, with no value that tracks the pointer)
 * fails too, so it never passes on nothing.
 */

export type RuleContext = {
  kind: KindName;
  /** The input the gate plays: the bar's recorded pointer input for a live bar, else the synthetic input (null for idle). */
  input: InputSamples | null;
  /** Times in ms where a copied bar's trace.json marks a cut. Motion that starts at a cut may jump. */
  cuts: number[];
  /**
   * How far the `?seek` frames reach, in ms. With the synthetic input: SPAN_MS, plus how long it waits for the page's
   * load motion. With a recorded input: SPAN_MS, the last trace row, or the last input sample plus SETTLE_MS, the latest.
   * A live or scroll page is also read to SETTLE_MS past the end of the sequence the input starts, however
   * long that is, up to SEQUENCE_SCAN_MS past the input.
   */
  spanMs?: number;
  /** What starts the motion on a choreo or sim page (causesOf the input). The other kinds do not read it. */
  causes?: Cause[];
  /** Values held in drawings on purpose: the ones a copied bar's trace.json marks and the page's own `__state().stepped`. The page reads them as their pose lines. */
  stepped?: string[];
  /** The stepped values that only the page itself names, with no recording to show their drawings. */
  declared?: string[];
  /** Values a copied bar's trace.json marks as a control's keyframe tween beside the bodies. A sim page's `energyFalls` leaves them out. */
  tweens?: string[];
  /** Values a copied bar's trace.json marks as read off its drawing. The page leaves them out of every read the motion rules make. */
  measured?: string[];
  /** The page values a copied bar's trace.json records, by its channels. */
  recorded?: string[];
  /**
   * Where rules put notes: information lines that never change the verdict. kindGate makes one per run and copies it
   * into KindVerdict `notes`.
   */
  notes?: string[];
};
export type KindRule = { name: string; check(page: GatePage, ctx: RuleContext): Promise<string[]> };
/** What starts motion on the page: the run's causes, or the ones its input holds. */
export const causesIn = (ctx: RuleContext) => ctx.causes ?? causesOf(ctx.input);
/**
 * A rule that waits on a live page. `start` reads what it needs from the `?seek` page and returns the wait, which kindGate
 * plays beside the other rules' (runChecks); `check` does both in turn.
 */
export type LiveRule = KindRule & { start(page: GatePage, ctx: RuleContext): Promise<LiveRun> };
export const liveRule = (name: string, start: LiveRule["start"]): LiveRule => ({
  name,
  start,
  check: async (page, ctx) => {
    const run = await start(page, ctx);
    return [...(run.found ?? []), ...(await run())];
  },
});
/** A rule as runChecks takes it: a live rule hands over its wait, so it plays beside the others'. */
export const checkOf = (rule: KindRule, page: GatePage, ctx: RuleContext): Check => () => ("start" in rule ? (rule as LiveRule).start(page, ctx) : rule.check(page, ctx));
/** `distances` and `notes` are information lines: they never change the verdict. */
export type KindVerdict = Verdict & { kind: KindName | null; distances: string[]; notes: string[] };

/** A move a cut ends sooner than this after it starts is cut off: its pops are not judged. */
const CUT_OFF_MS = 100;
/** The least the `?seek` frames reach, in ms, when the input starts INPUT_START_MS in. A sequence that runs on is read to its end (planOf). */
export const SPAN_MS = 3000;
/** An idle page's rules read this many periods of its longest designed loop, after its lead-in. */
export const IDLE_PERIODS_READ = 2;
/** How far the rules' `?seek` frames reach for this context. */
export const spanOf = (ctx: RuleContext): number => ctx.spanMs ?? SPAN_MS;
/** After a recorded input's last sample, the rules read this long more, so the page can settle. */
export const SETTLE_MS = 1000;

/** The span of a recorded input: SPAN_MS, the last trace row, or the last input sample plus SETTLE_MS, the latest. */
export function recordedSpan(input: InputSamples, rowTimes: number[]): number {
  return Math.max(SPAN_MS, ...rowTimes, inputSpan(input).end + SETTLE_MS);
}

/** Fails when the input runs past the span: the rules would judge only part of it. */
export function inputPastSpan(input: InputSamples | null, spanMs: number): string[] {
  if (!input || input.samples.length === 0) return [];
  const { end } = inputSpan(input);
  return end > spanMs + 1e-6 ? [`span: the input runs to ${round(end)} ms, past the ${round(spanMs)} ms the rules read`] : [];
}

/** Kinds whose motion starts from causes: their shared rules read the caused windows and leave loops out. */
const CAUSED_KINDS: readonly KindName[] = ["choreo", "sim"];
const isCaused = (ctx: RuleContext) => CAUSED_KINDS.includes(ctx.kind);
/** On a choreo or sim page the rules read at least this long after the last cause stops: sim's 4 s rest bound, then a second more. */
const CAUSE_SETTLE_MS = 5000;
/** How long the gate watches a page with no input for its load motion to end. */
const LOAD_SCAN_MS = 15000;

/**
 * A kind's rules, and on a live or scroll page `inputLeads`: the stepped values its input rule judges inside the input
 * window (leads.ts leadWindow), and that window, which the envelope rule leaves out for them.
 */
type KindRules = { rules: KindRule[]; inputLeads?: (page: GatePage, ctx: RuleContext) => Promise<LeadWindow> };
const KIND_RULES: Record<KindName, () => Promise<KindRules>> = {
  live: () => import("../../kinds/live/gate.ts"),
  idle: () => import("../../kinds/idle/gate.ts"),
  scroll: () => import("../../kinds/scroll/gate.ts"),
  choreo: () => import("../../kinds/choreo/gate.ts"),
  sim: () => import("../../kinds/sim/gate.ts"),
};

const isKind = (name: string): name is KindName => (KINDS as readonly string[]).includes(name);

// ---- shared helpers for the rules -----------------------------------------------------------

export { round };

/** The time of the first frame at or after `fromMs` from which every value holds still for REST_FRAMES steps, or the last frame's time. */
export function restAfter(frames: Frame[], fromMs: number): number {
  const names = valueNames(frames);
  const eps = new Map(names.map((n) => [n, stillEps(rangeOf(series(frames, n)))]));
  const still = (i: number) => names.every((n) => !(Math.abs((frames[i + 1]!.values[n] ?? 0) - (frames[i]!.values[n] ?? 0)) > eps.get(n)!));
  for (let i = 0; i + REST_FRAMES < frames.length; i++) {
    if (frames[i]!.ms < fromMs - 1e-6) continue;
    let ok = true;
    for (let k = 0; k < REST_FRAMES && ok; k++) ok = still(i + k);
    if (ok) return frames[i]!.ms;
  }
  return frames[frames.length - 1]?.ms ?? fromMs;
}

/** The span the input drives: from its first sample until the page rests after its last one. Null with no input. */
export function inputWindow(frames: Frame[], input: InputSamples | null): [number, number] | null {
  if (!input || input.samples.length === 0) return null;
  const { start, end } = inputSpan(input);
  return [start, restAfter(frames, end)];
}

/**
 * When the synthetic input starts, from the page's frames with no input (its load motion): INPUT_START_MS in, or
 * INPUT_START_MS after the last frame step in which a value moves, when that comes later. So the input meets a page
 * at rest, as it does on a page with no load motion. A page still moving in its last REST_FRAMES frame steps (a
 * loop) never settles, and keeps INPUT_START_MS. The time sits on the 1/60 s frame grid.
 */
export function inputStartAfter(frames: Frame[]): number {
  let lastMove = -1;
  for (const n of valueNames(frames)) {
    const v = series(frames, n);
    const eps = stillEps(rangeOf(v));
    for (let i = v.length - 2; i > lastMove; i--) if (Math.abs(v[i + 1]! - v[i]!) > eps) { lastMove = i; break; }
  }
  if (lastMove < 0 || lastMove >= frames.length - 1 - REST_FRAMES) return INPUT_START_MS;
  const ends = frames[lastMove + 1]!.ms;
  if (ends < INPUT_START_MS) return INPUT_START_MS;
  return Math.ceil((ends + INPUT_START_MS) / FRAME_MS - 1e-9) * FRAME_MS;
}

/** Opens the same file as `page` with the same input, changing only `options`. */
export function reopen(page: GatePage, options: OpenOptions): Promise<GatePage> {
  return openPage(page.file, { ...page.options, ...options });
}

// ---- the rules for every kind ---------------------------------------------------------------

/** A pulse's attack, from its start to its peak, is 40 to 120 ms. */
const ATTACK_MS = [40, 120] as const;
/** A pulse comes back toward where it started: it ends within this share of its peak. */
const PULSE_RETURN = 0.5;
/** A pulse peaks within this long of its start. A slower rise and fall is a move or a loop, not a flash. */
const PULSE_PEAK_MS = 500;
/** One 1/60 s frame that covers more than this share of a smooth start's whole change is a pop. */
const POP_SHARE = 0.5;

/** A chain of moves whose every leg lasts no more than this many frames is a flick, not a swing: its frames are judged for a pop. */
const FLICK_FRAMES = 2;

/**
 * An onset's frames until the value rests, or until a cut (what follows a cut is new motion, which may jump): its
 * whole change (the farthest it goes, either way, so an anticipation dip before the move does not count as the move),
 * its swing (the highest value less the lowest, over those frames), where it ends, and whether it ends at rest (`held`:
 * the value held still for REST_FRAMES steps, not cut and not out of frames).
 */
function segment(frames: Frame[], o: Onset, eps: number, cuts: number[]) {
  const v = series(frames, o.name);
  let end = o.i;
  let still = 0;
  let cut = false;
  for (let j = o.i; j + 1 < frames.length && still < REST_FRAMES; j++) {
    if (j > o.i && cutInto(cuts, frames[j]!.ms)) {
      cut = true;
      break;
    }
    still = Math.abs(v[j + 1]! - v[j]!) > eps ? 0 : still + 1;
    end = j + 1;
  }
  let peak = o.i;
  let [lo, hi] = [v[o.i]!, v[o.i]!];
  for (let j = o.i; j <= end; j++) {
    if (Math.abs(v[j]! - v[o.i]!) > Math.abs(v[peak]! - v[o.i]!)) peak = j;
    if (Number.isFinite(v[j]!)) [lo, hi] = [Math.min(lo, v[j]!), Math.max(hi, v[j]!)];
  }
  const dir = v[peak]! >= v[o.i]! ? 1 : -1;
  return { v, dir, end, peak, cut, held: !cut && still >= REST_FRAMES, range: hi - lo, total: dir * (v[peak]! - v[o.i]!), left: dir * (v[end]! - v[o.i]!) };
}

/**
 * A pulse's attack, from seeks every eighth of a frame around its start and its peak. A stepped value's is read on its
 * drawings, not its pose line, which reaches each drawing one drawing late: from half a drawing before its first new
 * drawing (the motion starts somewhere in the drawing before it, as a smooth start is read at the middle of its
 * frame) to the start of its peak drawing.
 */
async function pulseAttack(page: GatePage, o: Onset, peakMs: number, dir: number, eps: number, stepped: boolean): Promise<number> {
  if (stepped) return drawingAttack(page, o, peakMs, dir, eps);
  const dt = FRAME_MS / 8;
  const at = (fs: Frame[]) => fs.map((f) => f.values[o.name] ?? Number.NaN);
  const start = at(await page.frames(o.ms, o.ms + FRAME_MS, dt));
  const k0 = start.findIndex((x) => Math.abs(x - start[0]!) > eps / 8);
  const startMs = o.ms + (Math.max(k0, 1) - 0.5) * dt;
  const near = await page.frames(Math.max(o.ms, peakMs - FRAME_MS), peakMs + FRAME_MS, dt);
  let best = near[0]!;
  for (const f of near) if (dir * ((f.values[o.name] ?? Number.NaN) - (best.values[o.name] ?? Number.NaN)) > 0) best = f;
  return best.ms - startMs;
}

/**
 * A stepped onset's attack on its drawings (pulseAttack), read up to `peakMs`, where its pose line peaks: from half its
 * first new drawing's length before that drawing starts to the start of its peak drawing.
 */
async function drawingAttack(page: GatePage, o: Onset, peakMs: number, dir: number, eps: number): Promise<number> {
  const raw = await page.rawFrames(Math.max(0, o.ms - FRAME_MS), peakMs + FRAME_MS);
  const x = raw.map((f) => f.values[o.name] ?? Number.NaN);
  const k0 = x.findIndex((y) => Math.abs(y - x[0]!) > eps);
  if (k0 < 0) return 0;
  let best = k0;
  for (let k = k0; k < x.length; k++) if (dir * (x[k]! - x[best]!) > 0) best = k;
  const k1 = x.findIndex((y, k) => k > k0 && Math.abs(y - x[k0]!) > eps);
  const drawing = k1 < 0 ? 0 : raw[k1]!.ms - raw[k0]!.ms;
  return raw[best]!.ms - raw[k0]!.ms + drawing / 2;
}

/**
 * The chain of moves that the onset at frame `i` belongs to, and whether it comes back to where it started and holds
 * there. A chain is a row of moves with no hold of HOLD_MS or more between them: it reaches back from `i` to `first`
 * and on from `end`, the frame the onset's own segment ended at (a rest of REST_FRAMES steps), to `last`, while the
 * value moves again within HOLD_MS. It comes home when it ends within OVERSHOOT_SHARE of its farthest reach (at least
 * `floor`) of where it started, held there for REST_FRAMES steps.
 */
function chainOf(v: number[], i: number, end: number, eps: number, floor: number): { first: number; last: number; home: boolean } {
  const holdSteps = Math.ceil(HOLD_MS / FRAME_MS - 1e-6);
  let first = i;
  for (let k = i, still = 0; k > 0 && still < holdSteps; k--) {
    if (Math.abs(v[k]! - v[k - 1]!) > eps) [first, still] = [k - 1, 0];
    else still++;
  }
  let last = end - REST_FRAMES;
  let held = true;
  for (let k = end, still = REST_FRAMES; still < holdSteps; k++) {
    if (k + 1 >= v.length) {
      held = false;
      break;
    }
    if (Math.abs(v[k + 1]! - v[k]!) > eps) [last, still] = [k + 1, 0];
    else still++;
  }
  if (!held) return { first, last, home: false };
  const reach = Math.max(...v.slice(first, last + 1).map((x) => Math.abs(x - v[first]!)));
  return { first, last, home: Math.abs(v[last]! - v[first]!) <= Math.max(floor, OVERSHOOT_SHARE * reach) };
}

/**
 * The longest leg of `name` between `fromMs` and `toMs`, in ms, read every eighth of a frame: a leg is a run of
 * sub-steps that move the value (by more than an eighth of `eps`) the one way. A hold or a turn ends it.
 */
async function longestLegMs(page: GatePage, name: string, fromMs: number, toMs: number, eps: number): Promise<number> {
  const dt = FRAME_MS / 8;
  const x = (await page.frames(Math.max(0, fromMs), toMs, dt)).map((f) => f.values[name] ?? Number.NaN);
  let [best, run, dir] = [0, 0, 0];
  for (let k = 1; k < x.length; k++) {
    const d = x[k]! - x[k - 1]!;
    const s = Math.abs(d) > eps / 8 ? Math.sign(d) : 0;
    [run, dir] = s !== 0 && s === dir ? [run + 1, dir] : [s !== 0 ? 1 : 0, s];
    best = Math.max(best, run);
  }
  return best * dt;
}

/**
 * What is wrong with one onset: a pop (against its whole change), a pulse attack out of bounds, or a fade that rises.
 * The pulse and fade tests keep the whole change. A move that comes back to where it started and holds there (a shake,
 * a bob) has no pop test here: its frames are part of a swing that goes both ways, so a frame is a share of the swing
 * that no whole change measures, and the suddenJumps rule reads the motion between its frames instead. An onset whose whole
 * change is below its unit's tolerance floor (TOLERANCE_FLOORS: 0.5 px, 0.002 scale, 0.01 opacity, ...) is too
 * small to see, so it has no problem: a spring or a smoothed scroll that snaps to rest at the end of a still stretch.
 */
async function onsetProblems(page: GatePage, frames: Frame[], o: Onset, unit: string | undefined, isLoop: boolean, stepped: boolean, caused: boolean, cuts: number[], eps: number): Promise<string[]> {
  const seg = segment(frames, o, eps, cuts);
  const at = `${o.name} at ${round(o.ms)} ms`;
  const out: string[] = [];
  const floor = unit !== undefined && Object.hasOwn(TOLERANCE_FLOORS, unit) ? TOLERANCE_FLOORS[unit]! : 0;
  if (!(seg.total > eps) || seg.total < floor) return out;
  // A stepped value's frames here are its pose line; its pops are judged at its drawing rate (envelope). A move a cut
  // ends within CUT_OFF_MS of its start is cut off, as one the frames end: its whole change is not on screen.
  const cutOff = seg.cut && frames[seg.end]!.ms - o.ms < CUT_OFF_MS - 1e-6;
  // A move that comes back to where it started and holds there (the "home" test of judgeChain), as a shake or a bob, has
  // no pop test while it swings: the suddenJumps rule reads its motion between frames. Nor has a move in a chain of
  // moves that holds for less than HOLD_MS between them and comes home as a whole (a tada, a bounce with a pause at its
  // top). A chain whose every leg lasts FLICK_FRAMES frames or less is a flick, and its frames are judged as any move's:
  // against its whole swing (the move itself) or its whole change (a chain); a smooth leg that short is no cusp for
  // suddenJumps to find, and only the frame it lands in tells it apart from a snap. Every other move, a start with an
  // anticipation dip included, is judged against its whole change.
  const chain = chainOf(seg.v, o.i, seg.end, eps, floor);
  const segHome = seg.held && Math.abs(seg.v[seg.end]! - seg.v[o.i]!) <= Math.max(floor, OVERSHOOT_SHARE * seg.total);
  const home = segHome || chain.home;
  const popBase = segHome ? seg.range : seg.total;
  let flick: boolean | undefined;
  for (let j = o.i; j < seg.end && !stepped && !cutOff; j++) {
    const step = Math.abs(seg.v[j + 1]! - seg.v[j]!);
    if (step > POP_SHARE * popBase * (1 + 1e-9)) {
      if (home) flick ??= (await longestLegMs(page, o.name, frames[chain.first]!.ms - FRAME_MS, frames[Math.max(chain.last, seg.end)]!.ms + FRAME_MS, eps)) <= FLICK_FRAMES * FRAME_MS + 1e-6;
      if (home && !flick) continue;
      out.push(`${at} covers ${Math.round((step / popBase) * 100)}% of its whole change in the one frame after ${round(frames[j]!.ms)} ms; that is a pop`);
      break;
    }
  }
  // Inside a caused sequence anything that comes back halfway is a pulse, however slow: a dip through black is no fade.
  // A stepped value's pose line reaches its peak drawing one drawing late: whether it peaks in time is read on its drawings.
  const peaksIn = stepped ? await drawingAttack(page, o, frames[seg.peak]!.ms, seg.dir, eps) : frames[seg.peak]!.ms - o.ms;
  const pulse = seg.left <= PULSE_RETURN * seg.total && (caused || peaksIn <= PULSE_PEAK_MS);
  if (pulse && !caused && !isLoop) {
    const ms = await pulseAttack(page, o, frames[seg.peak]!.ms, seg.dir, eps, stepped);
    if (ms < ATTACK_MS[0] || ms > ATTACK_MS[1]) out.push(`${at} is a pulse that peaks ${Math.round(ms)} ms after it starts; a pulse's attack is ${ATTACK_MS[0]} to ${ATTACK_MS[1]} ms`);
  } else if (!pulse && unit === "opacity" && seg.dir < 0 && !isLoop) {
    for (let j = o.i; j < seg.end; j++) {
      if (seg.v[j + 1]! - seg.v[j]! > eps) {
        out.push(`${o.name} rises at ${round(frames[j]!.ms)} ms, during the fade that starts at ${round(o.ms)} ms; fades only fall`);
        break;
      }
    }
  }
  return out;
}

/** What each value on the page does (motion.ts), read with the gate's input. */
export const motionFor = (page: GatePage, ctx: RuleContext) => motionOf(page, motionRead(ctx.kind, ctx.input, ctx.cuts));
const motionRead = (kind: KindName, input: InputSamples | null, cuts: number[]): MotionRead => ({ causes: causesOf(input), cuts, idle: kind === "idle" });

/** The loops on the page. */
export const loopsOf = async (page: GatePage, ctx: RuleContext) => loopsIn(await motionFor(page, ctx));

/** `rule`, run only on a page with a loop: a choreo or sim page's loops get the idle rules. */
export function forLoops(rule: LiveRule): LiveRule {
  return liveRule(rule.name, async (page, ctx) => ((await loopsOf(page, ctx)).size > 0 ? rule.start(page, ctx) : async () => []));
}

/**
 * The windows of motion a person caused, which the envelope and overshoot rules leave out. On a
 * live, idle or scroll page: the input window. On a choreo or sim page: each cause's caused window,
 * from the cause to the end of the sequence it starts, pauses and loops not counted.
 */
async function exemptWindows(page: GatePage, frames: Frame[], ctx: RuleContext): Promise<[number, number][]> {
  if (!isCaused(ctx)) {
    const w = inputWindow(frames, ctx.input);
    return w ? [w] : [];
  }
  return causedWindows(frames, causesIn(ctx), (await loopsOf(page, ctx)));
}

/**
 * On a choreo or sim page, the stretches envelope leaves out: each scroll burst, and each press whose pointer moves
 * while it is down (a drag may carry a value), to one frame past its stop. A tap starts a sequence the rule judges:
 * its pieces may not pop and its fades only fall, however late they start. The pulse attack bound is for flashes the
 * page plays by itself, so a caused shake or toss is not held to it, and a caused dip that comes back halfway is a
 * pulse however slow, so a fade through black is no fade that rises again.
 */
function carriedWindows(ctx: RuleContext): [number, number][] {
  const samples = ctx.input?.kind === "pointer" ? (ctx.input.samples as [number, number, number, ...number[]][]) : [];
  const drags = (c: Cause) =>
    samples.some((q) => q[0] >= c.startMs - 1e-6 && q[0] <= c.stopMs + 1e-6 && (q[1] !== c.at?.[0] || q[2] !== c.at?.[1]));
  return causesIn(ctx).filter((c) => c.kind === "scroll" || (c.kind === "press" && drags(c))).map((c) => [c.startMs, c.stopMs + FRAME_MS]);
}

/** The windows envelope leaves out: the input's on a live, idle or scroll page, carriedWindows on a choreo or sim page. */
const envelopeWindows = async (page: GatePage, frames: Frame[], ctx: RuleContext) => (isCaused(ctx) ? carriedWindows(ctx) : exemptWindows(page, frames, ctx));

/**
 * Envelope: no pop, a pulse has a 40 to 120 ms attack, fades only fall, and one capped time step.
 * An onset whose whole change is below its unit's tolerance floor is left out.
 * A pop is one frame that covers more than half of an onset's whole change. A pulse rises from
 * rest to a peak within 500 ms and then comes back toward where it started (a flash, a badge
 * pulse); ordinary moves, tweens, springs and loops have no attack bound. A loop
 * (motion.ts) has no attack bound from the end of its lead-in on. Motion the input drives,
 * and motion that starts at a cut, are left out; on a choreo or sim page only a drag or a scroll burst drives it
 * (carriedWindows). A stepped value's pops are judged on its drawings, in lengths of its object (drawingJumps), and the
 * rest of the rule reads its pose line. On a live or scroll page the stepped values the input rule judges (inputLeads)
 * are left out from the press (a scroll page: the first sample) to the end of the raw window, where they rest after the input, so a step
 * the input rule reports is not reported again here; every other stepped value is judged there too.
 */
const envelope = liveRule("envelope", async (page, ctx) => {
  // Onsets inside the span are read on to their rest, up to SETTLE_MS past it, so a move the span cuts is whole.
  const frames = await page.frames(0, spanOf(ctx) + SETTLE_MS);
  const { units } = await page.state();
  const out: string[] = [];
  const flagged = new Set<string>();
  const motion = await motionFor(page, ctx);
  const stepped = new Set(ctx.stepped ?? []);
  // A value that never comes to rest is read by the stillness of its own motion after its lead-in, as the loop sort and the
  // overshoot rule read it. A pause in it that creeps too slowly to see still holds by the whole range's tolerance (`wide`).
  const tolOf = (name: string, v: number[]): StillRead => {
    const own = motion.get(name)?.endlessTol ?? null;
    return own === null ? { eps: stillTol(v) } : { eps: own, wide: stillTol(v) };
  };
  // A loop's own starts, from the end of its lead-in. A cause starts a loop's lead-in too, so there it is the loop's as well.
  const isLoop = (o: Onset) => {
    const loop = motion.get(o.name)?.loop ?? null;
    return loop !== null && (isCaused(ctx) || o.ms >= loop.leadMs - 1e-6);
  };
  const windows = await envelopeWindows(page, frames, ctx);
  const caused = isCaused(ctx) ? await exemptWindows(page, frames, ctx) : [];
  const reported = new Set(valueNames(frames));
  const objects = stepped.size > 0 ? (await page.state()).objects : {};
  const inputLeads = stepped.size > 0 && !isCaused(ctx) && ctx.input ? await (await KIND_RULES[ctx.kind]()).inputLeads?.(page, ctx) : undefined;
  for (const name of [...stepped].filter((n) => reported.has(n))) {
    // `ms` is the frame before the step: the input rule judges the steps into frames inside its window.
    const left = (ms: number) =>
      inputLeads
        ? inputLeads.names.includes(name) && ms + FRAME_MS >= inputLeads.window[0] - 1e-6 && ms + FRAME_MS <= inputLeads.window[1] + 1e-6
        : windows.some((w) => ms + FRAME_MS >= w[0] - 1e-6 && ms <= w[1] + 1e-6);
    const skip = (ms: number) => left(ms) || cutAt(ctx.cuts, ms);
    const pop = (await drawingJumps(page, name, objects, spanOf(ctx), units[name], ctx.kind === "scroll", skip))[0];
    if (!pop) continue;
    flagged.add(name);
    const [at, L] = [round(pop.atMs), roundLengths(pop.lengths)];
    const drawings = `${pop.drawings} drawing${pop.drawings === 1 ? "" : "s"}`;
    out.push(
      pop.kind === "spike"
        ? `envelope: ${name} at ${at} ms jumps ${L} of its object's length in ${drawings}, ${roundLengths(pop.ratio)} times the drawings around it; that is a pop`
        : pop.kind === "teleport"
          ? `envelope: ${name} at ${at} ms jumps ${L} object lengths between two rests; that is a teleport`
          : `envelope: ${name} at ${at} ms jumps ${L} object lengths and back in one drawing; that is a teleport`,
    );
  }
  const tols = new Map(valueNames(frames).map((n) => [n, tolOf(n, series(frames, n))] as const));
  for (const o of onsets(frames, windows, ctx.cuts, (n) => tols.get(n)!)) {
    if (flagged.has(o.name) || o.ms > spanOf(ctx) + 1e-6) continue;
    const inCause = caused.some((w) => o.ms + FRAME_MS >= w[0] - 1e-6 && o.ms <= w[1] + 1e-6);
    const problems = await onsetProblems(page, frames, o, units[o.name], isLoop(o), stepped.has(o.name), inCause, ctx.cuts, o.eps ?? tols.get(o.name)!.eps);
    if (problems.length > 0) {
      flagged.add(o.name);
      out.push(...problems.map((p) => `envelope: ${p}`));
    }
  }
  const gap = await clockGapRun(page, { spanMs: spanOf(ctx), notes: ctx.notes, ...(ctx.input ? { input: ctx.input, drive: (live: GatePage) => driveInput(live, ctx.input!) } : {}) });
  return Object.assign(async () => (await gap()).map((l) => `envelope: time step: ${l.replace(/^realClockGap: /, "")}`), { found: out });
});

/**
 * One stretch of a value moving one way: from `s` to its farthest point `ext`, in direction `d`. `dip` is where its
 * speed last fell below a tenth of its top speed in this stretch.
 */
type Leg = { s: number; ext: number; d: number; startMs: number; extMs: number; extI: number; vmax: number; dip: { x: number; v: number; ms: number } | null };

/**
 * A level in a chain: where it starts, each turn (a leg's farthest point), and each soft stop, where a move nearly
 * stops (below a tenth of its top speed) and then speeds up again the same way (past twice the dip and a fifth of the
 * top): the level a move came to rest at when the next move started before it was still. A slow tail into a turn is
 * no stop.
 */
type Level = { x: number; ms: number; soft: boolean; slop?: number; held?: boolean };

/** A leg turns, and a level counts as passed, only past this share of the move's travel. */
const OVERSHOOT_SHARE = 0.02;
/** A turn after which the value swings back more than this many times its last swing starts a new move. */
const GROWS = 3;

/**
 * Where a stepped value's chains end (`overshootIn`'s `holdAt`): the frame each held drawing (poses.ts `heldPoses`)
 * gives way to the next, where its pose line reaches it, from its raw frames `raw`. A slow drawing among slow ones
 * (threes into ones) holds nothing.
 */
function heldDrawings(raw: number[]): Set<number> {
  const ps = poses(raw, stillTol(raw));
  const held = heldPoses(ps);
  return new Set(ps.slice(1).filter((_, k) => held[k]).map((p) => p.start));
}

/**
 * The first place a value passes the level it comes to rest at, then comes back to it. The value is read in chains: a
 * chain ends at a hold (it holds still for HOLD_MS, or `holdAt` names the frame), at a skipped frame, and at the end
 * of the frames. A chain is a row of levels (Level); a soft stop, or a turn after which the value swings back more
 * than GROWS times its last swing, or goes farther from the move's start than it has been, ends one move and starts
 * the next. Each move is judged against the level it stops at: the hold, the soft stop or the turn where the next
 * move starts. The last move of a chain the frames cut off has no stop, and is not judged.
 * - A move that ends back at its start, held there, with its first turn within 500 ms, passes no rest: a shake, a
 *   beat, a hop that lands. It is judged as pulses. Otherwise (the next move starts from there with no hold, as in an
 *   endless bounce, or it is an opacity value) each swing past its start is an overshoot of its first swing.
 * - A move whose first turn is its farthest point, within 500 ms, and that comes back at least halfway is a pulse.
 * - Otherwise each turn that passes the stop, in the move's direction, by more than `floor` and more than 2% of the
 *   move, overshoots it: by how far it passes, against the move from its start to its stop.
 */
type Overshoot = { ms: number; by: number; move: number; x: number };

function judgeChain(levels: Level[], held: boolean, floor: number, allow: (hit: Overshoot) => boolean, returns: boolean): Overshoot | null {
  const n = levels.length;
  const swing = (j: number) => Math.abs(levels[j]!.x - levels[j - 1]!.x);
  const cuts = [0];
  let far = 0;
  let slop = 0;
  // A chain held back where it started is a shake, which may grow (a wobble that winds up): no turn of it goes on.
  const reach = Math.max(...levels.map((l) => Math.abs(l.x - levels[0]!.x)));
  const home = held && Math.abs(levels[n - 1]!.x - levels[0]!.x) <= Math.max(floor, OVERSHOOT_SHARE * reach);
  for (let j = 1; j + 1 < n; j++) {
    const from = levels[cuts[cuts.length - 1]!]!.x;
    const dist = Math.abs(levels[j]!.x - from);
    // A held turn short of the farthest the move has gone ends it: the value came to rest there.
    const heldShort = levels[j]!.held === true && dist < far - Math.max(floor, OVERSHOOT_SHARE * far);
    if (dist > far) [far, slop] = [dist, levels[j]!.slop ?? 0];
    // A new move starts at a turn after which the value swings back more than GROWS times its last swing, or, in a
    // chain that does not come home, goes on farther from where this move started than it has been (past the frame
    // step beside its farthest turn, which a sharp turn, as a ball's landing, can miss its extreme by).
    const goesOn = !home && Math.abs(levels[j + 1]!.x - from) > far + Math.max(floor, OVERSHOOT_SHARE * far, slop);
    if (levels[j]!.soft || heldShort || swing(j + 1) > GROWS * swing(j) || goesOn) {
      cuts.push(j);
      far = 0;
      slop = 0;
    }
  }
  cuts.push(n - 1);
  for (let g = 0; g + 1 < cuts.length; g++) {
    const [a, b] = [cuts[g]!, cuts[g + 1]!];
    const inner = levels.slice(a + 1, b);
    if (inner.length === 0) continue;
    // A move the frames cut off has no stop to judge it against.
    if (b === n - 1 && !held) continue;
    const [s, r] = [levels[a]!, levels[b]!];
    const reach = Math.max(...inner.map((l) => Math.abs(l.x - s.x)));
    const first = inner[0]!;
    const toFirst = Math.abs(first.x - s.x);
    let hit: Overshoot | null = null;
    if (Math.abs(r.x - s.x) <= Math.max(floor, OVERSHOOT_SHARE * reach)) {
      const d = Math.sign(s.x - first.x);
      const need = Math.max(floor, OVERSHOOT_SHARE * toFirst);
      // Held at its start, a move that peaks within PULSE_PEAK_MS is pulses (an opacity value's never is: it never
      // passes where it rests).
      if (b === n - 1 && returns && first.ms - s.ms <= PULSE_PEAK_MS) continue;
      for (const l of inner.slice(1)) if (d * (l.x - s.x) > need && (!hit || d * (l.x - s.x) > hit.by)) hit = { ms: l.ms, by: d * (l.x - s.x), move: toFirst, x: l.x };
    } else {
      const total = Math.abs(r.x - s.x);
      const d = Math.sign(r.x - s.x);
      const pulse = toFirst >= reach - 1e-9 && first.ms - s.ms <= PULSE_PEAK_MS && Math.sign(first.x - s.x) * (r.x - s.x) <= PULSE_RETURN * toFirst;
      if (pulse) continue;
      const need = Math.max(floor, OVERSHOOT_SHARE * total);
      for (const l of inner) if (d * (l.x - r.x) > need && (!hit || d * (l.x - r.x) > hit.by)) hit = { ms: l.ms, by: d * (l.x - r.x), move: total, x: l.x };
    }
    if (hit && !allow(hit)) return hit;
  }
  return null;
}

/**
 * The first overshoot in `v`. With `endless` (a value that never rests, neverRests), a hold ends a chain only after
 * ENDLESS_HOLD_MS, and the run the frames end on, when it goes on ENDLESS_MIN_MS past its lead-in, is no move to a rest:
 * its turns are not judged, but those in its lead-in that pass outside the range it covers after the lead-in (its
 * linear trend taken out, and widened by ENDLESS_SLACK of that range).
 */
function overshootIn(frames: Frame[], v: number[], floor: number, eps: number, skip: (ms: number) => boolean, allow: (hit: Overshoot) => boolean = () => false, holdAt: Set<number> = new Set(), returns = true, endless = false): Overshoot | null {
  let levels: Level[] = [];
  let cur: Leg | null = null;
  let runFrom = 0;
  let still = 0;
  const holdSteps = Math.ceil((endless ? ENDLESS_HOLD_MS : HOLD_MS) / FRAME_MS - 1e-6);
  const leg = (s: number, d: number, startMs: number, extI: number, ext = s, extMs = startMs): Leg => ({ s, ext, d, startMs, extMs, extI, vmax: 0, dip: null });
  // A turn's frame can miss its true extreme by up to the frame step beside it.
  const slopAt = (k: number) => Math.max(k > 0 ? Math.abs(v[k]! - v[k - 1]!) : 0, k + 1 < v.length ? Math.abs(v[k + 1]! - v[k]!) : 0);
  // A turn the value holds still at for REST_FRAMES frame steps or more is held.
  const heldAt = (k: number) => {
    let n = 0;
    while (k + n + 1 < v.length && Math.abs(v[k + n + 1]! - v[k + n]!) <= eps) n++;
    return n >= REST_FRAMES;
  };
  const turn = (c: Leg): Level => ({ x: c.ext, ms: c.extMs, soft: false, slop: slopAt(c.extI), held: heldAt(c.extI) });
  /** Judge the chain that ends at level `x` at `ms`, held there or cut off. */
  const close = (x: number, ms: number, held: boolean): Overshoot | null => {
    if (cur && cur.d !== 0 && Math.abs(cur.ext - x) > eps && cur.extMs < ms) levels.push(turn(cur));
    return judgeChain([...levels, { x, ms, soft: false }], held, floor, held ? allow : endlessAllow(ms), returns);
  };
  /** For the run the frames cut off at `endMs`: what `allow` allows, and, when the run never rests, its turns but early ones out of range. */
  const endlessAllow = (endMs: number): ((hit: Overshoot) => boolean) => {
    const leadEnd = frames[runFrom]!.ms + LOOP_LEAD_MS;
    if (!endless || endMs - leadEnd < ENDLESS_MIN_MS - 1e-6) return allow;
    const at = frames.map((_, i) => i).filter((i) => i >= runFrom && frames[i]!.ms >= leadEnd - 1e-6);
    // The run's linear trend after its lead-in (least squares), and how far it strays from it.
    const n = at.length;
    const mt = at.reduce((sum, i) => sum + frames[i]!.ms, 0) / n;
    const mv = at.reduce((sum, i) => sum + v[i]!, 0) / n;
    let sxy = 0;
    let sxx = 0;
    for (const i of at) {
      sxy += (frames[i]!.ms - mt) * (v[i]! - mv);
      sxx += (frames[i]!.ms - mt) ** 2;
    }
    const slope = sxx > 0 ? sxy / sxx : 0;
    const off = (ms: number, x: number) => x - (mv + slope * (ms - mt));
    const strays = at.map((i) => off(frames[i]!.ms, v[i]!));
    const [lo, hi] = [Math.min(...strays), Math.max(...strays)];
    const slack = Math.max(floor, ENDLESS_SLACK * (hi - lo));
    return (hit) => allow(hit) || hit.ms >= leadEnd - 1e-6 || (off(hit.ms, hit.x) >= lo - slack && off(hit.ms, hit.x) <= hi + slack);
  };
  for (let i = 0; i < frames.length; i++) {
    const ms = frames[i]!.ms;
    const x = v[i]!;
    if (skip(ms)) { levels = []; cur = null; still = 0; continue; }
    if (cur === null) { cur = leg(x, 0, ms, i); levels = [{ x, ms, soft: false }]; runFrom = i; continue; }
    const step = Math.abs(x - v[i - 1]!);
    const wasStill = still;
    still = step > eps ? 0 : still + 1;
    if (still >= holdSteps || holdAt.has(i)) {
      const hit = close(x, ms, true);
      if (hit) return hit;
      cur = leg(x, 0, ms, i);
      levels = [{ x, ms, soft: false }];
      runFrom = i;
      continue;
    }
    if (cur.d === 0) {
      if (Math.abs(x - cur.s) > floor) Object.assign(cur, { d: Math.sign(x - cur.s), ext: x, extMs: ms, extI: i, vmax: step });
      continue;
    }
    const ahead = Math.sign(x - v[i - 1]!) === cur.d;
    // Held still for REST_FRAMES frame steps, then on the same way at any speed: it stopped there.
    if (wasStill >= REST_FRAMES && step > eps && ahead) {
      levels.push({ x: v[i - 1]!, ms: frames[i - 1]!.ms, soft: true });
      cur = { ...leg(v[i - 1]!, cur.d, frames[i - 1]!.ms, i, x, ms), vmax: step };
      continue;
    }
    if (step > cur.vmax) cur.vmax = step;
    if (step < 0.1 * cur.vmax && (cur.dip === null || step < cur.dip.v)) cur.dip = { x, v: step, ms };
    else if (cur.dip !== null && ahead && step > Math.max(2 * cur.dip.v, 0.2 * cur.vmax)) {
      levels.push({ x: cur.dip.x, ms: cur.dip.ms, soft: true });
      cur = { ...leg(cur.dip.x, cur.d, cur.dip.ms, i, x, ms), vmax: step };
      continue;
    }
    if (cur.d * (x - cur.ext) > 0) Object.assign(cur, { ext: x, extMs: ms, extI: i });
    else if (cur.d * (cur.ext - x) > Math.max(floor, OVERSHOOT_SHARE * cur.d * (cur.ext - cur.s))) {
      levels.push(turn(cur));
      cur = { ...leg(cur.ext, -cur.d, cur.extMs, i, x, ms), vmax: step };
    }
  }
  const last = frames.length - 1;
  return last >= 0 && cur ? close(v[last]!, frames[last]!.ms, false) : null;
}

/** Inside a designed loop, a settle may pass its rest by at most this share of its move. */
const LOOP_OVERSHOOT = 0.5;

/**
 * Overshoot: only motion a person caused may pass its rest and come back, and opacity never does.
 * Motion the input drives is left out, from the input's first sample until the page rests after
 * the last one (on a choreo or sim page, each caused window), and so are cuts. An opacity value is left out only until the input's last sample,
 * so the settle after a release is judged too. Below a unit's tolerance floor nothing is judged. A designed loop
 * (motion.ts) may settle past its rest by up to LOOP_OVERSHOOT of its move, when each cycle holds still for
 * REST_FRAMES frame steps; before its lead-in ends it is judged as any other motion (on a choreo or sim page, a move a
 * cause started: the lead-in of a loop a tap starts may pass its rest, as a spring does).
 */
const overshoot: KindRule = {
  name: "overshoot",
  async check(page, ctx) {
    const frames = await page.frames(0, spanOf(ctx));
    const { units } = await page.state();
    const wins = await exemptWindows(page, frames, ctx);
    const samples = ctx.input?.samples ?? [];
    const lastSample = samples.length > 0 ? (samples[samples.length - 1] as number[])[0]! : null;
    // An opacity value is left out only while the hand acts: to the input's last sample, or on a
    // choreo or sim page to each cause's stop.
    const opacityWins: [number, number][] = isCaused(ctx)
      ? causesIn(ctx).filter((c) => c.kind !== "load").map((c): [number, number] => [c.startMs, c.stopMs])
      : wins.map((w): [number, number] => [w[0], lastSample ?? w[1]]);
    const stepped = new Set(ctx.stepped ?? []);
    const raw = stepped.size > 0 ? await page.rawFrames(0, spanOf(ctx)) : [];
    const motion = await motionFor(page, ctx);
    const out: string[] = [];
    for (const name of valueNames(frames)) {
      const v = series(frames, name);
      // A stepped value's frames are its pose line, which glides through a held drawing: its chains end there too.
      const holdAt = stepped.has(name) ? heldDrawings(series(raw, name)) : new Set<number>();
      const unit = units[name];
      const opacity = unit === "opacity";
      const floor = unitFloor(unit, rangeOf(v));
      const { loop: loops = null, endlessTol = null } = motion.get(name) ?? {};
      // A value at one steady speed has no cycles to settle in.
      const loop = opacity || loops?.steadyStep !== null ? null : loops;
      // On a choreo or sim page a cause starts a loop's lead-in too (a spring that settles into a breath): from the cause that
      // started the loop until the loop starts, its move may pass its rest, as any move a person caused. A loop that moved
      // before the first cause is the page's own, and a tap in its lead-in does not make its spring the tap's.
      const born = loop && isCaused(ctx) ? firstMoveMs(frames, name) : null;
      const starter = born === null ? undefined : causesIn(ctx).filter((c) => c.kind !== "load" && c.startMs <= born + 2 * FRAME_MS + 1e-6).pop();
      const lead: [number, number][] = loop && starter ? [[starter.startMs, loop.leadMs]] : [];
      const skip = (ms: number) => cutAt(ctx.cuts, ms) || (opacity ? opacityWins : [...wins, ...lead]).some((w) => ms >= w[0] - FRAME_MS - 1e-6 && ms <= w[1] + 1e-6);
      // On an idle page a value that is no loop and never comes to rest has no rest to pass (overshootIn's `endless`),
      // read against the stillness of its own motion after its lead-in.
      const endless = !loop && endlessTol !== null;
      const hit = overshootIn(frames, v, floor, endless ? endlessTol : stillTol(v), skip, undefined, holdAt, !opacity, endless);
      if (!hit) continue;
      const passes = `overshoot: ${name} passes its rest by ${round(hit.by)} at ${round(hit.ms)} ms`;
      // A designed loop may settle past its rest by up to LOOP_OVERSHOOT of its move, when each cycle holds still.
      if (loop && !loop.stillEachCycle) {
        out.push(`${passes} and comes back; a loop may settle past its rest only when each cycle holds still for ${REST_FRAMES} frames or more`);
        continue;
      }
      if (loop) {
        const over = overshootIn(frames, v, floor, stillTol(v), skip, (h) => h.ms >= loop.leadMs - 1e-6 && h.by <= LOOP_OVERSHOOT * h.move * (1 + 1e-9), holdAt);
        if (over && over.ms >= loop.leadMs - 1e-6) out.push(`overshoot: ${name} passes its rest by ${round(over.by)} at ${round(over.ms)} ms, ${Math.round((over.by / over.move) * 100)}% of its move; a loop may pass its rest by at most ${LOOP_OVERSHOOT * 100}% of its move`);
        else if (over) out.push(`overshoot: ${name} passes its rest by ${round(over.by)} at ${round(over.ms)} ms and comes back, before its loop starts; only motion a person caused may overshoot`);
        continue;
      }
      const why = opacity ? "opacity never overshoots" : "only motion a person caused may overshoot";
      out.push(`${passes} and comes back; ${why}`);
    }
    return out;
  },
};

/** The floor of each value but `loops` that `frames` (and a page with no frames, its units) hold: its unit's floor, at least LIVE_STILL. */
export function restFloors(frames: Frame[], units: Record<string, string>, loops: Set<string>): Record<string, number> {
  const names = new Set([...valueNames(frames), ...Object.keys(units)]);
  return Object.fromEntries([...names].filter((n) => !loops.has(n)).map((n) => [n, Math.max(LIVE_STILL, unitFloor(units[n], rangeOf(series(frames, n))))]));
}

/**
 * How far each value moves in one frame while the input plays (from a frame before its first sample to a frame after its
 * last), the most any frame step takes it. A page that sleeps its loop until the press takes up the hand one frame late (its
 * first frame has no time step), and wheel ticks come on the wall clock, so a value the input drives lands up to this far
 * from where its `?seek` frames end (restApart's `slack`).
 */
export function inputSlack(seek: Frame[], input: InputSamples | null): Record<string, number> {
  if (!input || input.samples.length === 0) return {};
  const { start, end } = inputSpan(input);
  const inside = seek.filter((f) => f.ms >= start - FRAME_MS - 1e-6 && f.ms <= end + FRAME_MS + 1e-6);
  return Object.fromEntries(
    valueNames(seek).map((n) => {
      const v = series(inside, n);
      return [n, Math.max(0, ...v.slice(1).map((x, i) => Math.abs(x - v[i]!)).filter(Number.isFinite))];
    }),
  );
}

/**
 * The check of the live page's rest against the `?seek` frames' (loopStopsAtRest, and resumes after a return): the first
 * value but the loops whose live rest `values` is more than its tolerance from its `?seek` rest, the last frame of `seek`,
 * on either side, or that `values` does not report at all. The tolerance is the value's unit floor or its `slack`
 * (inputSlack), the greater. A page stops short of its `?seek` rest when its live loop ends early, and goes past it when it
 * overruns (a panel that flies on past its slot, a badge that grows to 3): both are a live page that does not play the
 * sequence the `?seek` frames show. A page that draws random values (a burst of particles) is expected to seed them as `?seek`
 * does, so that a live run lands where its `?seek` frames end; a page that draws unseeded random values live can fail this
 * compare. A value the `?seek` frames never report at the end is not compared. Null when every value meets its `?seek` rest.
 * A live page may run its frames longer than 1/60 s, but a page that has stopped lands where its `?seek` frames end,
 * whatever its frame times were.
 */
export function restApart(
  values: Record<string, number>,
  seek: Frame[],
  loops: Set<string>,
  units: Record<string, string>,
  slack: Record<string, number> = {},
): { name: string; live: number | null; seek: number } | null {
  const last = seek[seek.length - 1]?.values ?? {};
  for (const n of valueNames(seek).filter((x) => !loops.has(x))) {
    const sv = last[n];
    if (sv === undefined || !Number.isFinite(sv)) continue;
    const lv = values[n];
    if (lv === undefined || !Number.isFinite(lv)) return { name: n, live: null, seek: sv };
    const tol = Math.max(unitFloor(units[n], rangeOf(series(seek, n))), slack[n] ?? 0, 1e-6);
    if (Math.abs(lv - sv) > tol) return { name: n, live: lv, seek: sv };
  }
  return null;
}

/**
 * How long the gate lets a live page play before it looks for rest: the end of the sequence the `?seek` frames show (the last
 * move of a value that is no loop), or none when that move reaches the end of the scan, since a sequence that never ends in the
 * frames (span says so) has no end to wait for, and the live page is judged for rest where it stands.
 */
export function sequenceWaitMs(seek: Frame[], loops: Set<string>, ctx: RuleContext): number {
  const end = lastMoveMs(seek, loops) ?? 0;
  return end > loopScanEnd(causesIn(ctx)) - REST_FRAMES * FRAME_MS + 1e-6 ? 0 : end;
}

/** What a live run shows once the page has come to rest: the rAF callbacks after it (null: not counted), its values, whether its screen still moves, and its console. */
type RestRun = { rest: number | null; rafs: number | null; values: Record<string, number>; moves: boolean; console: string[] };
const restRuns = new WeakMap<GatePage, Promise<RestRun>>();

/** What the `?seek` frames say of the page's end: the loops it never rests from, and when its sequence ends. An idle page is read at its still frame, so it has neither. */
type RestFacts = Awaited<ReturnType<typeof restFacts>>;
async function restFacts(page: GatePage, ctx: RuleContext) {
  const idle = ctx.kind === "idle";
  const loops = idle ? new Set<string>() : (await loopsOf(page, ctx));
  const seek = idle ? [] : await page.everyFrame(0, spanOf(ctx));
  const state = await page.state();
  const { units } = state;
  // What the live page need not play: it is no part of the sequence it is waited for, nor of the rest it comes to.
  const seekOnly = seekOnlyOf(state);
  return { loops, seek, units, seekOnly, floors: restFloors(seek, units, loops), sequenceMs: idle ? 0 : sequenceWaitMs(seek, new Set([...loops, ...seekOnly]), ctx) };
}

/** The one live run that plays the input and waits for rest. loopStopsAtRest and consoleClean both read it. `fresh` plays it anew. */
function restRun(page: GatePage, ctx: RuleContext, facts: RestFacts, fresh = false): Promise<RestRun> {
  let run = restRuns.get(page);
  if (!run || fresh) {
    run = (async () => {
      const { live, t0 } = await playLive(page, ctx.input, ctx.kind === "idle" ? { reducedMotion: true } : {});
      try {
        const rest = await untilRest(live, t0, facts);
        // A loop keeps the clock running: on a page with one, the rest of the page resting is enough.
        const rafs = rest === null || facts.loops.size > 0 ? null : await live.rafCountAfter(rest, 1000);
        const { values } = await live.state();
        return { rest, rafs, values, moves: rafs === 0 && (await stillMoving(live)).screen, console: live.console() };
      } finally {
        await live.close();
      }
    })();
    restRuns.set(page, run);
    // A run that threw says nothing of the page: whoever asks next plays it again.
    const mine = run;
    mine.catch(() => restRuns.get(page) === mine && restRuns.delete(page));
  }
  return run;
}

/**
 * Whether the page comes to rest when nothing takes it off screen, for a rule that does take it off (resumes): it asks the
 * one run loopStopsAtRest judges, once the frames that run needs are read.
 */
export async function restsOnScreen(page: GatePage, ctx: RuleContext): Promise<() => Promise<boolean>> {
  const facts = await restFacts(page, ctx);
  return async () => (await restRun(page, ctx, facts)).rest !== null;
}

/**
 * The loop stops at rest: 0 rAF callbacks in the second after rest. An idle page loops while it is on screen, so it is
 * checked at its still frame under reduced motion. On every other kind the page rests when every value but its loops
 * holds still after its sequence ends, as the `?seek` frames show it: a pause inside the sequence (a fade-out, a blank
 * beat, then the next element) is no rest. restRun drives the input, waits for the last move of the seek frames, then
 * for rest (waitForRest: each value's total change over the last second within its floor, on a page with a loop too);
 * every value but the loops must then rest where the seek frames do (restApart). A page with a loop keeps its clock
 * running, and its kind's rules check that the loop pauses off screen. With no loop, nothing on screen moves at rest either:
 * a CSS animation runs with no rAF of the page's own.
 */
export const loopStopsAtRest = liveRule("loopStopsAtRest", async (page, ctx) => {
  const idle = ctx.kind === "idle";
  const facts = await restFacts(page, ctx);
  const judgedFrom = idle ? "it loads under reduced motion" : facts.sequenceMs > 0 ? "its sequence ends" : ctx.input ? "the input ends" : "it loads";
  let played = false;
  return async () => {
    const again = played;
    played = true;
    const { rest, rafs, values, moves } = await restRun(page, ctx, facts, again);
    if (rest === null) return [`loopStopsAtRest: the page is still moving 5 s after ${judgedFrom}`];
    if (rafs) return [`loopStopsAtRest: ${rafs} rAF callbacks ran in the second after the page came to rest${idle ? " under reduced motion" : ""}`];
    if (moves) return [`loopStopsAtRest: ${STILL_ON_SCREEN} after the page came to rest${idle ? " under reduced motion" : ""}, ${MOVES_UNREPORTED}`];
    if (idle) return [];
    const { seek, loops, seekOnly, units } = facts;
    const apart = restApart(values, seek, new Set([...loops, ...seekOnly]), units, inputSlack(seek, ctx.input));
    return apart ? [`loopStopsAtRest: the live page comes to rest with ${apart.name} ${apart.live === null ? "never reported" : `at ${round(apart.live)}`}, where its ?seek frames end at ${round(apart.seek)}; the live page stopped before its sequence ended, or ran past it`] : [];
  };
});

const STILL_ON_SCREEN = "a part of the screen still moves";
const MOVES_UNREPORTED = "while no value the page reports does; stop it, or name it in unjudged";

const NOISY = /^(error|warning|assert|pageerror): /;

/**
 * The browser's own GL performance note, such as `GPU stall due to ReadPixels`. Chromium writes up to 4 of them in the
 * first WebGL context of a fresh browser; a page can neither cause nor stop them, and which page sees them depends on run
 * order. consoleClean leaves out this one warning. A page's own warning and every error still count.
 */
export const BROWSER_NOTE = /^warning: \[\.WebGL-[^\]]*\]GL Driver Message \([^)]*\bPerformance\b/;
/** The errors and warnings among a page's console lines, each once: a page may log one in every frame. */
const noisyLines = (lines: string[]) => [...new Set(lines)].filter((m) => NOISY.test(m) && !BROWSER_NOTE.test(m));

/** How often a live page's values are read while its input plays, in ms. */
const LIVE_READ_MS = 15;
/** An idle page never rests on screen, so its console is read after its live loop has run this long. */
const IDLE_CONSOLE_MS = SPAN_MS;

/** The console of a live run in normal motion, played to its end: to rest, or on an idle page for IDLE_CONSOLE_MS. */
async function liveConsole(page: GatePage, ctx: RuleContext, facts: RestFacts): Promise<string[]> {
  if (ctx.kind !== "idle") return (await restRun(page, ctx, facts)).console;
  const { live } = await playLive(page, ctx.input);
  try {
    await sleep(IDLE_CONSOLE_MS);
    return live.console();
  } finally {
    await live.close();
  }
}

/**
 * The console stays clean: no error, warning or uncaught error, on the `?seek` run or the live run, up to its end. The
 * `?seek` page's console is read once the live run is over, so it holds an error that comes late (a failed load, a timer).
 */
const consoleClean = liveRule("consoleClean", async (page, ctx) => {
  await page.frames(0, spanOf(ctx));
  const facts = await restFacts(page, ctx);
  const run = async () => {
    const live = await liveConsole(page, ctx, facts);
    const noisy = (lines: string[], run: string) => noisyLines(lines).map((m) => `consoleClean: ${m} (the ${run} run)`);
    return [...noisy(page.console(), "?seek"), ...noisy(live, "live")];
  };
  // An error one run in two shows is an error: a second run may not talk it away.
  return Object.assign(run, { once: true });
});

/** Reads a fresh copy of the page, opened with `options`, and closes it. */
async function readOnce(page: GatePage, options: OpenOptions, read: (p: GatePage) => Promise<Frame[]>): Promise<Frame[]> {
  const p = await reopen(page, options);
  try {
    return await read(p);
  } finally {
    await p.close();
  }
}

/** What a page's own hook threw. Throws `e` on when it is anything else: that is the gate's to report. */
function thrownInPage(e: unknown): string {
  const own = /^page\.evaluate: ((?:\w*Error|Uncaught): .*)$/m.exec(e instanceof Error ? e.message : "");
  if (!own) throw e;
  return own[1]!;
}

/** Reads the page under `input` without reduced motion and with it, side by side: each is a `?seek` page of its own. */
async function readBoth(page: GatePage, input: InputSamples, read: (p: GatePage) => Promise<Frame[]>, readReducedBy = read) {
  const normal = readOnce(page, { input: input.samples, reducedMotion: false }, read);
  return Promise.all([normal, readReduced(page, { input: input.samples }, normal, readReducedBy)]);
}

/** What the `?seek` frames of a page under reduced motion show: the lines, and for the live run the frames with the page's own input (null when they had another) and the console. */
type ReducedRead = { lines: string[]; frames: Frame[] | null; heard: string[] };

/**
 * Reads the page under reduced motion with `read`. `faults` holds what the read itself shows: an error in that page's console,
 * and each value of `normal` (the frames without reduced motion) that moves there and that it never reports, or that is not
 * a finite number in a frame once it appears. Such a value is in `unread`: no other reduced-motion check can judge it, and none may take
 * its silence for stillness. There are no frames when the page's own hook throws: `faults` says so, and nothing else can be judged.
 */
async function readReduced(page: GatePage, options: OpenOptions, normal: Frame[] | Promise<Frame[]>, read: (p: GatePage) => Promise<Frame[]>): Promise<{ frames: Frame[]; faults: string[]; unread: Set<string>; heard: string[] }> {
  const p = await reopen(page, { ...options, reducedMotion: true });
  try {
    let frames: Frame[] = [];
    let threw: string[] = [];
    try {
      frames = await read(p);
    } catch (e) {
      threw = [`reducedMotion: the page throws under reduced motion: ${thrownInPage(e)}`];
    }
    const without = await normal;
    const { units } = await page.state();
    // The console is read once: a line that comes later is in neither `faults` nor `heard`, so the live run still reports it.
    const heard = p.console();
    // A line the page logs without reduced motion too is for consoleClean to report.
    const known = page.console();
    const faults = noisyLines(heard).filter((m) => !known.includes(m)).map((m) => `reducedMotion: ${m} (the run under reduced motion)`);
    if (threw.length > 0) return { frames, faults: [...threw, ...faults], unread: new Set(), heard };
    const unread = new Set<string>();
    for (const name of valueNames([...without, ...frames])) {
      const bad = badFrame(frames, name);
      if (bad === null) continue;
      // A value that is bad without reduced motion too is for `values` to report. One that only this page has is not.
      const known = badFrame(without, name);
      if (known !== null && (known !== "never" || bad === "never")) continue;
      // One that comes up and never moves, such as a count in a late toast, has no motion to reduce.
      if (bad === "never" && !moves(series(without, name), units[name])) continue;
      unread.add(name);
      faults.push(bad === "never" ? `reducedMotion: ${name} is never reported under reduced motion, so nothing shows where it rests` : `reducedMotion: ${name} is ${bad.is} at ${round(bad.ms)} ms under reduced motion; a value the page reports is a finite number in every frame once it appears`);
    }
    return { frames, faults, unread, heard };
  } finally {
    await p.close();
  }
}

/**
 * Two states are the same when every value sits within 2% of its range (at least 0.001). A value that comes back on
 * screen each time it moves on by a whole turn or step (`wraps`: 360 for an angle, a ticking loop's step) is compared
 * modulo each, within 2% of its range or of that turn, the less.
 */
function sameState(a: Record<string, number>, b: Record<string, number>, ranges: Map<string, number>, wraps: (n: string) => number[]): boolean {
  return [...ranges].every(([n, r]) => {
    const d = (a[n] ?? Number.NaN) - (b[n] ?? Number.NaN);
    if (Math.abs(d) <= Math.max(1e-3, 0.02 * r)) return true;
    return wraps(n).some((m) => Math.abs((((d % m) + 1.5 * m) % m) - 0.5 * m) <= Math.max(1e-3, 0.02 * Math.min(r, m)));
  });
}

/** An angle comes back on screen after a whole turn. */
const turns = (units: Record<string, string>) => (n: string) => (units[n] === "deg" ? [360] : []);

/** Under reduced motion, a value on a scroll page takes at most this many still states over the sweep. */
const STILL_STATES_MAX = 6;
/** Under reduced motion, an opacity value on a scroll page may reach its new state by a fade this long, at most. */
const REDUCED_FADE_MS = 300;
/** The sweep scrolls this far in each step, one step every SWEEP_STEP_FRAMES frames. */
const SWEEP_STEP_PX = 50;
const SWEEP_STEP_FRAMES = 2;
/** The sweep goes down to the page's end, or this far when the page is longer. */
const SWEEP_MAX_PX = 5000;
/** The sweep holds this many frames at the bottom, and again at the top after it comes back. */
const SWEEP_HOLD_FRAMES = 30;

type ScrollInput = Extract<InputSamples, { kind: "scroll" }>;

/**
 * The scroll input of the reduced-motion sweep, one sample a frame from `startMs` (on the 1/60 s grid): down in
 * SWEEP_STEP_PX steps to `maxY` (at most SWEEP_MAX_PX), a hold, back up to the top in the same steps, and a hold.
 */
export function sweepInput(startMs: number, maxY: number): ScrollInput {
  const first = Math.round(startMs / FRAME_MS);
  const steps = Math.floor(Math.min(maxY, SWEEP_MAX_PX) / SWEEP_STEP_PX);
  const down = Array.from({ length: steps * SWEEP_STEP_FRAMES + 1 }, (_, k) => SWEEP_STEP_PX * Math.floor(k / SWEEP_STEP_FRAMES));
  const top = down[down.length - 1]!;
  const ys = [...down, ...Array<number>(SWEEP_HOLD_FRAMES).fill(top), ...[...down].reverse(), ...Array<number>(SWEEP_HOLD_FRAMES).fill(0)];
  return { kind: "scroll", samples: ys.map((y, i): [number, number] => [((first + i) * 1000) / 60, y]) };
}

/**
 * Whether the input moves the loop `name`, beyond its own motion: in the frames `within` selects, `normal` (read with the
 * input) differs from `bare` (the same page read with no input) by more than `eps` and by more than the loop's own swing
 * (`swing`, its range over one period). A loop is left out of "answers the input" only as far as it explains the motion: a
 * value that is both dragged and a loop (the drag ends inside the loop's lead-in) still has to answer under reduced motion,
 * but a loop that begins at the release differs from the page with no input by its own swing at most, and holds still
 * under reduced motion by rule.
 */
function movedByInput(normal: Frame[], bare: Frame[], name: string, within: (f: Frame) => boolean, eps: number, swing: number): boolean {
  const alone = new Map(bare.map((f) => [f.ms, f.values[name]]));
  const gap = Math.max(eps, swing);
  return normal.filter(within).some((f) => Math.abs((f.values[name] ?? Number.NaN) - (alone.get(f.ms) ?? Number.NaN)) > gap);
}

/** `ranges` without the loops: a loop has no start or end state to show, so the blank-start check leaves it out. */
const withoutLoops = (ranges: Map<string, number>, loops: Set<string>) => new Map([...ranges].filter(([n]) => !loops.has(n)));

/**
 * The values of the loop `n` over one period of its swing, from when its lead-in ends. A loop with no period (one steady
 * speed) has the later half of `normal`.
 */
export async function swingOf(page: GatePage, normal: Frame[], n: string, loop: Loop): Promise<number[]> {
  const { leadMs, periodMs } = loop;
  const frames = periodMs === null ? normal.filter((f) => f.ms >= (normal[normal.length - 1]?.ms ?? 0) / 2) : await page.frames(0, leadMs + periodMs + FRAME_MS);
  return frames.filter((f) => periodMs === null || (f.ms >= leadMs - 1e-6 && f.ms <= leadMs + periodMs + 1e-6)).map((f) => f.values[n] ?? Number.NaN);
}

/**
 * The loops the blank-start check leaves out, of `loops`: those whose start state the loop comes back to. A steady value
 * (steadyStep) is left out unless it came to its speed from a faster one (neverFasterThan: a slide-on that comes to a slow
 * drift, an entrance whose last 500 ms look like a marquee's). A hand that turns on in deg is left out: it comes back after
 * a turn. Any other loop is left out when its start state lies inside its own swing, within the tolerance sameState allows:
 * the page's frames over one period from when its lead-in ends. A loop whose swing no frames hold is left out too, since its swing is not known. A value
 * that fades in from 0 and then glows starts outside its swing: it is an entrance, though it loops after.
 */
async function restingLoops(page: GatePage, ctx: RuleContext, normal: Frame[], units: Record<string, string>, ranges: Map<string, number>): Promise<Set<string>> {
  const out = new Set<string>();
  for (const [n, { loop }] of await motionFor(page, ctx)) {
    if (!loop) continue;
    if (loop.steadyStep !== null) {
      if (neverFasterThan(normal, n, loop.steadyStep)) out.add(n);
      continue;
    }
    if (units[n] === "deg") {
      out.add(n);
      continue;
    }
    const v = await swingOf(page, normal, n, loop);
    const [lo, hi, start] = [Math.min(...v), Math.max(...v), normal[0]?.values[n] ?? Number.NaN];
    const tol = Math.max(1e-3, 0.02 * (ranges.get(n) ?? 0));
    if (v.length === 0 || !Number.isFinite(lo + hi + start) || (start >= lo - tol && start <= hi + tol)) out.add(n);
  }
  return out;
}

/**
 * A blank start state: a start the page leaves and never comes back to without reduced motion (an entrance). A value
 * that wraps (sameState) comes back when it has moved on by a whole turn. `ranges` holds the values it judges: the
 * callers leave the loops out (withoutLoops).
 */
function blankStill(normal: Frame[], reduced: Frame[], ranges: Map<string, number>, wraps: (n: string) => number[]): string[] {
  const start = normal[0]?.values ?? {};
  // A value that appears later has no start state, and says nothing of the others'.
  const judged = new Map([...ranges].filter(([n]) => Number.isFinite(start[n])));
  const same = (a: Record<string, number>, b: Record<string, number>) => sameState(a, b, judged, wraps);
  const left = normal.findIndex((f) => !same(f.values, start));
  const blank = left >= 0 && normal.slice(left).every((f) => !same(f.values, start));
  const still = reduced[reduced.length - 1]?.values;
  return blank && still && same(still, start) ? ["reducedMotion: the still frame under reduced motion is the blank start state; show the end state instead"] : [];
}

/**
 * The first step of `v` (a value of the reduced-motion frames `rf`) that is late: it moves by more than `eps` and no input
 * change falls in its own frame or the one before. Returns when the step starts, or null. `first` is the frame the first
 * judged step ends at. `allows` excuses a step for a reason of its kind's own: it gets the step's start and end, and the value it lands on.
 */
function lateStep(rf: Frame[], v: number[], eps: number, changes: number[], first: number, allows: (a: number, b: number, x: number) => boolean = () => false): number | null {
  for (let i = first; i < rf.length; i++) {
    if (!(Math.abs(v[i]! - v[i - 1]!) > eps)) continue;
    const [a, b] = [rf[i - 1]!.ms, rf[i]!.ms];
    if (!changes.some((c) => c > a - FRAME_MS - 1e-6 && c <= b + 1e-6) && !allows(a, b, v[i]!)) return a;
  }
  return null;
}
const movesLate = (name: string, ms: number) => `reducedMotion: ${name} still moves at ${round(ms)} ms, more than one frame after the input last changed; under reduced motion the target is reached in 1 frame`;

/**
 * Reduced motion on a scroll page: stepped states. The gate sweeps the page down to its end and back (sweepInput), once
 * without reduced motion and once with it. Under reduced motion input still answers, but each value moves between a
 * few still states (STILL_STATES_MAX or fewer over the sweep), each reached in one frame, or by a fade of
 * REDUCED_FADE_MS at most for an opacity value. A continuous scroll-linked zoom or parallax fails. A value that, each
 * time it moves, lands on the scroll position (within one frame) is the scroll itself and is not judged.
 */
async function steppedStates(page: GatePage, ctx: RuleContext): Promise<ReducedRead> {
  const maxY = await page.page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - innerHeight));
  if (maxY < SWEEP_STEP_PX) return { lines: [`reducedMotion: the page scrolls ${round(maxY)} px; the reduced-motion sweep needs ${SWEEP_STEP_PX} px or more`], frames: null, heard: [] };
  const sweep = sweepInput(ctx.input ? inputSpan(ctx.input).start : INPUT_START_MS, maxY);
  const { start, end } = inputSpan(sweep);
  const read = (p: GatePage) => p.frames(0, end + SETTLE_MS);
  const [normal, { frames: rf, faults, unread, heard }] = await readBoth(page, sweep, read);
  if (rf.length === 0) return { lines: faults, frames: rf, heard };
  const { units } = await page.state();
  const loops = (await loopsOf(page, ctx));
  const names = valueNames([...normal, ...rf]).filter((n) => !unread.has(n));
  const ranges = new Map(names.map((n) => [n, Math.max(rangeOf(series(normal, n)), rangeOf(series(rf, n)))]));
  const scrollAt = (ms: number) => [...sweep.samples].reverse().find((q) => q[0] <= ms + 1e-6)?.[1] ?? 0;
  const changes = inputChanges(sweep);
  const inSweep = (f: Frame) => f.ms >= start - 1e-6 && f.ms <= end + SETTLE_MS + 1e-6;
  const out = [...faults];
  for (const n of names) {
    const v = series(rf, n);
    const eps = stillEps(ranges.get(n)!);
    const moves = v.map((x, i) => i > 0 && Math.abs(x - v[i - 1]!) > eps);
    const near = (x: number, ms: number) => [scrollAt(ms), scrollAt(ms - FRAME_MS)].some((y) => Math.abs(x - y) <= TOLERANCE_FLOORS.px!);
    if (moves.some(Boolean) && moves.every((m, i) => !m || near(v[i]!, rf[i]!.ms))) continue;
    const fade = units[n] === "opacity";
    // Each move lands within one frame of a scroll change, or within a short fade of one.
    const late = lateStep(rf, v, eps, changes, 1, (_, b) => fade && changes.some((c) => c <= b + 1e-6 && b - c <= REDUCED_FADE_MS + 1e-6));
    if (late !== null) {
      out.push(fade ? `reducedMotion: ${n} still fades at ${round(late)} ms, more than ${REDUCED_FADE_MS} ms after the scroll last changed; under reduced motion a fade is short` : movesLate(n, late));
    }
    // A few still states, not a continuous scroll-linked change.
    const tol = Math.max(1e-3, 0.02 * ranges.get(n)!);
    const stills = v.filter((x, i) => i > 0 && inSweep(rf[i]!) && !moves[i] && Number.isFinite(x)).sort((x, y) => x - y);
    let states = 0;
    let from = Number.NEGATIVE_INFINITY;
    for (const x of stills) if (x > from + tol) [states, from] = [states + 1, x];
    if (states > STILL_STATES_MAX) {
      out.push(`reducedMotion: ${n} takes ${states} still values as the page scrolls ${round(maxY)} px under reduced motion; a scroll page moves between a few still states (${STILL_STATES_MAX} or fewer), with no continuous scroll-linked change`);
    }
    // Input still answers.
    const answers = (frames: Frame[]) => rangeOf(frames.filter(inSweep).map((f) => f.values[n] ?? Number.NaN)) > eps;
    if (!loops.has(n) && answers(normal) && !answers(rf)) out.push(`reducedMotion: ${n} answers the input without reduced motion, but not with it; input still answers under reduced motion`);
  }
  out.push(...blankStill(normal, rf, withoutLoops(ranges, await restingLoops(page, ctx, normal, units, ranges)), turns(units)));
  return { lines: out, frames: null, heard };
}

/** Under reduced motion a choreo or sim page shows a state held at least this long, away from its start, in a sequence that comes back. */
const HOLD_SHOWN_MS = 500;
/** The reduced-motion check on a choreo or sim page plays the last cause once more this long after its sequence ends. */
const REDUCED_REPEAT_MS = 500;

/** A value's value at the last frame at or before `ms`. */
const valueAt = (frames: Frame[], ms: number, n: string) => [...frames].reverse().find((f) => f.ms <= ms + 1e-6)?.values[n] ?? Number.NaN;

/** Where a value holds still without reduced motion, from `from` to `to` ms, in the caused window that ends at `end` at `endLevel`. */
type Held = { name: string; level: number; from: number; to: number; cause: number; end: number; endLevel: number };

/**
 * Where each value in `names` holds still, without reduced motion, for HOLD_SHOWN_MS or longer, away from where it
 * started, in a caused window that ends where it began (a toast that slides in, holds and slides out). A window in which
 * the value goes back to its first frame from a start elsewhere is a replay: reduced motion may skip it.
 */
function heldStates(normal: Frame[], windows: [number, number][], names: string[], ranges: Map<string, number>, tol: (n: string) => number): Held[] {
  const held: Held[] = [];
  for (const n of names) {
    const eps = stillEps(ranges.get(n)!);
    for (const [s, e] of windows) {
      const start = valueAt(normal, s - FRAME_MS / 2, n);
      const endLevel = valueAt(normal, e, n);
      if (!(Math.abs(endLevel - start) <= tol(n))) continue;
      const first = normal[0]?.values[n] ?? Number.NaN;
      const run = normal.filter((f) => f.ms >= s - 1e-6 && f.ms <= e + 1e-6);
      if (!(Math.abs(start - first) <= tol(n)) && run.some((f) => Math.abs((f.values[n] ?? Number.NaN) - first) <= tol(n))) continue;
      let from = 0;
      for (let i = 1; i <= run.length; i++) {
        if (i < run.length && Math.abs((run[i]!.values[n] ?? 0) - (run[i - 1]!.values[n] ?? 0)) <= eps) continue;
        const level = run[from]!.values[n] ?? Number.NaN;
        if (run[i - 1]!.ms - run[from]!.ms >= HOLD_SHOWN_MS - 1e-6 && Math.abs(level - start) > tol(n)) held.push({ name: n, level, from: run[from]!.ms, to: run[i - 1]!.ms, cause: s, end: e, endLevel });
        from = i;
      }
    }
  }
  return held;
}

/**
 * Reduced motion on a choreo or sim page. The gate plays the page's input with its last cause played once more,
 * REDUCED_REPEAT_MS after its sequence ends (the toggle run), with and without reduced motion. Under reduced motion,
 * each value changes only in the frame the input changes or the one after it, or where it leaves a held state (below).
 * Each value but the loops:
 * - ends every caused window where it ends without reduced motion (within its unit floor or 2% of its range): input
 *   still answers, and reduced motion shows the end state. A value already at that end (an entrance shown finished,
 *   a sequence that replays, a shake that comes back) need not move; the repeat shows whether a second cause answers;
 * - in a window that ends where it began and is no replay, shows each state held HOLD_SHOWN_MS or longer away from
 *   that start, for as long as it holds. It may enter the state in one frame from the cause until the hold starts,
 *   and leave it in one frame, onto the sequence's end, from when the hold ends until the sequence ends.
 * The blank-start check reads the run up to the repeat.
 */
async function causedReduced(page: GatePage, ctx: RuleContext): Promise<ReducedRead> {
  const loops = (await loopsOf(page, ctx));
  const { units } = await page.state();
  const causes = causesIn(ctx);
  const last = causes[causes.length - 1]!;
  const at = (lastMoveMs(await page.everyFrame(0, spanOf(ctx)), loops) ?? last.stopMs) + REDUCED_REPEAT_MS;
  const input = repeatCause(ctx.input, last, at);
  const to = at + spanOf(ctx) - last.startMs;
  // Under reduced motion a stepped value is read raw: its pose line would spread a change of one frame over a drawing.
  const [normal, { frames: rf, faults, unread, heard }] = await readBoth(page, input, (p) => p.frames(0, to), (p) => p.rawFrames(0, to));
  if (rf.length === 0) return { lines: faults, frames: rf, heard };
  const all = valueNames([...normal, ...rf]).filter((n) => !unread.has(n));
  const names = all.filter((n) => !loops.has(n));
  const ranges = new Map(all.map((n) => [n, Math.max(rangeOf(series(normal, n)), rangeOf(series(rf, n)))]));
  const tol = (n: string) => Math.max(unitFloor(units[n], ranges.get(n)!), 0.02 * ranges.get(n)!);
  const windows = causedWindows(normal, causesOf(input), loops);
  const held = heldStates(normal, windows, names, ranges, tol);
  const changes = inputChanges(input);
  const out = [...faults];
  for (const n of all) {
    const v = series(rf, n);
    const eps = stillEps(ranges.get(n)!);
    // The reduced path may enter a held state in one frame, from its cause until it holds, and leave it in one frame,
    // onto the sequence's end, from when it stops holding until the sequence ends.
    const own = held.filter((h) => h.name === n);
    const late = lateStep(rf, v, eps, changes, 2, (a, _, x) => {
      const lands = (level: number) => Math.abs(x - level) <= tol(n);
      return own.some(
        (h) =>
          (lands(h.level) && a >= h.cause - FRAME_MS - 1e-6 && a <= h.from + 1e-6) ||
          (lands(h.endLevel) && a >= h.to - 2 * FRAME_MS - 1e-6 && a <= h.end + 1e-6),
      );
    });
    if (late !== null) out.push(movesLate(n, late));
  }
  for (const n of names) {
    for (const [s, e] of windows) {
      const [nv, rv] = [valueAt(normal, e, n), valueAt(rf, e, n)];
      // A value that neither page has yet, a toast's before it comes, is the same in both.
      if (Math.abs(nv - rv) <= tol(n) || (Number.isNaN(nv) && Number.isNaN(rv))) continue;
      const again = s >= at - 1e-6 ? `the cause played again at ${round(s)} ms` : `the cause at ${round(s)} ms`;
      out.push(`reducedMotion: ${n} rests at ${round(rv)} after ${again} under reduced motion, and at ${round(nv)} without it; reduced motion shows the sequence's end state`);
      break;
    }
    // The hold's last frame is where the page starts to leave it, so it need not show there.
    const missed = held.find((h) => h.name === n && rf.some((f) => f.ms >= h.from - 1e-6 && f.ms <= h.to - FRAME_MS + 1e-6 && !(Math.abs((f.values[n] ?? Number.NaN) - h.level) <= tol(n))));
    if (missed) out.push(`reducedMotion: ${n} holds at ${round(missed.level)} from ${round(missed.from)} to ${round(missed.to)} ms after the cause at ${round(missed.cause)} ms and comes back, but not under reduced motion; reduced motion shows a held state too`);
  }
  const before = (fs: Frame[]) => fs.filter((f) => f.ms < at - 1e-6);
  out.push(...blankStill(before(normal), before(rf), withoutLoops(ranges, await restingLoops(page, ctx, before(normal), units, ranges)), turns(units)));
  // The live page plays no repeat, so its frames say what that page should do only up to there.
  return { lines: out, frames: rf.filter((f) => f.ms < at - 1e-6), heard };
}

/**
 * Reduced motion, as the `?seek` frames show it: input still answers, the target is reached in 1 frame, and the still frame is not
 * the blank start state. A choreo or sim page has its own check (causedReduced). The blank start state is a start the page leaves and never comes back to
 * without reduced motion (an entrance). A scroll page instead moves between stepped states (steppedStates).
 */
export async function reducedFrames(page: GatePage, ctx: RuleContext): Promise<ReducedRead> {
  if (ctx.kind === "scroll") return steppedStates(page, ctx);
  if (isCaused(ctx)) return causedReduced(page, ctx);
  const normal = await page.frames(0, spanOf(ctx));
  // An idle page has no input, so under reduced motion nothing moves after its first frame: read it as long as
  // its loops are looked for, so a motion that starts late is seen.
  const { frames: rf, faults, unread, heard } = await readReduced(page, {}, normal, (p) => p.frames(0, ctx.kind === "idle" ? Math.max(spanOf(ctx), PERIODIC_SCAN_MS) : spanOf(ctx)));
  if (rf.length === 0) return { lines: faults, frames: rf, heard };
  const out = [...faults];
  const { units } = await page.state();
  const loops = (await loopsOf(page, ctx));
  const names = valueNames([...normal, ...rf]).filter((n) => !unread.has(n));
  const ranges = new Map(names.map((n) => [n, Math.max(rangeOf(series(normal, n)), rangeOf(series(rf, n)))]));
  const changes = inputChanges(ctx.input);
  for (const n of names) {
    const late = lateStep(rf, series(rf, n), stillEps(ranges.get(n)!), changes, 2);
    if (late !== null) out.push(movesLate(n, late));
  }
  if (ctx.input) {
    const { start, end } = inputSpan(ctx.input);
    const moves = (frames: Frame[], n: string) => {
      const inSpan = frames.filter((f) => f.ms >= start - 1e-6 && f.ms <= end + FRAME_MS + 1e-6).map((f) => f.values[n] ?? Number.NaN);
      return rangeOf(inSpan) > stillEps(ranges.get(n)!);
    };
    const inSpan = (f: Frame) => f.ms >= start - 1e-6 && f.ms <= end + FRAME_MS + 1e-6;
    let bare: Promise<Frame[]> | undefined;
    for (const n of names) {
      if (!moves(normal, n) || moves(rf, n)) continue;
      if (loops.has(n)) {
        bare ??= quietRead(page, normal[normal.length - 1]!.ms);
        if (!movedByInput(normal, await bare, n, inSpan, stillEps(ranges.get(n)!), rangeOf(await swingOf(page, normal, n, (await motionFor(page, ctx)).get(n)!.loop!)))) continue;
      }
      out.push(`reducedMotion: ${n} answers the input without reduced motion, but not with it; input still answers under reduced motion`);
    }
  }
  // A loop has no start or end state to show: the blank-start check leaves it out, a ticking hand and a marquee with it.
  out.push(...blankStill(normal, rf, withoutLoops(ranges, await restingLoops(page, ctx, normal, units, ranges)), turns(units)));
  return { lines: out, frames: rf, heard };
}

/** The live page under reduced motion is read this long after its input, in ms: past a short fade. */
const REDUCED_LIVE_MS = 500;
/** A value that answers the end of the input in one frame has done so this many frames after it. */
const REDUCED_ANSWER_FRAMES = 3;
/** The `?seek` frames are read this much further, in ms: the live page is looked at a while after its wait. */
const REDUCED_AFTER_MS = 1000;
/** What the `?seek` frames show for less than this many ms, an answer or a value, may fall between two reads of a live page. */
const ANSWER_SEEN_MS = 150;

/** The values of the live page without reduced motion: at its rest, or on an idle page just after its load. */
async function liveValues(page: GatePage, ctx: RuleContext, facts: RestFacts): Promise<Record<string, number>> {
  if (ctx.kind !== "idle") return (await restRun(page, ctx, facts)).values;
  const live = await openPage(page.file, { ...page.options, seek: false });
  try {
    await sleep(ANSWER_SEEN_MS);
    return (await live.state()).values;
  } finally {
    await live.close();
  }
}

/**
 * The live page under reduced motion, played once with the page's input. `?seek` starts no live loop and no listener need
 * work there, so its frames do not show a page that throws in its live start, or one that never listens. The `?seek` frames
 * under reduced motion say what it should do. It fails for an error in that page's console, for a value that is no finite
 * number live or that live never reports, for a value that answers the input under `?seek` and never moves live, for one that
 * still moves live at the end where `?seek` holds it, and for a screen that still moves then (unseen.ts `stillMoving`). An idle
 * page is read by the run that loopStopsAtRest judges, which plays it under reduced motion.
 */
async function reducedLive(page: GatePage, ctx: RuleContext, read: ReducedRead): Promise<LiveRun> {
  const facts = await restFacts(page, ctx);
  const { input } = ctx;
  /** The lines of `heard` that no run without reduced motion logs too: those are consoleClean's. */
  const ownNoise = async (heard: string[], known: string[]) => {
    const noisy = noisyLines(heard).filter((m) => !page.console().includes(m) && !known.includes(m));
    const live = noisy.length > 0 ? await liveConsole(page, ctx, facts) : [];
    return noisy.filter((m) => !live.includes(m)).map((m) => `reducedMotion: ${m} (the live run under reduced motion)`);
  };
  const { units, seekOnly } = facts;
  /** The lines for each value of `seek`, the `?seek` frames under reduced motion, that the live reads (`runs`, each in its own order) lack or hold no finite number for. One that the live page without reduced motion ends with no number for too is for the other live checks. */
  const unread = async (runs: Record<string, number>[][], seek: Frame[]) => {
    const live = runs.map((reads) => reads.map((values, i): Frame => ({ ms: i, values })));
    const bad = valueNames(seek).flatMap((n) => {
      if (seekOnly.has(n) || badFrame(seek, n) !== null || seek.filter((f) => valueIn(f.values, n) !== undefined).length * FRAME_MS < ANSWER_SEEN_MS) return [];
      const is = live.map((frames) => badFrame(frames, n));
      const wrong = is.find((x) => x !== null && x !== "never") as { is: string } | undefined;
      return wrong ? [{ n, is: wrong.is }] : is.every((x) => x === "never") ? [{ n, is: "never reported" }] : [];
    });
    if (bad.length === 0) return [];
    const normal = await liveValues(page, ctx, facts);
    return bad.filter(({ n }) => Number.isFinite(valueIn(normal, n))).map(({ n, is }) => `reducedMotion: ${n} is ${is} on the live page under reduced motion, where ?seek holds a number for it`);
  };
  if (ctx.kind === "idle") {
    return async () => {
      const { console: heard, values } = await restRun(page, ctx, facts);
      return [...(await ownNoise(heard, [])), ...(await unread([[values]], read.frames ?? []))];
    };
  }
  const stop = input ? inputSpan(input).end : 0;
  const end = stop + REDUCED_LIVE_MS;
  // The page is read once more, on past the live run's end, when its frames do not say what it should do then: a scroll page's come from
  // another input, and those of a page whose pointer moves on long after its motion ended stop at the repeated cause.
  const reaches = (fs: Frame[] | null): fs is Frame[] => fs !== null && fs.length > 0 && fs[fs.length - 1]!.ms >= end - 2 * FRAME_MS;
  const frames = reaches(read.frames) ? read.frames : (await readReduced(page, input ? { input: input.samples } : {}, [], (p) => p.rawFrames(0, end + REDUCED_AFTER_MS))).frames;
  const seek = frames.filter((f) => f.ms <= end + 1e-6);
  const floors = restFloors(facts.seek, units, new Set());
  /** Whether `?seek` holds `n` still as soon as the input ends. One that still fades then may take longer on a page that draws slowly. */
  const held = (n: string) => {
    const v = series(frames.filter((f) => f.ms >= stop + REDUCED_ANSWER_FRAMES * FRAME_MS - 1e-6), n);
    return !seekOnly.has(n) && v.length > 0 && v.every(Number.isFinite) && rangeOf(v) <= floors[n]!;
  };
  const away = (n: string, from: number) => (x: number | undefined) => x !== undefined && Math.abs(x - from) > unitFloor(units[n], rangeOf(series(seek, n)));
  const answers = !input ? [] : valueNames(seek).filter((n) => {
    if (seekOnly.has(n)) return false;
    const v = series(seek, n);
    return Number.isFinite(v[0]!) && v.filter(away(n, v[0]!)).length * FRAME_MS >= ANSWER_SEEN_MS;
  });
  // An error that one run in two shows is an error: a second run does not talk it away.
  const heard = new Set<string>();
  return async () => {
    const live = await openPage(page.file, { ...page.options, seek: false, reducedMotion: true });
    try {
      const reads = [(await live.state()).values];
      let played = false;
      const watch = (async () => {
        while (!played) {
          reads.push((await live.state()).values);
          await sleep(LIVE_READ_MS);
        }
      })();
      // A page that throws as it is read is heard where this is awaited, not while the input still plays.
      watch.catch(() => undefined);
      try {
        if (input) await driveInput(live, input);
        await sleep(REDUCED_LIVE_MS);
      } finally {
        played = true;
        await watch;
      }
      const after = `${REDUCED_LIVE_MS} ms after ${input ? "the input ends" : "it loads"}`;
      const now = await stillMoving(live);
      // The page's own frames show what comes and goes between two reads. A page that starts no loop here has none.
      const own = (await live.liveLog(0)).frames.map((f) => f.values);
      const out = await unread([reads, own], seek);
      for (const n of answers) {
        // One that the first read lacks may come up with its answer, so it starts from where `?seek` starts it.
        const first = valueIn(reads[0]!, n) ?? series(seek, n)[0]!;
        // One that holds no number at all is told of above.
        if (Number.isFinite(first) && reads.some((v) => Number.isFinite(valueIn(v, n))) && !reads.some((v) => away(n, first)(v[n]))) out.push(`reducedMotion: ${n} answers the input under ?seek, but never on the live page under reduced motion; input still answers under reduced motion`);
      }
      for (const [n, by] of now.values) if (by > (floors[n] ?? Infinity) && held(n)) out.push(`reducedMotion: ${n} still moves ${after} on the live page under reduced motion, where ?seek holds it still`);
      if (now.screen) out.push(`reducedMotion: ${STILL_ON_SCREEN} ${after} under reduced motion, ${MOVES_UNREPORTED}`);
      for (const line of await ownNoise(live.console(), read.heard)) heard.add(line);
      return [...heard, ...out];
    } catch (e) {
      return [...heard, `reducedMotion: the live page throws under reduced motion: ${thrownInPage(e)}`];
    } finally {
      await live.close();
    }
  };
}

/** Reduced motion: what its `?seek` frames show (reducedFrames), then the live page (reducedLive). */
export const reducedMotion = liveRule("reducedMotion", async (page, ctx) => {
  const read = await reducedFrames(page, ctx);
  return Object.assign(await reducedLive(page, ctx, read), { found: read.lines });
});

/** How many frames a typical drawing of `v` is shown: the lower median, with the first and last left out since the read cuts them. Null when there is none between. */
export function heldFrames(v: number[]): number | null {
  const holds = poses(v, stillTol(v)).slice(1, -1).map((p) => p.frames);
  return holds.length === 0 ? null : holds.sort((a, b) => a - b)[Math.floor((holds.length - 1) / 2)]!;
}

/**
 * Stepped values (a bar's trace.json `stepped`, or the page's own `__state().stepped`): each must be a value the page
 * reports, it must change over the frames the rules read, and it must move an object. One that only the page names must
 * hold its drawings too: a value that changes every frame is smooth motion, whatever the page calls it.
 */
export const stepped: KindRule = {
  name: "stepped",
  async check(page, ctx) {
    const names = ctx.stepped ?? [];
    if (names.length === 0) return [];
    const frames = await page.rawFrames(0, spanOf(ctx));
    const reported = new Set(valueNames(frames));
    const owner = objectOf((await page.state()).objects);
    return names.flatMap((name) => {
      if (!reported.has(name)) return [`stepped: ${name} is not a value the page reports`];
      const out = rangeOf(series(frames, name)) > 0 ? [] : [`stepped: ${name} never changes`];
      if (!owner.has(name)) out.push(`stepped: ${name} moves no object; a stepped value names its object in __state().objects`);
      // A bar's recording shows its drawings. A page's own word is checked: a value that changes every frame holds none.
      const held = heldFrames(series(frames, name));
      if (ctx.declared?.includes(name) && held !== null && held < 2) out.push(`stepped: ${name} changes in every frame, so it holds no drawings; name only a value that holds each one for 2 frames or more`);
      return out;
    });
  },
};

/**
 * The first peak in frames `from` to `end` of `v` (a local extreme of its distance from `start`) that is further out
 * than an earlier peak by more than `floor`, with that earlier peak's distance; null when the swings never grow. A
 * peak is the last frame of a run at its height, so a hold at the top counts once. A peak within `floor` of `start` is
 * noise, not a swing, and does not count.
 */
function swingGrows(frames: Frame[], v: number[], from: number, end: number, start: number, floor: number): { ms: number; d: number; d0: number } | null {
  let lowest = Number.POSITIVE_INFINITY;
  for (let i = from + 1; i < end; i++) {
    const d = Math.abs(v[i]! - start);
    if (d <= floor || !(d >= Math.abs(v[i - 1]! - start) && d > Math.abs(v[i + 1]! - start))) continue;
    if (d - lowest > floor) return { ms: frames[i]!.ms, d, d0: lowest };
    lowest = Math.min(lowest, d);
  }
  return null;
}

/**
 * Tweens (a bar's trace.json `tweens`): a control that acts out its meaning with a keyframe tween beside the bodies, a
 * tile that bobs or shakes as it is tapped. The sim gate's `energyFalls` leaves a named value out: a CSS ease segment
 * ends at zero speed and the next starts at 0.4 of its mean speed, which reads as a bounce that rises, and a kick at a
 * body's apex looks the same, so motion alone cannot tell them apart. So the name is guarded: each must be a value the
 * page reports, it must change, and after every cause it must end where it was just before that cause (within its
 * unit's floor) and hold still there. A thrown body lands elsewhere, so it cannot be named. A window a later cause cuts
 * off while the value still moves is not read at its end, and the next window's start is the home the value left.
 * A returning body would pass all that, a ball that hops 10, 20, then 40 px and lands at 0 each time, so inside each
 * window the peaks (the value's local extremes, as distance from home) must not grow: a bob has equal peaks, a shake
 * falling ones, and a later peak further out than an earlier one by more than the floor is a bounce that rises. A
 * peak within the floor of home is noise and does not count. A small dip before a larger swing (an anticipation) reads
 * as a swing that grows, so it is left out of the class. Only a
 * sim page may name tweens.
 */
export const tweens: KindRule = {
  name: "tweens",
  async check(page, ctx) {
    const names = ctx.tweens ?? [];
    if (names.length === 0) return [];
    if (ctx.kind !== "sim") return ["tweens: only a sim page may name tweens"];
    const frames = await page.frames(0, spanOf(ctx));
    const reported = new Set(valueNames(frames));
    const { units } = await page.state();
    const causes = causesIn(ctx);
    const hint = "a tween comes back to where it started and holds there";
    return names.flatMap((name) => {
      if (!reported.has(name)) return [`tweens: ${name} is not a value the page reports`];
      const v = series(frames, name);
      const range = rangeOf(v);
      if (!(range > 0)) return [`tweens: ${name} never changes`];
      const [eps, floor] = [stillEps(range), unitFloor(units[name], range)];
      let home: number | null = null;
      for (let k = 0; k < causes.length; k++) {
        const to = frames.findIndex((f) => f.ms > (causes[k + 1]?.startMs ?? Number.POSITIVE_INFINITY) + 1e-6);
        const end = to < 0 ? frames.length - 1 : to - 1;
        const from = frames.reduce((at, f, i) => (f.ms <= causes[k]!.startMs + 1e-6 ? i : at), 0);
        const last = k + 1 === causes.length;
        const still = end - REST_FRAMES >= from && v.slice(end - REST_FRAMES, end + 1).every((x, i, w) => i === 0 || Math.abs(x - w[i - 1]!) <= eps);
        const at = `after the cause at ${round(causes[k]!.startMs)} ms`;
        const start = home ?? v[from]!;
        const swing = swingGrows(frames, v, from, end, start, floor);
        if (swing) return [`tweens: ${name} swings further from home at ${round(swing.ms)} ms (${round(swing.d)} after ${round(swing.d0)}); a tween's swings never grow`];
        if (!still) {
          if (last) return [`tweens: ${name} still moves at the end of the frames ${at}; ${hint}`];
          home ??= v[from]!;
          continue;
        }
        if (Math.abs(v[end]! - start) > floor) return [`tweens: ${name} ends at ${round(v[end]!)} ${at}, not at ${round(start)} where it was just before it; ${hint}`];
        home = null;
      }
      return [];
    });
  },
};

/**
 * Objects: the record a page reports in `__state().objects` is whole in every frame the rules read, each `px` value
 * moves its box, and each box spike has a cause (objects.ts `checkObjects`). A page that reports none passes.
 */
export const objects: KindRule = {
  name: "objects",
  async check(page, ctx) {
    const frames = await page.rawFrames(0, spanOf(ctx));
    const s = await page.state();
    const { width, height } = await page.viewport();
    return checkObjects(frames, s.objects, valueNames(frames), s.units, width, height, ctx.kind === "scroll", ctx.cuts);
  },
};

/**
 * Measured (a bar's trace.json `measured`): a value the page reads off its drawing, such as the box around a group of cards or
 * the centre of a cloud of grains. It turns and jumps when a part comes, goes or takes over an edge, with no body moving, so
 * no motion rule reads it. The original's own numbers judge it instead: each name must be recorded in a channel of
 * trace.json, which Gate A compares frame by frame. The page must keep at least one value that is not measured, and
 * a note names the ones that are, so a reader knows what the rules did not see.
 */
export const measured: KindRule = {
  name: "measured",
  async check(page, ctx) {
    const names = ctx.measured ?? [];
    if (names.length === 0) return [];
    const frames = await page.everyFrame(0, spanOf(ctx));
    const reported = valueNames(frames);
    ctx.notes?.push(`note: measured: ${names.join(", ")} ${names.length === 1 ? "is" : "are"} read off the drawing, so only the recording in trace.json judges ${names.length === 1 ? "it" : "them"}`);
    return [
      ...names.filter((n) => !reported.includes(n)).map((n) => `measured: ${n} is not a value the page reports`),
      ...names.filter((n) => reported.includes(n) && !(ctx.recorded ?? []).includes(n)).map((n) => `measured: ${n} is in no channel of trace.json, so nothing judges it`),
      ...(reported.length > 0 && !reported.some((n) => !names.includes(n) && rangeOf(series(frames, n)) > 0) ? ["measured: no value moves but the measured ones; the rules need a value that moves something"] : []),
    ];
  },
};

/**
 * Drawn: the boxes in a page's object record hold what changes on screen, judged on screenshot pairs (drawn.ts), and the
 * screen moves only when a value the page reports does (unseen.ts). On a page that reports no objects, a note says what
 * nothing checks. Its notes go to the run's notes.
 */
export const drawn: KindRule = {
  name: "drawn",
  async check(page, ctx) {
    const read = await drawnRead(page, { ...ctx, spanMs: spanOf(ctx) });
    ctx.notes?.push(...read.notes);
    const objects = Object.entries((await page.state()).objects);
    const unmoved = objects.filter(([, o]) => Array.isArray(o?.moves) && o.moves.length === 0).map(([n]) => n);
    if (objects.length === 0) ctx.notes?.push("note: drawn: the page reports no objects, so a part that moves only while a reported value does is not checked");
    if (unmoved.length > 0) ctx.notes?.push(`note: drawn: no value moves ${unmoved.length > 3 ? `${unmoved.length} objects (${unmoved.slice(0, 3).join(", ")}, ...)` : unmoved.join(", ")}, so no motion rule judges ${unmoved.length === 1 ? "it" : "them"}`);
    return [...read.lines, ...(await unseen(page, { ...ctx, spanMs: spanOf(ctx) }))];
  },
};

/** The units a page may give a value. */
const UNITS = [...Object.keys(TOLERANCE_FLOORS), "index"];

/**
 * Values: each value the page reports is a finite number in every frame, from the first frame that holds it on. A
 * value that turns NaN or Infinity, or goes missing, for a frame hides what it does there from every other rule, while
 * the renderer drops the bad frame and the value jumps.
 */
export const values: KindRule = {
  name: "values",
  async check(page, ctx) {
    // An idle page is read as long as its loops are looked for, as under reduced motion: a bad frame may come late.
    const frames = await page.everyFrame(0, ctx.kind === "idle" ? Math.max(spanOf(ctx), PERIODIC_SCAN_MS) : spanOf(ctx));
    const out: string[] = [];
    for (const name of valueNames(frames)) {
      const bad = badFrame(frames, name);
      if (bad && bad !== "never") out.push(`values: ${name} is ${bad.is} at ${round(bad.ms)} ms; a value the page reports is a finite number in every frame once it appears`);
    }
    // One that is never a number is in no frame, so no other rule would miss it.
    const { notNumbers, units } = await page.state();
    const numbers = new Set(valueNames(frames));
    for (const [name, unit] of Object.entries(units)) {
      if (!numbers.has(name) && !notNumbers.includes(name)) ctx.notes?.push(`note: values: units names ${name}, which the page never reports`);
      else if (!UNITS.includes(unit)) ctx.notes?.push(`note: values: units gives ${name} the unit ${unit}, which the gate does not know (it knows ${UNITS.join(", ")})`);
    }
    for (const name of notNumbers) if (!numbers.has(name)) out.push(`values: ${name} is not a number; a value the page reports is a finite number in every frame once it appears`);
    return out;
  },
};

/**
 * Sudden jumps: no value moves in one frame step what it should spread over the step (self-checks.ts suddenJumps). The
 * gate seeks each step that moves a share of the value's range, or far more than the steps beside it, at sub-steps, and
 * judges whether the change lands in one of them. A value that is not a finite number in a frame that holds it is for `values`,
 * and a stepped value is read on its drawings by `stepped`, so both are left out. A page that moves a value in whole
 * frames only cannot be read between frames: its steps are judged against the steps beside them.
 */
const suddenJumpsRule: KindRule = {
  name: "suddenJumps",
  async check(page, ctx) {
    const span = spanOf(ctx);
    const frames = await page.frames(0, span);
    const drawings = new Set(ctx.stepped ?? []);
    const names = valueNames(frames).filter((n) => !drawings.has(n) && frames.every((f) => !Object.hasOwn(f.values, n) || Number.isFinite(f.values[n])));
    return suddenJumps(page, names, ctx.cuts, span, ctx.input, [], ctx.kind === "scroll", ctx.notes, frames);
  },
};

export const ALL_RULES: KindRule[] = [envelope, overshoot, loopStopsAtRest, consoleClean, reducedMotion, stepped, tweens, objects, measured, drawn, values, suddenJumpsRule];

// ---- the gate -------------------------------------------------------------------------------

const metaContent = (html: string, name: string): string | null => {
  for (const m of html.matchAll(/<meta\s[^>]*>/gi)) {
    if (!new RegExp(`\\bname\\s*=\\s*["']${name}["']`, "i").test(m[0])) continue;
    const c = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(m[0]);
    return c ? c[1]!.trim() : "";
  }
  return null;
};

const readJson = (file: string): unknown => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined);

/** The page's kind from its marker, and whether it is a copied bar; or the failure line. */
function pageKind(html: string, file: string): { kind: string; bar: boolean } | { failure: string } {
  const slug = metaContent(html, "motion-kit-bar");
  if (slug !== null) {
    const barFile = path.join(path.dirname(file), "bar.json");
    let bar: unknown;
    try {
      bar = readJson(barFile);
    } catch (e) {
      return { failure: `kind: ${barFile} is not valid JSON: ${(e as Error).message}` };
    }
    if (bar === undefined) return { failure: `kind: the page names bar ${slug || "(empty)"}, but there is no bar.json next to it` };
    const kinds = (bar as { kinds?: unknown }).kinds;
    if (!Array.isArray(kinds) || typeof kinds[0] !== "string") return { failure: "kind: bar.json lists no kinds; its main kind comes first" };
    return { kind: kinds[0], bar: true };
  }
  const kind = metaContent(html, "motion-kit-kind");
  if (kind !== null) return { kind, bar: false };
  return { failure: 'kind: the page has no marker; add <meta name="motion-kit-kind" content="<kind>"> (or motion-kit-bar on a copied bar)' };
}

/** The local scripts the page loads with `<script src>`, for the audit. */
function localScripts(html: string, dir: string): PageScript[] {
  const out: PageScript[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const src = m[1]!;
    if (/^[a-z][\w+.-]*:|^\/\//i.test(src)) continue;
    const file = path.resolve(dir, src.split(/[?#]/)[0]!);
    if (existsSync(file)) out.push({ src, text: readFileSync(file, "utf8") });
  }
  return out;
}

type Trace = { input?: { kind?: unknown; samples?: unknown }; cuts?: unknown; samples?: unknown; stepped?: unknown; tweens?: unknown; measured?: unknown; channels?: unknown };

const namesIn = (list: unknown): string[] => (Array.isArray(list) ? list.filter((n): n is string => typeof n === "string") : []);

/** The times where a trace marks a cut, or none. */
const cutsOf = (trace: Trace | undefined): number[] => (Array.isArray(trace?.cuts) ? trace.cuts.filter((c): c is number => typeof c === "number") : []);

/** The values a trace marks as stepped (held in drawings on purpose), or none. */
export const steppedOf = (trace: { stepped?: unknown } | undefined): string[] =>
  namesIn(trace?.stepped);

/** The values a trace marks as a control's keyframe tween (the sim gate's energyFalls leaves them out), or none. */
const tweensOf = (trace: { tweens?: unknown } | undefined): string[] =>
  namesIn(trace?.tweens);

type Declared = { names: string[]; problems: string[] };

/** The list a page's own `__state().stepped` declares, read as the page opens: the names, or what is wrong with it. A page with no hooks declares none. */
async function declaredSteps(page: GatePage): Promise<Declared> {
  try {
    const list = (await page.state()).stepped;
    if (list === undefined) return { names: [], problems: [] };
    if (!Array.isArray(list) || !list.every((n) => typeof n === "string" && n !== "")) return { names: [], problems: ["stepped: __state().stepped must be a list of value names"] };
    return { names: [...new Set(list as string[])], problems: [] };
  } catch {
    return { names: [], problems: [] };
  }
}

/** The values a trace marks as read off the drawing, or none. */
const measuredOf = (trace: { measured?: unknown } | undefined): string[] =>
  namesIn(trace?.measured);

/** The page values a trace's channels record. */
const recordedValues = (trace: Trace | undefined): string[] =>
  Array.isArray(trace?.channels) ? trace.channels.map((c: unknown) => (c as { read?: unknown } | null)?.read).filter((n): n is string => typeof n === "string") : [];

/** The times of a trace's rows, `[ms, ...values]`. */
const rowTimes = (trace: Trace | undefined): number[] =>
  Array.isArray(trace?.samples) ? trace.samples.map((r: unknown) => (Array.isArray(r) ? r[0] : undefined)).filter((t): t is number => typeof t === "number" && Number.isFinite(t)) : [];

/** A copied bar's trace.json, or undefined when the page is not a bar or has none that parses. */
function traceOf(dir: string, bar: boolean): Trace | undefined {
  if (!bar) return undefined;
  try {
    return readJson(path.join(dir, "trace.json")) as Trace | undefined;
  } catch {
    return undefined;
  }
}

/**
 * A bar's own recorded input (trace.json `input`), or null when the page plays the synthetic input: a live bar's
 * drag (2 samples or more), or a choreo or sim bar's pointer or scroll input (1 sample or more).
 */
function recordedInput(kind: KindName, trace: Trace | undefined): InputSamples | null {
  const input = trace?.input;
  if (!Array.isArray(input?.samples)) return null;
  if (kind === "live" && input.kind === "pointer" && input.samples.length >= 2) return input as InputSamples;
  if (CAUSED_KINDS.includes(kind) && (input.kind === "pointer" || input.kind === "scroll") && input.samples.length >= 1) return input as InputSamples;
  return null;
}

/** When the last cause in `input` stops, or 0 with none. */
const lastStop = (input: InputSamples | null) => Math.max(0, ...causesOf(input).map((c) => c.stopMs));

/**
 * Where the sequence `input` (null: the page's load) starts ends on `page` (open with that input): the last move of a value
 * that is no loop, looked for up to SEQUENCE_SCAN_MS past the last cause's stop, and whether a value still moves at the end of
 * that read (`cut`).
 */
async function sequenceEnd(page: GatePage, kind: KindName, input: InputSamples | null, cuts: number[]): Promise<{ endMs: number; cut: boolean }> {
  const read = motionRead(kind, input, cuts);
  const scan = motionScanMs(read);
  const end = lastMoveMs(await page.everyFrame(0, scan), loopsIn(await motionOf(page, read))) ?? 0;
  return { endMs: end, cut: end > scan - REST_FRAMES * FRAME_MS + 1e-6 };
}

/**
 * How far the rules read a page playing `input` (open on `page`; null: it starts on load): `floorMs`, or SETTLE_MS past the
 * end of the sequence that starts then, the later. A page's toast that holds 4 s, its beat, its second element all happen
 * before that end: the end is where the page stops (sequenceEnd), not a fixed time.
 */
async function playedSpan(page: GatePage, kind: KindName, input: InputSamples | null, floorMs: number, cuts: number[]): Promise<{ spanMs: number; cut: boolean }> {
  const { endMs, cut } = await sequenceEnd(page, kind, input, cuts);
  return { spanMs: Math.max(floorMs, endMs + SETTLE_MS), cut };
}

/** A choreo or sim page still moving SEQUENCE_SCAN_MS past the last cause's stop: the rules do not read its end. */
const sequenceCutLine = (input: InputSamples | null) =>
  `span: a value still moves ${SEQUENCE_SCAN_MS} ms after the last cause stops at ${round(lastStop(input))} ms; the rules read a sequence for ${SEQUENCE_SCAN_MS / 1000} s at most`;

/**
 * The input the gate plays, how far the rules' seek frames reach, whether a sequence runs past what they read, and the page
 * itself, open with that input: the rules read the page the plan was made on, so the frames and the motion reading are shared.
 */
type Plan = { input: InputSamples | null; spanMs: number; cut?: boolean; page: GatePage };
/** The plan, and every stepped value: the ones the trace marks, and the page's own list (`declared`). */
type PlannedPage = Plan & { stepped: string[]; declared: Declared };

/**
 * Plans the read of `file`, a page of `kind`. A page that cannot open fails the gate's start: the CLI exits 2. A page with no
 * clock hook opens but cannot be scanned: it gets the shortest plan, and the noHook check reports it.
 */
async function planOf(file: string, kind: KindName, trace: Trace | undefined): Promise<PlannedPage> {
  const measured = measuredOf(trace);
  const cuts = cutsOf(trace);
  const caused = CAUSED_KINDS.includes(kind);
  const recorded = recordedInput(kind, trace);
  const marked = [...new Set(steppedOf(trace))];
  let stepped = marked;
  // On a live or scroll page the input drives the motion: inside the input window, stepped values read as drawings.
  const open = (input: InputSamples | null) => openPage(file, { ...(input ? { input: input.samples } : {}), stepped, measured, steppedInputRaw: kind === "live" || kind === "scroll" });
  // The first page opened also says which values the page itself holds in drawings. It is opened again only when that adds one.
  let first = await open(recorded);
  const declared = await declaredSteps(first);
  stepped = [...new Set([...marked, ...declared.names])];
  if (stepped.length > marked.length) {
    await first.close();
    first = await open(recorded);
  }
  const plan = async (input: InputSamples | null, floorMs: number, page: GatePage): Promise<Plan> => ({ input, page, ...(await playedSpan(page, kind, input, floorMs, cuts)) });
  /** The plan on the page first opened, or its shortest one when that page has no clock hook to scan. */
  const planFirst = (input: InputSamples | null, floorMs: number) => plan(input, floorMs, first).catch((): Plan => ({ input, spanMs: floorMs, page: first }));
  const rows = rowTimes(trace);
  const planned = async (): Promise<Plan> => {
    if (recorded) return planFirst(recorded, Math.max(recordedSpan(recorded, rows), caused ? lastStop(recorded) + CAUSE_SETTLE_MS : 0));
    // A bar whose original had no input starts on load, as its trace does: no tap.
    if (caused && trace?.input?.kind === "none") return planFirst(null, Math.max(SPAN_MS, CAUSE_SETTLE_MS, ...rows.map((t) => t + SETTLE_MS)));
    if (syntheticInput(kind) === null) return { input: null, page: first, spanMs: await idleSpan(first, trace, cuts).catch(() => SPAN_MS) };

    // The synthetic input waits for the page's load motion to end (inputStartAfter), read on the page with no input.
    const load = await first.everyFrame(0, LOAD_SCAN_MS).catch(() => null);
    const start = load ? inputStartAfter(load) : INPUT_START_MS;
    const input = syntheticInput(kind, start)!;
    const floorMs = SPAN_MS + (start - INPUT_START_MS);
    const page = await open(input);
    try {
      if (caused && !(await answers(first, page, input))) {
        // No value answers the tap: the page with no input, already read, is the one the rules judge.
        await page.close();
        return planFirst(null, Math.max(SPAN_MS, start + CAUSE_SETTLE_MS));
      }
      return await plan(input, Math.max(floorMs, caused ? lastStop(input) + CAUSE_SETTLE_MS : 0), page);
    } catch {
      return { input, spanMs: floorMs, page };
    }
  };
  let chosen: GatePage | undefined;
  try {
    const got = await planned();
    chosen = got.page;
    return { ...got, stepped, declared };
  } finally {
    if (chosen !== first) await first.close();
  }
}

/**
 * Whether a value on `tapped` (open with the tap `input`) answers it: over the scan sequenceEnd reads too, however late it
 * comes, some frame differs from `quiet`, the page with no input. When none does, the page starts by itself, and the gate
 * judges its load motion.
 */
async function answers(quiet: GatePage, tapped: GatePage, input: InputSamples): Promise<boolean> {
  const scan = loopScanEnd(causesOf(input));
  const [a, b] = [await quiet.everyFrame(0, scan), await tapped.everyFrame(0, scan)];
  return valueNames([...a, ...b]).some((n) => {
    const eps = stillEps(Math.max(rangeOf(series(a, n)), rangeOf(series(b, n))));
    return a.some((f, i) => Math.abs((f.values[n] ?? Number.NaN) - (b[i]?.values[n] ?? Number.NaN)) > eps);
  });
}

/**
 * How far the rules read an idle page: SPAN_MS, through the lead-in and IDLE_PERIODS_READ periods of its longest loop
 * (motion.ts), or SETTLE_MS past the last move of a value that is no loop, the latest, and at most PERIODIC_SCAN_MS, the
 * frames the loops are found in, or a copied bar's last trace row. So a pop, a spring or a settle late in a long loop, or a
 * one-time move after 3 s, is read, and a loop that comes back to its start comes back inside the read.
 */
async function idleSpan(page: GatePage, trace: Trace | undefined, cuts: number[]): Promise<number> {
  const motion = await motionOf(page, motionRead("idle", null, cuts));
  let span = SPAN_MS;
  // A value at one steady speed has no period to stop at, so it is read to the end of the scan.
  for (const { loop } of motion.values()) if (loop) span = Math.max(span, loop.periodMs === null ? PERIODIC_SCAN_MS : loop.leadMs + IDLE_PERIODS_READ * loop.periodMs);
  const last = lastMoveMs(await page.everyFrame(0, PERIODIC_SCAN_MS), loopsIn(motion));
  if (last !== null) span = Math.max(span, last + SETTLE_MS);
  // A copied bar that lists cuts lists them only as far as its trace runs: the rules read it no further.
  const rows = cuts.length > 0 ? rowTimes(trace) : [];
  return Math.min(span, PERIODIC_SCAN_MS, rows.length > 0 ? Math.max(SPAN_MS, ...rows) : Number.POSITIVE_INFINITY);
}

/**
 * The input the kind gate would play on `file` and how far its seek frames reach. A page with no marker or an unknown
 * kind plays no input over SPAN_MS. The frame sheet draws the page with this, so it shows what the gate judges.
 */
export async function pageInput(file: string): Promise<{ input: InputSamples | null; spanMs: number }> {
  const picked = pageKind(readFileSync(file, "utf8"), file);
  if ("failure" in picked || !isKind(picked.kind)) return { input: null, spanMs: SPAN_MS };
  const trace = traceOf(path.dirname(file), picked.bar);
  const { page, input, spanMs } = await planOf(file, picked.kind, trace);
  await page.close();
  return { input, spanMs };
}

/** The rules that say whether the page's values can be read at all. kindGate runs them whatever `only` names. */
const OPENING_RULES = ["values"];

/**
 * Runs Gate B on one page: reads its marker, runs the static audit, then the gate checks on
 * nothing (a missing clock hook, zero frames, an input past the span) and every rule of the page's
 * kind. A page with no marker or an unknown kind fails; it never passes. The audit skips its literal check only for a
 * copy of one of the kit's own bars (literalExemption): the bar's slug, with a MOTION block the same as the kit's, byte
 * for byte.
 *
 * `only` names the rules to run, for a test that reads one rule's lines. The page is planned and opened as ever, and the
 * audit and the checks that it can be read at all still run (OPENING_RULES). Such a run is `partial` at best: it never passes.
 */
export async function kindGate(file: string, { only }: { only?: string[] } = {}): Promise<KindVerdict> {
  const html = readFileSync(file, "utf8");
  const dir = path.dirname(file);
  const root = kitRoot();
  const exemption = literalExemption(html, (slug) => readTextFile(path.join(root, "bars", slug, "index.html")));
  const audited = audit(html, localScripts(html, dir), { literals: !exemption.exempt });
  const notes = exemption.note ? [exemption.note] : [];
  const fail = (line: string): KindVerdict => ({ status: "failed", failures: [line, ...audited.failures], kind: null, distances: audited.distances, notes });
  const picked = pageKind(html, file);
  if ("failure" in picked) return fail(picked.failure);
  const { kind } = picked;
  if (!isKind(kind)) return fail(`kind: ${kind || "(empty)"} is not a kind; the kinds are ${KINDS.join(", ")}`);
  const { rules } = await KIND_RULES[kind]();
  const every = [...ALL_RULES, ...rules];
  for (const name of only ?? []) if (!every.some((r) => r.name === name)) throw new Error(`the ${kind} gate has no rule named ${name}`);
  const trace = traceOf(dir, picked.bar);
  const cuts = cutsOf(trace);
  const { input, spanMs, cut, page, stepped, declared } = await planOf(file, kind, trace);
  const ctx: RuleContext = { kind, input, cuts, spanMs, causes: causesOf(input), stepped, declared: declared.names.filter((n) => !steppedOf(trace).includes(n)), tweens: tweensOf(trace), measured: measuredOf(trace), recorded: recordedValues(trace), notes: [] };
  const checks: Record<string, Check> = {
    audit: () => audited.failures,
    "stepped list": () => declared.problems,
    noHook: async () => noHook(page),
    zeroFrames: async () => zeroFrames(await page.frames(0, spanMs)),
    span: () => [...inputPastSpan(input, spanMs), ...(cut ? [sequenceCutLine(input)] : [])],
  };
  for (const r of every.filter((r) => !only || only.includes(r.name) || OPENING_RULES.includes(r.name))) checks[r.name] = checkOf(r, page, ctx);
  try {
    const verdict = await runChecks(checks, { notes: ctx.notes! });
    return { ...verdict, ...(only && verdict.status === "passed" ? { status: "partial" } : {}), kind, distances: audited.distances, notes: [...notes, ...ctx.notes!] };
  } finally {
    await page.close().catch(() => undefined);
  }
}
