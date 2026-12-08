// The stroke being drawn right now: confirmed points plus a predicted tail.
//
// Confirmed points come from the event and its coalesced events. They are
// real samples and are kept. Predicted points come from
// getPredictedEvents(): the browser's guess where the pen will be in the
// next few milliseconds. They are drawn to hide some latency, but they are
// a guess, so every new event throws the old tail away and brings its own.
// The committed stroke never contains predicted points.

export class LiveStroke {
  constructor({ maxPredicted = 3, maxPredictedDistance = 24 } = {}) {
    this.maxPredicted = maxPredicted;
    this.maxPredictedDistance = maxPredictedDistance;
    this.points = [];
    this.predicted = [];
    this.rawEvents = 0;
    this.coalescedPoints = 0;
  }

  // One pointer event's worth of input. `confirmed` is the event's
  // coalesced points (or the event itself); `predicted` replaces whatever
  // tail the previous event left.
  add(confirmed, predicted = []) {
    this.rawEvents++;
    for (const p of confirmed) {
      this.coalescedPoints++;
      const last = this.points[this.points.length - 1];
      if (last && last.x === p.x && last.y === p.y) continue;
      this.points.push(p);
    }
    this.predicted = this.clampPrediction(predicted);
  }

  // Keep at most `maxPredicted` points, and stop at the first one that is
  // farther than `maxPredictedDistance` from the last real point. A long
  // prediction overshoots on every sharp turn and makes the line jump back.
  clampPrediction(predicted) {
    const last = this.points[this.points.length - 1];
    if (!last || this.maxPredicted <= 0) return [];
    const out = [];
    for (const p of predicted) {
      if (out.length >= this.maxPredicted) break;
      if (Math.hypot(p.x - last.x, p.y - last.y) > this.maxPredictedDistance) break;
      out.push(p);
    }
    return out;
  }

  // What to draw this frame.
  renderPoints() {
    return this.predicted.length ? this.points.concat(this.predicted) : this.points;
  }

  // End of the stroke: drop the guess, return the real points.
  finish() {
    this.predicted = [];
    return this.points;
  }
}
