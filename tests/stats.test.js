import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile, summarize } from '../src/stats.js';

test('percentile interpolates like numpy', () => {
  const v = [1, 2, 3, 4];
  assert.equal(percentile(v, 0), 1);
  assert.equal(percentile(v, 50), 2.5);
  assert.equal(percentile(v, 100), 4);
  assert.ok(Math.abs(percentile(v, 95) - 3.85) < 1e-12);
  assert.ok(Number.isNaN(percentile([], 50)));
});

test('percentile does not mutate or depend on input order', () => {
  const v = [9, 1, 5];
  assert.equal(percentile(v, 50), 5);
  assert.deepEqual(v, [9, 1, 5]);
});

test('summarize', () => {
  const s = summarize([16, 17, 16, 50]);
  assert.equal(s.count, 4);
  assert.equal(s.max, 50);
  assert.equal(s.mean, 24.75);
  assert.equal(s.p50, 16.5);
});
