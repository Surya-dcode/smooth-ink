import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strokePath, outlinePath, dedupe, isTap, widthForPressure, bounds, DOT_SEGMENT } from '../src/smooth.js';

const P = (x, y) => ({ x, y });

test('empty input gives an empty path', () => {
  assert.equal(strokePath([]), '');
  assert.equal(outlinePath([], []), '');
});

test('a single point draws a dot, not a bare moveto', () => {
  const d = strokePath([P(10, 20)]);
  assert.equal(d, `M10,20l${DOT_SEGMENT},0`);
  // The naive output, kept for the demo, has no segment and renders nothing.
  assert.equal(strokePath([P(10, 20)], { dots: false }), 'M10,20');
});

test('repeated points at one spot are a tap and draw a dot', () => {
  assert.equal(strokePath([P(5, 5), P(5, 5), P(5.2, 5.1)]), `M5,5l${DOT_SEGMENT},0`);
});

test('two points give a straight line', () => {
  assert.equal(strokePath([P(0, 0), P(10, 0)]), 'M0,0L10,0');
});

test('three or more points use quadratic curves through the midpoints', () => {
  const d = strokePath([P(0, 0), P(10, 0), P(10, 10), P(20, 10)]);
  assert.equal(d, 'M0,0L5,0Q10,0 10,5Q10,10 15,10L20,10');
});

test('smoothing starts at the first point and ends at the last', () => {
  const pts = [P(1.5, 2), P(8, 3), P(12, 9), P(20, 4), P(31.25, 7)];
  const d = strokePath(pts);
  assert.ok(d.startsWith('M1.5,2'));
  assert.ok(d.endsWith('L31.25,7'));
  // One curve per interior point.
  assert.equal((d.match(/Q/g) || []).length, pts.length - 2);
});

test('smooth: false gives a polyline', () => {
  assert.equal(strokePath([P(0, 0), P(1, 1), P(2, 0)], { smooth: false }), 'M0,0L1,1L2,0');
});

test('coordinates are rounded to two decimals', () => {
  assert.equal(strokePath([P(0.123456, 1.98765), P(3, 4)]), 'M0.12,1.99L3,4');
});

test('dedupe removes only consecutive repeats', () => {
  assert.deepEqual(dedupe([P(0, 0), P(0, 0), P(1, 1), P(0, 0)]), [P(0, 0), P(1, 1), P(0, 0)]);
});

test('isTap', () => {
  assert.equal(isTap([P(0, 0)]), true);
  assert.equal(isTap([P(0, 0), P(0.3, 0.3)]), true);
  assert.equal(isTap([P(0, 0), P(3, 0)]), false);
  assert.equal(isTap([]), false);
});

test('outline of a single point is a filled circle of the stroke width', () => {
  const d = outlinePath([P(10, 10)], [4]);
  assert.equal(d, 'M8,10a2,2 0 1 0 4,0a2,2 0 1 0 -4,0Z');
});

test('outline of a line is closed and offset by half the width on each side', () => {
  const d = outlinePath([P(0, 0), P(10, 0)], [4, 4]);
  // Starts on one side (y = 2), caps to the other (y = -2), comes back.
  assert.ok(d.startsWith('M0,2'));
  assert.ok(d.includes('L10,2'));
  assert.ok(d.includes('A2,2 0 0 0 10,-2'));
  assert.ok(d.includes('L0,-2'));
  assert.ok(d.endsWith('A2,2 0 0 0 0,2Z'));
});

test('widthForPressure only scales pens', () => {
  const o = { width: 2, minWidth: 1, maxWidth: 5 };
  assert.equal(widthForPressure(0.5, 'mouse', o), 2);
  assert.equal(widthForPressure(0.7, 'touch', o), 2);
  assert.equal(widthForPressure(0, 'pen', o), 2); // hovering pen reports 0
  assert.equal(widthForPressure(1, 'pen', o), 5);
  assert.equal(widthForPressure(0.5, 'pen', o), 3);
  assert.equal(widthForPressure(3, 'pen', o), 5); // clamped
});

test('bounds pads the box', () => {
  assert.deepEqual(bounds([P(1, 2), P(5, 9)], 1), { x: 0, y: 1, w: 6, h: 9 });
  assert.equal(bounds([]), null);
});
