# Choreo: rules

Read `../rules.md` first: its rules hold for every page. The rules below are the extra ones for choreo pages.

A choreo page plays a sequence after a cause: one tap, scroll or load starts pieces that move with
offsets, and the last piece lands last.

**The cause.** A copied bar plays the input in its `trace.json`. Each press of a pointer input is a
cause, and so is each burst of scroll ticks (ticks less than 250 ms apart). A bar whose input is
empty starts on load. Any other page gets a tap at the viewport center 250 ms in, or 250 ms after its
load motion ends; when no value answers the tap within 15 s, the page starts by itself and the
gate judges its load motion. The rules read to 1000 ms past the end of the last cause's sequence, and at least 5000 ms past its stop. The gate looks for that end up to 15 s past the stop: a value still moving there fails `span`. A page that starts by itself is read the same way, with the load as its stop, at 0 ms.

**Loops.** A loop is not a piece of the sequence: the interrupt leaves it out of its rest test (a loop has no rest), but a
second trigger may not make it jump either.

**A second trigger may not jump or freeze a piece (`interrupt`).**

- The gate finds each piece start: a frame where a value starts to move after holding still for 3
  frames, after a cause and before the next. Starts within one frame of each other are one.
- Fewer than 2 piece starts after every cause fails: one onset is not a sequence.
- For each piece start that comes after the cause's lift (at most 8, picked evenly), the gate plays
  the same input with the cause played once more, 8 ms before the start, and again in another run
  8 ms after it. The repeat is the cause itself: the same press at the same spot for the same
  length, the same scroll tick, or a center tap for a load.
- No jump: no value moves more than 2.5 times its largest frame step without the repeat, plus 1% of
  its range, in one frame (a cut in `trace.json` is exempt). A loop is read for this too: a page that
  restarts a breath's lead-in or a bob's phase on every tap snaps the loop in one frame.
- Nothing stuck: each value comes to rest, and its rest is one the page also reaches without the
  repeat, within 2% of its range or its unit's floor. Those rests are its start before the cause,
  its end after the sequence, and its rest after a repeat played 500 ms after the sequence ends.
  That run, and the run that presses a control (below), play the input up to the cause they are
  about, and no later cause (a recorded second tap soon after the sequence ends does not cut or
  empty them); each reads until the page rests, the sequence's length and 1 s past the repeat, or
  up to 15 s past it when the page is still moving there, so a control whose own answer outlasts the
  sequence by more than a second is read whole. A run with no frames is a `note:`, never a failure of
  the gate. The runs around a piece start play the input up to their cause too.
  A page may turn the sequence back, carry it on, or ignore the repeat. A rest anywhere else is a
  piece frozen halfway.
- A control the sequence brings under the cause's spot: the gate reads the element under the spot
  (`document.elementFromPoint` on the `?seek` page) when the cause lands and when the repeat lands.
  When they differ (a close button that rides the moving piece), the repeat is a press on that
  control, and the page may answer it as it should, as a deselect that keeps the zoom. The gate
  plays one more run: the input with the repeat moved to the centre of that element's box, 500 ms
  after the sequence ends, where the control rests, else where it rode. That run's rest joins the
  rests above. A page whose control freezes a piece when pressed mid-move still fails: the rest
  it reaches when pressed at rest is not where it froze. Known limit: a control drawn on a canvas is not an
  element, and a control inside a shadow root or an iframe is not seen either (the hit test stops at an open shadow host and at an iframe), so the gate does not see them, and such a page fails with a piece stuck halfway.
- Known limits of the control runs. A value that only the control moves (a row that collapses on delete, a
  like that fills, an add to cart) has a jump bound of its clean run's largest step, often 0, so it fails: a
  row collapse of 5.388 px in one frame against 0. The rest press lands at the centre of the control's box.
  It misses a control that depends on where it is pressed (a scrubber: the thumb rests at 440), a ring's
  hole, a control off screen and one that is hidden, so those pages fail; and the page's background counts
  as a control, so a frozen sequence behind a floating button whose centre hits an unrelated button passes.
  A control at opacity 0 still takes the press and excuses a frozen sequence. A value the page reports only
  after a press is not checked. A rest is matched value by value, so a split state (some pieces docked while
  the others finish, a backdrop gone while the panel opens, one bar out and two never arrived) passes. A
  stalled answer from the control matches its own toggle run: a second tap that fades a toast out only to
  0.5 passes. A peek that holds 2.5 s at rest becomes a reference rest when it is pressed mid-move, since the
  run that presses it there is read for the sequence's length and 1 s more, and a page that is still at the
  end of that is at rest. The hit test reads the exact press time, not the
  last drawn frame as a browser does, so a page that hit-tests its last drawn frame fails.
