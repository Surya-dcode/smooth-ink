// Made-up handwriting for the demo: rows of looping "words" built from a
// trochoid (the curve a point on a rolling wheel traces), which looks a
// lot like cursive e's and l's. Deterministic, so every run draws the same
// page.

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// One word: a trochoid along the baseline with a little wobble.
export function word(x0, baseline, { loops = 4, size = 11, rand = Math.random } = {}) {
  const points = [];
  const steps = loops * 18;
  const advance = size * (0.9 + rand() * 0.3);
  const tall = 0.8 + rand() * 0.5;
  for (let i = 0; i <= steps; i++) {
    const t = (i / 18) * Math.PI * 2;
    const x = x0 + (t / (Math.PI * 2)) * advance + Math.sin(t) * size * 0.45;
    const y = baseline - (1 - Math.cos(t)) * size * 0.5 * tall + Math.sin(t * 0.37) * 1.2;
    points.push({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, p: 0.5 });
  }
  return { points, pointerType: 'pen', width: points.at(-1).x - x0 + size };
}

// `count` words laid out in rows inside a width x height page.
export function samplePage(count, { width = 800, height = 600, lineHeight = 32, margin = 24, seed = 42 } = {}) {
  const rand = rng(seed);
  const strokes = [];
  let x = margin;
  let baseline = margin + lineHeight;
  while (strokes.length < count) {
    const w = word(x, baseline, { loops: 2 + Math.floor(rand() * 5), size: 9 + rand() * 4, rand });
    if (x + w.width > width - margin) {
      x = margin;
      baseline += lineHeight;
      if (baseline > height - margin) baseline = margin + lineHeight + (rand() * lineHeight) / 2;
      continue;
    }
    strokes.push(w);
    x += w.width + 8 + rand() * 10;
  }
  return strokes;
}
