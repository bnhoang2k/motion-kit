# Changelog

Each version starts with a short list in plain words, then the details. At release, rename
"Unreleased" to the new version number.

## 0.6.0

### In plain words

- The four mood presets are now one default preset, with the numbers of the old "sleek" one. If your project names "calm", "sleek", "snappy" or "whimsical", you get an error until you change that name.
- The check on a finished page no longer says "passed" for what it did not measure. A page that passed before can fail now, and the message says what to fix.
- Fewer correct animations get flagged. Physics drawn in fixed steps no longer reads as jumps, and any page can now say that a spinner, a blinking caret or a second hand moves in steps on purpose.
- A preset made for rendered film can bounce twice as far as one for an app, so the bounce is big enough to see on video.
- Animations behave better in code: a 3D move that changes its own target no longer freezes the page, rows can fade in one after another, and text shadows no longer bounce.

### Details

- `motion-kit gate`: these pages used to pass, and fail now.
  - A value that is never a number (`null`, a string), or that the live page or the page under reduced motion reports as NaN, leaves out in a frame or never reports.
  - A page whose values never change, and a page whose values move while its screen stays blank.
  - A part of the screen that moves while no reported value does: under `?seek`, on the live page at rest, and on the live page under reduced motion.
  - A time step with no cap, or one far over 67 ms, on a loop that keeps running or that comes back to where it was. The gate used to stop the clock once, for 2 s; now it stops it for 100 ms to 2 s, where each move shows it.
  - A value that moves under `?seek` and never live, so motion by a CSS transition or a timer alone.
  - A page on which no value moves further than its unit's floor, so there is no time step to test.
  - An error or a warning that only the page under reduced motion logs, an input that only the live page under reduced motion does not hear, and a value that goes on moving there while `?seek` holds it still from the end of the input on.
- `window.__state()` may return `unjudged`, the names of what the gate cannot judge: a part that moves with no value behind it, or a value that only `?seek` moves. The gate prints them in a note.
- A page that does not answer the gate for 5 minutes (an endless loop) is closed and reported. The gate used to wait for ever.
- Config: a feel may set `"medium": "film"`, which allows bounce 0 to 0.8 for that feel and every feel that extends it. Bounce over 0.4 on any other feel is still rejected, and the error names the opt-in.
- The settle time in the three.js tween and the Blender bake keeps 1.8 × visualDuration up to bounce 0.4 and grows with bounce above it, so a three.js tween or a Blender bake does not stop and snap while a film spring is still swinging.
- The static audit accepts `// motion-kit:not-motion` on a script line that types a duration, for a time limit that animates nothing. Easings, springs and loop periods still fail with it.
- The presets `calm`, `sleek`, `snappy` and `whimsical` are gone, and `default` takes their place with the numbers of `sleek`. A `motion.json` that names an old one in `use` or `extends`, or changes one under `feels`, is rejected, and so is a call that names one. Write `default` instead. To keep an old preset, copy its block from `src/core/defaults.ts` at the `v0.5.1` tag into `feels` in your `motion.json`. `default` is now a name the kit uses: rename a part of your app called `default` in `use`, and if your own preset called `default` extends an old preset, take that `extends` out, so it starts from the kit's `default`.
- The bar index test checks the tree's own bars, which may be none.
- Lab: the bounce slider reaches 0.8 on a film preset, where it stopped at 0.4 and could lower a saved value. The preview-only lane that played a made-up preset is gone, and so is `fadeTravel` in the `MomentContext` type.
- `fitSpring` returns `ok: false` for a spring that bounces about 0.6 or more (from 0.595), the end of its search. It used to return 0.6 as a good fit.
- `fitSpring` returns `ok: false` for a `visualDuration` at the end of its search (0.04 or 3 s). It used to return the end value as a good fit, and it now searches up to 3 s, where it stopped at 2.5. On a noisy recording the fitted `visualDuration` may differ by up to 0.03 s from before.
- A `visualDuration` that is not a finite number above 0 throws a `RangeError` (`toPhysics`, `tween()`). A tween with 0 used to start as `NaN`.
- Config: a mistyped `extends` is reported once, `tx()` and `flatTx()` name an unknown move, a key set to `undefined` in a JS config inherits, and a `NaN` is reported as `NaN`.
- `validate-bar` and the bar gate refuse a `trace.json` whose pointer or scroll input is empty or out of time order, or that holds a key they do not know.
- A setting's distance line reads `base 4.0 s` everywhere. `knobBase()` returns the base value itself, a number or a spring, with no object around it: `.base.value`, `base.bar`, `bars` and the `KnobBaseInfo` type are gone.
- three.js tween: `retarget()` or `stop()` inside `onUpdate` leaves one frame loop. Each retarget used to start one more, so a target that moved every frame doubled the work every frame. Under reduced motion it called itself without end; now it moves once a frame. `retarget()` in the last `onUpdate` also cancels `onDone`.
- three.js tween: under reduced motion `onUpdate` runs twice a move, at once and at the end, where it ran once. `onDone` arrives through the scheduler after the move's settle time, not inside `tween()` or `retarget()`. `done` turns true then too, so `if (!t.done) t.stop()` still ends one move before the next. `stop()` or `retarget()` before then cancels it. Code that used the handle in `onDone` threw, and a back-and-forth loop there overflowed the stack.
- `transition()` takes a `delay` and gives it to every key. A delay added to the result reached the transforms only, because in a `motion` component a key with its own transition takes nothing from the whole one: staggered rows faded in all at once.
- `transition()` also gives the bounce-0 spring to `textShadow`, `fillOpacity`, `strokeOpacity`, `stopColor`, `stopOpacity`, `floodColor`, `floodOpacity`, `lightingColor`, `columnRuleColor`, `accentColor`, `background`, the text emphasis, fill and stroke colors, and the block and inline border colors.
- Every rule reads a page's motion from one place (`src/gate/motion.ts`): what is a loop, where it starts, and when a value rests. Rules used to work this out apart and could disagree on one page.
- One place (`src/gate/live-run.ts`) waits for a live page to play and rest. Live pointer input lands frame by frame, as in the `?seek` run.
- The gates play their live pages three at once, after every other check, so a run takes less time. A live check that fails beside others plays again alone, and that run counts, so the runs beside it do not fail a page. When it passes, the first failure is printed as a note.
- `consoleClean` reads the `?seek` page's console after the live run, so it sees an error the page logs late.
- Live gate: a recorded drag that hovers before it presses is judged from its press. An honest page failed `follows` and `regrab` before. A hand that stops and lifts later has no speed to keep.
- A choreo or sim page that starts by itself is read to the end of its sequence, up to 15 s, as a page that a tap starts is. A jump at 7 s was missed, and one that never stops did not fail `span`.
- `resumes` fails a page that rests on its own but, once it has left the screen in the middle of what an input started and come back, never stops moving.
- `drawn` never compares a slow object across a listed cut, and every listed cut excuses its two frame steps, not only the first 16. Honest pages with cuts failed. A slow object's box is checked in each scene between two cuts, so one that goes wrong after a cut fails.
- `suddenJumps` tells a snap from a steep ease by halving the step until the change has no time left in it. Pages that step at 60 to 480 Hz pass, and flicks inside a long move are caught. A chase whose target changes on a timer passes too, and so does an ease that answers a press one frame late. Two snaps in successive steps are caught.
- A cut excuses two frame steps, the one into its frame and the one out, in every rule. It was four in some. A cut time written with 3 decimals counts.
- Any page may list values it holds in drawings: `__state()` returns `stepped: ["angle"]`. Each must change, and must move an object the page lists in `objects`. The gate checks both, and that each one does hold its values.
- A bar's `trace.json` has `measured` in place of `extents`: values read off the drawing, such as the box around a group. No motion rule reads them, and the recording judges them. `validate-bar` and the bar gate refuse a file that still holds `extents`, and `motion-kit gate` ignores it.
- The rules every kind of page shares are in one file, `kinds/rules.md`. Each `kinds/<kind>/rules.md` holds only that kind's own.

## 0.5.1

### In plain words

- Very slow pauses and gentle eases at page load are judged correctly, so fewer good animations get flagged.
- The lab names each heading after the move it shows, not a mood.

### Details

- Envelope check: a pause that creeps too slowly to see still counts as a pause, and an ease at load no longer fakes a slow pulse.
- Kind gate: an idle value that never comes to rest has no rest to pass.
- Lab: headings and lane numbers follow the sliders; copy status names no feel.
- Publish: a public bar must ship its four files, and an empty index says so.

Earlier versions are listed on the repo's GitHub tags.
