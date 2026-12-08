import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStrokeMachine } from '../src/stroke-machine.js';

const ev = (type, pointerType = 'pen', extra = {}) => ({
  type,
  pointerId: 7,
  pointerType,
  buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
  button: 0,
  ...extra,
});

const run = (m, events) => events.map((e) => m.handle(e).action);

test('down, move, up is one stroke', () => {
  const m = createStrokeMachine();
  assert.deepEqual(run(m, [ev('pointerdown'), ev('pointermove'), ev('pointerup')]), ['start', 'move', 'end']);
  assert.equal(m.active, null);
});

test('pointerleave and pointerout from a pen at pen-down do not end the stroke', () => {
  // The WebKit sequence: down on an old path, a re-render replaces it, and
  // the browser reports the pen as gone (relatedTarget null) while it is
  // still on the glass.
  const m = createStrokeMachine();
  const actions = run(m, [
    ev('pointerdown'),
    ev('pointerout', 'pen', { relatedTarget: null }),
    ev('pointerleave', 'pen', { relatedTarget: null }),
    ev('pointermove'),
    ev('pointermove'),
    ev('pointerup'),
  ]);
  assert.deepEqual(actions, ['start', 'ignore', 'ignore', 'move', 'move', 'end']);
});

test('pointerleave from touch does not end the stroke', () => {
  const m = createStrokeMachine();
  assert.deepEqual(run(m, [ev('pointerdown', 'touch'), ev('pointerleave', 'touch'), ev('pointermove', 'touch')]), [
    'start',
    'ignore',
    'move',
  ]);
});

test('pointerleave from a mouse with a button held does not end the stroke', () => {
  const m = createStrokeMachine();
  assert.deepEqual(run(m, [ev('pointerdown', 'mouse'), ev('pointerleave', 'mouse', { buttons: 1 })]), ['start', 'ignore']);
});

test('pointerleave from a mouse with no buttons ends the stroke', () => {
  const m = createStrokeMachine();
  m.handle(ev('pointerdown', 'mouse'));
  const r = m.handle(ev('pointerleave', 'mouse', { buttons: 0 }));
  assert.equal(r.action, 'end');
  assert.equal(r.dropped, undefined);
});

test('pointercancel ends the stroke as a cancel', () => {
  const m = createStrokeMachine();
  m.handle(ev('pointerdown', 'touch'));
  m.handle(ev('pointermove', 'touch'));
  const r = m.handle(ev('pointercancel', 'touch'));
  assert.equal(r.action, 'cancel');
  assert.equal(m.active, null);
});

test('naive mode: leave ends the stroke and flags it as dropped if the pen was down', () => {
  const m = createStrokeMachine({ leaveEndsStroke: true });
  m.handle(ev('pointerdown'));
  const r = m.handle(ev('pointerleave', 'pen', { buttons: 1 }));
  assert.equal(r.action, 'end');
  assert.equal(r.dropped, true);
  // The rest of the stroke has nowhere to go.
  assert.equal(m.handle(ev('pointermove')).action, 'ignore');
  assert.equal(m.handle(ev('pointerup')).action, 'ignore');
});

test('pointerout never ends a stroke, in either mode', () => {
  for (const leaveEndsStroke of [false, true]) {
    const m = createStrokeMachine({ leaveEndsStroke });
    m.handle(ev('pointerdown'));
    assert.equal(m.handle(ev('pointerout', 'pen', { relatedTarget: null })).action, 'ignore');
    assert.equal(m.handle(ev('pointerout', 'mouse', { buttons: 0 })).action, 'ignore');
    assert.equal(m.active, 7);
  }
});

test('naive mode: a leave after the pen lifted is not a drop', () => {
  const m = createStrokeMachine({ leaveEndsStroke: true });
  m.handle(ev('pointerdown', 'mouse'));
  const r = m.handle(ev('pointerleave', 'mouse', { buttons: 0 }));
  assert.equal(r.dropped, false);
});

test('lost capture while the pen is down asks to recapture and keeps the stroke', () => {
  const m = createStrokeMachine();
  m.handle(ev('pointerdown'));
  assert.equal(m.handle(ev('lostpointercapture', 'pen', { buttons: 1 })).action, 'recapture');
  assert.equal(m.active, 7);
  assert.equal(m.handle(ev('pointermove')).action, 'move');
  assert.equal(m.handle(ev('pointerup')).action, 'end');
});

test('lost capture with no buttons pressed ends the stroke (pointerup went elsewhere)', () => {
  const m = createStrokeMachine();
  m.handle(ev('pointerdown'));
  const r = m.handle(ev('lostpointercapture', 'pen', { buttons: 0 }));
  assert.equal(r.action, 'end');
  assert.equal(r.reason, 'capture-lost-up');
});

test('the lostpointercapture that follows a normal pointerup is ignored', () => {
  const m = createStrokeMachine();
  assert.deepEqual(run(m, [ev('pointerdown'), ev('pointerup'), ev('lostpointercapture', 'pen', { buttons: 0 })]), [
    'start',
    'end',
    'ignore',
  ]);
});

test('a second pointer is ignored while a stroke is active', () => {
  const m = createStrokeMachine();
  m.handle(ev('pointerdown'));
  assert.equal(m.handle({ ...ev('pointerdown', 'touch'), pointerId: 9 }).action, 'ignore');
  assert.equal(m.handle({ ...ev('pointermove', 'touch'), pointerId: 9 }).action, 'ignore');
  assert.equal(m.handle({ ...ev('pointerup', 'touch'), pointerId: 9 }).action, 'ignore');
  assert.equal(m.active, 7);
});

test('a mouse right-click does not start a stroke', () => {
  const m = createStrokeMachine();
  assert.equal(m.handle(ev('pointerdown', 'mouse', { button: 2 })).action, 'ignore');
});

test('a mouse move with no buttons ends a stroke whose pointerup was missed', () => {
  const m = createStrokeMachine();
  m.handle(ev('pointerdown', 'mouse'));
  assert.equal(m.handle(ev('pointermove', 'mouse', { buttons: 0 })).reason, 'missed-up');
});

test('events with no active stroke are ignored', () => {
  const m = createStrokeMachine();
  assert.deepEqual(run(m, [ev('pointermove'), ev('pointerup'), ev('pointerleave'), ev('pointercancel')]), [
    'ignore',
    'ignore',
    'ignore',
    'ignore',
  ]);
});

test('the leave rule can be switched at runtime', () => {
  const m = createStrokeMachine();
  m.leaveEndsStroke = true;
  m.handle(ev('pointerdown'));
  assert.equal(m.handle(ev('pointerleave')).action, 'end');
});
