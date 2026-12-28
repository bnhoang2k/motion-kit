# motion-kit reference

For calling motion-kit from your own code. Some code names differ from the words here:
a preset is `feel`, a transition is `move`, a setting is `knob`, a
reference example is a bar (`bars/`), and a type of continuous motion is a `kind` (`kinds/`).

Each transition is two numbers: `visualDuration` (seconds until it looks done) and `bounce` (0 to 0.4,
or 0 to 0.8 on a [film feel](#film-feels)).
Every call says `byTouch`. Without a touch, bounce is 0.

Install `motion` (for React and the DOM), `three` (for three.js), or both, next to motion-kit.
The Lab needs both.

## React or DOM, with Motion

```tsx
import { resolve } from "motion-kit";
import { transition } from "motion-kit/motion";
import overrides from "./motion.json";

const cfg = resolve(overrides);
<motion.div animate={{ x: 200 }} transition={transition(cfg, "sidebar", "move", { byTouch: false })} />
```

To stagger a list, pass the delay to `transition()`, which gives it to opacity and color too. In a `motion`
component a `delay` added to the result afterwards moves only the transforms:

```tsx
import { staggerOf, transition } from "motion-kit/motion";

<motion.li initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
  transition={transition(cfg, "sidebar", "enter", { byTouch: false, delay: i * staggerOf(cfg, "sidebar") })} />
```

Wrap the app in `<MotionConfig reducedMotion="user">`. Motion then drops travel on its own.
Motion does not read each transition's `reduced` or `reducedFade`. For that, call `useReducedMotion()`
and pass `reducedTransition(cfg, feel, move)` as the transition. It returns
`{ duration, ease: "linear" }`: duration 0 for `instant`, `reducedFade` for `fade`.

Two helpers work in every engine. `flatTx(cfg, feel, move)` gives the bounce-0 spring for
opacity, color and shadow. `staggerOf(cfg, feel)` gives the stagger in seconds.

## three.js

```ts
import { tx } from "motion-kit";
import { tween } from "motion-kit/three";

tween({ from: mesh.position.x, to: 3, spring: tx(cfg, "sidebar", "move", { byTouch: true }),
  reducedFade: cfg.reducedFade, onUpdate: (x) => { mesh.position.x = x; } });
```

To change course mid-flight, call `retarget(to, spring)` on the tween with the new transition's
spring. It keeps the current position and speed, so the motion bends instead of jumping.

Under reduced motion the tween jumps to the target at once: `onUpdate` runs inside `tween()` or
`retarget()`, so the first call cannot use the tween yet. After a `retarget()` from a callback it runs in
the next frame. The move still ends after its normal settle time: `done` turns true, `onUpdate` runs once
more and `onDone` follows, never inside `tween()` or `retarget()`, so it may use the tween, and a loop built
on it keeps its pace. `stop()` or `retarget()` before then cancels it.

## Blender

```bash
pnpm exec motion-kit resolve --out motion.resolved.json
```

Then, in a Blender script, `from motion_bake import load_resolved, move_for, bake_property` from
`node_modules/motion-kit/blender/`. Set new keys to LINEAR first.
The bake keys one frame at a time until the spring is within 0.5 % of the target, then lands on it.
For bounce above 0.4 that takes longer than 1.8 × `visualDuration`, and the bake grows to match.

## The numbers file

`motion.json` holds only your changes. Everything else comes from the kit's defaults, so an
upgrade brings new defaults and your changes still win. The kit ships one preset, `default`.
Add your own preset with `extends`, and
map parts of your app (here `sidebar` and `dialog`) to presets with `use`:

```json
{ "feels": { "playful": { "extends": "default", "moves": { "tap": { "bounce": 0.25 } } } },
  "use": { "sidebar": "default", "dialog": "playful" } }
```

### Film feels

A UI bounce of 0.4 is too small to see in a rendered film. A feel with `"medium": "film"` accepts
bounce from 0 to 0.8; every other feel keeps 0 to 0.4. A feel that `extends` a film feel is a film feel
too, unless it sets `"medium": "ui"`. Use it only for rendered video, never for an app's UI.

```json
{ "feels": { "film": { "extends": "default", "medium": "film",
    "moves": { "move": { "visualDuration": 0.4, "bounce": 0.6 } } } } }
```

At bounce 0.6 a spring overshoots about 25 % of its travel; at 0.4, about 10 %. It also takes longer
to rest, and the three.js tween and the Blender bake both wait for it.

`pnpm exec motion-kit validate` checks the file. It rejects a misspelled key (`bouce`), a wrong
shape (`"feels": []`) and a value out of range, and lists every problem at once. Exit codes:
0 valid, 1 invalid config, 2 usage or file error.

## Continuous motion and settings

Continuous motion keeps going: `live` (pointer-follow, drag and release), `idle` (idle loop) and
`scroll` (scroll-linked). A setting is one named number for one type. This release has four:

- `live.release`: the spring a part uses when you let go (`visualDuration` and `bounce`).
- `idle.period`: seconds for one loop.
- `scroll.smooth`: seconds the scroll takes to catch up with the wheel.
- `scroll.maxStep`: the longest time step, in seconds, that one frame may cover.

A page's gate sorts a value as a designed loop in one way for every rule: it repeats at one period of 0.5 to 7.5 s after
a lead-in of at most 2 s from when it first moves, or it starts the same way at a fixed period of 0.5 s or more and keeps
its range, or it moves at one steady speed. A step each period counts only for an angle (`deg`); in any other unit a step
or a growing or shrinking swing each period counts only while it adds up to less than the unit's floor over the read. A value
at a steady speed is a loop when, with a first cause (a tap, or the first input sample), it ends at the same steady speed
when the page is read with no input and holds it there from the end of its lead-in, or, with no cause, holds it from the end of its lead-in. A cycle shorter than
250 ms (a buzz) and a swing that takes longer than the lead-in to settle are no loop: the value must come to rest.

The gate waits for a page to stop; it does not read a fixed window. A live or scroll page is read until its sequence ends
(the last move of a value that is no loop, up to 15 s past the input) and a second more, so a toast that holds 4 s or a
blank beat is read whole. The page is at rest when every value that is no loop, on a page with a loop too, has changed by
no more than its unit floor over the last second, and each such value lands where its `?seek` frames end, within its unit floor, on either side: a value that stops short of it fails, and so does one that runs past it. The off-screen
check takes a page off screen only once its sequence is at rest and its loop's value moves (a loop that starts late is waited for),
and coming back is checked on values: the loop keeps moving, and a sequence the page left in the middle goes on to its end.

A page draws its random values from a seeded stream, the same in live play as under `?seek` (reseeded where each sequence starts), so a live run lands where its `?seek` frames end. Known limit: a page that draws unseeded random values live can fail the rest compare.

```js
function seeded(seed) { // any small seeded generator
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SEED = 12;
let rand = seeded(SEED);
function startBurst() {
  rand = seeded(SEED); // where the sequence starts: live and under ?seek draw the same values
  return Array.from({ length: 6 }, () => 80 + rand() * 160); // distances of 80 to 240 px
}
```

Settings live in a version 2 `motion.json`. Set `"version": 2` and add `kinds`. A version 1 file is
still valid, and it resolves as before. `kinds` is allowed only with version 2.

```json
{
  "version": 2,
  "use": { "sidebar": "default" },
  "kinds": {
    "live": { "release": { "visualDuration": 0.3, "bounce": 0.1 } },
    "idle": { "period": 6 },
    "scroll": { "smooth": 0.2, "maxStep": 0.05 }
  }
}
```

`pnpm exec motion-kit validate` accepts this file. A setting has no ceiling and no floor. It rejects
only a value that cannot run: not a finite number, zero or below for a time, and a `bounce` outside
0 up to (not including) 1. It also rejects a setting it does not know. After the `is valid.` line,
`validate` prints how far each setting sits from its base. A base is the value the kit's reference
example for that type uses. The distance is information, and it never changes the exit code:

```text
live.release.visualDuration 0.3 s, 27% above base 0.235 s
live.release.bounce 0.1, 38% below base 0.16
idle.period 6.0 s, 50% above base 4.0 s
scroll.smooth 0.2 s, 20% above base 0.167 s
scroll.maxStep 0.05 s, at base 0.05 s
```

`pnpm exec motion-kit knobs idle scroll` prints the resolved values for those types as a block
to paste into a page. With no `motion.json`, it prints the bases:

```text
/* motion-kit:knobs */
const KNOBS = {
  "idle": {
    "period": 4
  },
  "scroll": {
    "smooth": 0.166666666667,
    "maxStep": 0.05
  }
};
```

## Reference examples

A reference example is a finished page for one type of motion, kept in `bars/`. `bars/INDEX.md`
lists them by moment, such as an idle stretch or a drag and release. Each entry says what the
example feels like, when it fits and when it is wrong. An example's folder holds `index.html` (one
file, no build step), `bar.json` (its contract, its settings and its asset contract), `notes.md`
(how to reuse it) and `trace.json` (the values the page must match). Its fonts sit in `fonts/`.

`kinds/rules.md` holds the rules for every page. Each type of continuous motion has a folder in `kinds/` with `rules.md` (the
extra rules for a page of that type), `dial-set.json` (every feel number a reference example of that type is tuned by,
each with what it means) and `dials.json` (each setting you can change in `motion.json`, its base
and the reference example that sets it). A setting is a dial-set entry made public. Your AI coding tool reads them from
`node_modules/motion-kit/`. `AGENTS.md` in the same folder tells it how.

To check a reference example's folder against its contract, run this from any folder. It reads `bars/moments.json`
and `kinds/` from the kit itself:

```bash
pnpm exec motion-kit validate-bar bars/<slug>
```

It prints `bars/<slug> is valid.` and exits 0. It exits 1 and lists every problem when
the folder breaks the contract, a `trace.json` the example check cannot play included. It exits 2 when
an example file is missing or is not valid JSON, or the path is not a folder it can read.

## Gates

`pnpm exec motion-kit gate <page.html>` runs the gate on one page. It opens the page in a
headless browser, steps its clock, plays input and checks the rules in `kinds/rules.md` and that type's `rules.md`. It
needs Playwright: `pnpm add -D playwright && pnpm exec playwright install chromium`.

The command prints `passed`, `partial` or `failed: n`. Exit codes: 0 passed, 1 failed or partial,
2 when the page cannot be read or the gate cannot start. A partial run is not a pass.

`pnpm exec motion-kit sheet <page.html> [--out sheet.png] [--samples 8] [--to ms] [--full]` draws
the page at evenly spaced times from 0 to the span the gate reads (or `--to`), with the input the
gate plays, and saves the frames as one labelled PNG grid. The frames are cropped to the area where
pixels change, unless `--full`. It also needs Playwright. Exit codes: 0 written, 2 when the page
cannot be read, Playwright is missing, or the page has no `window.__seek`.

A page names its type of motion with `<meta name="motion-kit-kind" content="idle">`. A page
copied from a reference example keeps `<meta name="motion-kit-bar" content="<slug>">`. The gate
then reads the type from the example's `bar.json`, so copy `bar.json` and `trace.json` into the
same folder as the page. The audit skips its literal check only for a copy of one of the kit's own
reference examples: the slug names one in the kit, and the page's `MOTION` block is that
example's, byte for byte. Any other page gets the check,
and the gate prints a `note:` line that says why.

Before it judges a page, the gate checks its own reading of the page. One of those checks, sudden
jumps, fails a value that moves in one frame step what it should spread over the step. It runs on every
page, as the `suddenJumps` rule of each kind's gate, and on every example. It looks for two things. A **snap** is a
change with no time in it: the check halves the step again and again, and the change is still there. An ease, a
spring or a cusp loses its change on the way, however steep it is, so circInOut and cubic-bezier(1,0,0,1) pass and
a 10 px snap in the middle of either fails. A **flick** takes some time, but less than a frame, and stands out from
the frame before it and the frame after it. A page that works its motion out in fixed steps (physics at 1/120 s,
whole frames only) snaps evenly, step after step: each step is judged against the ones beside it.

A step of at most the value's unit floor is too small to see. A NaN frame fails its value. Under input, the one step
in which a press lands or a scroll burst starts is left out, and so is a step in which the value moves about as far
per px of the input as it does in its other input frames. A value that a stepped drawing moves on purpose must be
named in `stepped` (in the page's `__state()`, or a bar's `trace.json`); unnamed, its drawings are jumps. `kinds/rules.md` has the whole rule and its
known limits, and the jump sweep (test/jump-sweep*.test.ts) reads it on 1,499 motions, all but two of them at 64 start phases a frame.

A copied example's `trace.json` may carry optional fields the gate reads: `cuts` (times in ms where a
value may jump; a cut is a scene change, or a small cut that changes only pixels the page's `objects`
cover in the frame before it and the cut frame, such as a part that snaps into a slot, a light that
flips colour or a panel that appears in one frame), `stepped` (values held in drawings on purpose, judged at the drawing rate) and
`tweens` (values that act out a control's meaning with a keyframe tween beside a sim page's bodies,
such as a tile that bobs as it is tapped). Only a sim page may name tweens: on any other kind a
non-empty `tweens` fails. A value in `tweens` is left out of the sim rule that no body gains speed
but under a steady pull (`energyFalls`). The gate guards the name: it must be a value the page
reports, it must change, after every cause it must end where it was just before that cause and hold
there, and inside each cause its swings (peaks, as distance from home) never grow. Every other rule
still reads it.

A fourth optional field, `measured`, names values the page reads off its drawing, such as the box around 24 cards on one
canvas: `"measured": ["top", "height"]`. Such a value turns or jumps when a card comes, goes or takes over an edge, though no
body moves that way. No rule judges how it moves. Each name must be read by a channel in `trace.json`, so the example check compares it
with the recording at every frame. The gate prints the names in a `note:` line. On your own page, report what moves instead.

Known limits of the other gates, by rule. Each is a gap that is left as it is. "Fails" means a correct page fails; "passes" means a broken page passes.

- Loop sort. A cycle shorter than 250 ms is no loop, so a designed shimmer or vibration of 155 to 180 ms is a buzz that must come to rest. A lead-in longer than 2 s is no loop: a slow exponential slide with a 3.1 s bob on one value, a spring that settles over 2.55 s before a 2 s breath, and a bouncy spring still 0.033 off at 2 s before a 1.6 s breath all fail. Smooth motion with no one period of 0.5 to 7.5 s is no loop: two unrelated sines (6 px at 1.3 s plus 4 px at 2.1 s repeat only every 27.3 s), and a breath of 8, 9 or 10 s, must come to rest. A bounce that loses no energy repeats at a fixed period with equal peaks, so it is a loop, and the gate cannot tell it from a designed bob. A creep of 12 px a second from load that never stops is a loop too, as a marquee is, because the sort cannot know the page's intent. A value in `deg` whose rest angle walks 3 deg each cycle counts as a ticking hand. A loop that stops dead mid-swing and holds (a 40 px bob that halts at its fastest, 168 px a second, after 4 cycles) passes, because no rule tests a sudden stop. The read ends 17 s from the first move, so a bob that freezes at 17.5 s, or a breath that snaps off at 20 s, is not seen to end. On an idle page a value that is no loop is not asked to rest, so a float of two sines, a 10 s float, a bob that sinks a little each cycle, and a spring that never settles (damping ratio 0.01, still 5 px wide after 10 s) pass there.
- Wraps. A value that moves smoothly and wraps reads as a pop where it wraps, and fails the envelope and `suddenJumps`: a CSS marquee's translateX from 0 to -50% (299.167 px in the frame after 6000 ms), a skeleton shimmer whose 600 px reset happens off its box, the opacity restart of Tailwind's `animate-ping`. The same marquee reported as an unwrapped offset passes.
- Jumps. See the known limits of `suddenJumps` in `kinds/rules.md`.
- Rest and off screen. On a page that starts by itself, a run that its first return on screen starts is not seen. A note that a return shows for a second or more fails `resumes`. A fault that shows on some loads only (a race) can fail once beside the other live checks and then pass alone: the gate prints the first failure as a `note:` and passes the page. A value that comes back to where it started cannot be told from one that never played: a toast that slides in, holds 4 s and leaves, or fades 0 to 1 to 0, passes when the live page never shows it. A unit with no floor gets 1% of its range, so a count-up from 0 to 10000 that stops at 9920 passes. The read ends 15 s past the stop, so a toast that holds 16 s on a timer and never leaves live passes. The gate waits for the `?seek` sequence to end, so a live beat more than about 1.1 s longer than the seeked one (a reply that waits 2.4 s live and 1 s seeked) reads as mid-beat and fails. A fling whose exponential tail moves less than 0.001 px per 50 ms counts as quiet while the page is still 0.01 to 0.02 px from its snap, and a spring that ticks 0.0001 px for 3 frames past its rest counts as moving, so both fail. A chip that hops 3 px every 1.2 s beside a loop passes, because the quiet second between hops reads as rest. `pausesOffScreen` and `resumes` run only for loops. A page with no loop that pauses when hidden and never resumes passes. A page that restarts only its loop on return passes when a delayed toast has not begun at the trip, because the toast rests where it started either way. A catch-up burst on return (0.3 s of missed time played at 5 times the speed for about 75 ms) passes, because `resumes` checks that a frame runs and the loop moves, not how fast.
- Reduced motion. A live page may change nothing more than a frame after the input changes, so a toast that holds 4 s, appears in one frame 0.3 s after the release and leaves in one frame after its hold, as a choreo page may, fails. A loop must hold still, so an opacity pulse that keeps running because Motion's own reduced setup (`<MotionConfig reducedMotion="user">` drops transforms and keeps opacity) fails. A choreo or sim page that starts by itself and shows a toast for a while fails when reduced motion shows it too, and passes when reduced motion never does. A value that answers in the frame of the input's first sample reads as one that does not answer. A value that still fades just after the input ends under `?seek` is not looked at for rest on the live page, so a fade that never ends there passes.
- Live regrab. A knob or a number that is scrubbed in place, and that grabs only where it is drawn, fails: the press is aimed as if it had moved with its value. After a dead-straight slanted drag the press may be aimed along the wrong axis. The rule does not take a loop's own swing off the value, so a dragged dot that also floats with a 3 px, 0.8 s bob fails the press; report the bob as a value of its own.
- Scroll `reverses`. `reverses` reads a loop like any other value, so a scroll page with a loop value passes or fails it by the loop's phase when the scroll turns (a scale breath of 0.1 passes at periods of 1.3, 2 and 3.1 s, and fails at 2.7 s: it moves 0.092 while the page scrolls down, then -0.021 when it scrolls back).
- Tween guard. At 60 fps a shake with equal peaks reads its peaks up to one frame's travel apart, so it can fail `swings further from home` (a linear shake whose peaks read 8.333 then 9.167 px fails, and so does one that reads 28.252 then 29.953 px). A shake that ramps up by design (1, 2, 4 px) fails the same way, named or not (0.989 then 1.946 px). A named body that gets a push in mid-air which raises no later peak passes (a push of 5.556 or 8.889 px of speed in one frame).
- Interrupt (a choreo page). A value that only the control moves (a row that collapses on delete, a like that fills, an add to cart) has a jump bound of its clean run's largest step, often 0, so it fails: a row collapse of 5.388 px in one frame against 0. The rest press lands at the centre of the control's box. It misses a control that depends on where it is pressed (a scrubber: the thumb rests at 440), a ring's hole, a control off screen and one that is hidden, so those pages fail; and the page's background counts as a control, so a frozen sequence behind a floating button whose centre hits an unrelated button passes. A control at opacity 0 still takes the press and excuses a frozen sequence. A value the page reports only after a press is not checked. A rest is matched value by value, so a split state (some pieces docked while the others finish, a backdrop gone while the panel opens, one bar out and two never arrived) passes. A stalled answer from the control matches its own toggle run: a second tap that fades a toast out only to 0.5 passes. A peek that holds 2.5 s at rest becomes a reference rest when it is pressed mid-move, since the run that presses it there is read for the sequence's length and 1 s more, and a page that is still at the end of that is at rest. The hit test reads the exact press time, not the last drawn frame as a browser does, so a page that hit-tests its last drawn frame fails. A control drawn on a canvas is not an element, and a control inside a shadow root or an iframe is not seen either (the hit test stops at an open shadow host and at an iframe), so the gate does not see them and such a page fails with a piece stuck halfway.
- Stepped. See the known limits of `stepped` in `kinds/rules.md`.
- A part no value reports. One that moves only while some value moves passes on a page with no `objects`: a second part of one transition, and anything beside a loop that never rests. So does one held in drawings, one that creeps by whole pixels (about 30 px a second or less), one that comes and goes in less than about half a second between two screenshots (longer on a page that is still for over 5 s in all), one that changes 64 px or less, and one that starts after the frames the rules read. One that moves only in the first second or less after a rounded value's last step (or before its first) passes too.
- Text and digits. A stopwatch in hundredths, or text typed faster than about 30 letters a second, reads as motion with no value behind it. Report its count, or name it in `unjudged`.
- Time step. A move that is over within 4 frames of its fastest step shows no cap; a `note:` says so when every move on the page is that short. A second move of the same value in the same stage (before, during or after the input), on a clock of its own with no cap, passes. A cap of 75 to 100 ms can pass, though the rule asks for 67.
- Measured. A body's own value named in `measured` hides its faults from every motion rule, and only the recording judges it. The gate cannot tell, so it prints the names. A choreo page with one move of its own passes as a sequence when a measured count or box starts at other times.
- Listed cuts. A cut listed in the middle of ordinary motion hides a teleport inside the moving part's boxes (a 167 px skip in a slide), and one cut excuses a jump of every boxed part (a cut on a light that excuses an 80 px jump of a card). A scene change is 3 times the most any other pair changes, so on a page whose other motion is slow or small any glitch counts as one. A cut on a frame where nothing changes passes on any moving page, and its exemption of the step into it and the step out of it hides a teleport there. Only the first 16 cuts are read, though every listed cut exempts its frames, so a glitch behind the 17th cut of a ticker passes; 13 cuts listed on a stutter's catch-ups pass; and a 2-frame full-view white flash with both edges listed passes. On a page with 16 cuts or more the cuts take every pair the gate picks, so a slow object gets none and may slide in its box over a drawing that stands still. A slow object that never moves more than 2 px between two cuts gets no pair of its own, so its box may drift there over a drawing that stands still. A title that fades in behind a cut over a gradient can fail as a box too big for what it draws. A dip to black fails, listed as a cut or not. A 3-frame blink whose second cut falls in the first cut's onset window fails the envelope. A page that reports no objects is not read for its cuts, so a small cut there passes whatever it changes.

The example check is a second check. It compares a reference example's page to its own
`trace.json`. It has no command:
it runs in the kit's repository with `pnpm test:bars`.

### The objects a page reports

A page may report the things on screen that its values move. `window.__state()` returns an
optional `objects` map next to `values`:

```js
window.__state = () => ({
  values: { dotY },
  objects: { dot: { box: [x, y, w, h], moves: ["dotY"], halo: 12 } },
});
```

- `box` is `[x, y, w, h]` in CSS px of the viewport, for the frame `window.__seek` just drew. For a
  DOM element, read it from `getBoundingClientRect()` after drawing. A page that draws on a canvas
  works the box out itself.
- The box is the smallest box that holds what is drawn. Leave out shadows and glows. `w` and `h`
  are at least 1, and all four numbers are finite. A box may reach past the viewport, as
  `getBoundingClientRect()` gives it: the gate clips it to the viewport.
- `halo` is optional: how far the object's ink spreads past its box, in px. A shadow, a glow, a
  blur, an outline, an SVG stroke and a glyph's overhang all spread past it. It is 4 unless set,
  and a finite number of 0 or more. It counts for at most 16 px or the object's length (the larger
  of `w` and `h`), whichever is larger. `getBoundingClientRect()` leaves out shadows, outlines, SVG
  strokes and glyph overhang, so a DOM page adds their reach here.
- `moves` lists the names of the values that change this object: its place, size, shape or look.
  A value belongs to at most one object. Each name must be a key of `values`.
- The set of objects stays the same in every frame. An object that is not drawn in a frame reports
  a box of `[x, y, 1, 1]`, and the gate skips it for that frame. An object that a clip hides
  (`overflow: hidden`, a mask) is not drawn, so it reports that box too. A box wholly outside the
  viewport also counts as gone.
- An effect that no value moves, such as rays or a drawn cursor, is an object with `moves: []`.
- A value in unit `px` must move its box. An ambient object, whose box grown by its halo covers more
  than half the viewport, is left out: a background that pans inside its still box changes its look,
  not its place. A box that jumps far, all at once, needs a value in its `moves` that changes in that
  frame, is not an `index`, and explains the jump. The kind gate's `objects` rule checks both
  (`kinds/rules.md`).
- The kind gate's `drawn` rule screenshots pairs of frames and checks that the boxes hold what
  changes on screen. So once a page reports objects, every drawn thing that moves needs a box. A
  background that moves on its own is an object too: its box covers more than half the viewport,
  and the rule reads it as ambient (`kinds/rules.md`).

Without `objects`, the gate still compares the screen with the values: nothing may move on screen while no value does, and
something must change where a value moves. It cannot tell a part that moves only while a value does, and prints a `note:`
that says so.

### What the gate cannot judge

`window.__state()` may also return `unjudged`, a list of names: a part that moves with no value behind it, in your own words,
or a value that a visitor starts by hand live and that only `?seek` plays by itself.

```js
window.__state = () => ({ values: { dotY }, unjudged: ["clouds"] });
```

The gate then does not look at the still page for motion, or does not ask the live run to move that value, and prints the
list in a `note:` line. Report a value where you can: no rule judges a part that is only named.

## Project moments

Put `motion-lab.moments.ts` (or `.js`) next to `motion.json`. Export `moments`: an array of
`{ move, label, mount(stage) }`, where `mount` returns `{ play(ctx) }`. A project moment
replaces the generic one for the same transition. In TypeScript, `import type { Moment } from
"motion-kit/lab"` gives the types.
