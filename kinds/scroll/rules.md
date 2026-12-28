# Scroll: rules

Read `../rules.md` first: its rules hold for every page. The rules below are the extra ones for scroll pages.

A scroll page answers the scroll position.

**Scrolling back reverses it (`reverses`).** Each value that moves while the page scrolls down moves back at
least 50% of the way when it scrolls back to the top. A loop is judged on what the scroll does to it: the page with the
scroll less the page without it. So a breath beside the scroll is not judged, whatever its phase, and a strip that both drifts
and follows the scroll must still come back. A loop with a period counts as moved by the scroll only past its own swing. A
drift that the scroll holds still is read as it stands, up to the last scroll sample.

**A stepped drawing is held to the scroll (`scroll`).** From the first scroll sample until the values rest after
the last one, a stepped value (a flipbook drawn by the scroll) that moves an object, is not an index, and has a gain
is held to the scroll in its own drawing steps, by the checks of the live `follows` rule: its drawing step is the
median change of its non-zero drawing steps there; no drawing taken while the scroll moves one way lands more than
1.5 drawing steps, plus the scroll's own travel over the drawing before it (times the gain), ahead of where the scroll
puts it; no step jumps off the scroll by more than 1.5 times the largest of the drawing step, that travel and the
step before it when the drawing between the two is shown under 100 ms, unless the scroll holds still across the step
and the step is at most one drawing step more than a same-way step next to it, before or after, whose drawing is shown
under 100 ms (a chase of 1 to 2 drawings a frame rounds to steps of 1 and 2); and the out-and-back test of the pop
checks runs here too. The scroll puts the value at its value before the input plus its gain times how far the page has
scrolled since (a page opens at the top). The gain is read from rests, not from a fit, since a page that smooths the
scroll lags it. A rest is where the scroll holds and the value holds still over its last 3 frame steps there. The gain
is the median of the gains read between rests one after another, a pair at the same scroll left out; with none, it is
read from the value before the input to the rest furthest from it in scroll. A value that lags the scroll is behind
it, never ahead, so a chase that skips drawings passes. Each value reports its first failing step only:
`scroll: <name> at <ms> ms runs <n> of its drawing steps ahead of the input`, `scroll: <name> at <ms> ms jumps <n> of
its drawing steps off the input in one drawing`, or `scroll: <name> at <ms> ms jumps <L> object lengths and back in
one drawing; that is a teleport`. The envelope rule does not report that value's steps there again. A stepped value
with no rest away from the top has no gain, and it or one that moves no object is not judged by this rule: the pop
checks judge it there instead. A known gap: a page that scrolls once and stays ahead, with no second rest, is judged
with a gain that took its offset in, so it can pass. Another: while the scroll holds still, a fault of one drawing
step that the rounding allowance covers passes.

**Reduced motion: stepped states (`reducedMotion`).** Under `prefers-reduced-motion: reduce` the
scroll still answers, but the page moves between a few still states, not with the scroll. There is no
continuous scroll-linked zoom, parallax or transform. A loop is no value that answers the scroll: it holds still under reduced motion, and the blank-start check leaves it out when its start state lies inside its own swing (a fade-in, then a glow, is an entrance and is judged).

- The gate sweeps the page with its own input: down in 50 px steps, one every 2 frames, to the
  page's end (at most 5000 px), a 30 frame hold, back up to the top the same way, and a hold. It
  starts where the input below starts. It runs once without reduced motion and once with it.
- The page under reduced motion logs no error or warning of its own, and reports each value as a number in every frame,
  as every kind's must (`../rules.md`, "Reduced motion"). The live page under reduced motion is played too, as there.
- Under reduced motion each value takes at most 6 still values over the sweep.
- Each change lands in the frame the scroll changes or the one after it. A value whose `units`
  entry is `opacity` may instead fade to its new state, ending at most 300 ms after the scroll
  changed.
- A value that moves with the sweep without reduced motion also moves with it under reduced motion.
- A value that, each time it moves, lands on the scroll position (within one frame) is the scroll
  itself, and is not judged.
- The blank start state is a start that the page leaves and never comes back to without reduced
  motion: an entrance. The last frame under reduced motion must not be that state. An angle (`deg`)
  comes back after a whole turn.
- The page must be tall enough to scroll 50 px.

**The input.** 3 wheel ticks of 100 px down, 50 ms apart, then 3 ticks back up after a pause, at
the viewport center. Under `?seek` the samples are `window.__input`, each `[ms, scrollY]`:
the scroll position the wheel ticks set at that time (a page that smooths the scroll chases it).
The page must be tall enough to scroll 300 px. The input starts 250 ms in. A page still moving
then from its load motion (what it does with no input, watched for 15 s) gets the input 250 ms
after that motion ends, so the rules judge only what the input moves; a page that never comes
to rest keeps 250 ms. The rules read at least 3 s, and 1000 ms past the end of the sequence the input starts: the last move of
a value that is no loop, looked for up to 15 s past the input's last sample. A value still moving there fails `span`.
