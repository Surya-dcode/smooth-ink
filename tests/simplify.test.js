import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simplify, segmentDistance } from '../src/simplify.js';

const P = (x, y) => ({ x, y });

test('collinear points collapse to the endpoints', () => {
  const pts = Array.from({ length: 50 }, (_, i) => P(i, 2 * i));
  assert.deepEqual(simplify(pts, 0.1), [P(0, 0), P(49, 98)]);
});

test('a corner is kept', () => {
  const pts = [P(0, 0), P(5, 0), P(10, 0), P(10, 5), P(10, 10)];
  assert.deepEqual(simplify(pts, 0.5), [P(0, 0), P(10, 0), P(10, 10)]);
});

test('known case: small wiggles under the tolerance go, the big one stays', () => {
  const pts = [P(0, 0), P(1, 0.1), P(2, -0.1), P(3, 5), P(4, 6), P(5, 7), P(6, 8.1), P(7, 9)];
  assert.deepEqual(simplify(pts, 1), [P(0, 0), P(2, -0.1), P(3, 5), P(7, 9)]);
});

test('first and last points are always kept', () => {
  const pts = [P(3, 3), P(3.1, 3), P(3.2, 3.1), P(3.3, 3)];
  const out = simplify(pts, 100);
  assert.equal(out[0], pts[0]);
  assert.equal(out[out.length - 1], pts[pts.length - 1]);
});

test('every dropped point is within the tolerance of the simplified line', () => {
  // A noisy spiral, deterministic.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const pts = [];
  for (let i = 0; i < 600; i++) {
    const a = i / 30;
    pts.push(P(200 + a * 12 * Math.cos(a) + rand(), 200 + a * 12 * Math.sin(a) + rand()));
  }
  for (const tol of [0.25, 0.5, 1, 2]) {
    const out = simplify(pts, tol);
    assert.ok(out.length < pts.length);
    const idx = out.map((p) => pts.indexOf(p));
    for (let k = 0; k < idx.length - 1; k++) {
      for (let i = idx[k] + 1; i < idx[k + 1]; i++) {
        const d = segmentDistance(pts[i], pts[idx[k]], pts[idx[k + 1]]);
        assert.ok(d <= tol + 1e-9, `point ${i} is ${d} from the line at tolerance ${tol}`);
      }
    }
  }
});

test('a larger tolerance never keeps more points', () => {
  const pts = Array.from({ length: 200 }, (_, i) => P(i, 10 * Math.sin(i / 7)));
  let prev = Infinity;
  for (const tol of [0.1, 0.3, 1, 3, 10]) {
    const n = simplify(pts, tol).length;
    assert.ok(n <= prev);
    prev = n;
  }
});

test('a stroke that doubles back keeps its turning point', () => {
  // Out to x = 10 and back to x = 2, all on one line. The turning point
  // lies on the infinite line through the endpoints, so a line-distance
  // RDP would drop it and the stroke would lose its far end.
  const pts = [P(0, 0), P(5, 0), P(10, 0), P(6, 0), P(2, 0)];
  assert.deepEqual(simplify(pts, 0.5), [P(0, 0), P(10, 0), P(2, 0)]);
});

test('extra fields such as pressure travel with the kept points', () => {
  const pts = [{ x: 0, y: 0, p: 0.2 }, { x: 5, y: 0, p: 0.4 }, { x: 10, y: 10, p: 0.9 }];
  assert.deepEqual(simplify(pts, 0.5).map((p) => p.p), [0.2, 0.4, 0.9]);
});

test('tiny inputs and a zero tolerance are returned as copies', () => {
  const two = [P(0, 0), P(1, 1)];
  assert.deepEqual(simplify(two, 1), two);
  assert.notEqual(simplify(two, 1), two);
  const three = [P(0, 0), P(1, 0), P(2, 0)];
  assert.deepEqual(simplify(three, 0), three);
});

test('a long, mostly straight stroke is cheap to simplify', () => {
  // 50,000 points along a line with sub-tolerance jitter: one pass.
  const pts = Array.from({ length: 50000 }, (_, i) => P(i / 10, (i % 3) * 0.05));
  assert.equal(simplify(pts, 0.5).length, 2);
});
