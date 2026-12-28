# Sim: rules

Read `../rules.md` first: its rules hold for every page. The rules below are the extra ones for sim pages.

**Tweens (`tweens`).** A sim page's control may act out its meaning with a keyframe tween beside the
bodies (a tile that bobs or shakes as it is tapped), and `energyFalls` leaves it out. Only a sim
page may name tweens: on any other kind a non-empty `tweens` fails with `tweens: only a sim page may
name tweens`. A CSS `ease` segment ends at
zero speed and the next starts at 0.4 of its mean speed, which reads as a bounce that rises, and a
kick at a body's apex looks the same, so the name is guarded.

- A copied bar's `trace.json` may name values in `tweens`. Each must be a value the page reports, it
  must change over the frames the rules read, and after every cause it must end where it was just
  before that cause (within its unit's floor) and hold still there for 3 frames. A thrown body lands
  elsewhere, so it cannot be named.
- Inside each cause's window the value's peaks (its local extremes, as distance from home) never
  grow: a bob has equal peaks, a shake falling ones. A later peak further from home than an earlier
  one by more than the unit's floor fails (`swings further from home`), so a body that hops 10, 20,
  then 40 px and lands at 0 each time cannot be named to hide a rising bounce. A peak within the
  floor of home is noise and does not count. A small dip before a larger swing (an anticipation)
  reads as a swing that grows, so it is left out.
- Each cause is judged from its start to the next cause. A tween the next cause cuts off while it
  still moves is not read at its end, and the next cause's tween must come back to where this one
  left. The last cause's tween must be at rest where the frames end.
- Every other rule still reads a named value: the envelope (a named tween that pops still fails),
  overshoot, values, `restsInTime` and reduced motion. A page whose only `px` or `deg` value is named
  has no body and fails `energyFalls`.
- Known limits of the tween guard. At 60 fps a shake with equal peaks reads its peaks up to one frame's
  travel apart, so it can fail `swings further from home` (a linear shake whose peaks read 8.333 then 9.167
  px fails, and so does one that reads 28.252 then 29.953 px). A shake that ramps up by design (1, 2, 4 px)
  fails the same way, named or not (0.989 then 1.946 px). A named body that gets a push in mid-air which
  raises no later peak passes (a push of 5.556 or 8.889 px of speed in one frame).

A sim page moves bodies by physics after a cause: a tap or release throws, drops or breaks
something, and gravity, bounces and drag carry it to rest.

**The cause.** As on a choreo page: a copied bar plays the input in its `trace.json`, each press and
each burst of scroll ticks is a cause, a bar with an empty input starts on load, and any other page
gets a tap at the viewport center (or is judged on its load motion when nothing answers the tap).
The rules read to 1000 ms past the end of the last cause's sequence, and at least 5000 ms past its
stop, and judge each cause from its stop to the next cause. The gate looks for that end up to 15 s
past the stop: a value still moving there fails `span`. A page that starts by itself is read the same way, with the
load as its stop, at 0 ms.

**Bodies.** A body is a value in `px` or `deg` that is no loop, so `__state().units` must name each
body's unit. A page whose bodies leave the screen or fade out stops moving them there: the value
then holds, and the gate reads it as at rest. Opacity, scale and ratio values get the rules every
kind meets, and `restsInTime`.

**No speed but a steady pull (`energyFalls`).** From the moment each cause stops, for each body:

- A flight is a run of frames moving one way. After its first 2 frames (its launch), no frame may
  gain more speed than 4 times the flight's median change in speed, plus the unit's floor.
  Gravity and a steady push pass; a pendulum's smooth swing passes; a kick in mid-flight fails.
- A bounce never rises: where a body turns back, it leaves no faster than it arrived (the larger of
  its last two frame steps), plus the unit's floor.
- A body that has come to rest does not move again before the next cause.
- A stepped body is judged from drawing to drawing, not from frame to frame.
- A page where no body moves after the cause fails: a sim page needs a body.
- A value a copied bar's `trace.json` names in `tweens` is a control's keyframe tween, not a body: this
  rule leaves it out (see Tweens), and the `tweens` rule guards its name.

**Everything rests within 4 s (`restsInTime`).** Every value that is not a loop makes its last move
no later than 4000 ms after its cause stops.
