// When does a stroke start and end?
//
// The surface feeds every pointer event it sees through handle(). The
// machine answers with what to do; it never touches the DOM, so it can be
// tested with plain objects.
//
// Actions:
//   start      begin a stroke for this pointer
//   move       add the event's points to the stroke
//   end        commit the stroke
//   cancel     the browser cancelled the pointer (system gesture, palm
//              rejection, a scroll that took over); commit what was drawn
//   recapture  pointer capture was lost while the pointer is still down;
//              take it again and keep drawing
//   ignore     nothing to do
//
// With leaveEndsStroke: false (the fix), only pointerup and pointercancel
// end a pen or touch stroke. pointerleave is ignored for them, because
// WebKit can send it at pen-down when the element under the pen is
// replaced by a re-render, with relatedTarget null, as if the pen had left
// the page. For a mouse, a pointerleave with no buttons pressed does end
// the stroke: the button was released outside the window and the
// pointerup went somewhere else.
//
// With leaveEndsStroke: true (the naive behavior, for the demo), a
// pointerleave for the active pointer ends the stroke. If the pointer was
// still pressed, the result is flagged `dropped`: the user was still
// writing.
//
// pointerout is ignored in both modes. It bubbles up from every child the
// pointer crosses, so ending on it would cut a stroke whenever the pen
// moved off a hit-testable path.

export function createStrokeMachine({ leaveEndsStroke = false } = {}) {
  let active = null;
  let activeType = null;

  const finish = (action, reason, extra = {}) => {
    const result = { action, reason, pointerId: active, pointerType: activeType, ...extra };
    active = null;
    activeType = null;
    return result;
  };
  const ignore = (reason) => ({ action: 'ignore', reason });

  return {
    get active() {
      return active;
    },
    set leaveEndsStroke(v) {
      leaveEndsStroke = v;
    },
    get leaveEndsStroke() {
      return leaveEndsStroke;
    },

    handle(ev) {
      const { type, pointerId, pointerType = 'mouse', buttons = 0, button = 0 } = ev;

      if (type === 'pointerdown') {
        if (active !== null) return ignore('busy');
        if (pointerType === 'mouse' && button !== 0) return ignore('not-primary-button');
        active = pointerId;
        activeType = pointerType;
        return { action: 'start', pointerId, pointerType };
      }

      if (active === null) return ignore('idle');
      if (pointerId !== active) return ignore('other-pointer');

      switch (type) {
        case 'pointermove':
          // A mouse moving with no buttons down means we missed its pointerup.
          if (pointerType === 'mouse' && buttons === 0) return finish('end', 'missed-up');
          return { action: 'move', pointerId };
        case 'pointerup':
          return finish('end', 'up');
        case 'pointercancel':
          return finish('cancel', 'cancel');
        case 'lostpointercapture':
          if (leaveEndsStroke) return ignore('capture-not-used');
          if (buttons === 0) return finish('end', 'capture-lost-up');
          return { action: 'recapture', pointerId };
        default:
          break;
      }

      if (type === 'pointerleave') {
        if (leaveEndsStroke) return finish('end', type, { dropped: buttons !== 0 });
        if (pointerType === 'mouse' && buttons === 0) return finish('end', type);
        return ignore('leave-while-down');
      }

      return ignore('unknown-event');
    },

    reset() {
      active = null;
      activeType = null;
    },
  };
}
