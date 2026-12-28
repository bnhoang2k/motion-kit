# Idle: rules

Read `../rules.md` first: its rules hold for every page. The rules below are the extra ones for idle pages.

An idle page loops on its own clock while it is on screen.

**It pauses off screen (`pausesOffScreen`).** No rAF callback runs from 100 ms to 600 ms after the page goes off screen. A
page learns it left a frame late, and an IntersectionObserver is told 36 to 75 ms after the body moves, so the first 100 ms do
not count, and a page may pause by the observer alone. On a page with input the gate takes it off screen once the sequence is at
rest (every value but the loops within its unit floor over a second) and a loop runs; a loop that begins late (a breath the tap
starts five seconds on) is waited for until its value moves on the live page, or the `?seek` frames show it begun and a second
more, and never past 15 s after the input; the gate does not take a running clock for the loop.

**It resumes after leaving and coming back (`resumes`).** A frame runs within 50 ms (one frame, plus room for
timer jitter) of the page coming back on screen, and from 300 ms to 700 ms after, the loop's value is still moving (a loop that holds
still longer than that is read for its longest hold and 200 ms more, up to 8 s): a restart
that runs a few frames and leaves the loop dead fails. A page that leaves in the middle of its sequence goes on to the rest it
reaches without leaving, as its `?seek` frames show it; a page that restarts only its loop fails, and so does
one that rests without leaving but, once it has left and come back, still moves a value that is no loop 5 s after its sequence ends (a return that
starts a run with no end). The page leaves mid-sequence only when the gate plays an input on it. Known limits: on a page that
starts by itself, such a run after a return is not seen; a note that the return shows ("welcome back") and that holds for
a second or more reads as the page's rest, so it fails; and a catch-up burst on return (0.3 s of missed time played at 5 times the speed for about 75 ms) passes, because the rule checks that a frame runs and the loop moves, not how fast.

**Off screen.** The gate does two things at once, so a page may listen for either:
`document.hidden` turns true with a `visibilitychange` event, and the body moves 200vh down,
out of the viewport (an IntersectionObserver sees it leave). Coming back undoes both.

**How long the rules read.** At least 3 s. The gate reads an idle page through the lead-in and two
periods of its longest designed loop, and 1 s past the last move of any value that is no designed
loop, up to 17 s, the frames it finds loops in. So a pop or a settle late in a long loop is judged,
and a loop comes back to its start inside the read. A copied bar is read no further than its
trace.json's last row when it lists cuts, since it lists them only that far; the envelope alone looks 1 s on, so a
loop that wraps right after that row lists its wrap as a cut. A value at one steady speed is read to the 17 s. Under reduced motion the gate reads the whole
17 s: nothing may start late.

**At rest.** An idle page never rests while it loops, so "the loop stops at rest" is checked at
its still frame under reduced motion. It gets no input.
