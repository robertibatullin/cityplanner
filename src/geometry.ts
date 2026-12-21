/**
 * Geometry of map primitives, independent of rendering.
 *
 * Coordinates are screen-like: x grows to the right, y grows downwards.
 * Angles are in degrees, clockwise on screen (as in SVG rotate()).
 *
 * A street is a band around its centre line: a fine polyline through its
 * points, pulled toward its curve controls. The band is cut into convex pieces, one
 * per segment of the centre line, so junctions and hidden side lines are
 * found with convex polygon clipping.
 */

import {
  type AnyShape, type Arc, ARC_END, ARC_START, type Castle, type Fringe, innerCorners,
  isBoxShape, isWater, keeperOf,
  pairKey, type Park, type Road, roadKind, type Sea, type ShapeData, type Shore, type Street, type Way,
} from "./model";

export type Point = [number, number];

/**
 * Min free space between label and street side, per side, as a share of the
 * label's font size.
 */
export const LABEL_PADDING = 1 / 6;
/** Length (map px) of the segments a curve is drawn with. */
export const CURVE_STEP = 6;
/** A side of a street is moved out at most this many half-widths at a sharp bend. */
const MITER_LIMIT = 4;

export function dist([ax, ay]: Point, [bx, by]: Point): number {
  return Math.hypot(bx - ax, by - ay);
}

function mid([ax, ay]: Point, [bx, by]: Point): Point {
  return [(ax + bx) / 2, (ay + by) / 2];
}

/** The point at share t of the way from p to q. */
export function lerp([px, py]: Point, [qx, qy]: Point, t: number): Point {
  return [px + t * (qx - px), py + t * (qy - py)];
}

/**
 * Fine polyline of the curve of control points: a chain of quadratic Beziers
 * from the first point to the last, each controlled by an inner point and
 * joined at the midpoints between inner points. Two points make a line.
 */
export function curvePoints(ctrl: Point[]): Point[] {
  if (ctrl.length < 3) return ctrl.slice();
  const out: Point[] = [ctrl[0]];
  const last = ctrl.length - 2;
  for (let i = 1; i <= last; i++) {
    const start = i === 1 ? ctrl[0] : mid(ctrl[i - 1], ctrl[i]);
    const end = i === last ? ctrl[i + 1] : mid(ctrl[i], ctrl[i + 1]);
    const c = ctrl[i];
    const steps = Math.min(64, Math.max(2, Math.ceil((dist(start, c) + dist(c, end)) / CURVE_STEP)));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      const p: Point = [
        u * u * start[0] + 2 * u * t * c[0] + t * t * end[0],
        u * u * start[1] + 2 * u * t * c[1] + t * t * end[1],
      ];
      if (dist(p, out[out.length - 1]) > 1e-6) out.push(p);
    }
  }
  return out;
}

/**
 * Fine closed polyline of the curved polygon of control points (at least 3):
 * a closed chain of quadratic Beziers, each controlled by a vertex and joined
 * at the midpoints of the polygon's edges. The first point is not repeated.
 */
export function closedCurvePoints(ctrl: Point[]): Point[] {
  const join = mid(ctrl[ctrl.length - 1], ctrl[0]);
  return curvePoints([join, ...ctrl, join]).slice(0, -1);
}

/**
 * Fine polyline through the points other than the curve controls (indexes
 * `controls`), bending sharply at them; between two of them, it is pulled
 * toward the controls between (see curvePoints).
 */
export function streetLine(points: Point[], controls: number[]): Point[] {
  const out: Point[] = [points[0]];
  let from = 0;
  for (let i = 1; i < points.length; i++) {
    if (i < points.length - 1 && controls.includes(i)) continue;
    out.push(...curvePoints(points.slice(from, i + 1)).slice(1));
    from = i;
  }
  return out;
}

/** Centre line of the street; a ring's is closed: its last point is its first. */
export function streetPath(s: Street): Point[] {
  if (s.ring) {
    const ellipse = shapeOutline({ shape: "ellipse", points: s.points });
    return [...ellipse, ellipse[0]];
  }
  return streetLine(s.points, s.controls);
}

/** The points of a street and its curve controls (see Street). */
export type StreetLine = Pick<Street, "points" | "controls">;

function reverseLine({ points, controls }: StreetLine): StreetLine {
  return { points: points.slice().reverse(), controls: controls.map((i) => points.length - 1 - i) };
}

/**
 * Radius of a turn of a merged way's centre line, in widths of the way: its
 * inner side bends at 1 width, as the curb of a typical urban street corner
 * (3-9 m on streets 6-10 m wide).
 */
const TURN_RADIUS = 1.5;
/** Radius of a turn of a merged railway, in its widths: tracks turn wide. */
const RAILWAY_TURN_RADIUS = 10;

/** Radius (map px) of the turns joining the way to another merged with it (see joinLines). */
export function turnRadius(s: Pick<Street, "type" | "width">): number {
  return (s.type === "railway" ? RAILWAY_TURN_RADIUS : TURN_RADIUS) * s.width;
}

/**
 * The lines joined into one, end to end: starting from the first, the line
 * with an end nearest to an end of those joined so far comes next. Ends
 * closer than minLength become one point: the next line is shifted, not
 * turned, to start where those joined so far end. Others are joined as a road turns:
 * each line runs on straight along its tangent at that end toward where the
 * two tangents meet, the corner rounded off by a circular arc of the radius
 * given, or smaller, as large as fits between the ends. Lines overshooting
 * each other, the tangents meeting behind an end on its straight end segment
 * no further than the radius from it, have that end cut back to where the
 * tangents meet (see overshoot). If the tangents do not meet ahead of both
 * ends, or the arc's points would come closer than minLength, by a straight
 * line. The ends joined become points the line passes through.
 */
export function joinLines(lines: StreetLine[], minLength: number, radius: number): StreetLine {
  let line = lines[0];
  const rest = lines.slice(1);
  while (rest.length > 0) {
    // The nearest pair of ends: k the line's (0 start, 1 end), j the next one's.
    let best = { i: 0, k: 1, j: 0, d: Infinity };
    rest.forEach((o, i) => {
      for (const k of [0, 1]) {
        for (const j of [0, 1]) {
          const d = dist(line.points.at(-k)!, o.points.at(-j)!);
          if (d < best.d) best = { i, k, j, d };
        }
      }
    });
    const [next] = rest.splice(best.i, 1);
    // Ends at(-0) are starts: the line is joined at its end to the next one's start.
    if (best.k === 0) line = reverseLine(line);
    line = joinTwo(line, best.j === 0 ? next : reverseLine(next), minLength, radius);
  }
  return line;
}

/**
 * The line closed: its end joined back to its start as joinLines joins the
 * ends of two lines, as if merged with itself (the turn rounded off, or a
 * straight line; overshooting ends cut back), its start repeated as its last
 * point. Ends closer than minLength become one point: the end is put at the
 * start.
 */
export function closeLine({ points, controls }: StreetLine, minLength: number, radius: number): StreetLine {
  const n = points.length;
  const [p, e] = points.slice(-2);
  const [s, q] = points;
  if (dist(e, s) < minLength) return { points: [...points.slice(0, -1), s], controls: controls.slice() };
  let [cutE, cutS] = overshoot(e, p, !controls.includes(n - 2), s, q, !controls.includes(1), radius);
  // A line of 3 points cut at both ends would be one point.
  if (n < 4) [cutE, cutS] = cutE && cutS ? [false, false] : [cutE, cutS];
  // Cut ends dropped: the line then ends at p, starts at q, as straight on.
  const kept = points.slice(cutS ? 1 : 0, cutE ? -1 : n);
  const keptControls = controls.map((i) => i - (cutS ? 1 : 0));
  const [start, end] = [kept[0], kept.at(-1)!];
  const join = turn(end, [e[0] - p[0], e[1] - p[1]], start, [s[0] - q[0], s[1] - q[1]], minLength, radius);
  return {
    points: [...kept, ...join.points, start],
    controls: [...keptControls, ...join.controls.map((k) => kept.length + k)],
  };
}

/**
 * Which of the ends e, reached from p, and s, left toward q, are cut back
 * where two lines overshoot each other: their tangents meet behind such an
 * end, on its end segment, straight (eStraight, sStraight), no further than
 * reach from it. Cut back to the segment's other point, the line then
 * passes straight on through where the tangents meet, as before, and turns
 * there. Only if that is then ahead of both ends: neither otherwise.
 */
function overshoot(e: Point, p: Point, eStraight: boolean, s: Point, q: Point, sStraight: boolean,
  reach: number): [boolean, boolean] {
  const [lp, lq] = [dist(e, p), dist(s, q)];
  if (lp < 1e-9 || lq < 1e-9) return [false, false];
  const [dx, dy] = [(e[0] - p[0]) / lp, (e[1] - p[1]) / lp];
  const [fx, fy] = [(s[0] - q[0]) / lq, (s[1] - q[1]) / lq];
  const den = cross(dx, dy, fx, fy);
  if (Math.abs(den) < 1e-9) return [false, false];
  const [wx, wy] = [s[0] - e[0], s[1] - e[1]];
  const t = cross(wx, wy, fx, fy) / den;
  const u = cross(wx, wy, dx, dy) / den;
  const cutE = t <= 0 && eStraight && -t <= reach && -t < lp;
  const cutS = u <= 0 && sStraight && -u <= reach && -u < lq;
  return (t > 0 || cutE) && (u > 0 || cutS) ? [cutE, cutS] : [false, false];
}

/** Most a turn's arc turns per Bezier it is drawn with: near a circle (radians). */
const ARC_PIECE = Math.PI / 4;

/** Line b joined after line a (see joinLines). */
function joinTwo(a: StreetLine, b: StreetLine, minLength: number, radius: number): StreetLine {
  const n = a.points.length;
  // A line's tangent at an end points along its segment to the end, a curve's too.
  const [p, e] = a.points.slice(-2);
  const [s, q] = b.points;
  if (dist(e, s) < minLength) {
    // Shifted whole so as to start at e: no segment turns.
    const [dx, dy] = [e[0] - s[0], e[1] - s[1]];
    return {
      points: [...a.points, ...b.points.slice(1).map(([x, y]): Point => [x + dx, y + dy])],
      controls: [...a.controls, ...b.controls.map((i) => i + n - 1)],
    };
  }
  const [cutE, cutS] = overshoot(e, p, !a.controls.includes(n - 2), s, q, !b.controls.includes(1), radius);
  // Cut ends dropped: a then ends at p, b starts at q, as straight on.
  const head = cutE ? a.points.slice(0, -1) : a.points;
  const tail = cutS ? b.points.slice(1) : b.points;
  const join = turn(head.at(-1)!, [e[0] - p[0], e[1] - p[1]], tail[0], [s[0] - q[0], s[1] - q[1]],
    minLength, radius);
  const m = head.length + join.points.length;
  return {
    points: [...head, ...join.points, ...tail],
    controls: [...a.controls, ...join.controls.map((k) => head.length + k),
      ...b.controls.map((i) => i + m - (cutS ? 1 : 0))],
  };
}

/**
 * The turn from end e, leaving in direction d, to end s, which the other
 * line leaves in direction f (see joinLines), as the points between them:
 * where the arc leaves the tangent through e (left out if at e), its Bezier
 * controls, one per ARC_PIECE or less of turn, and where it meets the
 * tangent through s (left out if at s). None for a straight join.
 */
function turn(e: Point, d: Point, s: Point, f: Point, minLength: number, radius: number): StreetLine {
  const straight = { points: [], controls: [] };
  const unit = ([x, y]: Point): Point => [x / Math.hypot(x, y), y / Math.hypot(x, y)];
  const [dx, dy] = unit(d);
  const [fx, fy] = unit(f);
  // The corner: e + t d = s + u f, ahead of both ends.
  const den = cross(dx, dy, fx, fy);
  if (Math.abs(den) < 1e-9) return straight;
  const [wx, wy] = [s[0] - e[0], s[1] - e[1]];
  const t = cross(wx, wy, fx, fy) / den;
  const u = cross(wx, wy, dx, dy) / den;
  if (t <= 0 || u <= 0) return straight;
  const corner: Point = [e[0] + t * dx, e[1] + t * dy];
  // The angle turned: from heading d into the corner to heading -f out of it.
  const angle = Math.acos(Math.max(-1, Math.min(1, -(dx * fx + dy * fy))));
  // From the corner to where the arc leaves either tangent: the arc shrunk to fit.
  const tangent = Math.min(radius * Math.tan(angle / 2), t, u);
  const r = tangent / Math.tan(angle / 2);
  const sign = Math.sign(-den); // the side it turns to: cross(d, -f)
  // Each piece of the arc is a Bezier whose control is where the arc's
  // tangents at its ends meet, `step` from either; consecutive controls meet
  // half way, on the arc.
  let pieces = Math.ceil(angle / ARC_PIECE - 1e-9);
  const step = (k: number) => r * Math.tan(angle / (2 * k));
  while (pieces > 1 && step(pieces) < minLength) pieces--;
  const heading = (k: number): Point => {
    const h = k * angle / pieces * sign;
    return [dx * Math.cos(h) - dy * Math.sin(h), dx * Math.sin(h) + dy * Math.cos(h)];
  };
  const from: Point = [corner[0] - dx * tangent, corner[1] - dy * tangent];
  const to: Point = [corner[0] - fx * tangent, corner[1] - fy * tangent];
  const controls: Point[] = [];
  let at = from;
  for (let k = 0; k < pieces; k++) {
    const [h0, h1] = [heading(k), heading(k + 1)];
    const c: Point = [at[0] + step(pieces) * h0[0], at[1] + step(pieces) * h0[1]];
    controls.push(c);
    at = [c[0] + step(pieces) * h1[0], c[1] + step(pieces) * h1[1]];
  }
  const head = dist(e, from) >= minLength ? [from] : [];
  const points = [...head, ...controls, ...(dist(to, s) >= minLength ? [to] : [])];
  const chain = [e, ...points, s];
  if (chain.slice(1).some((x, i) => dist(chain[i], x) < minLength)) return straight;
  return { points, controls: controls.map((_, k) => head.length + k) };
}

/**
 * The line cut into its pieces, each keeping its shape: its straight
 * segments, between points it passes through, and the Beziers of its curves
 * (see streetLine), each a curve of one control, from the point where it
 * joins the one before to where it joins the next.
 */
export function splitLine({ points, controls }: StreetLine): StreetLine[] {
  const pieces: StreetLine[] = [];
  let from = 0;
  for (let i = 1; i < points.length; i++) {
    if (i < points.length - 1 && controls.includes(i)) continue;
    // A run from point `from` to point i, pulled toward the controls between.
    const run = points.slice(from, i + 1);
    if (run.length === 2) pieces.push({ points: run, controls: [] });
    for (let k = 1; k < run.length - 1; k++) {
      const start = k === 1 ? run[0] : mid(run[k - 1], run[k]);
      const end = k === run.length - 2 ? run[k + 1] : mid(run[k], run[k + 1]);
      pieces.push({ points: [start, run[k], end], controls: [1] });
    }
    from = i;
  }
  return pieces;
}

/** A straight street, of 2 points: its label is not bent. */
export function isStraight(s: Street): boolean {
  return !s.ring && s.points.length === 2;
}

/**
 * Centre of the street's control points: the middle of a straight street.
 * A closed line's last point, its first, counts once.
 */
export function streetCenter(s: Street): Point {
  const points = s.closed ? s.points.slice(0, -1) : s.points;
  const [sx, sy] = points.reduce(([ax, ay], [x, y]) => [ax + x, ay + y], [0, 0]);
  return [sx / points.length, sy / points.length];
}

/** Unit normals of the segments of a polyline: (-dy, dx) / length. */
function normals(line: Point[]): Point[] {
  return line.slice(1).map(([x, y], i) => {
    const [px, py] = line[i];
    const length = Math.hypot(x - px, y - py) || 1;
    return [-(y - py) / length, (x - px) / length];
  });
}

/**
 * The polyline moved sideways by d, along the normal (-dy, dx) for d > 0;
 * mitred at bends, and at its ends if it is closed (ends where it starts).
 * Where the line turns tighter than d, the moved line would run back and
 * cross itself in a loop: the loop is cut out, its points put at the
 * crossing (see cutLoops). It has as many points as the line.
 */
export function offsetPolyline(line: Point[], d: number): Point[] {
  const ns = normals(line);
  const closed = line.length > 2 && dist(line[0], line[line.length - 1]) < 1e-9;
  return cutLoops(line, line.map(([x, y], i): Point => {
    const end = closed && (i === 0 || i === line.length - 1);
    const a = end ? ns[ns.length - 1] : ns[Math.max(0, i - 1)];
    const b = end ? ns[0] : ns[Math.min(ns.length - 1, i)];
    let mx = a[0] + b[0];
    let my = a[1] + b[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-9) [mx, my] = b; // the line turns back
    else [mx, my] = [mx / ml, my / ml];
    const k = d / Math.max(mx * b[0] + my * b[1], 1 / MITER_LIMIT);
    return [x + mx * k, y + my * k];
  }));
}

/** Segments of a stripe's round end (see stripeOutline). */
const ROUND_END_STEPS = 8;

/**
 * The outline of a stripe along the open line, `r` to either side of it, its
 * ends rounded: half circles of radius r beyond them.
 */
export function stripeOutline(line: Point[], r: number): Point[] {
  const [left, right] = [offsetPolyline(line, r), offsetPolyline(line, -r)];
  const n = line.length;
  /** The half circle round c from `from`, turning toward `ahead`, without its ends. */
  const roundEnd = (c: Point, from: Point, ahead: Point): Point[] => {
    const d = dist(ahead, c) || 1;
    const [tx, ty] = [(ahead[0] - c[0]) / d, (ahead[1] - c[1]) / d];
    return Array.from({ length: ROUND_END_STEPS - 1 }, (_, k): Point => {
      const a = (Math.PI * (k + 1)) / ROUND_END_STEPS;
      return [c[0] + (from[0] - c[0]) * Math.cos(a) + tx * r * Math.sin(a),
        c[1] + (from[1] - c[1]) * Math.cos(a) + ty * r * Math.sin(a)];
    });
  };
  // Ahead of an end: the end moved on along its last segment.
  const beyond = (p: Point, q: Point): Point => [2 * q[0] - p[0], 2 * q[1] - p[1]];
  return [
    ...left, ...roundEnd(line[n - 1], left[n - 1], beyond(line[n - 2], line[n - 1])),
    ...right.slice().reverse(), ...roundEnd(line[0], right[0], beyond(line[1], line[0])),
  ];
}

/**
 * The line moved sideways (see offsetPolyline; a fringe's outer border,
 * moved by varying widths, too) without its loops. A loop
 * starts where a segment runs back against the line's own; the segments
 * before and after such a run cross: the points between them all go to
 * the nearest such crossing. With no crossing, if the line never gets out
 * ahead again (along the line just before the run), as where it ends just
 * past a bend tighter than it is moved, it ends where it turns back (all
 * points after put there; likewise at its start); otherwise the run stays.
 */
export function cutLoops(line: Point[], moved: Point[]): Point[] {
  const out = moved.slice();
  const back = (i: number) => (out[i + 1][0] - out[i][0]) * (line[i + 1][0] - line[i][0])
    + (out[i + 1][1] - out[i][1]) * (line[i + 1][1] - line[i][1]) < 0;
  /** How far ahead of out[from] the point out[k] lies, along the line's segment i. */
  const ahead = (k: number, from: number, i: number) =>
    (out[k][0] - out[from][0]) * (line[i + 1][0] - line[i][0])
    + (out[k][1] - out[from][1]) * (line[i + 1][1] - line[i][1]);
  const last = out.length - 1;
  let i = 0;
  while (i < last) {
    if (!back(i)) {
      i++;
      continue;
    }
    let end = i; // the run of segments running back: i..end
    while (end + 1 < last && back(end + 1)) end++;
    const hit = loopCrossing(out, i, end);
    if (hit) {
      for (let k = hit.a + 1; k <= hit.b; k++) out[k] = hit.at;
      i = hit.b;
      continue;
    }
    const indexes = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => from + n);
    if (i > 0 && indexes(i + 1, last).every((k) => ahead(k, i, i - 1) <= 0)) {
      for (const k of indexes(i + 1, last)) out[k] = out[i];
      break;
    }
    if (end + 1 < last && indexes(0, end).every((k) => ahead(k, end + 1, end + 1) >= 0)) {
      for (const k of indexes(0, end)) out[k] = out[end + 1];
    }
    i = end + 1;
  }
  return out;
}

/**
 * The crossing of a segment before the run of segments `first`..`last`
 * with one after it, nearest the run (fewest segments between them): segments
 * a and b, at point `at`.
 */
function loopCrossing(line: Point[], first: number, last: number): { a: number; b: number; at: Point } | null {
  const segments = line.length - 1;
  for (let reach = 0; reach < segments; reach++) {
    for (let before = 0; before <= reach; before++) {
      const a = first - 1 - before;
      const b = last + 1 + reach - before;
      if (a < 0 || b >= segments) continue;
      const at = segmentCrossing(line[a], line[a + 1], line[b], line[b + 1]);
      if (at) return { a, b, at };
    }
  }
  return null;
}

/** The point where segments pq and rs cross, if they do. */
function segmentCrossing(p: Point, q: Point, r: Point, s: Point): Point | null {
  const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
  const [ex, ey] = [s[0] - r[0], s[1] - r[1]];
  const den = cross(dx, dy, ex, ey);
  if (Math.abs(den) < 1e-12) return null;
  const [wx, wy] = [r[0] - p[0], r[1] - p[1]];
  const t = cross(wx, wy, ex, ey) / den;
  const u = cross(wx, wy, dx, dy) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [p[0] + t * dx, p[1] + t * dy] : null;
}

/** The two long sides of the street, both from its start to its end. */
export function streetSides(s: Street): [Point[], Point[]] {
  const path = streetPath(s);
  return [offsetPolyline(path, s.width / 2), offsetPolyline(path, -s.width / 2)];
}

/** Outline of the street: one side forth, the other back. */
export function streetOutline(s: Street): Point[] {
  const [left, right] = streetSides(s);
  return [...left, ...right.reverse()];
}

/** Convex quadrilaterals tiling the street, one per segment of its centre line. */
export function streetPieces(s: Street): Point[][] {
  return bandPieces(streetSides(s));
}

/** Quadrilaterals tiling the band between two lines of as many points, one per segment. */
export function bandPieces([left, right]: [Point[], Point[]]): Point[][] {
  return left.slice(1).map((p, i) => [left[i], p, right[i + 1], right[i]]);
}

export function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

/**
 * Signed area: its sign tells the direction the vertices run in, positive
 * clockwise on screen (y down).
 */
export function signedArea(poly: Point[]): number {
  let area = 0;
  poly.forEach(([x, y], i) => {
    const [nx, ny] = poly[(i + 1) % poly.length];
    area += cross(x, y, nx, ny);
  });
  return area / 2;
}

function orientation(poly: Point[]): number {
  return signedArea(poly) >= 0 ? 1 : -1;
}

/** Centre (centroid) of a polygon; the average of its vertices if it has no area. */
export function polygonCenter(points: Point[]): Point {
  const area = signedArea(points);
  if (Math.abs(area) < 1e-9) {
    const sum = points.reduce(([sx, sy], [x, y]) => [sx + x, sy + y], [0, 0]);
    return [sum[0] / points.length, sum[1] / points.length];
  }
  let cx = 0;
  let cy = 0;
  points.forEach(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    const c = cross(x, y, nx, ny);
    cx += (x + nx) * c;
    cy += (y + ny) * c;
  });
  return [cx / (6 * area), cy / (6 * area)];
}

/** The point is inside the polygon (even-odd rule). */
export function pointInPolygon([x, y]: Point, poly: Point[]): boolean {
  let inside = false;
  poly.forEach(([ax, ay], i) => {
    const [bx, by] = poly[(i + 1) % poly.length];
    if ((ay > y) !== (by > y) && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) inside = !inside;
  });
  return inside;
}

// ---------- seas: the canvas edge ----------

/** The point of the edge of a canvas of the size nearest to p. */
export function nearestEdgePoint([x, y]: Point, width: number, height: number): Point {
  const cx = Math.min(width, Math.max(0, x));
  const cy = Math.min(height, Math.max(0, y));
  const options: [number, Point][] = [
    [cy, [cx, 0]], [width - cx, [width, cy]], [height - cy, [cx, height]], [cx, [0, cy]],
  ];
  return options.reduce((best, o) => (o[0] < best[0] ? o : best))[1];
}

/** Distance from p to the edge of a canvas of the size. */
export function edgeDistance(p: Point, width: number, height: number): number {
  return dist(p, nearestEdgePoint(p, width, height));
}

/** Position of a point of the canvas edge along it, clockwise on screen from the top left. */
function edgePosition([x, y]: Point, width: number, height: number): number {
  const e = 1e-6;
  if (y <= e) return x;
  if (x >= width - e) return width + y;
  if (y >= height - e) return 2 * width + height - x;
  return 2 * (width + height) - y;
}

/**
 * The canvas corners passed going along its edge from point `from` of the edge
 * to point `to`, clockwise on screen or not.
 */
export function edgeCorners(
  from: Point, to: Point, clockwise: boolean, width: number, height: number,
): Point[] {
  const perimeter = 2 * (width + height);
  const corners: Point[] = [[0, 0], [width, 0], [width, height], [0, height]];
  const sign = clockwise ? 1 : -1;
  // How far along the way from `from` a position is.
  const along = (pos: number) =>
    (((sign * (pos - edgePosition(from, width, height))) % perimeter) + perimeter) % perimeter;
  const end = along(edgePosition(to, width, height));
  return corners
    .map((c) => ({ c, at: along(edgePosition(c, width, height)) }))
    .filter(({ at }) => at > 1e-9 && at < end - 1e-9)
    .sort((a, b) => a.at - b.at)
    .map(({ c }) => c);
}

/** Outline of a sea: its shoreline, then the canvas corners back to the start. */
export function seaOutline(sea: Pick<Sea, "points" | "corners">): Point[] {
  return [...curvePoints(sea.points), ...sea.corners];
}

/**
 * Fit the sea to a canvas of the size: find the corners it is closed by,
 * from the end of its shoreline back to its start: along the canvas edge;
 * where an end lies off the canvas (the canvas made smaller since: nothing
 * is reshaped, the canvas only crops the view), along the edge of the
 * smallest box holding the canvas and both ends. Its shoreline is never
 * moved: an end moved by hand is put on the canvas edge by the mover (see
 * nearestEdgePoint). The open sea, with no shoreline, has all 4 corners.
 */
export function fitSea(sea: Sea, width: number, height: number): void {
  if (sea.points.length === 0) {
    sea.corners = [[0, 0], [width, 0], [width, height], [0, height]];
    return;
  }
  const [first, last] = [sea.points[0], sea.points[sea.points.length - 1]];
  const [x1, y1] = [Math.min(0, first[0], last[0]), Math.min(0, first[1], last[1])];
  const [x2, y2] = [Math.max(width, first[0], last[0]), Math.max(height, first[1], last[1])];
  const local = ([x, y]: Point): Point => [x - x1, y - y1];
  sea.corners = edgeCorners(local(last), local(first), sea.clockwise, x2 - x1, y2 - y1)
    .map(([x, y]): Point => [x + x1, y + y1]);
}

/**
 * Centre of a park, district, building, square, basin or sea, its label placed
 * from: of its points' polygon; of a shape with inner corners (see
 * BUILDING_SHAPES), of its outline; of an arc, the middle of its band (see
 * arcMiddle).
 */
export function areaCenter(a: Park | Sea): Point {
  if ("shape" in a && a.shape === "arc") return arcMiddle(a as ShapeData);
  if ("shape" in a && innerCorners(a.shape as AnyShape) > 0) {
    return polygonCenter(shapeOutline(a as ShapeData));
  }
  return polygonCenter("corners" in a ? seaOutline(a) : a.points);
}

/** The point turned around the centre by the angle (radians). */
export function rotatePoint([x, y]: Point, [cx, cy]: Point, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
}

/** Bounding box [minX, minY, maxX, maxY] of the points. */
export type Box = [number, number, number, number];

export function boundingBox(points: Point[]): Box {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function boxesOverlap(a: Box, b: Box, margin = 0): boolean {
  return a[0] <= b[2] + margin && b[0] <= a[2] + margin
    && a[1] <= b[3] + margin && b[1] <= a[3] + margin;
}

/** Intersection of two convex polygons (Sutherland-Hodgman); may be empty. */
export function convexIntersection(subject: Point[], clip: Point[]): Point[] {
  const o = orientation(clip);
  let out = subject;
  clip.forEach(([ax, ay], i) => {
    const [bx, by] = clip[(i + 1) % clip.length];
    const side = ([px, py]: Point) => o * cross(bx - ax, by - ay, px - ax, py - ay);
    const input = out;
    out = [];
    input.forEach((p, j) => {
      const q = input[(j + 1) % input.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push(lerp(p, q, t));
      }
    });
  });
  return out;
}

/** Convex hull of the points (monotone chain), counter-clockwise in math terms. */
export function convexHull(points: Point[]): Point[] {
  const sorted = points.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const half = (pts: Point[]): Point[] => {
    const h: Point[] = [];
    for (const p of pts) {
      while (h.length >= 2) {
        const [a, b] = [h[h.length - 2], h[h.length - 1]];
        if (cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]) > 1e-9) break;
        h.pop();
      }
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(sorted), ...half(sorted.slice().reverse())];
}

// ---------- shapes of buildings and squares ----------

/** Segments of a quarter of a circle or ellipse in a shape's outline. */
const QUARTER_SEGMENTS = 12;

/** Centre, unit x axis and half sizes of a box given by its corners TL, TR, BR, BL. */
/**
 * The polygon's smallest width: of the narrowest strip between 2 parallel
 * lines holding it. One of the lines runs along an edge of its convex hull.
 */
export function minWidth(poly: Point[]): number {
  const hull = convexHull(poly);
  let best = Infinity;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const length = dist(a, b);
    if (length < 1e-12) return;
    const far = Math.max(...hull.map((p) =>
      Math.abs(cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1])) / length));
    best = Math.min(best, far);
  });
  return Number.isFinite(best) ? best : 0;
}

function boxFrame(corners: Point[]): { c: Point; u: Point; hw: number; hh: number } {
  const [tl, tr, , bl] = corners;
  const w = dist(tl, tr);
  return {
    c: mid(corners[0], corners[2]),
    u: w === 0 ? [1, 0] : [(tr[0] - tl[0]) / w, (tr[1] - tl[1]) / w],
    hw: w / 2,
    hh: dist(tl, bl) / 2,
  };
}

/** The box's local point (x right, y down before rotation) on the map. */
function boxPoint({ c, u }: { c: Point; u: Point }, x: number, y: number): Point {
  // The y axis is the x axis turned by 90 degrees clockwise on screen: (-uy, ux).
  return [c[0] + x * u[0] - y * u[1], c[1] + x * u[1] + y * u[0]];
}

/** The map point's place in the box: local x right, y down before rotation (see boxPoint). */
function boxLocal({ c, u }: { c: Point; u: Point }, [x, y]: Point): Point {
  const [qx, qy] = [x - c[0], y - c[1]];
  return [qx * u[0] + qy * u[1], -qx * u[1] + qy * u[0]];
}

/** Local signs of box corner `index`: TL (-,-), TR (+,-), BR (+,+), BL (-,+). */
function cornerSigns(index: number): Point {
  return [index === 1 || index === 2 ? 1 : -1, index >= 2 ? 1 : -1];
}

/** Corners TL, TR, BR, BL of the box with centre c, x axis u and half sizes hw, hh. */
export function boxCorners(c: Point, u: Point, hw: number, hh: number): Point[] {
  const f = { c, u };
  return [boxPoint(f, -hw, -hh), boxPoint(f, hw, -hh), boxPoint(f, hw, hh), boxPoint(f, -hw, hh)];
}

/**
 * Where the railways of a station of box corners TL, TR, BR, BL start: on
 * its left side, or on its left and right sides, `count` on each, evenly
 * spaced, in from the corners by the spacing between them. Left side ones
 * from top to bottom, then right side ones. Each with the outward direction,
 * a unit vector across its side.
 */
export function stationEnds(corners: Point[], sides: 1 | 2, count: number): { at: Point; out: Point }[] {
  const frame = boxFrame(corners);
  const { u, hw, hh } = frame;
  const ends: { at: Point; out: Point }[] = [];
  for (const sx of sides === 1 ? [-1] : [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const y = -hh + (2 * hh * (i + 1)) / (count + 1);
      ends.push({ at: boxPoint(frame, sx * hw, y), out: [sx * u[0], sx * u[1]] });
    }
  }
  return ends;
}

/** Corners TL, TR, BR, BL of the upright box with opposite corners a and b. */
export function boxFromDiagonal([ax, ay]: Point, [bx, by]: Point): Point[] {
  const [x1, x2] = [Math.min(ax, bx), Math.max(ax, bx)];
  const [y1, y2] = [Math.min(ay, by), Math.max(ay, by)];
  return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
}

/** Least width of a shape's box per height: a capsule as wide as high, a D-shape half. */
function minWidthRatio(shape: AnyShape): number {
  return shape === "capsule" ? 1 : shape === "dshape" ? 0.5 : 0;
}

/**
 * The points of a box shape drawn from corner a toward corner b: its box's
 * corners, the box widened toward b if the shape needs it (see
 * minWidthRatio), then its inner corners, if any (see SHAPE_KINDS,
 * BUILDING_SHAPES), placed so that each arm (see narrowestPart) is a third
 * of the box's width or height across it, or `least` (map px) if more: an
 * L-shape's legs, a T-shape's stem and bar, an H-shape's side wings and bar,
 * a cross's upright and level arms.
 */
export function shapeBox(shape: AnyShape, a: Point, [bx, by]: Point, least: number): Point[] {
  const minWidth = minWidthRatio(shape) * Math.abs(by - a[1]);
  if (Math.abs(bx - a[0]) < minWidth) {
    bx = a[0] + (bx < a[0] ? -minWidth : minWidth);
  }
  const corners = boxFromDiagonal(a, [bx, by]);
  const frame = boxFrame(corners);
  const { hw, hh } = frame;
  // The arms across the box's width and across its height.
  const [aw, ah] = [Math.max(least, (2 * hw) / 3), Math.max(least, (2 * hh) / 3)];
  const inner: Point[] = shape === "lshape" ? [[-hw + aw, hh - ah]]
    : shape === "tshape" ? [[aw / 2, -hh + ah]]
    : shape === "hshape" ? [[hw - aw, -ah / 2], [hw - aw, ah / 2]]
    : shape === "cross" ? [[-aw / 2, -ah / 2], [aw / 2, ah / 2]] : [];
  return [...corners, ...inner.map(([lx, ly]) => boxPoint(frame, lx, ly))];
}

/**
 * The box is wide enough for the shape (see minWidthRatio), and its inner
 * corners, if any, are where the shape has them (see BUILDING_SHAPES): inside
 * the box, a T- or H-shape's off its middle line, an H-shape's first above
 * its second, which may be on the top or bottom side; a cross's first above
 * and left of its second.
 */
export function shapeFits(shape: AnyShape, points: Point[]): boolean {
  if (shape === "polygon" || shape === "curved") return true;
  const frame = boxFrame(points);
  const { hw, hh } = frame;
  if (hw < minWidthRatio(shape) * hh - 1e-9) return false;
  const inner = points.slice(4).map((p) => boxLocal(frame, p));
  const eps = 1e-9;
  if (inner.some(([x]) => Math.abs(x) >= hw - eps)) return false;
  if (shape === "cross") {
    const [[left, top], [right, bottom]] = inner;
    return left < right && top < bottom && inner.every(([, y]) => Math.abs(y) < hh - eps);
  }
  if (shape === "lshape") return inner.every(([, y]) => Math.abs(y) < hh - eps);
  if (inner.some(([x]) => Math.abs(x) <= eps)) return false;
  if (shape === "tshape") return inner.every(([, y]) => Math.abs(y) < hh - eps);
  if (shape === "hshape") {
    const [[, top], [, bottom]] = inner;
    return top >= -hh - eps && top < bottom && bottom <= hh + eps;
  }
  return true;
}

/**
 * Width of the shape's narrowest part: the smaller side of its box, or
 * the narrowest of its arms (see SHAPE_KINDS, BUILDING_SHAPES): an
 * L-shape's two, a T-shape's bar and stem, an H-shape's side wings and bar,
 * a cross's upright and level arms; an arc's, its band's width or the
 * length of its middle line, if less. A polygon's: its smallest width (see minWidth).
 */
export function narrowestPart({ shape, points, arc }: ShapeData): number {
  if (shape === "polygon" || shape === "curved") return minWidth(points);
  const frame = boxFrame(points);
  const { hw, hh } = frame;
  if (shape === "arc") {
    const band = arc ?? defaultArc(points, 0);
    return Math.min(Math.min(band.width, hw, hh), pathLength(arcLine(hw, hh, band, 0.5)));
  }
  const inner = points.slice(4).map((p) => boxLocal(frame, p));
  const parts = [2 * hw, 2 * hh];
  if (shape === "lshape") parts.push(inner[0][0] + hw, hh - inner[0][1]);
  if (shape === "tshape") parts.push(inner[0][1] + hh, 2 * Math.abs(inner[0][0]));
  if (shape === "hshape") parts.push(hw - Math.abs(inner[0][0]), inner[1][1] - inner[0][1]);
  if (shape === "cross") parts.push(inner[1][0] - inner[0][0], inner[1][1] - inner[0][1]);
  return Math.min(...parts);
}

/**
 * The shape's points after its point `moved` has moved: an H-shape's other
 * inner corner moved across to the same x in the box, so that its notches
 * stay as wide, its side wings alike (see BUILDING_SHAPES). Others as they are.
 */
export function alignInnerCorners(shape: AnyShape, points: Point[], moved: number): Point[] {
  if (shape !== "hshape" || moved < 4) return points;
  const frame = boxFrame(points);
  const other = moved === 4 ? 5 : 4;
  const [x] = boxLocal(frame, points[moved]);
  const [, y] = boxLocal(frame, points[other]);
  return points.map((p, i) => (i === other ? boxPoint(frame, x, y) : p));
}

/**
 * A cross's, L-, T- or H-shape's points with its point `moved` taken toward
 * p, the shape made symmetrical (see SHAPE_KINDS, BUILDING_SHAPES). A cross:
 * its box square, its arms centred and equally wide; a box corner (0-3) goes
 * where squareCorner puts it, the opposite corner fixed, the arms as wide a
 * share of the side as they were on average; an inner corner (4, 5) sets the
 * arms' width, as near p as the farther of its distances across the box's
 * middle lines makes it, the box squared round its centre to its longer side.
 * An L-, T- or H-shape, by an inner corner only, its box kept: all its arms
 * as wide as the wider of those p gives (an L-shape's legs, a T-shape's stem
 * and bar, an H-shape's side wings and bar), an H-shape's bar centred, so
 * that its notches are equally deep. Null if a side would get shorter than
 * minSize (see resizeBox), and for other shapes and points.
 */
export function symmetricShape(shape: AnyShape, points: Point[], moved: number, p: Point, minSize: number):
  Point[] | null {
  const frame = boxFrame(points);
  if (shape === "lshape" || shape === "tshape" || shape === "hshape") {
    if (moved < 4) return null;
    const { hw, hh } = frame;
    const [x, y] = boxLocal(frame, p);
    // The side of the box's upright middle line a T- or H-shape's inner corners keep.
    const side = boxLocal(frame, points[4])[0] < 0 ? -1 : 1;
    if (shape === "lshape") {
      const w = Math.max(x + hw, hh - y);
      return [...points.slice(0, 4), boxPoint(frame, -hw + w, hh - w)];
    }
    if (shape === "tshape") {
      const w = Math.max(2 * Math.abs(x), y + hh);
      return [...points.slice(0, 4), boxPoint(frame, (side * w) / 2, -hh + w)];
    }
    const w = Math.max(hw - Math.abs(x), 2 * Math.abs(y));
    const a = side * (hw - w);
    return [...points.slice(0, 4), boxPoint(frame, a, -w / 2), boxPoint(frame, a, w / 2)];
  }
  if (shape !== "cross" || moved > 5) return null;
  let box: Point[] | null;
  let half: number; // half the arms' width
  if (moved < 4) {
    const corner = squareCorner(points, moved, p);
    box = resizeBox(points.slice(0, 4), moved,
      [corner[0] - points[moved][0], corner[1] - points[moved][1]], minSize);
    const [[left, top], [right, bottom]] = points.slice(4).map((q) => boxLocal(frame, q));
    const share = ((right - left) / frame.hw + (bottom - top) / frame.hh) / 4;
    half = box ? share * boxFrame(box).hw : 0;
  } else {
    const side = Math.max(frame.hw, frame.hh);
    box = boxCorners(frame.c, frame.u, side, side);
    const [x, y] = boxLocal(frame, p);
    half = moved === 4 ? Math.max(-x, -y) : Math.max(x, y);
  }
  if (!box) return null;
  const next = boxFrame(box);
  return [...box, boxPoint(next, -half, -half), boxPoint(next, half, half)];
}

/**
 * The box with corner `index` moved by (dx, dy) and the opposite corner
 * fixed, keeping its direction. Points after the 4 corners (inner corners:
 * see BUILDING_SHAPES) keep their places relative to the box. Null if a side
 * would get shorter than minSize: a corner is not dragged past the opposite one.
 */
export function resizeBox(points: Point[], index: number, [dx, dy]: Point, minSize: number):
  Point[] | null {
  const frame = boxFrame(points);
  const { u } = frame;
  const opposite = points[(index + 2) % 4];
  const [sx, sy] = cornerSigns(index);
  const [x, y] = points[index];
  const [qx, qy] = boxLocal({ c: opposite, u }, [x + dx, y + dy]);
  const [w, h] = [sx * qx, sy * qy];
  if (w < minSize || h < minSize) return null;
  const next = { c: boxPoint({ c: opposite, u }, (sx * w) / 2, (sy * h) / 2), u, hw: w / 2, hh: h / 2 };
  return [...boxCorners(next.c, u, next.hw, next.hh), ...points.slice(4).map((p) => {
    const [lx, ly] = boxLocal(frame, p);
    return boxPoint(next, (lx * next.hw) / frame.hw, (ly * next.hh) / frame.hh);
  })];
}

/**
 * Where corner `index` of the box goes for the box to be a square, its
 * direction kept and the opposite corner fixed, as near p as the longer
 * side p would give makes it.
 */
export function squareCorner(points: Point[], index: number, p: Point): Point {
  const { u } = boxFrame(points);
  const opposite = { c: points[(index + 2) % 4], u };
  const [sx, sy] = cornerSigns(index);
  const [qx, qy] = boxLocal(opposite, p);
  const side = Math.max(sx * qx, sy * qy);
  return boxPoint(opposite, sx * side, sy * side);
}

/**
 * A box of half sizes hw, hh with its left corners rounded by radius rl and
 * right ones by rr, from the top right corner clockwise on screen.
 */
function roundedBox(hw: number, hh: number, rl: number, rr: number): Point[] {
  const corners: [number, number, number, number][] = [ // centre x, y, radius, start angle
    [hw - rr, -hh + rr, rr, -90], [hw - rr, hh - rr, rr, 0],
    [-hw + rl, hh - rl, rl, 90], [-hw + rl, -hh + rl, rl, 180],
  ];
  return corners.flatMap(([cx, cy, r, start]): Point[] => {
    if (r === 0) return [[cx, cy]];
    return Array.from({ length: QUARTER_SEGMENTS + 1 }, (_, k): Point => {
      const a = ((start + (90 * k) / QUARTER_SEGMENTS) * Math.PI) / 180;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    });
  });
}

/** Unit direction of an arc's angle (see Arc) in its box: 0 up, turning clockwise on screen. */
function arcDirection(angle: number): Point {
  const a = (angle * Math.PI) / 180;
  return [Math.sin(a), -Math.cos(a)];
}

/** Distance from the centre of the ellipse of half sizes hw, hh to its edge in direction d; 0 if it has no room. */
function ellipseRadius(hw: number, hh: number, [dx, dy]: Point): number {
  return hw > 1e-12 && hh > 1e-12 ? 1 / Math.hypot(dx / hw, dy / hh) : 0;
}

/** Degrees an arc runs clockwise from its start to its end (see Arc): more than 0, at most 360. */
export function arcSweep({ start, end }: Arc): number {
  return (((end - start) % 360) + 360) % 360 || 360;
}

/**
 * The line along an arc's band (see Arc) in its box of half sizes hw, hh,
 * local (see boxPoint), from its start to its end: at `across` of the way
 * from its outer edge (0) to its inner edge (1).
 */
function arcLine(hw: number, hh: number, arc: Arc, across: number): Point[] {
  const sweep = arcSweep(arc);
  const n = Math.max(1, Math.ceil((sweep * QUARTER_SEGMENTS) / 90));
  const w = Math.min(arc.width, hw, hh);
  return Array.from({ length: n + 1 }, (_, k): Point => {
    const d = arcDirection(arc.start + (sweep * k) / n);
    const r = (1 - across) * ellipseRadius(hw, hh, d) + across * ellipseRadius(hw - w, hh - w, d);
    return [r * d[0], r * d[1]];
  });
}

/** The middle of an arc's band (see Arc): halfway across it, halfway between its ends. */
export function arcMiddle({ points, arc }: ShapeData): Point {
  const frame = boxFrame(points);
  const { hw, hh } = frame;
  const band = arc ?? defaultArc(points, 0);
  const d = arcDirection(band.start + arcSweep(band) / 2);
  const w = Math.min(band.width, hw, hh);
  const r = (ellipseRadius(hw, hh, d) + ellipseRadius(hw - w, hh - w, d)) / 2;
  return boxPoint(frame, r * d[0], r * d[1]);
}

/**
 * The band of a new arc of box corners TL, TR, BR, BL (see Arc): half way
 * to the centre of its box, or `least` (map px) wide if more; the upper
 * half of its ellipse (ARC_START to ARC_END).
 */
export function defaultArc(points: Point[], least: number): Arc {
  const { hw, hh } = boxFrame(points);
  return { width: Math.max(least, Math.min(hw, hh) / 2), start: ARC_START, end: ARC_END };
}

/** The widest an arc's band is in its box of corners TL, TR, BR, BL (see Arc): to its centre, the smaller half size. */
export function arcWidthLimit(points: Point[]): number {
  const { hw, hh } = boxFrame(points);
  return Math.min(hw, hh);
}

/**
 * Outline polygon of a building, square or basin: see SHAPE_KINDS,
 * BUILDING_SHAPES and BASIN_SHAPES.
 */
export function shapeOutline({ shape, points, arc }: ShapeData): Point[] {
  if (shape === "polygon" || shape === "rectangle") return points;
  if (shape === "curved") return closedCurvePoints(points);
  const frame = boxFrame(points);
  const { hw, hh } = frame;
  const inner = points.slice(4).map((p) => boxLocal(frame, p));
  let local: Point[];
  if (shape === "arc") { // its outer edge from its start to its end, then its inner edge back
    const band = arc ?? defaultArc(points, 0);
    local = [...arcLine(hw, hh, band, 0), ...arcLine(hw, hh, band, 1).reverse()];
  } else if (shape === "lshape") {
    const [[x, y]] = inner;
    local = [[-hw, -hh], [x, -hh], [x, y], [hw, y], [hw, hh], [-hw, hh]];
  } else if (shape === "tshape") {
    const [[x, y]] = inner;
    const a = Math.abs(x);
    local = [[-hw, -hh], [hw, -hh], [hw, y], [a, y], [a, hh], [-a, hh], [-a, y], [-hw, y]];
  } else if (shape === "hshape") {
    const [[x, top], [, bottom]] = inner; // the notches are as wide (see alignInnerCorners)
    const a = Math.abs(x);
    local = [
      [-hw, -hh], [-a, -hh], [-a, top], [a, top], [a, -hh], [hw, -hh],
      [hw, hh], [a, hh], [a, bottom], [-a, bottom], [-a, hh], [-hw, hh],
    ];
  } else if (shape === "cross") {
    const [[left, top], [right, bottom]] = inner;
    local = [
      [left, -hh], [right, -hh], [right, top], [hw, top], [hw, bottom], [right, bottom],
      [right, hh], [left, hh], [left, bottom], [-hw, bottom], [-hw, top], [left, top],
    ];
  } else if (shape === "ellipse") {
    local = Array.from({ length: 4 * QUARTER_SEGMENTS }, (_, k): Point => {
      const a = (k * Math.PI) / (2 * QUARTER_SEGMENTS);
      return [hw * Math.cos(a), hh * Math.sin(a)];
    });
  } else if (shape === "octagon") { // corners cut at 45°, from the top left clockwise
    const c = (2 - Math.SQRT2) * Math.min(hw, hh); // all sides equal in a square box
    local = [
      [-hw + c, -hh], [hw - c, -hh], [hw, -hh + c], [hw, hh - c],
      [hw - c, hh], [-hw + c, hh], [-hw, hh - c], [-hw, -hh + c],
    ];
  } else if (shape === "capsule") { // semicircles left and right (see shapeFits)
    const r = Math.min(hw, hh);
    local = roundedBox(hw, hh, r, r);
  } else { // dshape: a semicircle on the right (see shapeFits)
    local = roundedBox(hw, hh, 0, Math.min(hh, 2 * hw));
  }
  const out = local.map(([x, y]) => boxPoint(frame, x, y));
  return out.filter((p, i) => dist(p, out[(i + 1) % out.length]) > 1e-9);
}

/**
 * The lawn of an arc (see Arc), `inset` in from its edges: an arc in its box
 * shrunk by inset on each side, its band narrower by 2 × inset (a sector's
 * kept clear of its tip by inset), its ends turned in by the angle that
 * moves its middle line by inset where its box is narrower. Null if no band
 * or angle is left.
 */
function arcLawn({ points, arc }: ShapeData, inset: number): Point[] | null {
  const { c, u, hw, hh } = boxFrame(points);
  const band = arc ?? defaultArc(points, 0);
  const r = Math.min(hw, hh);
  const w = Math.min(band.width, r);
  const turn = (inset / (r - w / 2)) * (180 / Math.PI);
  const sweep = arcSweep(band) - 2 * turn;
  if (r <= inset || w <= 2 * inset || sweep <= 0) return null;
  return shapeOutline({
    shape: "arc", points: boxCorners(c, u, hw - inset, hh - inset),
    arc: { width: w - 2 * inset, start: band.start + turn, end: band.start + turn + sweep },
  });
}

/**
 * The outline of a square's lawn: its shape shrunk by `inset` on each side (a
 * box shape keeps its centre and direction, a polygon's sides move in
 * parallel, an octagon's and a cross's too; an arc's, an arc: see
 * arcLawn). Null if the shape is too small for it: a side of the box no
 * longer than 2 × inset, or a side of the polygon vanishing or turning over.
 */
export function lawnOutline(s: ShapeData, inset: number): Point[] | null {
  const { shape, points } = s;
  if (shape === "arc") return arcLawn(s, inset);
  if (shape === "octagon" || shape === "cross") {
    return lawnOutline({ shape: "polygon", points: shapeOutline(s) }, inset);
  }
  if (isBoxShape(shape)) {
    const { c, u, hw, hh } = boxFrame(points);
    if (hw <= inset || hh <= inset) return null;
    return shapeOutline({ shape, points: boxCorners(c, u, hw - inset, hh - inset) });
  }
  const n = points.length;
  const o = orientation(points);
  const inward = (a: Point, b: Point): Point => {
    const d = dist(a, b) || 1;
    return [-o * (b[1] - a[1]) / d, o * (b[0] - a[0]) / d];
  };
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const [a, p, b] = [points[(i + n - 1) % n], points[i], points[(i + 1) % n]];
    const [n1, n2] = [inward(a, p), inward(p, b)];
    const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    if (k < 1e-6) return null; // a corner turning back on itself
    out.push([p[0] + ((n1[0] + n2[0]) * inset) / k, p[1] + ((n1[1] + n2[1]) * inset) / k]);
  }
  const turned = out.some((q, i) => {
    const [p, r] = [points[i], points[(i + 1) % n]];
    const s = out[(i + 1) % n];
    return (s[0] - q[0]) * (r[0] - p[0]) + (s[1] - q[1]) * (r[1] - p[1]) <= 1e-9;
  });
  return turned ? null : out;
}

// ---------- castles ----------

/**
 * Width of a castle's bastion, or diameter of its round tower, per average
 * length of the two walls at its corner.
 */
export const CASTLE_TOWER_SIZE = 1 / 3;
/**
 * How far a castle's bastions stand out, in tower widths: their faces from
 * the walls. A round tower's stands out by its castle's protrusion.
 */
export const CASTLE_TOWER_OFFSET = 0.25;

/**
 * A corner of a polygon, between walls from a to p and from p to b: its
 * tower's width (see CASTLE_TOWER_SIZE) and how far the tower stands out;
 * the outward normals of the walls, and the direction out along its bisector.
 */
interface Corner {
  p: Point; a: Point; b: Point; size: number; out: number; n1: Point; n2: Point; dir: Point;
}

function corners(pts: Point[]): Corner[] {
  const n = pts.length;
  const o = orientation(pts);
  const outward = (a: Point, b: Point): Point => {
    const d = dist(a, b) || 1;
    return [o * (b[1] - a[1]) / d, -o * (b[0] - a[0]) / d];
  };
  return pts.map((p, i) => {
    const [a, b] = [pts[(i + n - 1) % n], pts[(i + 1) % n]];
    const size = (CASTLE_TOWER_SIZE * (dist(a, p) + dist(p, b))) / 2;
    const [n1, n2] = [outward(a, p), outward(p, b)];
    const len = Math.hypot(n1[0] + n2[0], n1[1] + n2[1]);
    // A corner turning back on itself points along its wall.
    const dir: Point = len > 1e-9 ? [(n1[0] + n2[0]) / len, (n1[1] + n2[1]) / len]
      : [(p[0] - a[0]) / (dist(a, p) || 1), (p[1] - a[1]) / (dist(a, p) || 1)];
    return { p, a, b, size, out: CASTLE_TOWER_OFFSET * size, n1, n2, dir };
  });
}

/**
 * The polygon with a bastion at each corner: the corner pushed out, keeping
 * its shape. Its faces run parallel to the two walls, CASTLE_TOWER_OFFSET
 * tower widths out from them, meeting in a point at the corner's angle; each
 * face is a tower width long (at most half its wall), and a flank runs back
 * from its end straight to the wall. Bastions meeting halfway along a wall
 * join into one face, stepped if they stand out unequally.
 */
export function bastionOutline(points: Point[]): Point[] {
  const ring = corners(points).flatMap(({ p, a, b, size, out, n1, n2, dir }): Point[] => {
    // The end of a face along the wall from p to q, and where its flank meets the wall.
    const face = (q: Point, normal: Point): [Point, Point] => {
      const len = Math.min(size, dist(p, q) / 2);
      const d = dist(p, q) || 1;
      const [x, y]: Point = [p[0] + ((q[0] - p[0]) * len) / d, p[1] + ((q[1] - p[1]) * len) / d];
      return [[x, y], [x + normal[0] * out, y + normal[1] * out]];
    };
    const [wallA, faceA] = face(a, n1);
    const [wallB, faceB] = face(b, n2);
    // The faces meet where the walls moved out meet; a corner turning back on itself: ahead.
    const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    const tip: Point = k > 1e-6
      ? [p[0] + ((n1[0] + n2[0]) * out) / k, p[1] + ((n1[1] + n2[1]) * out) / k]
      : [p[0] + dir[0] * out, p[1] + dir[1] * out];
    return [wallA, faceA, tip, faceB, wallB];
  });
  return withoutStraightCorners(ring);
}

/**
 * The polygon without its corners of no turn: vertices on a straight line
 * between their neighbours, doubled vertices, and spikes going back the way
 * they came.
 */
function withoutStraightCorners(poly: Point[]): Point[] {
  const pts = poly.slice();
  for (let i = 0; pts.length > 3 && i < pts.length;) {
    const n = pts.length;
    const [a, b, c] = [pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]];
    const [ab, bc] = [dist(a, b), dist(b, c)];
    const turn = cross(b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]);
    if (ab < 1e-6 || bc < 1e-6 || Math.abs(turn) <= 1e-9 * ab * bc) {
      pts.splice(i, 1);
      i = 0; // its neighbours may have become straight
    } else {
      i++;
    }
  }
  return pts;
}

/**
 * The polygons a castle is made of: its own, then, if it has round towers, a
 * tower per corner (a bastion castle has its bastions in its polygon: see
 * bastionOutline). A round tower is CASTLE_TOWER_SIZE of the average length
 * of the two walls at its corner wide, its centre on the corner's bisector,
 * placed by the castle's protrusion: at 0 inside the corner, touching both
 * walls (the castle a polygon with rounded corners), at 100 outside it,
 * touching the corner only, and in proportion between. Where the corner
 * would stick out of its tower, the castle's own polygon is cut there, from
 * wall to wall at the first points of the walls on the tower.
 */
export function castleParts(c: Pick<Castle, "points" | "towers" | "protrusion">): Point[][] {
  if (c.towers !== "round") return [c.points];
  const own: Point[] = [];
  const towers = corners(c.points).map(({ p, a, b, size, n1, n2, dir }): Point[] => {
    const r = size / 2;
    // Inside the corner, touching both walls: r / sin(half the corner's angle) back from it.
    const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    const inner = k > 1e-6 ? -r * Math.SQRT2 / Math.sqrt(k) : -r;
    const out = inner + ((r - inner) * c.protrusion) / 100;
    const centre: Point = [p[0] + out * dir[0], p[1] + out * dir[1]];
    const circle = Array.from({ length: 4 * QUARTER_SEGMENTS }, (_, i) => (i * Math.PI) / (2 * QUARTER_SEGMENTS));
    const ends = dist(p, centre) > r ? [wallOnCircle(p, a, centre, r), wallOnCircle(p, b, centre, r)] : [];
    if (ends.length === 2 && ends[0] && ends[1]) {
      own.push(ends[0], ends[1]);
      // The cut's ends on the tower's outline too, so that the tower covers the cut exactly.
      circle.push(...ends.map((e) => Math.atan2(e![1] - centre[1], e![0] - centre[0])));
    } else {
      own.push(p);
    }
    const angles = circle.map((t) => (t + 2 * Math.PI) % (2 * Math.PI)).sort((s, t) => s - t)
      .filter((t, i, all) => i === 0 || (t - all[i - 1] > 1e-9 && all[0] + 2 * Math.PI - t > 1e-9));
    return angles.map((t): Point => [centre[0] + r * Math.cos(t), centre[1] + r * Math.sin(t)]);
  });
  return [withoutStraightCorners(own), ...towers];
}

/**
 * The first point of the wall from p toward q on the circle, if p is outside
 * it, no further than halfway along the wall; a wall touching the circle
 * meets it where it touches.
 */
function wallOnCircle(p: Point, q: Point, centre: Point, r: number): Point | undefined {
  const len = dist(p, q);
  if (len < 1e-9) return undefined;
  const u: Point = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
  const w: Point = [p[0] - centre[0], p[1] - centre[1]];
  const half = w[0] * u[0] + w[1] * u[1];
  const disc = half * half - (w[0] * w[0] + w[1] * w[1] - r * r);
  if (disc < -1e-9 * r * r) return undefined;
  const t = -half - Math.sqrt(Math.max(0, disc));
  return t >= 0 && t <= len / 2 ? [p[0] + t * u[0], p[1] + t * u[1]] : undefined;
}

/**
 * A castle's walls: the outlines of its parts (see castleParts) where no
 * other part covers them.
 */
export function castleWalls(parts: Point[][]): Point[][] {
  const pieces = parts.map(convexPieces);
  return parts.flatMap((part, i) => polylineOutside([...part, part[0]],
    pieces.filter((_, j) => j !== i).flat()));
}

function isConvex(poly: Point[]): boolean {
  const n = poly.length;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [poly[i], poly[(i + 1) % n], poly[(i + 2) % n]];
    const turn = cross(b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]);
    if (Math.abs(turn) < 1e-9) continue;
    if (sign !== 0 && Math.sign(turn) !== sign) return false;
    sign = Math.sign(turn);
  }
  return true;
}

/**
 * The polygon cut into convex pieces: itself if convex, otherwise triangles
 * (ear clipping). A self-crossing polygon may leave one non-convex piece.
 */
export function convexPieces(poly: Point[]): Point[][] {
  if (isConvex(poly)) return [poly];
  const o = orientation(poly);
  const left = (p: Point, q: Point, r: Point) =>
    o * cross(q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1]);
  const rest = poly.slice();
  const pieces: Point[][] = [];
  while (rest.length > 3) {
    const n = rest.length;
    const ear = rest.findIndex((b, i) => {
      const a = rest[(i + n - 1) % n];
      const c = rest[(i + 1) % n];
      if (left(a, b, c) <= 1e-9) return false; // a reflex corner
      return !rest.some((p) => p !== a && p !== b && p !== c
        && left(a, b, p) >= 0 && left(b, c, p) >= 0 && left(c, a, p) >= 0);
    });
    if (ear < 0) break;
    pieces.push([rest[(ear + n - 1) % n], rest[ear], rest[(ear + 1) % n]]);
    rest.splice(ear, 1);
  }
  pieces.push(rest);
  return pieces;
}

// ---------- roads: streets, railways, squares and water ----------

/** Of each shape, its outline, convex pieces and box, as far as computed (see withShapeCache). */
let shapeCache: WeakMap<Shore, { outline?: Point[]; pieces?: Point[][]; box?: Box }> | null = null;

/**
 * Run fn with the outlines, convex pieces and boxes of shapes (see roadOutline,
 * roadPieces, roadBox) computed once each, however often asked: the shapes
 * must not change meanwhile, and what is returned must not be changed. Used
 * while a map is laid out and drawn.
 */
export function withShapeCache<T>(fn: () => T): T {
  if (shapeCache) return fn();
  shapeCache = new WeakMap();
  try {
    return fn();
  } finally {
    shapeCache = null;
  }
}

/** The value of the shape under the key, from the cache if there is one (see withShapeCache). */
function cached<K extends "outline" | "pieces" | "box">(
  r: Shore, key: K, compute: () => NonNullable<{ outline?: Point[]; pieces?: Point[][]; box?: Box }[K]>,
): NonNullable<{ outline?: Point[]; pieces?: Point[][]; box?: Box }[K]> {
  if (!shapeCache) return compute();
  let entry = shapeCache.get(r);
  if (!entry) shapeCache.set(r, entry = {});
  return (entry[key] ??= compute()) as NonNullable<typeof entry[K]>;
}

/** Outline of a street, square, basin, sea or island. */
export function roadOutline(r: Shore): Point[] {
  return cached(r, "outline", () => {
    if ("controls" in r) return streetOutline(r);
    return "corners" in r ? seaOutline(r) : shapeOutline(r);
  });
}

/** Convex pieces tiling a street, square, basin, sea or island. */
export function roadPieces(r: Shore): Point[][] {
  return cached(r, "pieces", () => ("controls" in r ? streetPieces(r) : convexPieces(roadOutline(r))));
}

/** Bounding box of a street, square, basin, sea or island. */
export function roadBox(r: Shore): Box {
  return cached(r, "box", () => boundingBox(roadOutline(r)));
}

/**
 * Lines drawn along the sides of a street, square or water: a square's,
 * basin's or island's whole outline; a seashore's shoreline only, not the
 * canvas edge (the open sea has none). The sides of water and islands are
 * their shorelines.
 */
export function roadSides(r: Shore): Point[][] {
  if ("controls" in r) return streetSides(r);
  if ("corners" in r) return r.points.length > 0 ? [curvePoints(r.points)] : [];
  const outline = roadOutline(r);
  return [[...outline, outline[0]]];
}

/**
 * Areas shared by two streets or squares: one per place where they meet (a
 * curve may meet another street more than once). Empty if they do not meet.
 */
export function junctionAreas(a: Road, b: Road): Point[][] {
  return sharedAreas(roadPieces(a), roadPieces(b));
}

/**
 * Convex parts of the area shared by two shapes, each given by its convex
 * pieces: one per pair of pieces that overlap.
 */
export function sharedParts(piecesA: Point[][], piecesB: Point[][]): Point[][] {
  const boxesB = piecesB.map((p) => ({ p, box: boundingBox(p) }));
  const parts: Point[][] = [];
  for (const pa of piecesA) {
    const boxA = boundingBox(pa);
    for (const { p, box } of boxesB) {
      if (!boxesOverlap(boxA, box)) continue;
      const area = convexIntersection(pa, p);
      if (area.length >= 3 && Math.abs(signedArea(area)) > 1e-6) parts.push(area);
    }
  }
  return parts;
}

/** Areas shared by two shapes, each given by its convex pieces. */
export function sharedAreas(piecesA: Point[][], piecesB: Point[][]): Point[][] {
  return touchingGroups(sharedParts(piecesA, piecesB))
    .map((g) => (g.length === 1 ? g[0] : convexHull(g.flat())));
}

/**
 * Convex parts grouped by place: parts of neighbouring pieces touch, and
 * make one group.
 */
function touchingGroups(parts: Point[][]): Point[][][] {
  const group = parts.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  const boxes = parts.map(boundingBox);
  parts.forEach((_, i) => {
    for (let j = 0; j < i; j++) {
      if (boxesOverlap(boxes[i], boxes[j], 0.5)) group[root(i)] = root(j);
    }
  });
  const groups = new Map<number, Point[][]>();
  parts.forEach((part, i) => {
    const r = root(i);
    groups.set(r, [...(groups.get(r) ?? []), part]);
  });
  return [...groups.values()];
}

/** The convex polygons overlap: they share an area, not just an edge or corner. */
function piecesOverlap(a: Point[], b: Point[]): boolean {
  const shared = convexIntersection(a, b);
  return shared.length >= 3 && Math.abs(signedArea(shared)) > 1e-6;
}

/**
 * A junction: a place where two or more ways (streets, railways, squares,
 * water, quays) meet. One object however many ways meet there: their layers
 * are arranged together.
 */
export interface Junction {
  /** The ways meeting here, by id. */
  ways: Way[];
  /** The pairs of them that meet here, each once. */
  pairs: [Way, Way][];
  /** Convex parts of the areas shared by its pairs: together, the junction's place. */
  areas: Point[][];
}

/** The junction has water: its other ways cannot cross there (see model.defaultUpper). */
export function isWet(j: Junction): boolean {
  return j.ways.some(isWater);
}

/** The ids of a junction's ways, as one string: "1 4 7". */
export function junctionKey(j: Junction): string {
  return j.ways.map((w) => w.id).join(" ");
}

/** A quay and the convex pieces of its bands: how it meets ways (see findJunctions). */
export interface QuayPieces {
  quay: Fringe;
  pieces: Point[][];
}

/**
 * The convex polygon lies wholly within the convex pieces given, which do
 * not overlap one another much: their shares of its area add up to it.
 */
function coveredBy(poly: Point[], pieces: Point[][]): boolean {
  const area = Math.abs(signedArea(poly));
  if (pieces.length === 0 || area < 1e-9) return false;
  const box = boundingBox(poly);
  let covered = 0;
  for (const p of pieces) {
    if (!boxesOverlap(box, boundingBox(p))) continue;
    const shared = convexIntersection(poly, p);
    if (shared.length >= 3) covered += Math.abs(signedArea(shared));
  }
  return covered >= area * (1 - 1e-6);
}

/**
 * All junctions between the given roads and quays. A quay meets no water,
 * nor another fringe. Places shared by pairs of ways that overlap make one
 * junction: where a third way crosses the junction of two. Places are
 * compared by their exact convex parts, not by a hull around them, which
 * would reach beyond the place where a curve meets a way. Water meets
 * nothing where an island (or a seashore's land: `islands` are all land
 * drawn over water) drawn after it covers it (see shoreLayers): ways
 * meeting there meet as on land.
 */
export function findJunctions(
  roads: Road[], quays: QuayPieces[] = [], islands: Shore[] = [],
): Junction[] {
  const ways: Way[] = [...roads, ...quays.map((q) => q.quay)];
  const pieces = [...roads.map(roadPieces), ...quays.map((q) => q.pieces)];
  const boxes = pieces.map((p) => boundingBox(p.flat()));
  const meet = (a: Way, b: Way) => (roadKind(a) !== "fringe" && roadKind(b) !== "fringe")
    || (!isWater(a) && !isWater(b) && roadKind(a) !== roadKind(b));
  const islandPieces = islands.map((i) => ({ id: i.id, pieces: roadPieces(i) }));
  /** Pieces of the islands over water of the id. */
  const dryOver = (water: number) => islandPieces.filter((i) => i.id > water).flatMap((i) => i.pieces);
  /** The water of a place: the earliest drawn of its ways that are water; none: Infinity. */
  const places: {
    a: Way; b: Way; water: number; parts: { part: Point[]; box: Box }[]; box: Box;
  }[] = [];
  ways.forEach((a, i) => {
    ways.forEach((b, j) => {
      if (j <= i || !boxesOverlap(boxes[i], boxes[j]) || !meet(a, b)) return;
      const water = Math.min(...[a, b].filter(isWater).map((w) => w.id));
      const dry = Number.isFinite(water) ? dryOver(water) : [];
      const shared = sharedParts(pieces[i], pieces[j]).filter((part) => !coveredBy(part, dry));
      for (const g of touchingGroups(shared)) {
        const parts = g.map((part) => ({ part, box: boundingBox(part) }));
        places.push({ a, b, water, parts, box: boundingBox(g.flat()) });
      }
    });
  });
  const group = places.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  /**
   * Parts of two places overlap; where a place is in water, not only where
   * islands over its water cover them: it is not there.
   */
  const partsOverlap = (s: Point[], t: Point[], waterP: number, waterQ: number) => {
    const wet = [waterP, waterQ].filter(Number.isFinite);
    if (wet.length === 0) return piecesOverlap(s, t);
    const shared = convexIntersection(s, t);
    return shared.length >= 3 && Math.abs(signedArea(shared)) > 1e-6
      && wet.every((water) => !coveredBy(shared, dryOver(water)));
  };
  places.forEach((p, i) => {
    for (let k = 0; k < i; k++) {
      const q = places[k];
      if (root(i) === root(k) || !boxesOverlap(p.box, q.box)) continue;
      const overlap = p.parts.some((s) => q.parts.some((t) =>
        boxesOverlap(s.box, t.box) && partsOverlap(s.part, t.part, p.water, q.water)));
      if (overlap) group[root(i)] = root(k);
    }
  });
  const junctions = new Map<number, Junction>();
  places.forEach(({ a, b, parts }, i) => {
    const r = root(i);
    if (!junctions.has(r)) junctions.set(r, { ways: [], pairs: [], areas: [] });
    const j = junctions.get(r)!;
    for (const w of [a, b]) if (!j.ways.includes(w)) j.ways.push(w);
    if (!j.pairs.some(([p, q]) => p === a && q === b)) j.pairs.push([a, b]);
    j.areas.push(...parts.map(({ part }) => part));
  });
  for (const j of junctions.values()) j.ways.sort((p, q) => p.id - q.id);
  return [...junctions.values()];
}

/** Parameter range [tIn, tOut] of segment p-q inside a convex polygon, or null. */
function segmentInside([p, q]: [Point, Point], poly: Point[]): [number, number] | null {
  const o = orientation(poly);
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  let tIn = 0;
  let tOut = 1;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    // Inside this edge where num + t * den >= 0.
    const num = o * cross(bx - ax, by - ay, p[0] - ax, p[1] - ay);
    const den = o * cross(bx - ax, by - ay, dx, dy);
    if (den === 0) {
      if (num < 0) return null;
    } else if (den > 0) {
      tIn = Math.max(tIn, -num / den);
    } else {
      tOut = Math.min(tOut, -num / den);
    }
  }
  return tIn < tOut ? [tIn, tOut] : null;
}

/** Parts of segments shorter than this (map px) are dropped: they would show as dots. */
const MIN_PART_LENGTH = 1e-3;

/**
 * Parts of segment p-q lying outside all the given convex polygons, or, if
 * inside is true, inside any of them; none shorter than MIN_PART_LENGTH.
 */
export function segmentOutside(
  seg: [Point, Point], polys: Point[][], inside = false,
): [Point, Point][] {
  const cuts = polys
    .map((poly) => segmentInside(seg, poly))
    .filter((c): c is [number, number] => c !== null)
    .sort((u, v) => u[0] - v[0]);
  const [p, q] = seg;
  const at = (t: number): Point => lerp(p, q, t);
  const outside: [number, number][] = [];
  const within: [number, number][] = [];
  let t = 0;
  for (const [tIn, tOut] of cuts) {
    if (tIn > t) outside.push([t, tIn]);
    const last = within.at(-1);
    if (last && tIn <= last[1]) last[1] = Math.max(last[1], tOut);
    else within.push([tIn, tOut]);
    t = Math.max(t, tOut);
  }
  if (t < 1) outside.push([t, 1]);
  const length = dist(p, q);
  return (inside ? within : outside).filter(([u, v]) => (v - u) * length >= MIN_PART_LENGTH)
    .map(([u, v]) => [at(u), at(v)]);
}

/**
 * Unbroken runs of a polyline lying outside all the given convex polygons,
 * or, if inside is true, inside any of them.
 */
export function polylineOutside(line: Point[], polys: Point[][], inside = false): Point[][] {
  const runs: Point[][] = [];
  // Each segment is cut only by the polygons whose boxes it meets.
  const boxes = polys.map((poly) => ({ poly, box: boundingBox(poly) }));
  line.slice(1).forEach((q, i) => {
    const box = boundingBox([line[i], q]);
    const near = boxes.filter((b) => boxesOverlap(box, b.box)).map((b) => b.poly);
    for (const [a, b] of segmentOutside([line[i], q], near, inside)) {
      const run = runs.at(-1);
      if (run && dist(run[run.length - 1], a) < 1e-9) run.push(b);
      else runs.push([a, b]);
    }
  });
  return runs;
}

/** A layer of shapes over a line: its convex pieces, and whether the line shows where it is topmost. */
export interface LineLayer {
  pieces: Point[][];
  keep: boolean;
}

/**
 * The parts of the line kept by what lies topmost over them: going down the
 * layers (top first), the parts inside a layer and under none above it are
 * kept if it keeps them; the parts under no layer are kept if `rest`. Parts
 * meeting end to start are joined, in the line's direction.
 */
export function partsByLayer(line: Point[], layers: LineLayer[], rest: boolean): Point[][] {
  let open = [line];
  const kept: Point[][] = [];
  const box = boundingBox(line);
  for (const { pieces, keep } of layers) {
    const near = pieces.filter((p) => boxesOverlap(box, boundingBox(p)));
    if (near.length === 0) continue;
    if (keep) kept.push(...open.flatMap((run) => polylineOutside(run, near, true)));
    open = open.flatMap((run) => polylineOutside(run, near));
  }
  if (rest) kept.push(...open);
  // Join parts meeting end to start, but not over the start of a closed line.
  const joined: Point[][] = [];
  for (const part of kept) joined.push(part.slice());
  for (let merged = true; merged;) {
    merged = false;
    for (const a of joined) {
      const b = joined.find((o) => o !== a && dist(o[0], line[0]) > 1e-9
        && dist(a[a.length - 1], o[0]) < 1e-9);
      if (!b) continue;
      a.push(...b.slice(1));
      joined.splice(joined.indexOf(b), 1);
      merged = true;
      break;
    }
  }
  return joined;
}

/** Position (0 = start, 1 = end, by length) of the point of the polyline nearest to (x, y). */
export function projectOnPath(path: Point[], x: number, y: number): number {
  const { at, length } = nearestOnPath(path, [x, y]);
  return length === 0 ? 0 : at / length;
}

/**
 * The point of the polyline nearest to p: its distance from p, and from the
 * start along the polyline; with the polyline's length.
 */
export function nearestOnPath(path: Point[], [x, y]: Point): { dist: number; at: number; length: number } {
  let best = { dist: Infinity, at: 0 };
  let travelled = 0;
  path.slice(1).forEach((q, i) => {
    const p = path[i];
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    const length = Math.hypot(dx, dy);
    const t = length === 0 ? 0
      : Math.min(1, Math.max(0, ((x - p[0]) * dx + (y - p[1]) * dy) / (length * length)));
    const d = Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y);
    if (d < best.dist) best = { dist: d, at: travelled + t * length };
    travelled += length;
  });
  return { ...best, length: travelled };
}

/** Position (0 = start, 1 = end) of the point of the street nearest to (x, y). */
export function projectOnStreet(s: Street, x: number, y: number): number {
  return projectOnPath(streetPath(s), x, y);
}

/** Length of the polyline. */
export function pathLength(path: Point[]): number {
  return path.slice(1).reduce((sum, q, i) => sum + dist(path[i], q), 0);
}

/** Distance along the polyline from its start to each of its points. */
export function pathDistances(path: Point[]): number[] {
  let travelled = 0;
  return path.map((p, i) => (travelled += i === 0 ? 0 : dist(path[i - 1], p)));
}

/**
 * The part of the polyline from position a to position b (0 = start,
 * 1 = end, by length), a <= b.
 */
export function subPath(path: Point[], a: number, b: number): Point[] {
  const along = pathDistances(path);
  const total = along[along.length - 1];
  const at = (t: number): Point => {
    const s = t * total;
    const found = along.findIndex((d) => d >= s);
    const i = found < 0 ? path.length - 1 : Math.max(1, found);
    const [p, q] = [path[i - 1], path[i]];
    const length = along[i] - along[i - 1];
    return lerp(p, q, length === 0 ? 0 : (s - along[i - 1]) / length);
  };
  if (total === 0) return [path[0], path[0]];
  const inner = path.filter((_, i) => along[i] > a * total && along[i] < b * total);
  return [at(a), ...inner, at(b)];
}

/** The point at position t (0 = start, 1 = end, by length) of the polyline. */
export function pointOnPath(path: Point[], t: number): Point {
  return subPath(path, t, t)[0];
}

/** The polyline with segments longer than `step` cut into equal shorter ones. */
export function densify(path: Point[], step: number): Point[] {
  return path.flatMap((q, i): Point[] => {
    if (i === 0) return [q];
    const p = path[i - 1];
    const n = Math.ceil(dist(p, q) / step);
    return Array.from({ length: n }, (_, k): Point => lerp(p, q, (k + 1) / n));
  });
}

// ---------- interchanges ----------

/** Radius of a roundabout's ring road, to its centre line, in widths of the wider way. */
export const ROUNDABOUT_RADIUS = 1.25;
/** Width of a roundabout's ring road, in widths of the wider way. */
export const ROUNDABOUT_WIDTH = 0.5;
/** Width of a cloverleaf's ramps, in widths of the wider street. */
export const RAMP_WIDTH = 0.25;
/** Least radius of a cloverleaf's loops (to their centre lines), in widths of the wider street. */
export const MIN_LOOP_RADIUS = 2;
/**
 * Where a cloverleaf's ramp joins its street, its outer side lies this
 * share of the ramp's width outside the street's side: just outside, so the
 * street's side line is hidden under the ramp and the ramp's side line drawn
 * on, the one running smoothly into the other.
 */
const BRANCH_OUTSIDE = 0.02;
/** Room between a cloverleaf's loop and its outer ramp, in ramp widths. */
const RAMP_GAP = 2;
/** Angle (radians) of each end of a cloverleaf's outer ramp bent into a smooth merge with its street. */
const MERGE_ANGLE = Math.PI / 6;
/** Streets crossing at an angle sharper than this (radians) have no room for a cloverleaf. */
const MIN_CLOVERLEAF_ANGLE = Math.PI / 6;
/** Length (map px) of the segments an interchange's arcs are drawn with, at most. */
const ARC_STEP = 4;

/**
 * A way of an interchange as it meets the other: its width; a street's
 * centre line, or null for a quay, which only passes by; the lines of its
 * sides (a quay's: its land side); its convex pieces.
 */
export interface InterchangeWay {
  width: number;
  center: Point[] | null;
  sides: Point[][];
  pieces: Point[][];
}

/** A street as a way of an interchange (see InterchangeWay). */
export function streetWay(s: Street): InterchangeWay {
  return { width: s.width, center: streetPath(s), sides: streetSides(s), pieces: roadPieces(s) };
}

/**
 * A roundabout: a ring road round a lawn, a whole circle where two streets
 * cross, a half circle on one side of the way another ends at (see
 * roundaboutShape).
 */
export interface RoundaboutShape {
  /** The ring road's outer side, closed: the ring road and its lawn. */
  outline: Point[];
  /** The lawn inside the ring road. */
  lawn: Point[];
  /** The ring road's outer side line, open; the ways entering it are cut out where drawn. */
  side: Point[];
  /** Under it, the ways' side lines are hidden: convex. */
  hides: Point[];
}

/** A cloverleaf: in each quarter between the streets, a loop and an outer ramp (see cloverleafShape). */
export interface CloverleafShape {
  /** The ramps' centre lines: loop, outer ramp, quarter by quarter. */
  ramps: Point[][];
  /** The ramps' width, map px. */
  width: number;
  /** Its handle, resizing the loops (see loopRadius): the far point of the first loop. */
  handle: Point;
  /** The first quarter's corner, the direction of its middle away from it, and the sine of half its angle. */
  corner: Point;
  axis: Point;
  spread: number;
}

/** The point is in one of the junction's areas, or on its edge. */
function inJunction(p: Point, j: Junction): boolean {
  return j.areas.some((area) => pointInPolygon(p, area)
    || area.some((q, i) => nearestOnPath([q, area[(i + 1) % area.length]], p).dist < 1e-6));
}

/** Of a street meeting at the junction, the end lying in it, if one does (a ring has none). */
function endInJunction(center: Point[], j: Junction): { end: Point; prev: Point } | null {
  const n = center.length;
  if (n < 2 || dist(center[0], center[n - 1]) < 1e-9) return null;
  if (inJunction(center[n - 1], j)) return { end: center[n - 1], prev: center[n - 2] };
  if (inJunction(center[0], j)) return { end: center[0], prev: center[1] };
  return null;
}

function unit([x, y]: Point): Point {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}

const plus = (p: Point, [dx, dy]: Point, k = 1): Point => [p[0] + dx * k, p[1] + dy * k];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];

/** The middle of the junction: of the box of its areas. */
export function junctionMiddle(j: Junction): Point {
  const [x1, y1, x2, y2] = boundingBox(j.areas.flat());
  return [(x1 + x2) / 2, (y1 + y2) / 2];
}

/**
 * Where two centre lines cross nearest to the point: the crossing, and the
 * directions of both lines there; null if they do not cross.
 */
function centreCrossing(a: Point[], b: Point[], near: Point): { at: Point; u: Point; v: Point } | null {
  let best: { at: Point; u: Point; v: Point } | null = null;
  for (let i = 0; i + 1 < a.length; i++) {
    for (let k = 0; k + 1 < b.length; k++) {
      const at = segmentCrossing(a[i], a[i + 1], b[k], b[k + 1]);
      if (!at || (best && dist(at, near) >= dist(best.at, near))) continue;
      best = {
        at,
        u: unit([a[i + 1][0] - a[i][0], a[i + 1][1] - a[i][1]]),
        v: unit([b[k + 1][0] - b[k][0], b[k + 1][1] - b[k][1]]),
      };
    }
  }
  return best;
}

/**
 * Points of the arc of the circle from angle a0 to a1 (radians, clockwise
 * on screen), going the way that passes angle `via`; both ends included.
 */
function arcThrough(center: Point, r: number, a0: number, a1: number, via: number): Point[] {
  const turn = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let span = turn(a1 - a0);
  if (turn(via - a0) > span) span -= 2 * Math.PI; // the other way round
  const steps = Math.max(8, Math.ceil((Math.abs(span) * r) / ARC_STEP));
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const t = a0 + (span * i) / steps;
    return [center[0] + r * Math.cos(t), center[1] + r * Math.sin(t)];
  });
}

const angleOf = ([x, y]: Point) => Math.atan2(y, x);

/** Points of the quadratic Bezier from p to q controlled by c, both ends included. */
function quadratic(p: Point, c: Point, q: Point): Point[] {
  const steps = Math.max(4, Math.ceil((dist(p, c) + dist(c, q)) / ARC_STEP));
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const t = i / steps;
    const s = 1 - t;
    return [s * s * p[0] + 2 * s * t * c[0] + t * t * q[0], s * s * p[1] + 2 * s * t * c[1] + t * t * q[1]];
  });
}

/**
 * The roundabout at the junction of the two ways, its ring road's centre
 * line ROUNDABOUT_RADIUS widths of the wider way from its middle, the ring
 * road ROUNDABOUT_WIDTH widths wide, a lawn inside. Where two streets cross,
 * each running on past the junction, it is a whole circle round their
 * crossing. Where one street ends at the junction and the other runs on, or
 * a street ends at a quay, it is a half circle on the ending street's side,
 * its middle where that street's centre line meets the side of the other way
 * it comes from, its ends where the circle meets that side (so on a curved
 * way it is a little more or less than half), its lawn closed along that
 * side. None where both streets end there (a corner), where the
 * lines do not meet, or where a street running past a quay does not end at it.
 */
export function roundaboutShape(j: Junction, a: InterchangeWay, b: InterchangeWay): RoundaboutShape | null {
  const ends = [a, b].map((w) => (w.center ? endInJunction(w.center, j) : null));
  const w = Math.max(a.width, b.width);
  const outer = (ROUNDABOUT_RADIUS + ROUNDABOUT_WIDTH / 2) * w;
  const inner = (ROUNDABOUT_RADIUS - ROUNDABOUT_WIDTH / 2) * w;
  const quay = !a.center || !b.center;
  if (!quay && !ends[0] && !ends[1]) {
    const crossing = centreCrossing(a.center!, b.center!, junctionMiddle(j));
    if (!crossing) return null;
    const c = crossing.at;
    const circle = (r: number) => arcThrough(c, r, 0, 2 * Math.PI, Math.PI).slice(0, -1);
    const outline = circle(outer);
    return { outline, lawn: circle(inner), side: [...outline, outline[0]], hides: outline };
  }
  // A half circle: the way ending there (a quay never does) and the way it ends at.
  const stemIndex = ends[0] ? 0 : 1;
  const stemEnd = ends[stemIndex];
  if (!stemEnd || (!quay && ends[1 - stemIndex])) return null;
  const through = stemIndex === 0 ? b : a;
  const dir = unit([stemEnd.end[0] - stemEnd.prev[0], stemEnd.end[1] - stemEnd.prev[1]]);
  const reach = 10 * through.width;
  const from = plus(stemEnd.end, dir, -reach);
  const to = plus(stemEnd.end, dir, reach);
  // The side met first coming along the ending street: the side it comes from.
  let best: { at: Point; side: Point[]; i: number; t: number } | null = null;
  for (const side of through.sides) {
    for (let i = 0; i + 1 < side.length; i++) {
      const at = segmentCrossing(from, to, side[i], side[i + 1]);
      if (!at || dist(at, stemEnd.end) > 4 * through.width) continue;
      const t = dot([at[0] - stemEnd.end[0], at[1] - stemEnd.end[1]], dir);
      if (!best || t < best.t) best = { at, side, i, t };
    }
  }
  if (!best) return null;
  const c = best.at;
  // The half circle lies toward where the ending street comes from, its ends on the side, even
  // where the side curves: the side's points within r of c, in its order, and where it leaves the
  // circle at either end.
  const via = angleOf([-dir[0], -dir[1]]);
  const within = (r: number) => {
    const { side, i } = best!;
    const exit = (from: number, step: number) => {
      const inside: Point[] = [];
      let prev = side[from - step];
      let p = c;
      for (let k = from; k >= 0 && k < side.length; k += step) {
        const q = side[k];
        if (dist(q, c) >= r) {
          // Where the segment from p to q crosses the circle.
          const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
          const [fx, fy] = [p[0] - c[0], p[1] - c[1]];
          const a = dx * dx + dy * dy;
          const b = fx * dx + fy * dy;
          const s = (-b + Math.sqrt(Math.max(0, b * b - a * (fx * fx + fy * fy - r * r)))) / a;
          return { inside, end: [p[0] + dx * s, p[1] + dy * s] as Point };
        }
        inside.push(q);
        prev = p;
        p = q;
      }
      // The side ends within the circle: on, in its last direction, to the circle.
      const u = unit([p[0] - prev[0], p[1] - prev[1]]);
      const b = u[0] * (p[0] - c[0]) + u[1] * (p[1] - c[1]);
      const s = -b + Math.sqrt(Math.max(0, b * b - (dist(p, c) ** 2 - r * r)));
      return { inside, end: plus(p, u, s) };
    };
    const ahead = exit(i + 1, 1);
    const behind = exit(i, -1);
    const toAngle = (p: Point) => angleOf([p[0] - c[0], p[1] - c[1]]);
    return {
      arc: arcThrough(c, r, toAngle(ahead.end), toAngle(behind.end), via),
      inside: [...behind.inside.reverse(), c, ...ahead.inside],
    };
  };
  // The ring road: its outer side, from where it leaves the way's side round to where it comes back.
  const side = within(outer).arc;
  // The lawn: the inner arc, closed back along the way's side.
  const lawnRing = within(inner);
  const lawn = [...lawnRing.arc, ...lawnRing.inside];
  // Hiding the way's side line along the half circle's straight edge, too.
  const back: Point = [dir[0] * w / 4, dir[1] * w / 4];
  const hides = convexHull([...side, plus(side[side.length - 1], back), plus(side[0], back)]);
  return { outline: side, lawn, side, hides };
}

/**
 * A centre line straightened at its crossing c, direction `dir` there (of
 * the line's own order): the map point `t` along the line from c and `n`
 * off it, across its direction there (to the side of cross(dir, ·) > 0);
 * beyond its ends, along its end segments. For a straight line, c + t dir +
 * n across: a shape laid out as if the line were straight is bent with it.
 * Its direction turns smoothly along the line (from a vertex's, the mean of
 * its segments', to the next's), so points far off it do not jump at its
 * vertices.
 */
function bentFrame(path: Point[], c: Point, dir: Point): (t: number, n: number) => Point {
  const along = pathDistances(path);
  const start = nearestOnPath(path, c).at;
  const last = path.length - 1;
  const segment = (i: number): Point => {
    const [p, q] = [path[i - 1], path[i]];
    return p[0] === q[0] && p[1] === q[1] ? dir : unit([q[0] - p[0], q[1] - p[1]]);
  };
  const tangents = path.map((_, i): Point => {
    if (i === 0) return segment(1);
    if (i === last) return segment(last);
    const [a, b] = [segment(i), segment(i + 1)];
    const mean: Point = [a[0] + b[0], a[1] + b[1]];
    return mean[0] === 0 && mean[1] === 0 ? b : unit(mean);
  });
  return (t, n) => {
    const s = start + t;
    // The segment of s, or the end segment beyond an end.
    let i = along.findIndex((d, k) => k > 0 && d >= s);
    if (i < 0) i = last;
    const length = along[i] - along[i - 1];
    const f = length === 0 ? 0 : (s - along[i - 1]) / length;
    // Beyond an end, along its end segment.
    if (f < 0 || f > 1) {
      const d = segment(i);
      return plus(plus(path[i - 1], d, s - along[i - 1]), [-d[1], d[0]], n);
    }
    const d = unit(lerp(tangents[i - 1], tangents[i], f));
    return plus(lerp(path[i - 1], path[i], f), [-d[1], d[0]], n);
  };
}

/**
 * The cloverleaf where two streets cross, each running on past the junction:
 * in each quarter between them, a loop, a circle of `radius` (at least
 * MIN_LOOP_RADIUS widths of the wider street) touching both streets, joining
 * them three quarters round, and beyond it an outer ramp, an arc round the
 * quarter's corner bending at its ends into the streets, which it joins
 * along their sides. Its ramps are RAMP_WIDTH widths wide; where one joins
 * a street, it lies in it, its outer side along the street's side, and
 * branches off it smoothly. None where the streets do not cross, or
 * cross at an angle sharper than MIN_CLOVERLEAF_ANGLE. It is laid out as
 * if both streets ran straight on from their crossing, then bent with
 * them (see bentFrame): each point by the street it lies along, between
 * them by both, in proportion to how far it lies along each from the
 * quarter's corner; so a curved street's ramps and loops meet its curved
 * sides, along them.
 */
export function cloverleafShape(j: Junction, a: Street, b: Street, radius = 0): CloverleafShape | null {
  const [pa, pb] = [streetPath(a), streetPath(b)];
  if (endInJunction(pa, j) || endInJunction(pb, j)) return null;
  const crossing = centreCrossing(pa, pb, junctionMiddle(j));
  if (!crossing) return null;
  const { at: c, u, v } = crossing;
  const sin = Math.abs(cross(u[0], u[1], v[0], v[1]));
  if (sin < Math.sin(MIN_CLOVERLEAF_ANGLE)) return null;
  const w = Math.max(a.width, b.width);
  const width = RAMP_WIDTH * w;
  const r = Math.max(radius, MIN_LOOP_RADIUS * w);
  // Where a ramp joins a street it lies in it, its outer side along the street's side, from which
  // it branches off.
  const inset = (s: Street) => s.width / 2 - width * (0.5 - BRANCH_OUTSIDE);
  const [ha, hb] = [inset(a), inset(b)];
  const ramps: Point[][] = [];
  const quarters: { corner: Point; axis: Point; spread: number; bent: (x: Point) => Point }[] = [];
  const [frameA, frameB] = [bentFrame(pa, c, u), bentFrame(pb, c, v)];
  /** The point laid out as if the street were straight, bent with it (see bentFrame). */
  const along = (frame: typeof frameA, d: Point, x: Point): Point => {
    const w: Point = [x[0] - c[0], x[1] - c[1]];
    return frame(dot(w, d), cross(d[0], d[1], w[0], w[1]));
  };
  for (const [sa, sb] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const p: Point = [u[0] * sa, u[1] * sa];
    const q: Point = [v[0] * sb, v[1] * sb];
    const corner = plus(plus(c, p, hb / sin), q, ha / sin);
    const axis = unit([p[0] + q[0], p[1] + q[1]]);
    const halfAngle = Math.acos(Math.max(-1, Math.min(1, dot(p, q)))) / 2;
    const spread = Math.sin(halfAngle);
    // Bent by the streets: along a's side (along p) by a alone, along b's by b alone.
    const pq = cross(p[0], p[1], q[0], q[1]);
    const bent = (x: Point): Point => {
      const w: Point = [x[0] - corner[0], x[1] - corner[1]];
      const byA = Math.max(0, cross(w[0], w[1], q[0], q[1]) / pq); // how far along p
      const byB = Math.max(0, cross(p[0], p[1], w[0], w[1]) / pq); // how far along q
      const share = byA + byB === 0 ? 0.5 : byA / (byA + byB);
      return lerp(along(frameB, v, x), along(frameA, u, x), share);
    };
    quarters.push({ corner, axis, spread, bent });
    // The loop: round the far side of its circle, from the first street to the second.
    const center = plus(corner, axis, r / spread);
    const touch = r / Math.tan(halfAngle);
    const [ta, tb] = [plus(corner, p, touch), plus(corner, q, touch)];
    ramps.push(arcThrough(center, r, angleOf([ta[0] - center[0], ta[1] - center[1]]),
      angleOf([tb[0] - center[0], tb[1] - center[1]]), angleOf(axis)).map(bent));
    // The outer ramp: round the corner beyond the loop, its ends bent along the streets.
    const far = r / spread + r + RAMP_GAP * width;
    const bend = Math.min(MERGE_ANGLE, halfAngle * 2 / 3);
    const turn = Math.sign(cross(p[0], p[1], q[0], q[1]));
    const [ap, aq] = [angleOf(p) + turn * bend, angleOf(q) - turn * bend];
    const arc = arcThrough(corner, far, ap, aq, angleOf(axis));
    const merge = (dirn: Point, from: Point): Point[] => {
      const control = plus(corner, dirn, far / Math.cos(bend));
      return quadratic(plus(control, dirn, far * Math.tan(bend)), control, from);
    };
    ramps.push([...merge(p, arc[0]), ...arc.slice(1), ...merge(q, arc[arc.length - 1]).reverse().slice(1)].map(bent));
  }
  const { corner, axis, spread, bent } = quarters[0];
  // The handle on the bent loop; the corner shifted with it, so that loopRadius gives the radius at it.
  const straight = plus(plus(corner, axis, r / spread), axis, r);
  const handle = bent(straight);
  const shifted = plus(corner, [handle[0] - straight[0], handle[1] - straight[1]], 1);
  return { ramps, width, handle, corner: shifted, axis, spread };
}

/**
 * The loop radius of the cloverleaf whose handle (see CloverleafShape) is
 * at the point: as far out along its quarter's middle. Not limited here.
 */
export function loopRadius(shape: CloverleafShape, p: Point): number {
  const out = dot([p[0] - shape.corner[0], p[1] - shape.corner[1]], shape.axis);
  return out / (1 / shape.spread + 1);
}

/**
 * The junctions where the two ways meet, in their order along the pair's
 * keeper (see model.keeperOf) from its start, by its points nearest their
 * middles; a keeper that is no street, by their middles, left to right, top
 * to bottom. A junction's place in it is its number (see model.Meeting.at).
 */
export function pairJunctions(a: Way, b: Way, junctions: Junction[]): Junction[] {
  const key = pairKey(a, b);
  const met = junctions.filter((j) => j.pairs.some(([x, y]) => pairKey(x, y) === key));
  if (met.length < 2) return met; // nothing to order
  const keeper = keeperOf(a, b);
  const path = "controls" in keeper ? streetPath(keeper) : null;
  return met
    .map((j) => {
      const middle = junctionMiddle(j);
      return { j, at: path ? [nearestOnPath(path, middle).at, 0] : middle };
    })
    .sort((p, q) => p.at[0] - q.at[0] || p.at[1] - q.at[1])
    .map(({ j }) => j);
}

/** 0 to 1 smoothly, with level ends, for t from 0 to 1. */
export function smoothStep(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}
/** Random numbers in [-1, 1), the same for the same seed (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}
