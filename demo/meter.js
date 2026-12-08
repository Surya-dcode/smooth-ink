// The on-page meter. It only measures while a stroke is in progress, and
// only touches the DOM after a stroke ends, so it does not add work to the
// frames it is measuring.
//
// Frame time: the gap between consecutive requestAnimationFrame callbacks
// while a stroke is down. On a 60 Hz display a smooth run is about 16.7 ms
// per frame; a long frame means the main thread was busy.
//
// Input-to-paint estimate: from each pointer event's timeStamp to the
// start of the frame after the one that painted it. The frame that paints
// it is the one whose rAF callbacks run next after the drawing (or the
// current one, when the drawing happened inside a rAF callback). The start of the
// frame after that is roughly when the drawn frame reaches the compositor.
// It leaves out compositing and display scan-out, so the real
// glass-to-glass latency is higher; it is useful for comparing settings on
// the same machine, not as an absolute number. Predicted points are not
// credited.

import { summarize } from '../src/stats.js';

export function createMeter() {
  const frames = [];
  const latencies = [];
  const strokes = [];
  let pending = []; // { times, renderFrame | null, drawnAt }
  let running = false;
  let strokeActive = false;
  let lastTs = null;
  let rafId = 0;

  const tick = (ts) => {
    rafId = 0;
    if (strokeActive && lastTs !== null) frames.push(ts - lastTs);
    lastTs = strokeActive ? ts : null;

    const now = performance.now();
    const still = [];
    for (const entry of pending) {
      if (entry.renderFrame === null) {
        // Drawn before this callback ran: this frame paints it.
        if (now > entry.drawnAt) entry.renderFrame = ts;
        still.push(entry);
      } else if (ts > entry.renderFrame) {
        for (const t of entry.times) latencies.push(ts - t);
      } else {
        still.push(entry);
      }
    }
    pending = still;

    if (strokeActive || pending.length) rafId = requestAnimationFrame(tick);
    else running = false;
  };

  const ensureRunning = () => {
    if (!running) {
      running = true;
      rafId = requestAnimationFrame(tick);
    }
  };

  return {
    strokeStart() {
      strokeActive = true;
      lastTs = null;
      ensureRunning();
    },
    strokeEnd(info) {
      strokeActive = false;
      lastTs = null;
      strokes.push(info);
    },
    draw(times, { drawnAt, frameTime }) {
      pending.push({ times: times.slice(), renderFrame: frameTime ?? null, drawnAt });
      ensureRunning();
    },
    reset() {
      frames.length = 0;
      latencies.length = 0;
      strokes.length = 0;
      pending = [];
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      running = false;
      strokeActive = false;
      lastTs = null;
    },
    // The raw numbers behind snapshot(), for the benchmark.
    samples() {
      return { frames: frames.slice(), latencies: latencies.slice(), strokes: strokes.slice() };
    },
    snapshot() {
      const sum = (k) => strokes.reduce((a, s) => a + s[k], 0);
      const n = strokes.length;
      const last = strokes[n - 1] ?? null;
      return {
        frames: summarize(frames),
        framesOver20ms: frames.filter((f) => f > 20).length,
        latency: summarize(latencies),
        strokes: n,
        dropped: strokes.filter((s) => s.dropped).length,
        cancelled: strokes.filter((s) => s.reason === 'cancel').length,
        lastStroke: last && {
          raw: last.rawEvents,
          coalesced: last.coalescedPoints,
          committed: last.committedPoints,
        },
        perStroke: n
          ? {
              raw: sum('rawEvents') / n,
              coalesced: sum('coalescedPoints') / n,
              committed: sum('committedPoints') / n,
            }
          : null,
      };
    },
  };
}
