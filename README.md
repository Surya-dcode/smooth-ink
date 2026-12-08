# smooth-ink

The obvious way to draw on a web page loses strokes, drops taps and lags
behind the pen, and it is at its worst on an iPad with Apple Pencil, where
people actually write. smooth-ink is pen, finger and mouse ink for the web
that keeps every stroke and stays close to 60 fps on a busy page.

It is a few small ES modules and one CSS
file, with no dependencies and no build step. The repo includes a notepad
demo where each fix can be switched off, so you can see the bug it guards
against, and an on-page meter for frame time, input latency, points per
stroke and dropped strokes.

![The demo notepad with all fixes on](docs/demo.png)

## The problem

Drawing on a web page looks easy: listen for `pointerdown`, `pointermove`
and `pointerup`, push points into an array, render a `<path>`. That first
version breaks in five ways, and most of them are worst on an iPad.

1. **Strokes that start on existing ink disappear.** If committed ink is
   SVG paths that can receive pointer events, a pen-down on an old path
   targets that path. If the app then re-renders the drawing (a framework
   state update on pointerdown is enough) the path under the pen is
   replaced. WebKit can respond by sending `pointerout` and `pointerleave`
   with `relatedTarget: null` at pen-down, as if the pen had left the page.
   A handler that ends the stroke on `pointerleave` ends it right there,
   with one point in it, and the rest of the stroke goes nowhere.
2. **Single taps vanish.** A one-point stroke turned into path data is
   `M x,y`, which draws nothing. Dotting an i or adding a period is lost.
3. **The line lags behind the pen.** Apple Pencil reports at 240 Hz.
   When the main thread is busy, the browser folds the samples that
   arrived in the meantime into one `pointermove`, and they are lost
   unless you ask for them. Re-rendering the whole drawing for every point,
   or for every frame, is what keeps the main thread busy, so the stroke
   both lags and loses detail.
4. **Animations elsewhere on the page cost frames.** In WebKit an infinite
   CSS animation, like a pulsing "Live" badge or a blinking highlight, can
   force repaints every frame across the page while you write.
5. **Raw strokes are jagged and large.** Straight segments between samples
   look like a polyline at low speed, and 240 Hz input with coalesced
   events produces far more points than a saved drawing needs.

## The design

The surface is a container with two layers:

```
<div class="smooth-ink">          touch-action: none, pointer listeners
  <svg class="smooth-ink__ink">   committed strokes, one <path> each, pointer-events: none
  <canvas class="smooth-ink__live">  the stroke being drawn, pointer-events: none
</div>
```

1. **Only pointerup and pointercancel end a stroke.** Committed ink has
   `pointer-events: none`, so a pen-down on old ink targets the container,
   never a path that a re-render could replace. On `pointerdown` the
   container calls `setPointerCapture`, so every later event for that
   pointer comes to it, wherever the pen goes. The stroke state machine
   (`src/stroke-machine.js`) ignores `pointerleave` for pens and touch, and
   ignores `pointerout` always, since it bubbles from every child the
   pointer crosses. A mouse `pointerleave` with no buttons pressed does end
   the stroke, because then the button was released outside the window. If
   capture is lost while the pointer is still down, the surface takes it
   again, and if that fails it follows the pointer through `window`
   listeners until `pointerup`.
2. **A tap is a dot.** `strokePath` (`src/smooth.js`) turns a single point,
   or points that all sit within half a pixel, into `M x,y l0.01,0`. With
   round caps that renders as a dot of the stroke width in SVG and in
   canvas. The segment has to be non-zero: the canvas spec drops
   zero-length segments, so `M x,y L x,y` is not enough there.
3. **Latency.**
   - Every `pointermove` is expanded with `getCoalescedEvents()`, so all
     the samples the hardware reported are kept.
   - `getPredictedEvents()` adds a short tail of predicted points
     (at most 3, and none farther than 24 px from the last real point).
     The tail is drawn but never stored: the next event throws it away and
     brings its own, and the committed stroke has only real points
     (`src/live-stroke.js`).
   - The live stroke is drawn on its own canvas, created with
     `{ desynchronized: true }` where the browser grants it (the surface
     reports whether it did). Each frame clears the box the stroke covered
     last frame and draws it again with `new Path2D(d)`. Nothing in the SVG
     changes until the stroke ends, so each frame redraws one stroke.
   - Input handlers only record points; drawing happens once per
     `requestAnimationFrame`. Nothing calls back into a framework per
     point.
   - `touch-action: none` on the surface keeps the browser from turning a
     finger stroke into a scroll and cancelling it.
   - When the stroke ends it is simplified and appended to the SVG as one
     `<path>`, and the canvas is cleared, in the same task, so no frame
     shows it missing or doubled.
4. **Animations pause while you write.** A stroke sets `data-inking` on
   `<html>`, and `smooth-ink.css` sets `animation-play-state: paused` on
   every element while it is there. The attribute is removed 600 ms after
   the last stroke ends, so writing a word does not toggle it (and restyle
   the document) between every stroke. Put `.ink-keep-animating` on an
   element that has to keep moving; its children keep moving too.
5. **Smoothing and size.**
   - Display uses quadratic midpoint smoothing: each sample is the control
     point of a curve between the midpoints on either side of it. The
     curve starts and ends on the real endpoints and does not overshoot on
     sharp turns the way a Catmull-Rom spline can.
   - On commit, Ramer-Douglas-Peucker simplifies the stroke to a tolerance
     given in CSS pixels (0.4 by default). Distance is measured to the segment rather than the
     infinite line, so a stroke that doubles back keeps its turning point.
     The implementation is iterative.
   - Pens can optionally map pressure to width. Each point is pushed out along
     the normal by half its width and the outline is filled, with round
     caps. A mouse reports a constant 0.5 and touch reports 0 or a rough
     force, so both get the base width.

The pieces that make these decisions (`smooth.js`, `simplify.js`,
`live-stroke.js`, `stroke-machine.js`, `inking-flag.js`, `stats.js`) do not
touch the DOM and are tested with `node --test`. `smooth-ink.js` wires them
to the DOM.

## Quick start

Node 20 or later is needed only to serve the files and run the tests.

```sh
npm run serve            # or: node bench/serve.mjs 8080
```

Open <http://127.0.0.1:8080/demo/> and write. To see each bug:

- Turn off **fix 1**, turn on **Simulate the WebKit pen-down leave**, and
  start a stroke on top of existing ink. The stroke ends at once and the
  dropped counter goes up.
- Turn off **fix 2** and tap. Nothing appears.
- Choose 1200 sample words, turn off **3c** and **3d**, and write. The
  frame times and the latency estimate jump, and the raw event count per
  stroke falls well below the coalesced count.
- On an iPad, turn off **fix 4** and write while the badge pulses.

`?fixes=off` loads with every fix off and `?seed=N` sets the number of
sample words.

## Using it

```html
<link rel="stylesheet" href="src/smooth-ink.css" />
<div id="pad" style="height: 480px"></div>
<script type="module">
  import { createInkSurface } from './src/smooth-ink.js';

  const ink = createInkSurface(document.querySelector('#pad'), {
    color: '#1d2433',
    width: 2.5,
    pressure: true,
    onStrokeEnd: (info) => console.log(info.committedPoints, 'points kept'),
  });

  // ink.strokes             committed strokes: { d, points, color, width, fill }
  // ink.load([{ points }])  replace the drawing
  // ink.toSVG()             a standalone SVG document
  // ink.clear(), ink.setOptions({...}), ink.destroy()
</script>
```

Every fix is an option that defaults to on: `capture`, `dots`, `coalesced`,
`predicted`, `liveLayer`, `rafBatch`, `touchAction`, `pauseAnimations`,
`smooth`, `simplify`. Turning one off is only useful for showing the bug.

## Results

`bench/run.mjs` drives the demo in headless Chrome 158 over the DevTools
protocol on an Apple M4 MacBook (macOS, device scale factor 2) and reads
the on-page meter. Each word is synthetic pen input sent with
`Input.dispatchMouseEvent` (`pointerType: "pen"`): one pen-down and 120
moves at 240 Hz, 121 samples in half a second. The page holds 1200 sample
words. Each configuration ran 3 times x 8 words, round-robin, and the
samples are pooled. The run is repeated with DevTools CPU throttling at
4x as a rough stand-in for a slower device. The machine had other work
running (load average between 11 and 46 during the run), so expect some
variation between runs.

This is desktop Chrome, not iPad Safari. Nothing here measures Apple
Pencil, WebKit's event sequence or WebKit's repaint behavior; see
[Limits](#limits).

### Frame time and latency

Frame time is the gap between `requestAnimationFrame` callbacks while a
stroke is down. The latency estimate runs from each input sample's
`timeStamp` to the start of the frame after the one that painted it; it
leaves out compositing and the display, so it is for comparing settings,
not an absolute number. It does not credit the predicted tail.

| Configuration | CPU | Frame p50 / p95 / p99 (ms) | Frames over 20 ms | Latency est. p50 / p95 (ms) | Points per stroke: raw / coalesced / kept |
|---|---|---|---|---|---|
| All fixes on | 1x | 16.7 / 16.7 / 16.8 | 0 of 758 | 27.3 / 71.0 | 98.5 / 121.0 / 69.0 |
| All fixes off | 1x | 33.3 / 66.7 / 233.3 | 172 of 306 | 40.8 / 220.1 | 27.9 / 27.9 / 27.9 |
| Live canvas off (SVG re-render per frame) | 1x | 16.7 / 33.4 / 33.4 | 142 of 586 | 25.1 / 43.4 | 27.8 / 121.0 / 69.0 |
| Live canvas and per-frame batching off | 1x | 33.3 / 50.1 / 166.6 | 104 of 164 | 86.3 / 447.5 | 28.6 / 121.0 / 69.0 |
| All fixes on | 4x | 16.7 / 16.7 / 16.8 | 0 of 731 | 24.9 / 32.8 | 75.9 / 121.0 / 69.0 |
| All fixes off | 4x | 150.0 / 216.7 / 260.8 | 64 of 88 | 147.9 / 278.2 | 8.5 / 8.5 / 8.5 |
| Live canvas off (SVG re-render per frame) | 4x | 99.9 / 116.7 / 116.7 | 137 of 137 | 133.7 / 188.2 | 9.4 / 121.0 / 69.0 |
| Live canvas and per-frame batching off | 4x | 83.2 / 223.3 / 323.3 | 37 of 67 | 190.1 / 447.0 | 7.0 / 121.0 / 69.0 |
| Per-frame batching off (live canvas on) | 4x | 16.7 / 16.8 / 16.8 | 1 of 516 | 25.1 / 35.6 | 60.4 / 121.0 / 69.0 |
| Coalesced events off | 4x | 16.7 / 16.7 / 16.8 | 0 of 724 | 23.3 / 32.0 | 77.4 / 77.4 / 66.2 |

What the numbers show:

- With every fix on, frames stayed at 16.7 ms with none over 20 ms, at 1x
  and at 4x, on a page with 1200 words of ink.
- The expensive mistake is re-rendering the drawing while writing. With
  the live canvas off, the SVG is rebuilt once per frame, and at 4x every
  frame went over 20 ms (p50 about 100 ms). Drawing once per event as well
  makes the tail worse. Turning off only the per-frame batching while
  keeping the live canvas cost almost nothing, because drawing one stroke
  on a canvas is cheap either way.
- Coalesced events matter most when the main thread is busy. Chrome folds
  the samples that arrive during a long frame into one `pointermove`.
  With all fixes off at 4x the page saw 8.5 events for a 121-sample
  stroke, and without `getCoalescedEvents()` that is all the stroke got.
  With it, all 121 were kept in every configuration.
- Simplification with a 0.4 px tolerance kept 69 of the 121 points, 43%
  fewer, in every configuration where coalescing was on.
- Turning off the predicted tail, the animation pause, or simplification
  made no measurable difference to frame time in desktop Chrome (all
  16.7 / 16.8 / 16.8 or better at both throttle levels; see
  `docs/bench-results.json`). The animation pause is aimed at WebKit,
  which this run does not cover, and the predicted tail changes what is
  on screen rather than when a frame lands, which the estimate does not
  credit.

### Dropped strokes and taps

Ten strokes each started on the middle of an existing sample word, so the
pen landed on an ink path, and moved 120 px away.

| Configuration | Strokes cut short | Points kept per stroke |
|---|---|---|
| All fixes on | 0 of 10 | 18 |
| All fixes off | 0 of 10 | 10 to 13 |
| All fixes on, simulated WebKit leave | 0 of 10 | 18 |
| All fixes off, simulated WebKit leave | 10 of 10 | 1 |
| Only fix 1 off, simulated WebKit leave | 10 of 10 | 1 |

Desktop Chrome does not send `pointerleave` when the path under the pen
is replaced, so the naive handler survives there (its strokes are short
for the other reason: coalescing off on a busy page). The demo's
"Simulate the WebKit pen-down leave" option dispatches `pointerout` and
`pointerleave` with `relatedTarget: null` right after a pen-down on a
hit-testable path, which is the sequence described above. With fix 1 off,
every stroke ended at pen-down with one point. With fix 1 on, the pen
never targets a path, so the simulation had nothing to fire on; the unit
tests cover the state machine ignoring the leave if it arrives anyway.

Ten single taps were each drawn into a scratch canvas at their own width
with round caps, and the inked pixels were counted. With dots on, 10 of 10
were visible (`M60,100l0.01,0`, 12 pixels at width 2.5); with dots off,
0 of 10 were (`M60,100`, 0 pixels).

To reproduce:

```sh
node --experimental-websocket bench/run.mjs   # Node 20; plain `node` on 22+
```

It writes `docs/bench-results.json` and `docs/demo.png`, and takes about
10 minutes. `CHROME_PATH`, `BENCH_SEED`, `BENCH_STROKES`, `BENCH_REPEATS`,
`BENCH_THROTTLE` (for example `1,4`) and `BENCH_ONLY` (a configuration
name filter) change what it runs. No console errors were logged during
the run.

## Running the tests

```sh
node --test tests/
```

There are 55 tests. They need no packages, only Node 20 or later, and
cover:

- `strokePath`: exact output for 2, 3 and 4 points, the dot for one point
  and for a cluster of near-identical points, the bare `M x,y` with dots
  off, rounding, and the variable-width outline (circle for one point,
  closed shape with round caps for a line).
- `simplify`: collinear points collapse to the endpoints, corners and a
  known wiggle case, first and last points always kept, every dropped
  point within the tolerance of the simplified line (checked point by
  point on a noisy spiral at four tolerances), a larger tolerance never
  keeps more points, a stroke that doubles back keeps its turning point,
  and extra fields travel with the kept points.
- `LiveStroke`: each event replaces the previous predicted tail, an event
  with no prediction clears it, `finish()` returns only real points, the
  tail is capped by count and by distance, and coalesced points are all
  kept in order.
- The stroke state machine: `pointerleave` and `pointerout` from a pen or
  touch at pen-down do not end the stroke; `pointercancel` does; a mouse
  leave ends it only with no buttons pressed; lost capture with the pen
  down asks to recapture and keeps the stroke, with no buttons it ends it,
  and the one that follows a normal `pointerup` is ignored; a second
  pointer is ignored; the naive mode cuts the stroke and flags it as
  dropped.
- The `data-inking` flag with fake timers (no toggling between strokes in
  quick succession), and the percentile helper.

CI runs the tests on Node 20 and 22 and fails on any en or em dash in the
repo. A second workflow publishes `src/` and `demo/` to GitHub Pages.

## Project layout

```
src/
  smooth-ink.js       createInkSurface: DOM wiring, layers, options
  smooth-ink.css      surface styles and the data-inking animation pause
  smooth.js           path data: smoothing, dots, pressure outline
  simplify.js         Ramer-Douglas-Peucker
  live-stroke.js      confirmed points plus the predicted tail
  stroke-machine.js   when a stroke starts and ends
  inking-flag.js      the data-inking attribute with a linger
  stats.js            percentiles
demo/
  index.html, demo.css, demo.js   the notepad
  meter.js                        frame time, latency estimate, points
  sample-ink.js                   made-up handwriting
bench/
  serve.mjs           static server for the demo
  run.mjs             the headless Chrome benchmark
tests/                node --test
docs/                 bench-results.json, demo.png
```

## Limits

- **Not measured on an iPad.** The WebKit `pointerleave` at pen-down and
  the repaint cost of infinite CSS animations are the two problems this
  code is built around, and neither can be reproduced in desktop Chrome.
  For the pen-down leave, the code removes the trigger (ink is never a
  target, the pointer is captured) and also ignores the event if it
  arrives. The benchmark checks the trigger removal against a simulated
  event sequence and the unit tests check that the event is ignored;
  neither is WebKit itself. For the animations, the code pauses them
  during writing; whether that recovers frames on a given iPad has not
  been measured here.
- **The latency number is an estimate** from `requestAnimationFrame`
  timing. It does not see the compositor or the display, so a real
  measurement (a high-speed camera, or a pen robot) will be higher.
- **`desynchronized` is a request.** Chrome granted it in this run.
  Browsers that do not support it ignore it, and the page shows whether it
  was granted. It is read once, when the canvas context is created.
- **One stroke at a time.** A second pointer is ignored while a stroke is
  down, which doubles as crude palm rejection when the pen goes down
  first. There is no multi-touch drawing.
- **Pressure only for pens.** Touch force on iOS is not used.
- **No undo, erasing or selection.** The surface keeps an array of
  committed strokes and leaves editing to the app.
- **`pointercancel` keeps what was drawn.** If the browser cancels a
  stroke (palm rejection, a system gesture) the part before the cancel is
  committed. An app that prefers to discard it can remove the last stroke
  in `onStrokeEnd` when `reason` is `cancel`.

## License

MIT. See [LICENSE](LICENSE).
