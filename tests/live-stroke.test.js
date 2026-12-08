import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveStroke } from '../src/live-stroke.js';

const P = (x, y) => ({ x, y });

test('each event replaces the previous predicted tail', () => {
  const s = new LiveStroke();
  s.add([P(0, 0)], [P(1, 0), P(2, 0)]);
  assert.deepEqual(s.renderPoints(), [P(0, 0), P(1, 0), P(2, 0)]);
  s.add([P(1, 1)], [P(2, 2)]);
  // The old guesses (1,0) and (2,0) are gone, not kept as ink.
  assert.deepEqual(s.renderPoints(), [P(0, 0), P(1, 1), P(2, 2)]);
  assert.deepEqual(s.points, [P(0, 0), P(1, 1)]);
});

test('an event with no prediction clears the old tail', () => {
  const s = new LiveStroke();
  s.add([P(0, 0)], [P(5, 5)]);
  s.add([P(1, 0)]);
  assert.deepEqual(s.renderPoints(), [P(0, 0), P(1, 0)]);
});

test('finish drops the prediction and returns only real points', () => {
  const s = new LiveStroke();
  s.add([P(0, 0), P(1, 0), P(2, 0)], [P(3, 0)]);
  assert.deepEqual(s.finish(), [P(0, 0), P(1, 0), P(2, 0)]);
  assert.deepEqual(s.renderPoints(), [P(0, 0), P(1, 0), P(2, 0)]);
});

test('coalesced points are all kept, in order', () => {
  const s = new LiveStroke();
  s.add([P(0, 0)]);
  s.add([P(1, 0), P(2, 0), P(3, 0), P(4, 0)]);
  assert.equal(s.points.length, 5);
  assert.equal(s.rawEvents, 2);
  assert.equal(s.coalescedPoints, 5);
});

test('consecutive duplicate points are skipped but still counted', () => {
  const s = new LiveStroke();
  s.add([P(0, 0), P(0, 0), P(1, 1)]);
  assert.deepEqual(s.points, [P(0, 0), P(1, 1)]);
  assert.equal(s.coalescedPoints, 3);
});

test('prediction is capped by count', () => {
  const s = new LiveStroke({ maxPredicted: 2 });
  s.add([P(0, 0)], [P(1, 0), P(2, 0), P(3, 0), P(4, 0)]);
  assert.deepEqual(s.predicted, [P(1, 0), P(2, 0)]);
});

test('prediction stops at the first point that is too far away', () => {
  const s = new LiveStroke({ maxPredicted: 5, maxPredictedDistance: 10 });
  s.add([P(0, 0)], [P(4, 0), P(8, 0), P(30, 0), P(9, 0)]);
  assert.deepEqual(s.predicted, [P(4, 0), P(8, 0)]);
});

test('maxPredicted 0 turns prediction off', () => {
  const s = new LiveStroke({ maxPredicted: 0 });
  s.add([P(0, 0)], [P(1, 0)]);
  assert.deepEqual(s.predicted, []);
});
