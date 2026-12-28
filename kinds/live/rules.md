# Live: rules

Read `../rules.md` first: its rules hold for every page. The rules below are the extra ones for live pages.

A live page answers a pointer as it moves.

**It follows the input (`follows`).** While the pointer drags, a value moves in at least 80% of the frames where the hand
moves. A frame step counts when a change in the pointer's place falls in it (the page sees a sample at the first frame
at or after the sample's time), so a hand logged less often than once a frame, such as a pointer at 30 Hz, does not count
the frames where it holds still: a value that follows it 1:1 cannot move there. A press or a lift alone is not a move. A
press held still, where the hand never changes place, has no move to follow: every frame of the drag counts then.
A stepped value moves in drawings (a dot on a grid): it counts as moving while its drawings keep changing,
as its pose line shows. From the press until the values rest after the last pointer sample, a stepped value that
moves an object, is not an index, and follows a pointer axis is held to the hand in its own drawing steps:

- Its drawing step is the median change of its non-zero drawing steps there. With fewer than 3, only the
  excursion test judges it.
- The hand puts the value at its value before the press plus its gain times how far the pointer has moved since. A
  press inside the object's box moves that start to the press (a thumb that jumps to the press), and the step into
  it is not judged. The gain is the value's fit against the pointer axis it follows (|r| 0.9 or more), read on the
  drag up to the frame before the step once that spans 12 frames and tracks, and on the whole drag before then: a
  step never moves the gain that judges it.
- Ahead: while the hand moves one way, no drawing lands more than 1.5 drawing steps, plus the hand's own travel over
  the drawing before it (times the gain), ahead of where the hand puts it. A drawing taken while the hand holds still
  is not judged here: a spring that overshoots a still hand belongs to the overshoot rule.
- Off: no step's change, less the gain times the hand's change across it, may be more than 1.5 times the largest of
  the drawing step, the hand's travel over the drawing before (times the gain), and the step before it when that step
  was judged and the drawing between the two is shown under 100 ms. So a skip, a backward glitch, a jump that stays
  and a glitch in the release settle fail, and a value that eases on after the hand may grow its steps.
- Rounding: a step taken while the hand holds still across it is not off when it is at most one drawing step more
  than a same-way step next to it, before or after, whose drawing is shown under 100 ms. A grid rounds a spring or a
  glide that moves 1 to 2 cells a frame to steps of 1 and 2 cells (or 2 and 3), so a release spring on a fine grid
  passes. This holds for a step out of a drawing held 100 ms or more too. A known gap: a fault of one drawing step
  there (a skip of one cell that stays, steps that grow by one cell a drawing) passes, and so does a run-away whose
  first big step has an equal step after it.
- Excursions: the out-and-back test of the pop checks runs here too, on the drawings.
- At one step, off is judged first, then ahead, then an excursion. Each value reports its first failing step only:
  `follows: <name> at <ms> ms runs <n> of its drawing steps ahead of the input`, `follows: <name> at <ms> ms jumps
  <n> of its drawing steps off the input in one drawing`, or `follows: <name> at <ms> ms jumps <L> object lengths
  and back in one drawing; that is a teleport`. The envelope rule does not report that value's steps there again.

A stepped value that follows no pointer axis, or moves no object, is not judged by this rule: the pop checks judge it
there instead.

**A release starts from the hand's speed (`releaseSpeed`).** Right after the release, a value that moved in the
drag's last frame keeps at least 50% of that frame's speed, in the same direction. A hand that held still
in that frame (it moved the value less than 5% of the value's largest frame step in the drag, not counting a
step with a cut in it) has no speed
to keep, so that value is not judged: a spring may pull back from rest speed. The release comes right after the last sample
that is down. When a bar's lift is logged later than that by more than 1.5 times the usual gap between its samples (a frame at
least), the hand held its place until the lift, and the release is there. A recording with fewer than one sample a frame is read
over its usual gap in place of the last frame. The rules read a recording's samples on the frames, each at the first frame at or
after its time.

**A regrab mid-settle picks up with no jump (`regrab`).** It runs on the fixed clock. One `?seek`
input holds the drag, the release, and a press held still for 300 ms from 5 frames (83 ms) after
the release, while the page settles. The press lands where the handle is then: the point where the
drag grabbed it, moved by how far each value that follows the pointer has gone since; an axis no
value follows keeps the grab point. The gate tries the handle's spot one frame before the press,
then at the press, and judges the first press that grabs. The press must grab: while the pointer
holds still, a value that was still on its way to rest covers at most 25% of that way (when every
such value already rests, the rule fails: there is nothing to test, unless the handle is gone: see
below). And it must
not jump: no value moves by more than 2.5 times its largest frame step just before the press (plus
1% of its range). The rest, and each value's range, come from a run of the input up to the end of the first press, so a
second press in a bar's input cannot move them. A value follows the pointer when it moves with one
pointer axis during the drag (|r| 0.9 or more). With no such value the press cannot be aimed, and the
rule fails. Known limits: a thing that turns or counts in place (a knob, a number that scrubs) and grabs only where it is drawn
fails, because the press is aimed as if the thing had moved with its value. After a dead-straight drag that is not level, both axes fit
the value equally well, so the press may be aimed along the wrong one: a few px of wobble in the recording settle it. On a fast spring a value within about 3% of its rest at the press can move a
quarter of what is left in the frame before the press is felt, so it reads as not grabbed.

A drag that commits, as a swipe to dismiss or a pass slid through a reader, runs the handle off at
its own speed, and the handle stays gone: there is nothing to settle and nothing to grab. The rule
passes, with a note, when for the object each value that follows the pointer moves (the page's object
record, `__state().objects`) the box was drawn at the grab and is gone (`[x, y, 1, 1]`, or wholly
outside the viewport) in every frame from some frame to the end of the span, and one of those values
moved in the frame the object went. It makes no difference whether the hand lets go after the handle
is gone, or while it still runs (the press then finds it on screen and grabs nothing of it, and the
handle runs on to be gone as it would have). When every value rests at the press, that is the only
way the rule passes; when a press grabs nothing, it is the only way it is not a miss. It fails as
before when the page reports no objects, when a value moves no object, when the handle is drawn at
the end of the span (a spring-back that rests on screen, a handle that stays where it was let go, a
handle that blinks out at the release and comes back), or when the object went in a frame where
none of its values moved. Known limit: the rule does not take a loop's own swing off the value, so a dragged dot that also floats with a 3 px, 0.8 s bob fails the press; report the bob as a value of its own.

**The input.** A copied bar plays the pointer input in its `trace.json`. Any other page gets a
press at the viewport center (640, 360), then a drag along a 300 px curve over 600 ms, one sample
per frame, then the release. The press comes 250 ms in, or 250 ms after the page's load motion
ends when it is still moving then (see the scroll rules). The curve goes right at a steady speed while it dips down and comes
back up, so a page that follows only x, only y, or both, all see a drag. Under `?seek` the samples are `window.__input`, each
`[ms, x, y]` or `[ms, x, y, down]`: the pointer sits at the latest sample, down unless that
sample's `down` is 0, and up after the last sample. Without `down` flags that is one press: down
at the first sample, a move at each sample, up after the last. The rules above judge the first press: the samples from
the first one that is down to the next one with `down` 0. A bar's `trace.json` input may hover before it (samples with
`down` 0, which the page may answer) and may hold a second press. An input that never presses fails `follows`: there is no drag to judge. The regrab input uses the flag, so
a live page under `?seek` must read it. With a bar's own input, the rules read frames to 3000 ms,
the bar's last `trace.json` row, or 1000 ms after the input's last sample, whichever is latest.
Any page, and a bar too, is also read to 1000 ms past the end of the sequence the input starts: the last move of a value that
is no loop, looked for up to 15 s past the input's last sample. So a toast that holds 4 s, a blank beat and the element after it
are read whole. A value still moving 15 s past the input fails `span`.
