// Turning a list of points into path data.
//
// Every function here returns an SVG path string. The committed layer puts
// it in a <path d="...">, and the live canvas draws the same string with
// new Path2D(d), so both layers render a stroke identically.
//
// Points are { x, y } in CSS pixels. Extra fields (pressure, time) are
// ignored here.

// Length of the segment used to draw a dot. A path that is only "M x,y"
// draws nothing, and the canvas spec drops zero-length segments, so a tap
// needs a real (if tiny) segment for the round caps to show up.
export const DOT_SEGMENT = 0.01;

const round = (v) => Math.round(v * 100) / 100;
const pt = (x, y) => `${round(x)},${round(y)}`;

// Drop points that repeat the previous one. Pointer hardware often reports
// the same position twice, and repeats add nothing but zero-length segments.
export function dedupe(points) {
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push(p);
  }
  return out;
}

// True when every point sits within `epsilon` of the first one, so the
// stroke is a tap and should be drawn as a dot.
export function isTap(points, epsilon = 0.5) {
  if (points.length === 0) return false;
  const { x, y } = points[0];
  return points.every((p) => Math.hypot(p.x - x, p.y - y) <= epsilon);
}

// Path for a stroke drawn with `stroke-width` and round caps.
//
// Quadratic midpoint smoothing: each recorded point becomes the control
// point of a quadratic curve that runs from the midpoint before it to the
// midpoint after it. The curve passes through the first and last points
// exactly and never overshoots the polyline the way a Catmull-Rom spline
// can on sharp turns.
//
// options.dots: draw taps as a dot (default true). With false, a tap gives
//   "M x,y", which is what a naive implementation produces and renders
//   nothing.
// options.smooth: false gives a plain polyline.
export function strokePath(points, { dots = true, smooth = true } = {}) {
  const pts = dedupe(points);
  if (pts.length === 0) return '';
  if (pts.length === 1 || (dots && isTap(pts))) {
    const { x, y } = pts[0];
    if (!dots) return `M${pt(x, y)}`;
    return `M${pt(x, y)}l${DOT_SEGMENT},0`;
  }
  if (pts.length === 2 || !smooth) {
    return `M${pt(pts[0].x, pts[0].y)}` + pts.slice(1).map((p) => `L${pt(p.x, p.y)}`).join('');
  }
  let d = `M${pt(pts[0].x, pts[0].y)}`;
  // Straight to the first midpoint, then curves between midpoints.
  const m0x = (pts[0].x + pts[1].x) / 2;
  const m0y = (pts[0].y + pts[1].y) / 2;
  d += `L${pt(m0x, m0y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const c = pts[i];
    const n = pts[i + 1];
    d += `Q${pt(c.x, c.y)} ${pt((c.x + n.x) / 2, (c.y + n.y) / 2)}`;
  }
  const last = pts[pts.length - 1];
  d += `L${pt(last.x, last.y)}`;
  return d;
}

// Width for one point when pressure is on. Only pens report useful
// pressure; a mouse reports a constant 0.5 while a button is down and
// touch reports 0 or a rough force value, so both get the base width.
export function widthForPressure(pressure, pointerType, { width = 2.5, minWidth, maxWidth } = {}) {
  const lo = minWidth ?? width * 0.4;
  const hi = maxWidth ?? width * 1.8;
  if (pointerType !== 'pen' || !(pressure > 0)) return width;
  const p = Math.min(1, Math.max(0, pressure));
  return lo + (hi - lo) * p;
}

// Closed outline for a variable-width stroke, to be filled. `widths[i]`
// is the full width at points[i]. Each point is pushed out along the
// normal by half its width on both sides; the two sides are smoothed the
// same way as strokePath and joined with round caps.
export function outlinePath(points, widths, { dots = true } = {}) {
  const pairs = [];
  for (let i = 0; i < points.length; i++) {
    const last = pairs[pairs.length - 1];
    const p = points[i];
    if (last && last.x === p.x && last.y === p.y) continue;
    pairs.push({ x: p.x, y: p.y, w: widths[i] ?? widths[widths.length - 1] ?? 1 });
  }
  if (pairs.length === 0) return '';
  if (pairs.length === 1 || isTap(pairs)) {
    const { x, y } = pairs[0];
    if (!dots) return `M${pt(x, y)}`;
    const r = Math.max(...pairs.map((p) => p.w)) / 2;
    return `M${pt(x - r, y)}a${round(r)},${round(r)} 0 1 0 ${round(2 * r)},0a${round(r)},${round(r)} 0 1 0 ${round(-2 * r)},0Z`;
  }
  const left = [];
  const right = [];
  for (let i = 0; i < pairs.length; i++) {
    const prev = pairs[Math.max(0, i - 1)];
    const next = pairs[Math.min(pairs.length - 1, i + 1)];
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const h = pairs[i].w / 2;
    // Normal (-dy, dx). In screen coordinates (y down) this points to the
    // right of the direction of travel.
    left.push({ x: pairs[i].x - dy * h, y: pairs[i].y + dx * h });
    right.push({ x: pairs[i].x + dy * h, y: pairs[i].y - dx * h });
  }
  const side = (pts) => {
    // strokePath without the leading M, so two sides can be chained.
    return strokePath(pts, { dots: false }).replace(/^M[^LQ]*/, '');
  };
  const endR = round(pairs[pairs.length - 1].w / 2);
  const startR = round(pairs[0].w / 2);
  const rEnd = right[right.length - 1];
  let d = `M${pt(left[0].x, left[0].y)}`;
  d += side(left);
  d += `A${endR},${endR} 0 0 0 ${pt(rEnd.x, rEnd.y)}`;
  d += side(right.slice().reverse());
  d += `A${startR},${startR} 0 0 0 ${pt(left[0].x, left[0].y)}Z`;
  return d;
}

// Axis-aligned box around the points, grown by `pad` on every side.
export function bounds(points, pad = 0) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (minX === Infinity) return null;
  return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
}
