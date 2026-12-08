// Ramer-Douglas-Peucker simplification, run once when a stroke is
// committed.
//
// A pen at 240 Hz with coalesced events gives several hundred points for a
// short word. Most of them sit on nearly straight runs and add nothing at
// screen size. RDP keeps the first and last point, finds the point farthest
// from the segment between them, and keeps it (and recurses on both halves)
// only if it is farther than `tolerance`. The result never strays more than
// `tolerance` CSS pixels from the original points.
//
// Distance is measured to the segment, not the infinite line through it.
// With the line distance, a stroke that doubles back on itself (a "c" drawn
// over an "l") can lose its turning point, because that point lies on the
// line even though it is far from the segment.

// Distance from p to the segment a-b.
export function segmentDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// Returns a new array with the kept points (the same objects, so pressure
// and time travel with them). Iterative, so a 10,000 point stroke cannot
// overflow the call stack.
export function simplify(points, tolerance = 0.5) {
  const n = points.length;
  if (n <= 2 || !(tolerance > 0)) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxDist = -1;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistance(points[i], points[first], points[last]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index !== -1 && maxDist > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i]);
  return out;
}
