import { createInkSurface, DEFAULTS } from '../src/smooth-ink.js';
import { createMeter } from './meter.js';
import { samplePage } from './sample-ink.js';

const FIXES = [
  'capture',
  'dots',
  'coalesced',
  'predicted',
  'liveLayer',
  'rafBatch',
  'touchAction',
  'pauseAnimations',
  'smooth',
  'simplify',
];

const $ = (sel) => document.querySelector(sel);
const pad = $('#pad');
const meter = createMeter();
const params = new URLSearchParams(location.search);

const surface = createInkSurface(pad, {
  onStrokeStart: () => meter.strokeStart(),
  onStrokeEnd: (info) => {
    meter.strokeEnd(info);
    render();
  },
  onDraw: (times, at) => meter.draw(times, at),
});

// Demo only: replay the event sequence WebKit can send when a pen lands on
// a hit-testable path that a re-render then replaces.
let simulateWebKit = params.get('simulateWebkit') === '1';
pad.addEventListener('pointerdown', (e) => {
  if (!simulateWebKit || !(e.target instanceof SVGPathElement)) return;
  const init = {
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    buttons: e.buttons,
    clientX: e.clientX,
    clientY: e.clientY,
    relatedTarget: null,
  };
  queueMicrotask(() => {
    pad.dispatchEvent(new PointerEvent('pointerout', { ...init, bubbles: true }));
    pad.dispatchEvent(new PointerEvent('pointerleave', init));
  });
});

function setFixes(patch) {
  surface.setOptions(patch);
  for (const box of document.querySelectorAll('[data-fix]')) {
    box.checked = Boolean(surface.options[box.dataset.fix]);
  }
}

function seed(count) {
  const r = pad.getBoundingClientRect();
  surface.load(samplePage(count, { width: r.width, height: r.height }));
}

function reset() {
  meter.reset();
  surface.stats.strokes = 0;
  surface.stats.dropped = 0;
  surface.stats.cancelled = 0;
  render();
}

const fmt = (v, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : '-');

function render() {
  const s = meter.snapshot();
  $('#m-frames').textContent = s.frames.count
    ? `${fmt(s.frames.p50)} / ${fmt(s.frames.p95)} / ${fmt(s.frames.p99)}`
    : '-';
  $('#m-frames').classList.toggle('bad', s.frames.p95 > 20);
  $('#m-long').textContent = s.frames.count ? `${s.framesOver20ms} of ${s.frames.count}` : '-';
  $('#m-latency').textContent = s.latency.count ? `${fmt(s.latency.p50)} / ${fmt(s.latency.p95)}` : '-';
  $('#m-points').textContent = s.lastStroke
    ? `${s.lastStroke.raw} / ${s.lastStroke.coalesced} / ${s.lastStroke.committed}`
    : '-';
  $('#m-avg').textContent = s.perStroke
    ? `${fmt(s.perStroke.raw)} / ${fmt(s.perStroke.coalesced)} / ${fmt(s.perStroke.committed)}`
    : '-';
  $('#m-strokes').textContent = `${s.strokes} / ${s.dropped} / ${s.cancelled}`;
  $('#m-strokes').classList.toggle('bad', s.dropped > 0);
}

function renderSupport() {
  const i = surface.info;
  const yes = (b) => (b ? 'yes' : 'no');
  $('#m-support').textContent =
    `This browser: getCoalescedEvents ${yes(i.coalescedEvents)}, getPredictedEvents ${yes(i.predictedEvents)}, desynchronized canvas ${yes(i.desynchronized)}`;
}

// Wiring.
for (const box of document.querySelectorAll('[data-fix]')) {
  box.addEventListener('change', () => surface.setOptions({ [box.dataset.fix]: box.checked }));
}
$('#all-on').addEventListener('click', () => setFixes(Object.fromEntries(FIXES.map((k) => [k, true]))));
$('#all-off').addEventListener('click', () => setFixes(Object.fromEntries(FIXES.map((k) => [k, false]))));
$('#simulate-webkit').checked = simulateWebKit;
$('#simulate-webkit').addEventListener('change', (e) => (simulateWebKit = e.target.checked));
$('#clear').addEventListener('click', () => {
  surface.clear();
  reset();
});
$('#reset').addEventListener('click', reset);
$('#seed').addEventListener('change', (e) => {
  seed(Number(e.target.value));
  reset();
});
$('#export').addEventListener('click', () => {
  const blob = new Blob([surface.toSVG()], { type: 'image/svg+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'notes.svg';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

const NOTES = [
  'Pick up film for the old camera',
  'Ask about the Thursday reading group',
  'Sketch the bike rack idea before Friday',
  'Seed packets: basil, chard, two kinds of beans',
  'Return the library book on tides',
  'Practice the left-hand part, bars 12 to 20',
  'Map the walking loop around the reservoir',
  'Write back about the pottery class',
];
$('#notes').innerHTML = NOTES.map((n) => `<li>${n}</li>`).join('');

// URL presets, used by the benchmark: ?fixes=off, ?seed=400.
if (params.get('fixes') === 'off') setFixes(Object.fromEntries(FIXES.map((k) => [k, false])));
const seedCount = params.has('seed') ? Number(params.get('seed')) : 400;
if (![...$('#seed').options].some((o) => o.value === String(seedCount))) {
  $('#seed').add(new Option(`${seedCount} words`, String(seedCount)));
}
$('#seed').value = String(seedCount);
seed(seedCount);
renderSupport();
render();

window.inkDemo = {
  surface,
  meter,
  setFixes,
  seed,
  reset,
  snapshot: () => meter.snapshot(),
  fixes: FIXES,
  defaults: DEFAULTS,
  set simulateWebKit(v) {
    simulateWebKit = v;
    $('#simulate-webkit').checked = v;
  },
};
