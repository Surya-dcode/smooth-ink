// Drives the demo in headless Chrome over the DevTools protocol and records
// what the on-page meter reports with each fix on and off.
//
//   node --experimental-websocket bench/run.mjs      (Node 20)
//   node bench/run.mjs                               (Node 22 and later)
//
// Set CHROME_PATH if Chrome is not in the usual place. Results go to
// docs/bench-results.json and a screenshot to docs/demo.png.
//
// The strokes are synthetic pen input sent with Input.dispatchMouseEvent
// (pointerType "pen") at 240 Hz, the rate Apple Pencil reports at. This is
// desktop Chrome, so it says nothing about iPad Safari timing; it shows how
// much work each setting puts on the main thread.

import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, cpus, platform, arch } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';
import { summarize } from '../src/stats.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHROME =
  process.env.CHROME_PATH ??
  (platform() === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : 'google-chrome');
const STROKES = Number(process.env.BENCH_STROKES ?? 8);
const REPEATS = Number(process.env.BENCH_REPEATS ?? 3);
const SEED = Number(process.env.BENCH_SEED ?? 1200);
// DevTools CPU throttling rates to run the frame-time matrix at. 1 is this
// machine as it is; 4 is a rough stand-in for a slower device.
const THROTTLES = (process.env.BENCH_THROTTLE ?? '1,4').split(',').map(Number);
const HZ = 240;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

if (typeof WebSocket !== 'function') {
  console.error('No WebSocket global. On Node 20 run: node --experimental-websocket bench/run.mjs');
  process.exit(2);
}

// --- a minimal DevTools protocol client -----------------------------------

async function launchChrome() {
  const profile = await mkdtemp(join(tmpdir(), 'smooth-ink-'));
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const wsUrl = await new Promise((ok, fail) => {
    let buf = '';
    const t = setTimeout(() => fail(new Error('Chrome did not start')), 20000);
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(t);
        ok(m[1]);
      }
    });
    proc.on('exit', (code) => fail(new Error(`Chrome exited (${code}): ${buf.slice(-500)}`)));
  });
  return { proc, profile, wsUrl };
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const waiting = new Map();
  const listeners = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) {
      const { ok, fail } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) fail(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
      else ok(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  });
  const opened = new Promise((ok, fail) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', fail, { once: true });
  });
  return {
    opened,
    send(method, params = {}, sessionId) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params, sessionId }));
      return new Promise((ok, fail) => waiting.set(id, { ok, fail }));
    },
    on(fn) {
      listeners.push(fn);
    },
    close() {
      ws.close();
    },
  };
}

// --- the benchmark --------------------------------------------------------

async function main() {
  const server = await startServer(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const chrome = await launchChrome();
  process.on('exit', () => chrome.proc.kill());
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
  const cdp = connect(chrome.wsUrl);
  await cdp.opened;

  const version = await cdp.send('Browser.getVersion');
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => cdp.send(method, params, sessionId);

  const errors = [];
  let loaded = null;
  cdp.on((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(`${msg.params.entry.text} ${msg.params.entry.url ?? ''}`);
    }
    if (msg.method === 'Page.loadEventFired') loaded?.();
  });

  await page('Page.enable');
  await page('Runtime.enable');
  await page('Log.enable');
  await page('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  });

  const evaluate = async (expression) => {
    const r = await page('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };

  const navigate = async (query) => {
    const done = new Promise((ok) => (loaded = ok));
    await page('Page.navigate', { url: `${base}/demo/${query}` });
    await done;
    for (let i = 0; i < 100 && !(await evaluate('Boolean(window.inkDemo)')); i++) await sleep(50);
  };

  await navigate(`?seed=${SEED}`);
  const padRect = await evaluate(
    `(() => { const r = document.querySelector('#pad').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
  );

  // Pen input. Each event carries the time it "happened", so if the page
  // is busy the delay shows up in event.timeStamp-based latency.
  const pen = (type, x, y, t, extra = {}) =>
    page('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
      pointerType: 'pen',
      force: 0.5,
      timestamp: t / 1000,
      ...extra,
    });

  // A cursive-looking word: the same trochoid the sample ink uses.
  function wordPath(x0, y0, loops = 5, size = 14) {
    const pts = [];
    const steps = loops * 24;
    for (let i = 0; i <= steps; i++) {
      const t = (i / 24) * Math.PI * 2;
      pts.push([x0 + (t / (Math.PI * 2)) * size * 1.1 + Math.sin(t) * size * 0.45, y0 - (1 - Math.cos(t)) * size * 0.5]);
    }
    return pts;
  }

  async function stroke(points, { hz = HZ } = {}) {
    const dt = 1000 / hz;
    let t = Date.now();
    await pen('mousePressed', points[0][0], points[0][1], t);
    const sends = [];
    const start = performance.now();
    for (let i = 1; i < points.length; i++) {
      const due = start + i * dt;
      while (performance.now() < due) await sleep(0);
      t = Date.now();
      sends.push(pen('mouseMoved', points[i][0], points[i][1], t));
    }
    await Promise.all(sends);
    const last = points[points.length - 1];
    await pen('mouseReleased', last[0], last[1], Date.now());
  }

  async function writeLines(count) {
    for (let i = 0; i < count; i++) {
      const row = i % 6;
      const x = padRect.x + 40 + (i % 2) * 300;
      const y = padRect.y + 80 + row * 60;
      await stroke(wordPath(x, y));
      await sleep(120);
    }
    await sleep(400);
  }

  const allFixes = await evaluate('Object.fromEntries(inkDemo.fixes.map((k) => [k, true]))');
  const off = (...keys) => ({ ...allFixes, ...Object.fromEntries(keys.map((k) => [k, false])) });
  const allOff = Object.fromEntries(Object.keys(allFixes).map((k) => [k, false]));

  const configs = [
    ['all fixes on', allFixes],
    ['all fixes off', allOff],
    ['all fixes off except fix 1', { ...allOff, capture: true }],
    ['coalesced events off', off('coalesced')],
    ['predicted tail off', off('predicted')],
    ['live canvas off (SVG re-render)', off('liveLayer')],
    ['per-frame batching off', off('rafBatch')],
    ['live canvas and batching off', off('liveLayer', 'rafBatch')],
    ['animation pause off', off('pauseAnimations')],
    ['simplify off', off('simplify')],
  ];

  const results = { framesAndLatency: [], drops: [], taps: [] };

  // Load the page with these fixes and write one throwaway word, so the
  // first-input costs (compiling, first canvas use) are not measured.
  async function fresh(query, fixes) {
    await navigate(query);
    await evaluate(`inkDemo.setFixes(${JSON.stringify(fixes)});`);
    await stroke(wordPath(padRect.x + 40, padRect.y + 80, 2));
    await sleep(300);
    await evaluate('inkDemo.reset();');
  }

  // Each configuration runs REPEATS times, round-robin, so a burst of
  // background load on the machine is spread over all of them; samples are
  // pooled per configuration.
  const only = process.env.BENCH_ONLY;
  const chosen = configs.filter(([n]) => !only || n.includes(only));
  for (const throttle of THROTTLES) {
    await page('Emulation.setCPUThrottlingRate', { rate: throttle });
    const pooled = new Map(chosen.map(([name]) => [name, { frames: [], latencies: [], strokes: [] }]));
    for (let rep = 0; rep < REPEATS; rep++) {
      for (const [name, fixes] of chosen) {
        await fresh(`?seed=${SEED}`, fixes);
        await writeLines(STROKES);
        const raw = await evaluate('inkDemo.meter.samples()');
        const pool = pooled.get(name);
        pool.frames.push(...raw.frames);
        pool.latencies.push(...raw.latencies);
        pool.strokes.push(...raw.strokes);
      }
    }
    console.log(`\nCPU throttle ${throttle}x, ${SEED} sample words, ${REPEATS} x ${STROKES} strokes per configuration`);
    for (const [name] of chosen) {
      const pool = pooled.get(name);
      const n = pool.strokes.length;
      const avg = (k) => pool.strokes.reduce((a, x) => a + x[k], 0) / n;
      const f = summarize(pool.frames);
      const l = summarize(pool.latencies);
      const row = {
        name,
        throttle,
        frames: f,
        framesOver20ms: pool.frames.filter((v) => v > 20).length,
        latency: l,
        strokes: n,
        dropped: pool.strokes.filter((x) => x.dropped).length,
        cancelled: pool.strokes.filter((x) => x.reason === 'cancel').length,
        perStroke: { raw: avg('rawEvents'), coalesced: avg('coalescedPoints'), committed: avg('committedPoints') },
      };
      results.framesAndLatency.push(row);
      console.log(
        `${name.padEnd(34)} frames p50 ${f.p50.toFixed(1)} p95 ${f.p95.toFixed(1)} p99 ${f.p99.toFixed(1)} max ${f.max.toFixed(1)} ms (${f.count}, ${row.framesOver20ms} over 20 ms)` +
          ` | latency p50 ${l.p50.toFixed(1)} p95 ${l.p95.toFixed(1)} ms` +
          ` | points raw ${row.perStroke.raw.toFixed(1)} coalesced ${row.perStroke.coalesced.toFixed(1)} kept ${row.perStroke.committed.toFixed(1)}`,
      );
    }
  }
  await page('Emulation.setCPUThrottlingRate', { rate: 1 });

  // Strokes that start on existing ink. The start point is the middle of
  // an existing sample word's path, so the pen lands on that path.
  async function inkStarts(count) {
    const starts = await evaluate(`(() => {
      const r = document.querySelector('#pad').getBoundingClientRect();
      const paths = [...inkDemo.surface.svg.querySelectorAll('path')].slice(0, ${count});
      return paths.map((p) => { const q = p.getPointAtLength(p.getTotalLength() / 2); return [r.x + q.x, r.y + q.y]; });
    })()`);
    for (const [x, y] of starts) {
      const pts = [];
      for (let i = 0; i <= 40; i++) pts.push([x + i * 3, y + 40 * Math.sin(i / 8)]);
      await stroke(pts);
      await sleep(80);
    }
    await sleep(300);
  }

  const dropConfigs = [
    ['all fixes on', allFixes, false],
    ['all fixes off', allOff, false],
    ['all fixes on, simulated WebKit leave', allFixes, true],
    ['all fixes off, simulated WebKit leave', allOff, true],
    ['only fix 1 off, simulated WebKit leave', off('capture'), true],
  ];
  for (const [name, fixes, sim] of dropConfigs) {
    await fresh(`?seed=${SEED}`, fixes);
    await evaluate(`inkDemo.simulateWebKit = ${sim};`);
    await inkStarts(10);
    const snap = await evaluate('inkDemo.snapshot()');
    const committed = await evaluate(
      'inkDemo.surface.strokes.slice(-' + snap.strokes + ').map((s) => s.points.length)',
    );
    results.drops.push({ name, strokes: snap.strokes, dropped: snap.dropped, committedPoints: committed });
    console.log(`${name.padEnd(40)} strokes ${snap.strokes} dropped ${snap.dropped} kept points ${committed.join(',')}`);
  }

  // Single taps: are they visible? Each committed tap path is drawn into a
  // scratch canvas with its own width and round caps, and inked pixels are
  // counted. A bare "M x,y" path draws none.
  for (const [name, fixes] of [
    ['dots on', allFixes],
    ['dots off', off('dots')],
  ]) {
    await fresh('?seed=0', fixes);
    await evaluate('inkDemo.surface.clear()');
    for (let i = 0; i < 10; i++) {
      const x = padRect.x + 60 + i * 40;
      const y = padRect.y + 100;
      await pen('mousePressed', x, y, Date.now());
      await pen('mouseReleased', x, y, Date.now());
      await sleep(60);
    }
    await sleep(200);
    const visible = await evaluate(`(() => {
      const c = document.createElement('canvas'); c.width = c.height = 40;
      const ctx = c.getContext('2d');
      return inkDemo.surface.strokes.map((s) => {
        ctx.clearRect(0, 0, 40, 40);
        ctx.save(); ctx.translate(20 - s.points[0].x, 20 - s.points[0].y);
        ctx.lineWidth = s.width; ctx.lineCap = 'round'; ctx.strokeStyle = '#000';
        ctx.stroke(new Path2D(s.d)); ctx.restore();
        const px = ctx.getImageData(0, 0, 40, 40).data;
        let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 0) n++;
        return { d: s.d, inkedPixels: n };
      });
    })()`);
    const shown = visible.filter((v) => v.inkedPixels > 0).length;
    results.taps.push({ name, taps: visible.length, visible: shown, example: visible[0] });
    console.log(`taps, ${name.padEnd(10)} ${shown} of ${visible.length} visible, e.g. d="${visible[0]?.d}" -> ${visible[0]?.inkedPixels} px`);
  }

  // Screenshot: all fixes on, a few words and three taps written below
  // a lighter sample page, after a short stroke session so the meter has
  // numbers in it.
  await page('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1120, deviceScaleFactor: 2, mobile: false });
  await fresh('?seed=60', allFixes);
  const pad2 = await evaluate(
    `(() => { const r = document.querySelector('#pad').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
  );
  for (let i = 0; i < 4; i++) {
    await stroke(wordPath(pad2.x + 60 + i * 150, pad2.y + pad2.h - 120, 4 + (i % 2), 16));
    await sleep(100);
  }
  for (let i = 0; i < 3; i++) {
    const x = pad2.x + 680 + i * 14;
    const y = pad2.y + pad2.h - 120;
    await pen('mousePressed', x, y, Date.now());
    await pen('mouseReleased', x, y, Date.now());
    await sleep(60);
  }
  await sleep(400);
  const shot = await page('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: 1280, height: 1120, scale: 0.5 },
  });
  await writeFile(join(ROOT, 'docs', 'demo.png'), Buffer.from(shot.data, 'base64'));

  const support = await evaluate('inkDemo.surface.info');
  const out = {
    chrome: version.product,
    headless: true,
    os: `${platform()} ${arch()}`,
    cpu: cpus()[0]?.model,
    deviceScaleFactor: 2,
    penRateHz: HZ,
    strokesPerConfig: STROKES * REPEATS,
    cpuThrottle: THROTTLES,
    sampleWords: SEED,
    support,
    consoleErrors: errors,
    ...results,
  };
  await writeFile(join(ROOT, 'docs', 'bench-results.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`\n${version.product}, ${out.os}, ${out.cpu}`);
  console.log(`support: ${JSON.stringify(support)}`);
  console.log(`console errors: ${errors.length ? errors.join('\n') : 'none'}`);

  cdp.close();
  chrome.proc.kill();
  server.close();
  await sleep(300);
  await rm(chrome.profile, { recursive: true, force: true });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
