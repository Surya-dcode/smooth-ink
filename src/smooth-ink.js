// smooth-ink: an ink surface for pen, finger and mouse.
//
//   import { createInkSurface } from './smooth-ink.js';
//   const ink = createInkSurface(document.querySelector('#pad'));
//
// Load smooth-ink.css on the page too. Every fix described in the README is
// an option that defaults to on, so the demo can switch each one off and
// show what it guards against.
//
// Layers, bottom to top, inside the container:
//   <svg class="smooth-ink__ink">     committed strokes, one <path> each
//   <canvas class="smooth-ink__live"> the stroke being drawn
//
// While a stroke is in progress nothing in the SVG changes. Each frame
// clears the area the live stroke covered last frame and draws it again
// on the canvas. When the stroke ends it is simplified, appended to the
// SVG as one <path>, and the canvas is cleared, in the same task, so there
// is no frame where the stroke is missing or doubled.

import { strokePath, outlinePath, widthForPressure, bounds } from './smooth.js';
import { simplify } from './simplify.js';
import { LiveStroke } from './live-stroke.js';
import { createStrokeMachine } from './stroke-machine.js';
import { createInkingFlag } from './inking-flag.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const DEFAULTS = Object.freeze({
  color: '#1d2433',
  width: 2.5,
  minWidth: undefined,
  maxWidth: undefined,

  // Fix 1: committed ink ignores pointer events, the surface captures the
  // pointer on pointerdown, and only pointerup / pointercancel end a pen or
  // touch stroke.
  capture: true,
  // Fix 2: a tap draws a dot.
  dots: true,
  // Fix 3: latency.
  coalesced: true, // every intermediate point from getCoalescedEvents()
  predicted: true, // a short predicted tail from getPredictedEvents()
  maxPredicted: 3,
  maxPredictedDistance: 24,
  liveLayer: true, // live stroke on its own canvas
  desynchronized: true, // ask for a low-latency canvas (read once, at creation)
  rafBatch: true, // draw once per animation frame, not once per event
  touchAction: true, // touch-action: none on the surface
  // Fix 4: pause CSS animations on the page while writing.
  pauseAnimations: true,
  pauseLinger: 600,
  // Fix 5: shape and size.
  smooth: true, // quadratic midpoint smoothing
  simplify: true, // Ramer-Douglas-Peucker on commit
  simplifyTolerance: 0.4, // CSS pixels
  pressure: false, // pen pressure controls width

  onStrokeStart: null, // ({ pointerType })
  onStrokeEnd: null, // (info), see endStroke()
  onDraw: null, // (eventTimeStamps, { drawnAt, frameTime })
});

function pathMarkup(s) {
  if (s.fill) return `<path d="${s.d}" fill="${s.color}"/>`;
  return `<path d="${s.d}" fill="none" stroke="${s.color}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export function createInkSurface(container, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const doc = container.ownerDocument;
  const win = doc.defaultView;

  container.classList.add('smooth-ink');
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'smooth-ink__ink');
  const canvas = doc.createElement('canvas');
  canvas.className = 'smooth-ink__live';
  container.append(svg, canvas);

  // A desynchronized canvas can skip parts of the compositor and reach the
  // screen sooner. Browsers that do not know the option ignore it; the
  // try/catch covers any that throw. getContextAttributes() says whether it
  // was granted.
  let ctx = null;
  try {
    ctx = canvas.getContext('2d', { desynchronized: opts.desynchronized });
  } catch {
    ctx = null;
  }
  if (!ctx) ctx = canvas.getContext('2d');
  const info = {
    desynchronized: Boolean(ctx?.getContextAttributes?.().desynchronized),
    coalescedEvents: typeof win.PointerEvent?.prototype.getCoalescedEvents === 'function',
    predictedEvents: typeof win.PointerEvent?.prototype.getPredictedEvents === 'function',
  };

  let dpr = 1;
  const resize = () => {
    dpr = win.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (live) drawLive();
  };
  const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(resize) : null;
  ro?.observe(container);

  const machine = createStrokeMachine({ leaveEndsStroke: !opts.capture });
  const flag = createInkingFlag({ root: doc.documentElement, linger: opts.pauseLinger });
  const strokes = [];
  const stats = { strokes: 0, dropped: 0, cancelled: 0 };

  let live = null; // LiveStroke
  let liveType = 'mouse';
  let liveStart = 0;
  let rect = null;
  let rafId = 0;
  let pendingTimes = [];
  let prevBox = null;
  let windowFallback = false;
  const handled = new WeakSet();

  const applyAttributes = () => {
    container.toggleAttribute('data-ink-hit', !opts.capture);
    container.toggleAttribute('data-touch-scroll', !opts.touchAction);
    machine.leaveEndsStroke = !opts.capture;
    if (!opts.pauseAnimations) flag.clear();
  };
  applyAttributes();

  const toPoint = (e) => ({
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
    p: e.pressure,
    t: e.timeStamp,
  });

  const widthsFor = (points, pointerType) =>
    points.map((p) => widthForPressure(p.p, pointerType, opts));

  // Build the drawable form of a list of points.
  function shape(points, pointerType) {
    const usePressure = opts.pressure && pointerType === 'pen';
    if (usePressure) {
      return {
        d: outlinePath(points, widthsFor(points, pointerType), { dots: opts.dots }),
        fill: true,
        color: opts.color,
        width: opts.maxWidth ?? opts.width * 1.8,
      };
    }
    return {
      d: strokePath(points, { dots: opts.dots, smooth: opts.smooth }),
      fill: false,
      color: opts.color,
      width: opts.width,
    };
  }

  // Naive path: rebuild every <path> from the stroke list, the way a
  // framework re-render of the whole drawing would. Used when liveLayer is
  // off. Replacing the nodes is also what can make WebKit send boundary
  // events at pen-down.
  function renderAll() {
    let html = strokes.map(pathMarkup).join('');
    if (live) html += pathMarkup(shape(live.renderPoints(), liveType));
    svg.innerHTML = html;
  }

  function drawLive() {
    const points = live.renderPoints();
    const s = shape(points, liveType);
    const pad = s.width + 2;
    if (prevBox) ctx.clearRect(prevBox.x, prevBox.y, prevBox.w, prevBox.h);
    const box = bounds(points, pad);
    if (!s.d || !box) return;
    const path = new win.Path2D(s.d);
    if (s.fill) {
      ctx.fillStyle = s.color;
      ctx.fill(path);
    } else {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke(path);
    }
    prevBox = box;
  }

  function draw(frameTime = null) {
    rafId = 0;
    if (!live) return;
    if (opts.liveLayer) drawLive();
    else renderAll();
    if (opts.onDraw && pendingTimes.length) {
      opts.onDraw(pendingTimes, { drawnAt: win.performance.now(), frameTime });
    }
    pendingTimes = [];
  }

  // `times` are the timestamps of the input samples this draw covers (each
  // coalesced event has its own), for the latency meter.
  function requestDraw(times) {
    for (const t of times) pendingTimes.push(t);
    if (!opts.rafBatch) {
      if (rafId) win.cancelAnimationFrame(rafId);
      draw(null);
      return;
    }
    if (!rafId) rafId = win.requestAnimationFrame(draw);
  }

  function beginStroke(e) {
    if (opts.capture) {
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // The pointer may already be gone (a very fast tap). The stroke
        // still works; it just is not captured.
      }
    }
    rect = container.getBoundingClientRect();
    live = new LiveStroke({
      maxPredicted: opts.predicted ? opts.maxPredicted : 0,
      maxPredictedDistance: opts.maxPredictedDistance,
    });
    liveType = e.pointerType;
    liveStart = e.timeStamp;
    prevBox = null;
    live.add([toPoint(e)]);
    if (opts.pauseAnimations) flag.start();
    opts.onStrokeStart?.({ pointerType: e.pointerType });
    requestDraw([e.timeStamp]);
  }

  function extend(e) {
    let confirmed = opts.coalesced && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!confirmed || confirmed.length === 0) confirmed = [e];
    const predicted = opts.predicted && e.getPredictedEvents ? e.getPredictedEvents() : [];
    live.add(confirmed.map(toPoint), predicted.map(toPoint));
    requestDraw(confirmed.map((c) => c.timeStamp));
  }

  function endStroke(result) {
    if (rafId) {
      win.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    stopWindowFallback();
    const stroke = live;
    live = null;
    pendingTimes = [];
    if (!stroke) return;
    const points = stroke.finish();
    const committed = opts.simplify ? simplify(points, opts.simplifyTolerance) : points.slice();
    const s = { ...shape(committed, liveType), points: committed, pointerType: liveType };
    strokes.push(s);
    if (opts.liveLayer) {
      if (prevBox) ctx.clearRect(prevBox.x, prevBox.y, prevBox.w, prevBox.h);
      prevBox = null;
      svg.insertAdjacentHTML('beforeend', pathMarkup(s));
    } else {
      renderAll();
    }
    stats.strokes++;
    if (result.dropped) stats.dropped++;
    if (result.action === 'cancel') stats.cancelled++;
    if (opts.pauseAnimations) flag.stop();
    opts.onStrokeEnd?.({
      reason: result.reason,
      dropped: Boolean(result.dropped),
      pointerType: liveType,
      rawEvents: stroke.rawEvents,
      coalescedPoints: stroke.coalescedPoints,
      points: points.length,
      committedPoints: committed.length,
      duration: result.timeStamp - liveStart,
    });
  }

  // If capture cannot be taken back (the surface was hidden or moved in
  // the DOM), keep following the pointer through window listeners.
  function startWindowFallback() {
    if (windowFallback) return;
    windowFallback = true;
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) {
      win.addEventListener(t, onWindowEvent, true);
    }
  }
  function stopWindowFallback() {
    if (!windowFallback) return;
    windowFallback = false;
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) {
      win.removeEventListener(t, onWindowEvent, true);
    }
  }
  function onWindowEvent(e) {
    handled.add(e);
    onPointerEvent(e);
  }

  function onPointerEvent(e) {
    if (handled.has(e) && e.currentTarget === container) return;
    const r = machine.handle(e);
    switch (r.action) {
      case 'start':
        if (e.cancelable) e.preventDefault();
        beginStroke(e);
        break;
      case 'move':
        extend(e);
        break;
      case 'end':
      case 'cancel':
        endStroke({ ...r, timeStamp: e.timeStamp });
        break;
      case 'recapture':
        try {
          container.setPointerCapture(e.pointerId);
        } catch {
          startWindowFallback();
        }
        break;
      default:
        break;
    }
  }

  const TYPES = [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
    'pointerleave',
    'lostpointercapture',
  ];
  for (const t of TYPES) container.addEventListener(t, onPointerEvent);
  resize();

  return {
    svg,
    canvas,
    info,
    stats,
    strokes,
    get options() {
      return { ...opts };
    },
    get drawing() {
      return live !== null;
    },

    setOptions(patch) {
      Object.assign(opts, patch);
      applyAttributes();
    },

    // Replace the drawing with saved strokes: [{ points, pointerType? }].
    load(list) {
      strokes.length = 0;
      for (const item of list) {
        const type = item.pointerType ?? 'pen';
        strokes.push({ ...shape(item.points, type), points: item.points, pointerType: type });
      }
      renderAll();
    },

    clear() {
      strokes.length = 0;
      renderAll();
      stats.strokes = 0;
      stats.dropped = 0;
      stats.cancelled = 0;
    },

    // A standalone SVG document of the committed strokes.
    toSVG() {
      const w = container.clientWidth;
      const h = container.clientHeight;
      return `<svg xmlns="${SVG_NS}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${strokes.map(pathMarkup).join('')}</svg>`;
    },

    destroy() {
      for (const t of TYPES) container.removeEventListener(t, onPointerEvent);
      stopWindowFallback();
      if (rafId) win.cancelAnimationFrame(rafId);
      ro?.disconnect();
      flag.clear();
      svg.remove();
      canvas.remove();
      container.classList.remove('smooth-ink');
    },
  };
}
