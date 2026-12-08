import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInkingFlag } from '../src/inking-flag.js';

function fakeRoot() {
  const attrs = new Map();
  let writes = 0;
  return {
    setAttribute: (k, v) => (writes++, attrs.set(k, v)),
    removeAttribute: (k) => (writes++, attrs.delete(k)),
    has: (k) => attrs.has(k),
    get writes() {
      return writes;
    },
  };
}

function fakeTimers() {
  let now = 0;
  let id = 0;
  const timers = new Map();
  return {
    setTimer: (fn, ms) => (timers.set(++id, { fn, at: now + ms }), id),
    clearTimer: (i) => timers.delete(i),
    advance(ms) {
      now += ms;
      for (const [i, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(i);
          t.fn();
        }
      }
    },
  };
}

test('set on start, removed after the linger', () => {
  const root = fakeRoot();
  const t = fakeTimers();
  const f = createInkingFlag({ root, linger: 500, ...t });
  f.start();
  assert.ok(root.has('data-inking'));
  f.stop();
  t.advance(499);
  assert.ok(root.has('data-inking'));
  t.advance(1);
  assert.ok(!root.has('data-inking'));
});

test('strokes in quick succession do not toggle the attribute', () => {
  const root = fakeRoot();
  const t = fakeTimers();
  const f = createInkingFlag({ root, linger: 500, ...t });
  for (let i = 0; i < 10; i++) {
    f.start();
    t.advance(100);
    f.stop();
    t.advance(200);
  }
  assert.equal(root.writes, 1);
  t.advance(500);
  assert.equal(root.writes, 2);
  assert.ok(!f.active);
});

test('clear removes it at once', () => {
  const root = fakeRoot();
  const t = fakeTimers();
  const f = createInkingFlag({ root, linger: 500, ...t });
  f.start();
  f.stop();
  f.clear();
  assert.ok(!root.has('data-inking'));
});
