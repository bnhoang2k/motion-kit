# Rules for every kind

Every page meets these rules, whatever its kind: `idle`, `live`, `scroll`, `choreo` or `sim`. The page's
own kind adds a few more in `<kind>/rules.md` beside this file. `motion-kit gate` checks each rule, and
each has a planted-fault test that it must fail. Each failure line starts with the rule's name, shown in
parentheses below; the gate's own checks add `kind`, `audit`, `noHook`, `zeroFrames` (no frame holds a
value, or no value changes in them, so there is no motion to judge) and `span` (the input runs past the
frames the rules read).

The gate judges numbers. A page passes only when it measured something, so what a page hides from it fails,
with a line that names the value or the time. A page that does not answer a call within 5 minutes (an endless
loop) is closed, and the check that asked says so.

## What the gate needs from the page

- The marker: `<meta name="motion-kit-kind" content="<kind>">`, or `<meta name="motion-kit-bar"
  content="<slug>">` on a copied bar (the gate then reads the main kind from `bar.json`).
- The fixed clock: under `?seek` the page starts no live loop, and `window.__seek(ms)` re-runs it
  from 0 to `ms` in whole 1/60 s steps, then one shorter step for the rest.
- The state read: `window.__state()` returns `{ values, events, units }` from the page's own state.
  `stepped` is optional: the values held in drawings on purpose (see Stepped).
  `units` is optional and names a value's unit: `px`, `deg`, `ratio`, `opacity`, `scale`, `s` or `index` (a count).
  Any other unit gets a `note:` line.
  `objects` is optional, and needed for a value in `stepped`: it names the things on screen, each
  with its box in this frame and the values that move it (REFERENCE.md, "The objects a page reports").
  `unjudged` is optional: the names of what the page knows the gate cannot judge. It is a part that moves
  with no value behind it, in your own words (`"clouds"`), or a value that only `?seek` moves, by its name.
  The gate prints the list in a `note:` line. Report a value first; name a part here only when it has none. A named
  part is held to the other rules still: its frame loop stops when the page rests, and holds under reduced motion.
- Every duration, easing, spring and loop period sits in the page's `MOTION` const or in the
  `KNOBS` block that `motion-kit knobs <kind>` prints. A copy of one of the kit's own bars may keep its
  numbers where they are: its marker names a bar in the kit's `bars/`, and its `MOTION` block is that
  bar's, byte for byte. Any other page gets the literal check, an adapted bar too, and the gate prints
  one `note:` line that says why.
- Motion runs on the page clock. Every `setTimeout`, `setInterval`, `requestIdleCallback`,
  `performance.now()`, `Date.now()`, `new Date()` and `document.timeline.currentTime` fails the
  audit, on every page, unless its line carries one of two marker comments:
  - `// motion-kit:clock` marks the page clock's own time read (for example, the first timestamp
    of the live loop).
  - `// motion-kit:not-motion` marks a use that times no motion (for example, a work budget for
    loading). In script it also excuses a duration typed on its line that is a time limit (for example, how
    long to wait for a video before giving up). It never excuses an easing, a spring or a loop period.
- A copied bar's `trace.json` may list `cuts`, in ms. Motion that starts at a cut may jump.

Run it with `motion-kit gate <page.html>`. It prints `passed`, `failed: n` or `partial` (a check could
not run, so it is no pass), and how far each `KNOBS` value sits from its base.

## The rules

**Loops.** A value that repeats at a fixed period of 0.5 s or more, keeping its range each period, or that moves at one
steady speed, is a loop. It may keep running after everything else rests, on any kind of page, and every rule that treats loops
apart uses this one meaning. A page with a loop gets the idle rules for it (`idle/rules.md`): it pauses off screen
(`pausesOffScreen`) and resumes and keeps moving (`resumes`). The gate plays the input before it looks, so a loop the input starts
is running then. Known limits: `pausesOffScreen` and `resumes` run only for loops. A page with no loop that pauses when hidden and
never resumes passes. A page that restarts only its loop on return passes when a delayed toast has not begun at the trip, because
the toast rests where it started either way. A catch-up burst on return (0.3 s of missed time played at 5 times the speed for about
75 ms) passes, because `resumes` checks that a frame runs and the loop moves, not how fast.

**Envelope (`envelope`).** No value pops. A pulse has an attack of 40 to 120 ms. Fades only fall.
The page caps one time step, so a long frame gap cannot throw its motion.

- The gate finds each place a value starts to move after holding still for 2 frames (the page counts
  as still before its first frame). Motion the input drives is left out, from the input's first
  sample until the page rests after the last one. So is motion that starts at a cut, and a move ends
  at a cut: its jump there is no pop, and what follows is new motion. A move a cut ends within 100
  ms of its start is cut off, as one the frames end, and its pops are not judged. On a choreo or sim
  page only a drag (a press whose pointer moves while it is down) or a burst of scroll ticks drives
  motion, from its first sample to one frame after its last: the sequence a tap starts is judged,
  however late a piece in it starts. A start inside the frames the rules read is followed on to its
  rest, up to 1 s past them.
- On an idle page, a value that never comes to rest (see "Overshoot") holds still for 2 frames by the
  stillness of its own motion after its first 2 s, not of its whole range: a big ease or spring at
  load would make a slow float's gentle turns read as holds, and each turn as a slow pulse. A pause
  of 100 ms or more, by its whole range's stillness, also starts a move, judged by that stillness: a
  pause that creeps too slowly to see is a pause, so a snap or a slow pulse after it fails. An opacity
  value and a stepped value keep the tolerance of their whole range. Known limits, from a blind review
  of 45 pages: a drift whose turns stop dead (each leg a cubic ease in and out) holds for 2 frames at
  each turn, so its next leg may read as a slow pulse, with or without an ease at load; a drift that
  holds once for 300 ms or more rests, keeps its whole range's stillness, and an ease at load may
  again make a turn read as a slow pulse; and a pulse after a hold of 1 frame may not be found, as on
  any page.
- A pop is one 1/60 s frame that covers more than half of a start's whole change: the farthest
  the value goes, either way, before it rests (so a small anticipation dip before a move is not the
  move). Setting a value in one frame is a pop. A steady linear move is not. A move that comes back to
  where it started and holds there, as a shake or a bob, has no pop test here: a frame of it is a share
  of a swing that goes both ways, so `suddenJumps` reads its motion between frames instead. A chain of
  moves with holds of under 100 ms between them that comes back as a whole (a tada, a bounce that
  pauses at its top) is read the same way. A chain whose every leg lasts 2 frames or less (about
  33 ms: a flick out and back) is no swing, and its frames are judged as any move's: a smooth leg that
  short is no cusp, so only the frame it lands in tells it from a snap.
- A start whose whole change is below its unit's floor (0.5 px, 0.5 deg, 0.01 ratio, 0.01 opacity,
  0.002 scale, 0.017 s) is too small to see, so it is not judged: a spring or a smoothed scroll may
  snap to rest at the end of a still stretch.
- A pulse rises from rest to a peak within 500 ms, then comes back at least halfway toward where it
  started: a flash, a highlight, a badge pulse. Its attack, from its start to its peak, is 40 to
  120 ms. Ordinary moves, tweens, springs and loops have no attack
  bound, and neither has a pulse inside a choreo or sim page's caused sequence (a shake or a toss is
  no flash). There anything that
  comes back at least halfway is a pulse however slowly it peaks, so a dip through black is no fade
  that rises again. One sort finds the loops, and every rule reads it. A value is a loop when it
  starts the same way 3 or more times at a fixed period of 0.5 s or more (within 1 frame), the last
  start within one period, plus a frame, of the last frame read, and it keeps its range each period:
  every period's swing is as large as the first, and, but for a value in `deg` (a hand that ticks
  round), it starts and tops out at the same levels (within the unit's floor, plus what a crest
  known only to a frame can be off: half the bend of the frames at it). A step each period in `px`,
  `scale` or `opacity` (a staircase), or a swing that grows each beat, is no loop, however small:
  every period is held to the first, so a drift that adds up over the read fails. The gate looks 15 s ahead for those repeats (on a
  choreo or sim page, 15 s past the last cause's stop, the same read that finds the sequence's end).
  A piece that steps or breathes a few times and then holds stops before the end, so it is no loop.
  A value is a loop too when it moves at one steady speed over the
  last 500 ms of the frames read (a marquee, a strip that drifts), whatever it did before: a hand held
  it, or it eased in or back to its drift. Every frame step in those 500 ms is within the larger of the
  still threshold of those 500 ms' own range and 1% of the median step, of that median, and the median
  step is above that still threshold too, so a slow marquee is a loop however far its entrance took it. A drift that slows (even with a long time
  constant), a speed that wobbles by 5% or more, or one that has stopped is no loop. With a first
  cause (a tap on a choreo or sim page, the first input sample on a live or scroll page) the value must
  move the same with no input: the gate reads the page once more with none, and the value must end at the
  same steady speed, the same way, there, and hold it from the end of its lead-in in that read. A drift that starts a little after load or eases in stays a loop;
  a value that starts at a cause and never stops (a tween with no clamp, a body with no friction, a fling
  clamped to a minimum speed) is no loop, and fails the span and rest rules, whatever else the page did
  before the cause (a breath), and whichever way the breath was going. With no cause (an idle page, or a page that starts on load) the value must hold
  that speed from the end of its lead-in, 2 s after it first moves, to the end of the frames read: a
  ramp up to the speed is that lead-in, a breath that turns into a creep later is not. A value is a designed loop too when its whole series repeats at one
  period of 0.5 to 7.5 s, after a lead-in of at most 2 s counted from when it first moves (a loop a
  tap starts has the lead-in a loop at load has), within its unit's floor: the gate reads 17 s from
  that move and checks each frame against the exact time one period later, so a period off the frame
  grid counts, and a crest between two frames is no harder to find than one on a frame. A step each
  period (a ticking hand) counts only for a value in `deg`. In any other unit a step each period, or a
  swing that grows or shrinks each period, counts only while what it adds up to over the read stays
  within the unit's floor: a bob that sinks 0.5 px a cycle is no loop. When the shortest repeat the gate finds
  does not hold (two equal hops with different settles), it tries that repeat's multiples up to
  7.5 s. A value whose own cycle is shorter than 250 ms (a flip-flop every frame, a buzz of 4 frames
  a cycle) repeats at 500 ms too, as every multiple of its cycle does, but it is a buzz, no loop: it
  must come to rest. A loop is still checked for pops.
- Known limits of the loop sort. A cycle shorter than 250 ms is no loop, so a designed shimmer or vibration
  of 155 to 180 ms is a buzz that must come to rest. A lead-in longer than 2 s is no loop: a slow
  exponential slide with a 3.1 s bob on one value, a spring that settles over 2.55 s before a 2 s breath,
  and a bouncy spring still 0.033 off at 2 s before a 1.6 s breath all fail. Smooth motion with no one
  period of 0.5 to 7.5 s is no loop: two unrelated sines (6 px at 1.3 s plus 4 px at 2.1 s repeat only every
  27.3 s), and a breath of 8, 9 or 10 s, must come to rest. A bounce that loses no energy repeats at a fixed
  period with equal peaks, so it is a loop, and the gate cannot tell it from a designed bob. A creep of 12
  px a second from load that never stops is a loop too, as a marquee is, because the sort cannot know the
  page's intent. A value in `deg` whose rest angle walks 3 deg each cycle counts as a ticking hand. A loop
  that stops dead mid-swing and holds (a 40 px bob that halts at its fastest, 168 px a second, after 4
  cycles) passes, because no rule tests a sudden stop. The read ends 17 s from the first move, so a bob that
  freezes at 17.5 s, or a breath that snaps off at 20 s, is not seen to end. On an idle page a value that is
  no loop is not asked to rest, so a float of two sines, a 10 s float, a bob that sinks a little each cycle,
  and a spring that never settles (damping ratio 0.01, still 5 px wide after 10 s) pass there.
- A value that steps on purpose (a spinner on `steps(12)`, a second hand, a blinking caret, a sprite) must be named in
  `stepped` (see Stepped), or each step reads as a pop here and in `suddenJumps`.
- Known limit: a value that moves smoothly and wraps reads as a pop where it wraps, and no list excuses it: a CSS
  marquee's translateX that goes back from -50% to 0, a skeleton shimmer whose 600 px reset happens off its box, the
  opacity restart of Tailwind's `animate-ping`. Report the unwrapped number instead: a marquee's whole offset, or the
  shimmer's count of sweeps.
- A value whose `units` entry is `opacity`, and that starts to fall without coming back as a pulse,
  is a fade. It must not rise again before it rests. An opacity value in a designed loop (a shimmer)
  is a loop, not a fade.
- A stepped pulse is read on its drawings: its attack runs from half its first new drawing's
  length before that drawing starts (as a smooth start is read at the middle of its frame) to the
  start of its peak drawing, and that is also when it peaks for the 500 ms bound.
- The time step: the page runs once on its live loop, and the gate stops that loop's frame clock for 100 ms to 2 s, as a
  busy machine or a hidden tab does. A gap comes for each value once before the input, once while the input plays and once
  after it, where its move shows a long step the most. No value may move more than 4 times its largest step between two
  1/60 s frames in the frame after a gap: cap the time step of the loop at 4 frames (67 ms) or less.
- The time step is measured, or it fails. A value that moves under `?seek` and that the live run never reports or never
  moves fails with its name, and so does one that is NaN or missing in a live frame. A value that a visitor starts by hand
  live, and that only `?seek` plays by itself, is named in `unjudged`. The page moves in one `requestAnimationFrame` loop:
  a CSS transition, a CSS or WAAPI animation or a timer has no time step the gate can hold, so a page that moves by
  those alone fails. So does a page on which no value moves further than its unit's floor (0.5 px, 0.002 scale).
- Known limits of the time step. A move that is over within 4 frames of its fastest step (about 150 ms or less) shows no
  gap. A `note:` line says so when every move on the page is that short. A cap of 67 ms always passes and one over it is against the
  rule, but the gate is only sure of it well above: a cap of 75 to 100 ms can pass, when the gap comes where the move is slower than at its fastest. Each value meets one gap in each of the three stages, so a second move of the same
  value in the same stage, on a clock of its own with no cap, is not tested.

**Values (`values`).** Each value the page reports is a finite number in every frame, from the
first frame that holds it on (a value of its own, not one every object has, such as `constructor`).
A value that is never a number (`null`, `"12px"`, `true`) fails. Until its first number a value may be left out, `null` or
`undefined`. When its part goes, it keeps its last number. A `units` entry for a value that never comes gets a `note:` line: look for a typing error.
An idle page is read for 17 s here. A value that is NaN or Infinity, or left out, for one frame hides
what it does there from the other rules, while the screen drops that frame and the value jumps. The live run is held
to the same in the time step (see Envelope), and the page under reduced motion in `reducedMotion`.

**Sudden jumps (`suddenJumps`).** No value moves in one frame step what it should spread over the
step. It is Gate A's sudden-jumps check, run on every page.

- The gate looks into each 1/60 s step in which a value moves by more than 1% of its range. A step of at most the value's
  unit floor (0.5 px, 0.5 deg, 0.01 ratio, 0.01 opacity, 0.002 scale, 0.017 s) is too small to see, and a value whose whole
  range is within its unit floor is still. A value with no unit is still only when its range is rounding noise.
- A snap is a change with no time in it, and it fails. The gate halves the step again and again, down to a millionth of a
  microsecond, and follows each half that still changes by more than that 1%. In a snap one half always does. An ease, a
  spring, a speed corner or a cusp loses its change on the way, however steep it is: circInOut and cubic-bezier(1,0,0,1)
  pass, and a 10 px snap in the middle of either fails.
- A page may work its motion out in fixed steps and hold between them (physics at 1/120 or 1/240 s, whole frames only).
  Four snaps or more in a row that come evenly, no farther apart than a frame, with the value still between them, are the
  page's own clock. Each is judged against the clock steps beside it: it fails when it stands out from them, by itself or
  with the step next to it (a lurch that takes two steps, a glitch out and back).
- A page that works in frames shows the first step of a move whole: a chase, `x += (to - x) * (1 - exp(-h / tau))`, whose
  target changes on a timer, or an ease-out. It passes when the value was still and the step is what the next two steps
  lead back to, within 3% (28, 23, 19 px: each is 1.2 times the next).
- A flick is a change that takes some time, but less than a frame. The gate looks for one where a step moves more than the
  steps beside it. It slides a window one frame long to where the value moves most. A flick fails when half of the window
  holds at least two thirds of its change, and the window stands out.
- A step or window stands out when it moves more than 2.5 times as far as the ones beside it, and neither side falls away as
  an ease does (the same way, at least 2% of the step, and at least 1.25 times the step beyond it). A flick on the steep
  part of an ease has such sides too. There the gate halves a window over it, from two frames down to a sixteenth of one:
  an ease keeps less of its change each time, and a flick stops shrinking once the window is down to it.
- Known limits, measured on 1,499 motions, all but two of them at 64 start phases a frame. No honest motion there fails. A snap passes only where
  the frames show it as an ease's own first step. A linear flick of more than 12.5 ms passes, and one of 20 ms on any ease
  passes at most phases. A 40 px flick of 2 to 20 ms at the top of a fast ease-in passes, since
  the ease moves as far in the frame before it, and so does one that starts at the fastest point of a steep ease in and
  out, since it only makes the ease steeper there. A swing that crosses home as |s|^0.2, a cusp far steeper than any ease's, passes.
  Penner's and GSAP's expo.in and expo.out leave or reach rest with a true jump of 0.1% of the range, too small to count.
- Known limits of a page's own clock. These correct pages fail: a chase whose target turns back before it has settled,
  a clock slower than 60 steps a second, and, rarely, a fast spring or a ball at 144 steps a second, where some frames hold
  two steps and some three. Three or more snaps in a row on such a page pass.
- Known limit of the 1%: the range is taken over the whole read, so in a value that runs on, such as a marquee or a
  spinner, a hitch passes when it is under 1% of the whole way: 15 px in a marquee that covers 1,800 px.
- Not examined: the step into a cut's frame and the step out of it. With an
  input, the one step in which a press lands (a pointer's first sample, or a press after a lift) or a
  scroll burst starts: the page answers the start with a response that is out of proportion to the
  input's step (a thumb that jumps to the press, a body that tilts as it is grabbed, a toast that shows
  on the first scroll tick), and the input has no pace yet to compare it with. A step before or after
  it is examined, but for one case: a page that works in frames answers a press on its next frame, and that answer's
  first step may hold two frames of its ease. It passes when the value was still before it and either moves on at least as
  far, the same way, in the next step, or moved no farther than two frames that the next two steps lead back to. With an input, a step in which the input moves (the pointer's larger move along an axis, the scroll's move)
  when the value moves at most 2.5 times as far per px of the input as it does in the lower median of
  the other frames where both move and the value moves more than its unit floor. So a value that
  follows the hand one to one, or a raw scroll-linked value held between scroll samples, passes. Two
  lurches in a row do not excuse each other, and a value the input does not move gets no excuse from
  one frame.
- Known limits of the examined steps. A tween of 14 to 25 ms is a jump at 60 fps that the gate may not tell from a fast ease:
  a 60 px jump spread over a whole frame by render interpolation passes. A 200 px move done as one 16.7 ms tween that
  starts half a frame in reads 100 px then 100 px on the grid. The gate reads the frame grid at start phase 0, so a glitch
  between two frames is never seen: a 20 px flick up for 10 ms in each 2 s loop passes, though a 120 Hz screen shows it
  every cycle. A step is examined by its net change, so a jump against the motion can hide in it. A move rounded to whole
  pixels jumps 1 px at a time, unevenly: over a range of under 100 px that is more than 1% of it, and it fails. A steep ease
  drawn in fixed steps passes, since it falls away on both sides, and so would a snap on its middle. A raw scroll
  mapping or a rubber band under a drag, whose gain changes by more than 2.5 times across the input, does
  not keep the input's pace, and fails. The press-frame and scroll-burst-start exemptions cover every value,
  not only the ones the input drives: an ambient 60 px bob whose clock a tap restarts snaps 19.74 px home in
  one frame, and a header that hides in one frame (0 to -64 px) on the first scroll tick, and both pass. Two
  scroll lurches excuse each other when theirs are the only two frames that carry a gain (a value that jumps
  500 px as the scroll passes 150 px and jumps back when it returns). A grab pop in the step a press lands
  in is not examined, and one of up to 2.5 times the pointer's step passes under a drag. A value read off the
  drawing that jumps as parts come and go (an unweighted centre of grains that die one by one) fails: weight a
  centre by what is drawn, and see Measured.
- A value that is NaN or Infinity in a frame is for `values`, and a stepped value is for `stepped`.
- When the page's clock is whole frames, the gate prints a `note:` line: it cannot read between them.
- The line: `suddenJumps: <name> moves <d> in the frame after <ms> ms, and <d2> in its first half; no
  cut marks it`.

**Stepped (`stepped`).** Motion held in drawings on purpose (cel on twos or threes, stop-motion, a
sprite) is judged at its drawing rate, not as a row of pops.

- Name such values in the page's own state: `window.__state()` returns `stepped: ["frame", "angle"]` beside `values`. A
  copied bar names them in its `trace.json` `stepped`. Each must be a value the page reports, it must change over the
  frames the rules read, and it must move an object in `__state().objects`.
- A value that a page names, with no recording behind it, must hold its drawings. When a typical one is shown for a
  single frame, the value is smooth motion and fails: "stepped: `<name>` changes in every frame, so it holds no drawings".
- A drawing is a run of frames within the still tolerance of each other: a ten-thousandth of the
  value's range over the frames read, its one lowest and one highest frame left out, so one wild
  frame cannot merge drawings. Most rules find a value's still tolerance this way, smooth or stepped. The
  search for the end of what an input started, and for a steady speed, takes the same share of the whole
  range it reads, wild frame included. A
  rest is a drawing held 3 frames or more, and at least 3 times as long as the typical drawing
  beside it (the lower median of up to 3 drawings on each side). So a rest is long next to its own
  drawings, at any drawing rate, and a steady train of equal holds has none. Slow drawings beside
  fast ones (threes into ones) are not rests.
- For the pop checks, a rest is a drawing shown 250 ms or more, the first drawing of the frames
  read (the page opens on it), or one that holds to the end of the frames read (the span and 4 s
  more). Below four drawings a second, motion stops reading as continuous, so a jump between two
  rests is seen as a jump. So a pop in the first drawings after load leaves a rest. A first drawing
  shown under 250 ms is a rest only to the teleport line, and only toward a rest: a loop read from
  mid-motion opens on a drawing whose motion runs on into the cycle's own holds.
- A hold is a drawing shown 100 ms or more and at least twice as long as the typical drawing on
  each side of it (the lower median of up to 3 drawings, each side apart): the held drawing that
  also ends an overshoot chain. A slow drawing among slow ones holds nothing, so threes and fours
  keep the spike test. A side with no drawings counts for nothing. For the pop checks, neither does
  a side that the start or end of the frames read cuts short of 3 drawings: a loop read from a hold
  has none of the drawings before it. A moving step has no hold on either side.
- Every step from one drawing to the next is judged across the boundary frame: from the object's
  box in the last frame of the drawing before to its box in the first frame of the drawing after.
  A step has two parts, each in lengths of the object. Its position part is how far the box's
  centre moves, over the longer side of the bigger box. Its size part is how much the width or
  height changes, over the longer side of the smaller box. When the value's own box coordinates
  fit (the slopes the objects rule fits), each part is the value's own share, so another value
  that moves the same box adds nothing to it. When they do not fit, each part is the box's change
  less what the object's other values whose coordinates fit explain across the same two frames:
  a squash judged on its width is not charged with the fall it lands from. A `ratio` with
  no fit is read the same way to tell whether it leaves its box as it is. The lengths are always
  the real boxes'. A step's speed is a part in px over how long the
  drawing before it was shown, or the drawing after it when the one before is a hold, so a long
  hold never makes a step look slow. Motion before the first rest, motion with no rest and moving
  holds are all judged.
- The three tests below run in the envelope rule and in Gate A's sudden jumps, with the same
  exemptions as any pop. A step that a cut or an input window exempts is not judged, and no other
  step is compared with it.
- Spike (position parts and look values): a run of one to three steps in a row is a pop when each
  step in it is more than 3 times as fast as the faster of the moving steps just outside it (the
  one before the run and the one after it), and the run is a quarter of a length or more in all.
  So two big steps in a row cannot shield each other. A run of two or three is made of moving
  steps, with a moving step on each side. One exception, for position parts only: a run of two or
  three that goes out and comes back (its last step runs against its first, and it ends within half
  of its largest offset from where it started) may sit next to a hold, and is compared with the
  moving step on its other side alone. So one drawing set the wrong way and back just before a key
  hold fails, and a slow-in whose two big last drawings run into a key hold passes. The way back is
  read as for an excursion below. A look value's run always needs moving steps on both sides. A
  single step out of a hold or into one is compared with the moving step on its other side alone.
  A single step between two holds that are not both rests has no moving step beside it: it is
  compared with the steps just past the holds (the step into the first and the step out of the
  second, each when its hold is not a rest), since a hold under 250 ms still reads as part of the
  motion around it. Its speed is timed by the shorter of its two holds, so a snap from a short hold
  into a long rest is judged too. So a snap of 0.9 lengths between two 117 ms holds in a creep of 2
  px a drawing fails. With no step to compare, there is no spike test.
  A creep of 1 px a drawing on a 40 px object is 0.025 lengths, so it never pops.
- Teleport between rests (position and size parts): a step of more than one length between two
  rests is a teleport. Here a hold counts as a rest too, so a jump between two holds of 100 to 250
  ms is judged on this line. So a slideshow, a two-pose bob bigger than its object, a 40 px dot that
  snaps to 400 px and a 2-length snap between two short key holds fail. A move from rest to rest
  through one or two brief in-betweens (each shown under 100 ms) is judged on the same line: its position part by its largest step, its size part
  by its net size change from rest to rest. So a smear drawing between two holds passes, and a
  size snap through an in-between fails. A 12 px eyelid that shuts on a 24 px eye moves half a
  length, so it passes.
- Out and back (position parts): a step out, a brief drawing (shown under 100 ms), and a step that
  comes at least half the way back form an excursion when the path resumes. The way back is read
  in the value's own units when its box coordinates fit, else by the box's centre. The path
  resumes when the steps just before and just after the excursion, each counted only when it is a
  moving step, go the same way, or neither moves. An excursion longer than one length is a
  teleport. A shorter one is a pop when its step out is a quarter of a length or more and both its
  steps are more than 3 times as fast as the moving steps outside it. A turn (a bounce, a yo-yo, a
  walk's turnaround) and an alternation (a shake, a flicker, a wobble) are not excursions.
- Size parts get the teleport line only: a squash, a smear, a blink by `scaleY` and a sparkle that
  pops in are shape changes by nature.
- A value that changes the look, not the box (`opacity`, `deg`, and a `ratio` that leaves its box
  as it is over the whole run), is measured in its own unit: a change of 0.25 `opacity`, 15 `deg`
  (the shorter way round) or 0.25 `ratio` is one length. Look values get the spike only: a blink,
  a cursor flash, a clock tick and a layer swap are on/off changes by nature. An `index` value (a
  sprite frame, a count) never pops: a frame swap is a pose change by nature.
- Gone gaps: a gap where the object is gone (a 1 by 1 box, or a box wholly outside the viewport)
  that is shorter than 100 ms is bridged, so the step is judged from the last drawn drawing to the
  next. A gap is not bridged when the box leaves through the viewport's edge: a wrap off screen is
  honest. A step into or out of a longer gap is not judged, and no other step is compared with it.
- At each step the gate tries the teleport between rests first, then the excursion, then the
  spike, then the single step between two holds, and reports each value's earliest pop:
  - `envelope: <name> at <ms> ms jumps <L> of its object's length in <n> drawing(s), <r> times the
    drawings around it; that is a pop`. A run is reported at its first step, with its whole length
    and its smallest step's ratio. A short excursion is a run of 2, with the length of its step
    out.
  - `envelope: <name> at <ms> ms jumps <L> object lengths between two rests; that is a teleport`.
  - `envelope: <name> at <ms> ms jumps <L> object lengths and back in one drawing; that is a
    teleport`.
- Every other rule reads a stepped value as its pose line: a line that reaches each drawing when
  the next one starts, so it never moves before the drawings do. Into a rest it glides over one
  drawing's length, then holds. The time-step budget, the choreo interrupt test, a sim body's speed and a
  tapped page under reduced motion are read from the drawings themselves.
- On a live or scroll page the input drives the motion, so a stepped value reads as its drawings
  while it does: from the input's first sample until the values rest after the last one. The input
  rules judge each such value that moves an object, is not an index and follows the input, and the
  pop checks leave it to them from the press (on a scroll page, the first sample). The pop checks judge every other stepped value there too.
- A value that is an index or a count (a sprite's frame number, a ticking counter) is no motion
  channel: trace what it moves instead. A page may report one with the unit `index`, and name it in
  `stepped` with its object.
- The page's own list is read once, as the page opens. Keep it the same in every frame.
- Known limits. A page with more than 30 drawings a second, or a grid finer than the motion crosses in
  a frame (8 px under a drag of 500 px a second), holds no drawings, so it fails named or not: draw
  it on twos, or report the smooth value. On a live page `releaseSpeed` compares single frames, so
  a stepped value fails it when a drawing lands in the drag's last frame and holds in the next. A
  snap between two held states of up to one object length, or of a turn, passes. So does a place
  given the unit `index` that jumps out and back within 3 frames.

**Objects (`objects`).** A page that reports objects in `__state().objects` reports a whole record
in every frame the rules read. Each object is `{ box: [x, y, w, h], moves: [value names] }`, has a
box of finite numbers at least 1 px wide and high in every frame, and is in the record from the
first frame. Each name in `moves` is a value the page reports, and no value moves two objects. A
page that reports no objects passes.

- An object may set `halo`: how far its ink spreads past its box, in px (a shadow, a glow, a blur, an
  outline, an SVG stroke, a glyph's overhang). It is 4 unless set, and a finite number of 0 or more.
  It counts for at most 16 px or the object's length, whichever is larger.
- An object that a clip hides (`overflow: hidden`, a mask) is gone, and reports a box of 1 by 1. A box
  wholly outside the viewport counts as gone too.
- The gate fits each of the object's box coordinates (centre x, centre y, width, height) on all the
  values in its `moves` together, by least squares over the frames where it is drawn. A coordinate
  fits when the fit explains 81% of its variance or more. A value has no fit when no coordinate
  fits, when it changes in fewer than 3 frames, or when it moves together with another value in
  `moves`. On a scroll page the object is fitted twice, in the viewport and with the scroll added to
  its centre y, and keeps the one where its centre y travels less over the run.
- A value in unit `px` moves its box. A `px` value with no fit fails when, in every frame where it
  changes, all four box numbers change by 0.5 px or less: "objects: `<name>` changes but its
  object's box does not follow it". A value listed under a still box fails here. An ambient object
  is left out: one whose box, grown by its halo, covers more than half the viewport in a frame where
  it is drawn. A background that pans inside its still box changes its look, not its place.
- A box spike has a cause. A box whose centre moves more than 1 object length (of the bigger box) in
  one frame, and more than 3 times its largest centre move in the 3 frames on each side, needs a value
  in its `moves` that changes in that frame and is not an `index`: "objects: `<object>` jumps `<L>`
  object lengths at `<ms>` ms with no value in its moves changing". Steps to or from a gone box are
  left out, and so is a frame at a cut. On a scroll page the move must be a spike in both frames of
  reference. Steady fast motion (a flicked cursor, confetti) is no spike; a still box that jumps and
  holds still again is.
- The cause must explain the jump. A changing value whose box coordinates fit (the slopes above)
  causes only its own share of the move. When every value that changes there fits, the move less
  their shares is judged again on the same line, in the frame of reference the fit kept: "objects:
  `<object>` jumps `<L>` object lengths at `<ms>` ms more than the values in its moves explain". A
  value with no fit that changes there causes the jump, since what it does to the box cannot be
  told. So a box that jumps sideways while its one value bobs it up and down fails.

**Measured (`measured`).** A value read off the drawing, such as the box around 24 cards on one canvas or the centre of
a cloud of grains. It turns and jumps when a card comes, goes or takes over an edge, though no body moves that way. So the
motion rules cannot judge it.

- On your own page, do not report such a value. Report what moves: each card's own position, or the one number that drives
  them all. Give each part a box in `__state().objects`, and the `objects` and `drawn` rules judge the boxes.
- A copied bar may need one, because it is what could be measured on the original. Its `trace.json` names it in `measured`.
  No rule judges how it moves then. The recording is what judges it, in the example check, frame by frame.
- Each name must be a value the page reports ("measured: `<name>` is not a value the page reports"), and a channel in
  `trace.json` must `read` it ("measured: `<name>` is in no channel of trace.json, so nothing judges it").
- At least one value that is not measured must move ("measured: no value moves but the measured ones").
- A measured value still says when the page moves. It must come to rest where the page does, its starts count as piece
  starts in a sequence, and it must be a finite number from the first frame that holds it on. A measured value read off parts
  that loop, such as the box around a bobbing dot, loops with them and need not rest.
- Known limit: a choreo page with one move of its own passes as a sequence when a measured value starts at other times, since
  one number that drives five rows looks the same.
- The gate prints the names in a `note:` line. A body's own value in `measured` hides its faults from every motion rule. The
  gate cannot tell, so read that note.

**Drawn (`drawn`).** The screen moves only when a value the page reports does, and the boxes a page reports in
`__state().objects` hold what changes on screen.

- A still page is still. While no value moves and the input holds, for 8 frames or more, nothing on screen may move: the
  gate takes screenshots there, 19 and 29 frames apart in turn (farther apart on a page that is still for over 5 s in
  all), and looks closer at the three largest changes of more than 64 px. It is motion when three steps of 2 frames in a row
  change the picture in the same place. So a part that slides, fades, turns, pulses or drifts with no value behind it
  fails: report a value for it. A change that comes at once is no motion: a label that swaps its text, a reply that
  streams in word by word, lights that flip, a caret, a counter, a cut.
- A value rounded to its unit's floor or finer (0.5 px, 0.001 scale) still moves a little after its last step, and before its
  first, with no number to show for it. Those frames are left out: as many as the value took over its 8 steps next to them, 60 at most.
  One rounded coarser hides motion that a person can see, and fails.
- What the page says no value moves is left out: the inside of an object with `moves: []`, and, on a page that names a
  part in `unjudged`, every still stretch. A `note:` line lists both, since no rule judges how they move.
- Under `?seek`, draw each moving part. On a page that reports no objects, a page whose values move must show it: when the
  screen does not change where any of its first 6 moving values is farthest from its start, or on the way there, nothing
  is drawn, and it fails. With objects, each box is checked as below.
- The live page is looked at too, where `?seek` may leave a part out: when it has come to rest (`loopStopsAtRest`) and
  under reduced motion (`reducedMotion`). A spinner that turns on by a CSS animation there fails.
- Known limits of a still page. A part that moves only while some value moves is not told from that value: a second part
  of one transition, and anything beside a loop that never rests. The same goes for one that moves only in the frames left out beside a rounded value. A page with no objects gets a `note:` that says so; with
  objects the pairs below catch it. A value that is never drawn passes beside one that is. A part held in drawings (3
  frames or more each) reads as swaps, and so does a creep by whole pixels (`left` or `width` at about 30 px a second or
  less). A part that moves and is back within about half a second can fall between two screenshots (longer on a page
  that is still for over 5 s in all), one that changes 64 px
  or less is not looked at, and one that starts after the frames the rules read is not seen.
- Known limit the other way: digits that change every frame (a stopwatch in hundredths) or text typed faster than about
  30 letters a second read as motion. Report the count as an `index` value, or name the part in `unjudged`.

The rest reads the boxes of a page that reports objects.

- The gate compares 24 pairs of frames under `?seek`. At least 8 are spread evenly over the frames
  the rules read. The rest are at events, in this order: each cut; an object that goes gone or comes
  back, the bigger box first; one pair for each object that is slow all the way; one for each other scene an object is slow in (half of
  the pairs still left stay for what comes next, when there is that much of it); then box jumps, scrolls and stepped
  drawing boundaries (at most 16 boundaries), the largest box move or scroll first. On a tie, the
  earliest comes first. A cut's pair is the frame at or before it and the next frame. A scene is the frames
  between two listed cuts, or the whole read when there are none. A slow
  object's box moves in the scene, but never more than 2 px in one frame: its pair is a frame and the first later
  frame at the same scroll position and in the same scene, up to 30 on, where its box has moved more than 2 px. Every other pair is two frames in a row. The gate seeks the page to each frame right before it screenshots it,
  at 1 pixel per CSS px.
- A pixel changes when one of its colour channels moves by more than 8 of 255. Inside the own box
  (not grown) of a solid object that changed, the ghost and tightness tests count a change of more
  than 2 of 255, so a faint or fading object still shows its change. Boxes and pixels meet at pixel
  centres.
- Each object's box grows by its halo. An object changed in a pair when a box number changed by more
  than 0.01 px, it went gone or came back, or a value in its `moves` changed. An object with
  `moves: []` counts as changed in every pair, since no value says when it changes. A changed pixel
  is covered when the grown box of an object that changed holds it. A still box whose object did not
  change covers nothing, and a gone box adds nothing.
- A grown box that covers more than half the viewport is ambient: a moving background, a full-canvas
  glow. The changed pixels that only ambient boxes hold are grouped into clusters: the viewport is
  cut into 4 by 4 px cells, a cell is on when one of its pixels changed, and on cells join when the
  cells around them (one cell out, diagonals too) touch. A cluster is compact when its on cells fill
  at least 25% of their bounding box and that box covers less than 25% of the viewport. With one or
  two clusters, a compact one is stray: a teleport or a spot no object reports. Three clusters or
  more, and a cluster that is not compact, are the background's own change.
- In a pair with three clusters or more, or where a solid object's grown box overlaps a cluster that
  is not compact, the object is not judged for ghosts or tightness. An object not judged in any pair
  where it changed (its box, a value, or gone) gets a note, not a failure: "drawn: `<object>` could
  not be judged: the background changes around it in every sampled pair". A lie over a background
  that changes everywhere, or in many patches, is not judged.
- A pair fails when more than 1% of its changed pixels, or more than 64 of them, are stray: covered
  by no box, or in a compact cluster: the objects do not cover what the page draws.
- A pair fails when an object's box moves more than 2 px (its centre, or its width or height), goes
  gone or comes back, and no pixel changes where it was or where it went: its grown box in that
  frame, less the grown boxes of the other solid objects that changed. A side those boxes hide wholly
  is skipped, and a gone side has no box, so a step to or from gone is judged on its drawn side
  alone. An object whose own box lies inside the other changing objects' grown boxes moves with them
  (an eye in a nodding head) and is not judged in that pair.
- A fade's last step may change nothing on screen: an object all but invisible in the frame before
  it is gone. So when an object goes gone or comes back, nothing changes where it is drawn, and its
  gone gap lasts 100 ms or more (or runs to the edge of the frames read), the gate also compares the
  gone frame with the frame on the drawn side, up to 30 frames away, where the object's record
  differs most: each value in its `moves` by its share of its range, and its box by its move in
  object lengths. A shorter gone gap gets no such frame, wherever it sits: its step is judged on its
  pair alone, so a fade into a gap under 100 ms must change something at its last step. One gap
  remains: a box reported gone for 100 ms or more while the object is still drawn, within 30 frames
  of a change in its record, is compared with that change and passes.
- A box must be tight. The changed pixels a solid object alone holds (inside its grown boxes, outside
  the other changing objects') must come within a quarter of what they span along that edge's axis,
  plus 1 px, of both edges along its longer side (top and bottom for a box as wide as it is high or
  wider) and of one of its other two edges, in the box of the pair's second frame (its first when
  the second is gone). The allowance is measured on what is drawn, so it does not grow with a box
  reported too big: a box more than 1.5 times what it draws fails. A halo adds nothing to it, since
  ink in the halo lies past the edge and reaches it. The box is clipped to the viewport: an edge
  the viewport cuts off is not judged. When less than half the box shows across the cut, neither
  are the two edges across it (the left and right edges of a box cut at the top or bottom, and the
  other way round): a round object shows its widest part only once half of it does. A box from
  `getBoundingClientRect()` half off screen passes; one too big on its on-screen side fails. A box
  too wide across a cut that leaves less than half of it on screen passes.
  Each event pair where its box moves and it is judged must pass. An object in no such pair passes
  when, over the pairs where it changed (its box, a value, or gone) and is judged, each of those
  edges is reached in some pair. A pair where it holds no changed pixel tells nothing, and an object
  whose own box lies inside the other changing objects' grown boxes is not judged. An inflated box
  that hides motion inside it fails, and so does one box for a body whose arm alone moves: report the
  arm as an object of its own. One gap remains: an inflated moving box can hide a second mover
  travelling inside it.
- A listed cut must be a scene change or a small cut inside the objects. The gate reads it over two
  frame steps: its pair, and the step into the pair's first frame, since a page may switch its scene
  at the cut or after it. It is a scene change when the larger change of the two is more than half
  the viewport, or more than 3 times the most pixels any pair away from the cuts changes (the ratio is not used on
  a page where no such pair changes at all, so a cut there is a scene change only by its share of
  the view). Any other cut (a part
  that snaps into a slot, a light that flips colour, a panel that appears in one frame) is a small
  cut: it must change some pixels, and in each of the two steps the pixels outside every object may
  be no more than the stray allowance above (1% of those changed, and 64 px). The objects counted
  are the ones that changed in that step, drawn in either of its frames: the frame before the cut
  and the cut frame. A small cut that reaches the background fails, and so does one declared on a
  frame where nothing changes. Neither step is judged for anything else, whichever pair it is
  sampled as. One gap remains: a page that reports no objects is not read for its cuts, so a small
  cut there passes whatever it changes (reading it would turn red the tracked bars that declare cuts
  and report no objects, until they report objects).
- Known limits of a listed cut. A cut listed in the middle of ordinary motion hides a teleport inside the moving part's
  boxes (a 167 px skip in a slide), and one cut excuses a jump of every boxed part (a cut on a light that
  excuses an 80 px jump of a card). A scene change is 3 times the most any other pair changes, so on a page
  whose other motion is slow or small any glitch counts as one. A cut on a frame where nothing changes
  passes on any moving page, and its exemption of the step into it and the step out of it hides a teleport there. Only the
  first 16 cuts are read, though every listed cut exempts its frames, so a glitch behind the 17th cut of a
  ticker passes; 13 cuts listed on a stutter's catch-ups pass; and a 2-frame full-view white flash with both
  edges listed passes. On a page with 16 cuts or more the cuts take every pair the gate picks, so a slow object gets none
  and may slide in its box over a drawing that stands still. A slow object that never moves more than 2 px between two cuts gets no pair of its own, so its
  box may drift there over a drawing that stands still. A title that fades in behind a cut over a gradient can fail as too big
  a box, because the first faint frame changes only some of its rows by more than 2 of 255: over a flat colour it passes. A cut's
  time is read to 0.01 ms, so one rounded to whole ms can land on the frame before. A dip to black has no form that passes:
  listed, its cut changes too little, and unlisted, its veil is a slow pulse. A change of one frame in a place no object
  reports is seen only when one of the pairs meets it. A 3-frame blink whose second cut falls in the first cut's onset window fails the
  envelope.
- A pair may span a scroll, on a page that scrolls itself under `?seek`. A box counts as moved,
  changed, gone or back only when it does so in both frames of reference, so a fixed header and an
  in-flow card both hold still across a scroll, and each side of the first frame counts both where
  it was in the viewport and where the document carried it. A pixel counts as changed only when it
  differs both in viewport coordinates and after shifting by the scroll's change. A pixel whose
  shifted source lies outside the first frame is not judged, nor is one whose shifted source lies in
  the grown box of an object that holds still in the viewport and changes no value (the page there
  was hidden under it),
  nor one within the scroll's change, in its column, of a still pixel: one the same in viewport
  coordinates that the scroll did not carry, such as a fixed or sticky header. A pixel is not still
  when it, or the pixel it is compared with across the scroll, lies in the grown box of an object
  that moves in that frame: the difference is the object's own.
- Inside the grown sides of an object that moves across a scroll, a pixel counts as changed when it
  differs after shifting by the scroll's change alone, or, when its shifted source lies outside the
  first frame, in viewport coordinates alone; no still pixel near it hides it. A fixed flipbook over
  a flat background, which matches itself across the scroll, and a parallax card, which moves with
  neither frame, change the two frames in different places. Where the document carried such an
  object's box in the first frame wholly off screen, that side is not judged for ghosts: on a flat
  background its old place shows no change, and where the scroll took it cannot be seen. The page
  must be scrolled to the same place on every load at a given time.
- So every drawn thing that moves has a box. An effect that no value moves is an object with
  `moves: []`, and a background that moves on its own is an object too, with its own box.
- The rule prints the first pair for each cause: one line for pixels outside every object, one for
  each object that moves where nothing changes, one for each object whose box is bigger than what it
  draws, and one for each cut that changes little.
- Known limit: a correct row of objects that slides, each step longer than the gap between them, can fail as a box bigger
  than what it draws. The front edge of one lands where the one ahead just was, so the change there is not its alone: a
  carousel with 40 px gaps that moves 300 px in 200 ms.

**Overshoot (`overshoot`).** Only motion a person caused, and a designed loop's settle, may pass
where it comes to rest and come back, and opacity never does.

- Motion the input drives is left out, from the input's first sample until the page rests after the
  last one, and so is motion at a cut. On a choreo or sim page, each cause's whole sequence is left
  out, pauses included, while a sequence the page starts on load is judged. For an opacity value
  only the time until the input's last sample (on a choreo or sim page, each press's lift) is left
  out, so the settle after a release is judged too.
- The gate reads each value in chains of motion. A chain ends where the value holds still for about
  100 ms (6 frame steps; for a stepped value, also after a drawing held that long and at least twice
  as long as the drawings on each side of it), at a cut, and where the frames end. A move ends where
  the chain ends, where it nearly stops (below a tenth of its top speed) and then speeds up again
  the same way (past a fifth of its top speed), and at a turn after which it swings back more than 3
  times its last swing, or, in a chain that does not end held where it started, goes farther from
  where the move started than it has been (by more than the frame step beside its farthest turn,
  since a sharp turn such as a ball's landing falls between frames). So an anticipation dip starts
  the move it winds up, while a shake that grows stays one move. A turn held still for 3 frame steps
  short of the farthest the move has gone ends the move, and so does a stop held that long after
  which the value moves on the same way at any speed.
- An overshoot is a turn of a move that passes the level the move stops at, in the move's
  direction, by more than its unit's floor and more than 2% of the move, then comes back. It is
  measured as a share of the move, from where it started to where it stops: a drawn settle of
  108, 97, 101, 100 passes its rest by 8%. A move the frames cut off before it stops is not judged.
- A move that ends where it started, held there, with its first turn within 500 ms, passes no rest:
  a shake, a heartbeat, a hop that dips as it lands, a ball that bounces lower each time. It is
  judged as pulses. Otherwise each swing past the start, on the far side of the first swing,
  overshoots the first swing: a way home that peaks after 500 ms and settles past home, an endless
  bounce whose next hop starts with no hold, and any opacity value, since opacity never passes where
  it rests.
- A pulse (its first turn is its farthest, within 500 ms, and it comes back at least halfway) is
  no overshoot, and neither is a sway that turns at the same two levels.
- A designed loop (see the envelope rule) may settle past its rest by up to 50% of its move, once
  its lead-in ends, when each cycle holds still (within half its unit's floor) for 3 frame steps: a
  loader's squash, a relay of hops, a breath, a badge that springs in. A one-time spring at load, an
  endless bounce that never holds still, and a loop that pops still fail. Opacity never overshoots,
  in a loop too.
- On an idle page, a value that is no loop and never comes to rest has no rest to pass: wind on a
  treetop, water, a cloud, a float of two sines or of noise. It never comes to rest when, once it first
  moves, it never holds still for 300 ms, read against the stillness of its own motion after its first
  2 s (its lead-in): a slow float's gentle turn, or a big ease at load, makes no rest. Its turns are
  not judged, but those in its lead-in that pass outside the range its run covers after the lead-in,
  its steady trend taken out, by more than a quarter of that range, when the run goes on at least 2 s
  past its lead-in: a spring at load that runs into the drift, or into a creep of 6 px a second, fails.
  Known limits, from a blind review of 54 pages: a spring inside the drift after its lead-in passes,
  however large, when the drift is as wide (a 50 px jump that springs 40% past, in a drift of 40 px);
  a spring so lightly damped that it rings past the read (damping ratio 0.03 or less) passes, as it
  passes the rest rule; an endless bounce whose timing wanders, so the loop sort finds no period,
  passes, while one that keeps time fails as a loop; a spring at load into a creep of 2 px a second
  passes, as it did before, since its move never stops; a drift that starts 10 s or more after load
  is judged by the few seconds it runs and may fail; wind that truly stops for 300 ms or more is
  judged as moves up to that stop; and an opacity value gets no such pass (a flicker that never
  rests fails).
- On a choreo or sim page, the lead-in of a loop a cause started (the value did not move before that
  cause) is a move the person caused: it may pass its rest from the cause until the lead-in ends, as a
  spring does. A loop that moves before the first cause is the page's own, and a tap in its lead-in
  does not excuse its spring.

**The loop stops at rest (`loopStopsAtRest`).** No rAF callback runs in the second after the page comes to rest, and nothing on
screen still moves then: a part that does, on a page whose values rest, has to stop or be named in `unjudged`.

- The page is at rest when no value has moved by more than 0.001 for 150 ms on its live loop, and every value that is no
  loop (on a page with a loop too) has changed by no more than its unit floor in total over the last second. A creep too
  slow for two reads 50 ms apart to see, 0.02 a second, is no rest: it changes a scale by 0.02 in a second, over the 0.002 floor.
- On every kind but idle, the gate plays the input, then waits for the sequence to end, as the `?seek`
  frames show it: a pause inside the sequence (a gate that fades out, a blank beat, then the next
  page arriving) is no rest. There every value but the loops must rest where its `?seek` frames end, within its unit
  floor (0.01 of its range for a unit with none), on either side: a live page that stops in a pause,
  or partway through a fade, with the rest of the sequence never played, fails, even when the value ends where it started
  (a toast that never leaves), and so does one that runs past the end (a panel that flies on past its slot, a badge that grows
  to 3). A page draws its random values from a seeded stream, the same in live play as under `?seek` (reseeded where each
  sequence starts), so a live run lands where its `?seek` frames end. Known limit: a page that draws unseeded random values
  live can fail the rest compare. A spring that bounces or a pop that backs out must land at its `?seek` rest too: a stall at a
  peak fails. A value the `?seek` frames report and the live page never reports (a late element
  that never mounts) fails. A live frame may run longer than 1/60 s, which does not change where a page that has stopped
  lands. A value the gate sorts as a loop may keep
  running: the page is at rest when every other value is, and the loop must pause off screen (see that
  kind's rules).
- Known limits of the rest compare. A value that comes back to where it started cannot be told from one that
  never played: a toast that slides in, holds 4 s and leaves, or fades 0 to 1 to 0, passes when the live
  page never shows it. A unit with no floor gets 1% of its range, so a count-up from 0 to 10000 that stops
  at 9920 passes. The read ends 15 s past the stop, so a toast that holds 16 s on a timer and never leaves
  live passes. The gate waits for the `?seek` sequence to end, so a live beat more than about 1.1 s longer
  than the seeked one (a reply that waits 2.4 s live and 1 s seeked) reads as mid-beat and fails. A fling
  whose exponential tail moves less than 0.001 px per 50 ms counts as quiet while the page is still 0.01 to
  0.02 px from its snap, and a spring that ticks 0.0001 px for 3 frames past its rest counts as moving, so
  both fail. A chip that hops 3 px every 1.2 s beside a loop passes, because the quiet second between hops
  reads as rest.

**Live checks run side by side.** The checks that wait on a live page (the time step, rest, the off-screen pause, the
resume, the console) play up to three pages at once. One that fails is played again alone, and that second run counts; when
it passes, the first failure is printed as a `note:`. Known limit: a fault that shows on some loads only (a race) can fail once and pass
alone, so read the notes. An error in the console fails the page after one run.

**The console stays clean (`consoleClean`).** No error, warning or uncaught error, on the `?seek` run or the live run. The live run is read to the
end: until the page rests, or for the first 3 s of an idle page.

**Reduced motion (`reducedMotion`).** A scroll page has its own version of this rule, in `scroll/rules.md`, in place of this one. Input still answers, the target is reached in 1 frame, and the still frame is
not the blank start state. A loop is no value that answers the input: it holds still under reduced motion, whatever the input does to it, as far as the loop explains the motion. A value the input also moves by more than the loop's own swing (it differs from the same page with no input by more than the loop's range over one period) still answers, loop or not. A loop that begins at the release differs from that page by its own swing at most, so it holds still.

- The page under reduced motion is held to the same as the page without it: an error or a warning that only it logs
  fails, and so does a value it never reports, or one that is NaN or missing in a frame. Such a value has no other
  reduced-motion check: its silence is not stillness.
- The live page under reduced motion plays the input too, and does what `?seek` shows there. An error or a warning that only
  it logs fails. So does a value that is NaN or missing there, or that never comes; one that answers under `?seek` and
  never there; one that still moves 500 ms after the input where `?seek` holds it still from the end of the input on; and a part of the screen that
  still moves then with no value behind it. An idle page is read there once it rests.
- Under `prefers-reduced-motion: reduce`, a value may change only in the first frame and in the
  frame the input changes or the one after it (on a choreo or sim page, also where it enters or
  leaves a held state, below).
- A value that moves with the input without reduced motion also moves with it under reduced motion.
- Known limits of reduced motion. A live page may change nothing more than a frame after the input changes,
  so a toast that holds 4 s, appears in one frame 0.3 s after the release and leaves in one frame after its
  hold, as a choreo page may, fails. A choreo or sim page that starts by itself has no cause whose held state the gate reads: a toast
  it shows 1 s after load for 5 s fails when reduced motion shows it for that long, and passes when reduced motion never shows it.
  A value that answers in the frame of the input's first sample (a thing that shrinks as it is pressed, with no hover before it) reads as one that does not answer. A loop must hold still, so an opacity pulse that keeps running because
  Motion's own reduced setup (`<MotionConfig reducedMotion="user">` drops transforms and keeps opacity)
  fails. A value that still fades just after the input ends under `?seek`, as a scroll page's may, is not looked at for rest on the
  live page: a fade that never ends there passes this rule.
- On a choreo or sim page the gate instead plays the input with its last cause played once more,
  500 ms after its sequence ends, with and without reduced motion. Each value ends every caused
  sequence, the repeat's too, where it ends without reduced motion (within its unit floor or 2% of
  its range). A value already at that end, as in an entrance shown finished, a replay or a shake
  that comes back, need not move; a second cause must still answer as it does without reduced motion.
- On a choreo or sim page, a sequence that ends where it began but holds a value somewhere else for
  500 ms or more, as a toast does, shows that held state under reduced motion for as long as it
  holds. It may enter it in one frame, from the cause until the hold starts, and leave it in one
  frame, onto the sequence's end, from when the hold ends until the sequence ends. A replay, where the value goes back to its first frame from a start elsewhere and
  plays its way back, may be skipped.
- The blank start state is a start that the page leaves and never comes back to without reduced
  motion: an entrance. The last frame under reduced motion must not be that state. An angle (`deg`)
  comes back after a whole turn. A loop has no start or end state to show when its start state lies inside
  its own swing, so the check leaves it out, a ticking hand and a marquee too. A value that fades in from
  a start outside its swing and then loops (a fade-in, then a glow) is an entrance, and the check judges it. A marquee is a value that moves at one steady speed over its last 500 ms,
  and it counts only when it came to its speed from rest: one that never moved faster than it moves
  now. A slide-on that comes down to a slow drift is an entrance.
