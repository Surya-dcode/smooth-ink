// The data-inking attribute on <html>.
//
// smooth-ink.css pauses CSS animations on the page while the attribute is
// present. It is set when a stroke starts and removed a short while after
// the last stroke ends, so writing a word (many short strokes) does not
// flip it, and restyle the whole document, between every stroke.

export function createInkingFlag({
  root = globalThis.document?.documentElement,
  attribute = 'data-inking',
  linger = 600,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let timer = null;
  let on = false;

  const set = () => {
    if (!on) {
      on = true;
      root?.setAttribute(attribute, '');
    }
  };
  const unset = () => {
    timer = null;
    if (on) {
      on = false;
      root?.removeAttribute(attribute);
    }
  };

  return {
    get active() {
      return on;
    },
    start() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      set();
    },
    stop() {
      if (timer !== null) clearTimer(timer);
      if (linger <= 0) return unset();
      timer = setTimer(unset, linger);
    },
    // Remove immediately, for teardown or when the feature is switched off.
    clear() {
      if (timer !== null) clearTimer(timer);
      unset();
    },
  };
}
