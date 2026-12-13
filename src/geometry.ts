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
  type AnyShape, type BasinShape, type Block, type Castle, type Fringe, type Grid, innerCorners, innerIndexes,
  isBoxShape, isIsland, isWater,
  pairKey, type Park, type Road, roadKind, type Sea, type Shore, type ShoreEnd, type Street, type Way,
} from "./model";

export type Point = [number, number];

/**
 * Min free space between label and street side, per side, as a share of the
 * label's font size.
 */
export const LABEL_PADDING = 1 / 6;
/** Length (map px) of the segments a curve is drawn with. */
const CURVE_STEP = 6;
/** A side of a street is moved out at most this many half-widths at a sharp bend. */
const MITER_LIMIT = 4;

function dist([ax, ay]: Point, [bx, by]: Point): number {
  return Math.hypot(bx - ax, by - ay);
}

function mid([ax, ay]: Point, [bx, by]: Point): Point {
  return [(ax + bx) / 2, (ay + by) / 2];
}

/** The point at share t of the way from p to q. */
function lerp([px, py]: Point, [qx, qy]: Point, t: number): Point {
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
    const ellipse = shapeOutline("ellipse", s.points);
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
 * given, or smaller, as large as fits between the ends. If the tangents do
 * not meet ahead of both ends, or the arc's points would come closer than
 * minLength, by a straight line. The ends joined become points the line
 * passes through.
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
  const join = turn(e, [e[0] - p[0], e[1] - p[1]], s, [s[0] - q[0], s[1] - q[1]], minLength, radius);
  return {
    points: [...a.points, ...join.points, ...b.points],
    controls: [...a.controls, ...join.controls.map((k) => n + k),
      ...b.controls.map((i) => i + n + join.points.length)],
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

/** Centre of the street's control points: the middle of a straight street. */
export function streetCenter(s: Street): Point {
  const [sx, sy] = s.points.reduce(([ax, ay], [x, y]) => [ax + x, ay + y], [0, 0]);
  return [sx / s.points.length, sy / s.points.length];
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
function cutLoops(line: Point[], moved: Point[]): Point[] {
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

function cross(ax: number, ay: number, bx: number, by: number): number {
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
 * Fit the sea to a canvas of the size: move the ends of its shoreline to the
 * nearest points of the edge, and find the corners it is closed by. The open
 * sea, with no shoreline, has all 4 corners.
 */
export function fitSea(sea: Sea, width: number, height: number): void {
  if (sea.points.length === 0) {
    sea.corners = [[0, 0], [width, 0], [width, height], [0, height]];
    return;
  }
  const last = sea.points.length - 1;
  sea.points = sea.points.map((p, i) =>
    (i === 0 || i === last ? nearestEdgePoint(p, width, height) : p));
  sea.corners = edgeCorners(sea.points[last], sea.points[0], sea.clockwise, width, height);
}

/**
 * Centre of a park, district, building, square, basin or sea, its label placed
 * from: of its points' polygon; of a shape with inner corners (see
 * BUILDING_SHAPES), of its outline.
 */
export function areaCenter(a: Park | Sea): Point {
  if ("shape" in a && innerCorners(a.shape as AnyShape) > 0) {
    return polygonCenter(shapeOutline(a.shape as AnyShape, a.points));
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
function boxCorners(c: Point, u: Point, hw: number, hh: number): Point[] {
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
 * minWidthRatio), then its inner corners, if any (see BUILDING_SHAPES): each
 * a third of the box in from the sides it is nearest.
 */
export function shapeBox(shape: AnyShape, a: Point, [bx, by]: Point): Point[] {
  const minWidth = minWidthRatio(shape) * Math.abs(by - a[1]);
  if (Math.abs(bx - a[0]) < minWidth) {
    bx = a[0] + (bx < a[0] ? -minWidth : minWidth);
  }
  const corners = boxFromDiagonal(a, [bx, by]);
  const frame = boxFrame(corners);
  const [x, y] = [frame.hw / 3, frame.hh / 3];
  const inner: Point[] = shape === "lshape" ? [[-x, y]]
    : shape === "tshape" ? [[x, -y]]
    : shape === "hshape" ? [[x, -y], [x, y]] : [];
  return [...corners, ...inner.map(([lx, ly]) => boxPoint(frame, lx, ly))];
}

/**
 * The box is wide enough for the shape (see minWidthRatio), and its inner
 * corners, if any, are where the shape has them (see BUILDING_SHAPES): inside
 * the box, a T- or H-shape's off its middle line, an H-shape's first above
 * its second, which may be on the top or bottom side.
 */
export function shapeFits(shape: AnyShape, points: Point[]): boolean {
  if (shape === "polygon" || shape === "curved") return true;
  const frame = boxFrame(points);
  const { hw, hh } = frame;
  if (hw < minWidthRatio(shape) * hh - 1e-9) return false;
  const inner = points.slice(4).map((p) => boxLocal(frame, p));
  const eps = 1e-9;
  if (inner.some(([x]) => Math.abs(x) >= hw - eps)) return false;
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

/**
 * Outline polygon of a building, square or basin: see SHAPE_KINDS,
 * BUILDING_SHAPES and BASIN_SHAPES.
 */
export function shapeOutline(shape: AnyShape, points: Point[]): Point[] {
  if (shape === "polygon" || shape === "rectangle") return points;
  if (shape === "curved") return closedCurvePoints(points);
  const frame = boxFrame(points);
  const { hw, hh } = frame;
  const inner = points.slice(4).map((p) => boxLocal(frame, p));
  let local: Point[];
  if (shape === "lshape") {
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
 * The outline of a square's lawn: its shape shrunk by `inset` on each side (a
 * box shape keeps its centre and direction, a polygon's sides move in
 * parallel, an octagon's too). Null if the shape is too small for it: a side
 * of the box no longer than 2 × inset, or a side of the polygon vanishing or
 * turning over.
 */
export function lawnOutline(shape: BasinShape, points: Point[], inset: number): Point[] | null {
  if (shape === "octagon") return lawnOutline("polygon", shapeOutline(shape, points), inset);
  if (isBoxShape(shape)) {
    const { c, u, hw, hh } = boxFrame(points);
    if (hw <= inset || hh <= inset) return null;
    return shapeOutline(shape, boxCorners(c, u, hw - inset, hh - inset));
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

// ---------- city blocks ----------

/**
 * A city block's frame: its top left corner, the unit directions of its top
 * and left sides, and its width and height.
 */
export function blockFrame(b: Pick<Block, "points">): { origin: Point; u: Point; v: Point; w: number; h: number } {
  const [tl, tr, , bl] = b.points;
  const w = dist(tl, tr);
  const h = dist(tl, bl);
  return {
    origin: tl, w, h,
    u: [(tr[0] - tl[0]) / (w || 1), (tr[1] - tl[1]) / (w || 1)],
    v: [(bl[0] - tl[0]) / (h || 1), (bl[1] - tl[1]) / (h || 1)],
  };
}

/** The block's point at (x, y) in its own frame: x right along its top side, y down along its left. */
function blockPoint(b: Pick<Block, "points">): (p: Point) => Point {
  const { origin: [ox, oy], u, v } = blockFrame(b);
  return ([x, y]) => [ox + x * u[0] + y * v[0], oy + x * u[1] + y * v[1]];
}

/**
 * How much of a chamfered block's smaller side each cut takes, at either
 * end: as in Barcelona's Eixample (about 14 of 113 m).
 */
export const BLOCK_CHAMFER = 1 / 8;

/**
 * A block's outline in its own frame, clockwise on screen from the top
 * side's left end: the w × h rectangle, or the octagon cut from it if
 * chamfered (see BLOCK_CHAMFER). Also the indexes of its main sides (not
 * the cuts).
 */
function blockShape(w: number, h: number, chamfered: boolean): { outline: Point[]; mains: number[] } {
  if (!chamfered) return { outline: [[0, 0], [w, 0], [w, h], [0, h]], mains: [0, 1, 2, 3] };
  const c = Math.min(w, h) * BLOCK_CHAMFER;
  return {
    outline: [[c, 0], [w - c, 0], [w, c], [w, h - c], [w - c, h], [c, h], [0, h - c], [0, c]],
    mains: [0, 2, 4, 6],
  };
}

/** A block's outline: the rectangle of its box corners, or the octagon cut from it (see blockShape). */
export function blockOutline(b: Pick<Block, "points" | "chamfered">): Point[] {
  const { w, h } = blockFrame(b);
  return blockShape(w, h, b.chamfered).outline.map(blockPoint(b));
}

/**
 * A building of a city block: its outline, the inner outline of a ring
 * (a perimeter block of one building), and convex pieces covering it.
 */
export interface BlockBuilding {
  outline: Point[];
  hole?: Point[];
  pieces: Point[][];
}

/**
 * The band along a convex polygon (clockwise on screen), from its outline
 * inward: positions along the outline (arc length from its first vertex)
 * and the slices of the band between them, of any depth.
 */
function perimeterBand(outline: Point[]) {
  const n = outline.length;
  const edges = outline.map((a, k) => {
    const b = outline[(k + 1) % n];
    const len = dist(a, b);
    const e: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    return { a, len, e, n: [-e[1], e[0]] as Point };
  });
  const starts: number[] = [];
  let total = 0;
  for (const { len } of edges) {
    starts.push(total);
    total += len;
  }
  /**
   * The inner outline at depth d: the polygon of the points at least d in
   * from every edge. Per edge, its inner edge: the part of that polygon
   * nearest the edge, d in; or, where the edge is too short to keep one at
   * that depth, the polygon's vertex nearest it. `corners[k]` starts inner
   * edge k, `spans[k]` places it along edge k (from its start) and gives its
   * length.
   */
  const inner = (d: number) => {
    const depthOf = (p: Point, k: number) =>
      (p[0] - edges[k].a[0]) * edges[k].n[0] + (p[1] - edges[k].a[1]) * edges[k].n[1];
    // Its vertices: where the edges moved in by d meet, inside all of them.
    const vertices: Point[] = [];
    edges.forEach((ei, i) => edges.forEach((ej, j) => {
      if (j <= i) return;
      const det = cross(ei.n[0], ei.n[1], ej.n[0], ej.n[1]);
      if (Math.abs(det) < 1e-12) return;
      const ci = d + ei.n[0] * ei.a[0] + ei.n[1] * ei.a[1];
      const cj = d + ej.n[0] * ej.a[0] + ej.n[1] * ej.a[1];
      const p: Point = [(ci * ej.n[1] - cj * ei.n[1]) / det, (ei.n[0] * cj - ej.n[0] * ci) / det];
      if (edges.every((_, k) => depthOf(p, k) >= d - 1e-6)) vertices.push(p);
    }));
    if (vertices.length === 0) vertices.push(polygonCenter(outline));
    const spans = edges.map(({ a, e }, k) => {
      const nearest = Math.min(...vertices.map((p) => depthOf(p, k)));
      const along = vertices.filter((p) => depthOf(p, k) <= nearest + 1e-6)
        .map((p) => ({ p, x: (p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1] }));
      const first = along.reduce((m, q) => (q.x < m.x ? q : m));
      const last = along.reduce((m, q) => (q.x > m.x ? q : m));
      return { corner: first.p, from: first.x, len: last.x - first.x };
    });
    const corners = spans.map((s) => s.corner);
    const innerStarts: number[] = [];
    let innerTotal = 0;
    for (const { len } of spans) {
      innerStarts.push(innerTotal);
      innerTotal += len;
    }
    return { corners, spans, innerStarts, innerTotal };
  };
  type Inner = ReturnType<typeof inner>;
  /** The edge position s (any, wrapping round) is on, and how far along it. */
  const at = (s: number): { k: number; x: number; lap: number } => {
    const lap = Math.floor(s / total);
    const r = s - lap * total;
    let k = n - 1;
    while (k > 0 && starts[k] > r) k--;
    return { k, x: r - starts[k], lap };
  };
  const outer = (k: number, x: number): Point => {
    const { a, e } = edges[k];
    return [a[0] + x * e[0], a[1] + x * e[1]];
  };
  /**
   * The inner end of the cut across the band at x along edge k: straight
   * across, but no farther along than the inner edge reaches (near a
   * corner, the cut runs to the inner corner).
   */
  const innerAt = (ring: Inner, k: number, x: number): { p: Point; pos: number } => {
    const { from, len } = ring.spans[k];
    const t = Math.min(len, Math.max(0, x - from));
    const c = ring.corners[k];
    const { e } = edges[k];
    return { p: [c[0] + t * e[0], c[1] + t * e[1]], pos: ring.innerStarts[k] + t };
  };
  /** The slice of the band at depth d from position a to b along the outline (b > a, b - a ≤ its length). */
  const slice = (a: number, b: number, d: number): BlockBuilding => {
    const ring = inner(d);
    const breaks: number[] = [a];
    for (let lap = Math.floor(a / total); lap <= Math.floor(b / total) + 1; lap++) {
      for (const s of starts) {
        const pos = s + lap * total;
        if (pos > a + 1e-9 && pos < b - 1e-9) breaks.push(pos);
      }
    }
    breaks.push(b);
    // Pieces: one per edge stretch, from its outer stretch across to the inner edge.
    const pieces = breaks.slice(1).map((s2, i) => {
      const s1 = breaks[i];
      const { k, x: x1 } = at(s1);
      const x2 = x1 + (s2 - s1);
      const [i1, i2] = [innerAt(ring, k, x1).p, innerAt(ring, k, x2).p];
      return [outer(k, x1), outer(k, x2), i2, i1];
    });
    if (b - a >= total - 1e-9) {
      return { outline: outline.slice(), hole: ring.corners.slice(), pieces };
    }
    const end = at(b);
    // At a vertex, b ends the edge before it.
    const [kb, xb, lapB] = end.x < 1e-9 && b > a ? [(end.k + n - 1) % n, edges[(end.k + n - 1) % n].len,
      end.k === 0 ? end.lap - 1 : end.lap] : [end.k, end.x, end.lap];
    const start = at(a);
    const ia = innerAt(ring, start.k, start.x);
    const ib = innerAt(ring, kb, xb);
    const [posA, posB] = [ia.pos + start.lap * ring.innerTotal, ib.pos + lapB * ring.innerTotal];
    const innerCorners: Point[] = [];
    for (let lap = start.lap; lap <= lapB + 1; lap++) {
      ring.innerStarts.forEach((s, k) => {
        const pos = s + lap * ring.innerTotal;
        if (pos > posA + 1e-9 && pos < posB - 1e-9) innerCorners.push(ring.corners[k]);
      });
    }
    const outerPath = [outer(start.k, start.x), ...breaks.slice(1, -1).map((s) => outline[at(s).k]),
      outer(kb, xb)];
    return { outline: [...outerPath, ib.p, ...innerCorners.reverse(), ia.p], pieces };
  };
  /**
   * The position along the outline straight out from position `pos` along
   * the inner outline `ring` (wrapping round), kept `margin` from the inner
   * corners (at most a quarter of the inner edge), so that a cut there
   * leaves the buildings on both sides some of the inner edge. A building's
   * end (`end`) at an inner corner is on the edge before it, its start on
   * the edge after it.
   */
  const outerOf = (ring: Inner, pos: number, margin: number, end = false): number => {
    const lap = end ? Math.ceil(pos / ring.innerTotal) - 1 : Math.floor(pos / ring.innerTotal);
    const r = pos - lap * ring.innerTotal;
    let k = 0;
    // Within rounding of a corner, as at it.
    while (k < n - 1 && (end ? r > ring.innerStarts[k] + ring.spans[k].len + 1e-9
      : r >= ring.innerStarts[k] + ring.spans[k].len - 1e-9)) k++;
    const { from, len } = ring.spans[k];
    const m = Math.min(margin, len / 4);
    return lap * total + starts[k] + from + Math.min(len - m, Math.max(m, r - ring.innerStarts[k]));
  };
  /**
   * The depth, at most `want`, at which the slice from a to b along the
   * outline is cut straight across at both ends (see slice): its ends
   * within the inner edge's reach at that depth. `want` for a slice over a
   * corner, which bends round it anyway.
   */
  const straightDepth = (a: number, b: number, want: number): number => {
    const { k, x } = at(a);
    const xb = x + (b - a);
    if (xb > edges[k].len + 1e-9) return want;
    const straight = (d: number) => {
      const { from, len } = inner(d).spans[k];
      return x >= from - 1e-9 && xb <= from + len + 1e-9;
    };
    if (straight(want)) return want;
    // The inner edge only shrinks deeper in: the deepest straight depth, by halving.
    let [lo, hi] = [0, want];
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (straight(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  return { edges, starts, total, inner, at, slice, outerOf, straightDepth };
}

/**
 * How many of `count` go to each of the lengths, in proportion to them
 * (largest remainders), each taking `least` first if there are enough.
 */
function shares(count: number, lengths: number[], least: number): number[] {
  const base = count >= least * lengths.length ? least : 0;
  const rest = count - base * lengths.length;
  const sum = lengths.reduce((s, l) => s + l, 0) || 1;
  const exact = lengths.map((l) => (rest * l) / sum);
  const out = exact.map((q) => base + Math.floor(q));
  let left = count - out.reduce((s, c) => s + c, 0);
  const order = exact.map((q, i) => ({ f: q - Math.floor(q), i })).sort((p, q) => q.f - p.f || p.i - q.i);
  for (const { i } of order) {
    if (left-- <= 0) break;
    out[i]++;
  }
  return out;
}

/**
 * The courtyard's outline, which perimeter and open blocks' buildings are
 * placed along: the inner outline at the depth. Null if no courtyard is
 * left (100 deep: it has no area, though it may be a line).
 */
function courtyard(band: ReturnType<typeof perimeterBand>, depth: number) {
  const ring = band.inner(depth);
  return Math.abs(signedArea(ring.corners)) > 1e-6 ? ring : null;
}

/**
 * Where perimeter blocks' buildings (and open blocks' slots with corners)
 * end, as positions along the courtyard (see courtyard), in order. The
 * count is spread over the main sides by the courtyard's length along them;
 * with 4 or more, each side has one at least, so every corner lies inside
 * one, which bends round it. On each side they stand evenly, the side's
 * ends halfway along one: so a corner building reaches along the
 * courtyard on both sides.
 */
function perimeterCuts(ring: ReturnType<ReturnType<typeof perimeterBand>["inner"]>, mains: number[],
  count: number): number[] {
  const lengths = mains.map((k) => ring.spans[k].len);
  const counts = shares(count, lengths, 1);
  return mains.flatMap((k, j) => Array.from({ length: counts[j] },
    (_, i) => ring.innerStarts[k] + ((i + 0.5) * lengths[j]) / counts[j]));
}

/** The point is inside the convex polygon (clockwise on screen) or on its outline. */
function inConvex([x, y]: Point, poly: Point[]): boolean {
  return poly.every(([ax, ay], i) => {
    const [bx, by] = poly[(i + 1) % poly.length];
    return cross(bx - ax, by - ay, x - ax, y - ay) >= -1e-6;
  });
}

/**
 * The buildings of a city block (see Block), in map coordinates.
 *
 * Perimeter and open buildings are placed along the courtyard's edge (see
 * courtyard) and cut straight across to the outline, so a building's
 * width is its width along the courtyard; they are shifted along it by
 * `shift[0]` of its length. With no courtyard left (100 deep), they are
 * rectangles in two rows (see rowBuildings).
 *
 * Perimeter: packed round the courtyard, all of one depth, and of one width
 * on each side (see perimeterCuts), but for those bent round corners. No cut comes nearer the courtyard's corners
 * than half the depth: a corner building is always an L reaching along the
 * courtyard on both sides. Randomness moves each cut by up to a sixth of a
 * building's width and changes each depth by up to a third, so the largest
 * is up to twice the smallest.
 *
 * Open: each building in the middle of its slot, with space between them
 * (with no space, as perimeter: see packed);
 * slots as perimeter buildings, or, without corners, spread over the
 * courtyard's sides. Randomness changes widths by up to a third and moves
 * each building within the space around it; a building along one side is
 * kept rectangular, made no deeper than that allows near a corner. Without
 * corners, a building never bends round one: they are evenly spaced, all
 * as wide, so that the courtyard's corners fall in the spaces (see
 * evenSpacing); if no such spacing exists, spread over the courtyard's
 * sides, and not shifted.
 *
 * Sparse: one at each node of the grid of rows and columns, as large as
 * its cell less the spacing, shifted by `shift` cells and turned by
 * `angle`, shrunk to fit its cell; those not wholly inside the outline are
 * left out. Randomness changes sizes by up to a third and moves each within
 * its cell. The anchor moves them all together, stopping at the block's
 * edge (see blockMoveAllowed).
 *
 * Suburban: a house on each plot (see suburbanLayout).
 */
export function blockBuildings(b: Block): BlockBuilding[] {
  const { w, h } = blockFrame(b);
  const { outline, mains } = blockShape(w, h, b.chamfered);
  const toMap = blockPoint(b);
  const r = b.randomness / 100;
  const local = b.pattern === "sparse" ? sparseBuildings(b)
    : b.pattern === "suburban" ? suburbanLayout(b).houses : (() => {
    const band = perimeterBand(outline);
    const depth = (Math.min(w, h) / 2) * (b.depth / 100);
    const random = seededRandom(b.seed);
    const deep = () => Math.min(Math.min(w, h) / 2, depth * (1 + (random() * r) / 3));
    // Placed along the courtyard, then straight out to the outline (see perimeterBand.outerOf).
    const ring = courtyard(band, depth);
    if (!ring) return rowBuildings(b, w, h, outline, random, deep);
    const margin = depth / 2;
    const loop = ring.innerTotal;
    const offset = b.shift[0] * loop;
    if (packed(b)) {
      const cuts = perimeterCuts(ring, mains, b.count);
      const n = cuts.length;
      const moved = cuts.map((s, i) => {
        const gap = Math.min(s - (cuts[i - 1] ?? cuts[n - 1] - loop), (cuts[i + 1] ?? cuts[0] + loop) - s);
        // A cut keeps half the depth from the courtyard's corners: corner buildings stay L-shaped.
        return band.outerOf(ring, s + (random() * r * gap) / 6 + offset, margin);
      }).filter((s, i, all) => i === 0 || s > all[i - 1] + 1e-9);
      const m = moved.length;
      return moved.map((s, i) => band.slice(s, i + 1 < m ? moved[i + 1] : moved[0] + band.total, deep()));
    }
    // Open: slots, each building in the middle of its own.
    const even = b.cornerBuildings ? null : evenSpacing(ring, b);
    let placed: { from: number; to: number; depth: number }[];
    if (even) {
      // Without corners, evenly spaced: each from its place to as far as its space, or the next
      // corner, allows; randomness changes its width and moves it within that.
      const corners = ring.innerStarts;
      placed = Array.from({ length: b.count }, (_, i) => {
        const s = even.phase + i * even.step;
        const lap = Math.floor(s / loop) * loop;
        const next = [...corners, ...corners.map((c) => c + loop)].map((c) => c + lap)
          .filter((c) => c > s + even.width - 1e-9).reduce((m, c) => Math.min(m, c), Infinity);
        const room = Math.min(even.step, next - s);
        const width = Math.min(room, even.width * (1 + (random() * r) / 3));
        const from = s + ((random() + 1) / 2) * r * (room - width);
        return { from, to: from + width, depth: deep() };
      });
    } else {
      let slots: [number, number][];
      if (b.cornerBuildings) {
        const cuts = perimeterCuts(ring, mains, b.count);
        slots = cuts.map((s, i) => [s, i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + loop]);
      } else {
        // Between the corners, along the courtyard's sides, as evenly spaced cannot be: not shifted.
        const counts = shares(b.count, mains.map((k) => ring.spans[k].len), 0);
        slots = mains.flatMap((k, j) => {
          const [from, len] = [ring.innerStarts[k], ring.spans[k].len];
          return Array.from({ length: counts[j] },
            (_, i): [number, number] => [from + (i * len) / counts[j], from + ((i + 1) * len) / counts[j]]);
        });
      }
      const shift = b.cornerBuildings ? offset : 0;
      placed = slots.map(([lo, hi]) => {
        const slot = hi - lo;
        const width = Math.min(slot, ((1 + (random() * r) / 3) * slot) / (1 + b.spacing / 100));
        const free = slot - width;
        const mid = (lo + hi) / 2 + (random() * r * free) / 2 + shift;
        return { from: mid - width / 2, to: mid + width / 2, depth: deep() };
      });
    }
    return placed.map(({ from, to, depth: d }) => {
      const [a, z] = [band.outerOf(ring, from, 0), band.outerOf(ring, to, 0, true)];
      const end = z >= a ? z : z + band.total;
      // Along one side, no deeper than keeps it rectangular.
      return band.slice(a, end, band.straightDepth(a, end, d));
    });
  })();
  return local.map((bb) => ({
    outline: bb.outline.map(toMap),
    ...(bb.hole ? { hole: bb.hole.map(toMap) } : {}),
    pieces: bb.pieces.map((p) => p.map(toMap)),
  }));
}

/**
 * Open buildings without corners, evenly spaced round the courtyard (see
 * courtyard): all as wide, `step` apart (a building and the space after
 * it, as wide as `spacing` % of it), the first starting at `phase` along
 * it, so that every corner of the courtyard lies in a space between two:
 * none bends round one. Such phases (within a step) make up windows, one
 * at most per corner; the block's shift moves the phase from the middle of
 * the widest, taken to the nearest phase of a window if it is in none.
 * `allowed`: the shift's own phase is in a window. Null if there are none:
 * no even spacing keeps every building off the corners.
 */
function evenSpacing(ring: ReturnType<ReturnType<typeof perimeterBand>["inner"]>, b: Block):
  { step: number; width: number; phase: number; allowed: boolean } | null {
  const loop = ring.innerTotal;
  const step = loop / b.count;
  const width = step / (1 + b.spacing / 100);
  const space = step - width;
  const within = (x: number) => {
    const m = x - Math.floor(x / step) * step;
    return m > step - 1e-9 ? 0 : m;
  };
  // A corner lies in a space if the phase is from its place (in a step) to `space` past it.
  const places = ring.innerStarts.map(within);
  const windows = places.map((a) => [a, space - Math.max(...places.map((p) => within(a - p)))])
    .filter(([, len]) => len >= -1e-9).map(([a, len]): [number, number] => [a, Math.max(0, len)]);
  if (windows.length === 0) return null;
  const widest = windows.reduce((w, v) => (v[1] > w[1] ? v : w));
  const wanted = within(widest[0] + widest[1] / 2 + b.shift[0] * loop);
  // Distance round the step from the phase to a window (0 inside it).
  const away = (t: number, [a, len]: [number, number]) => {
    const d = within(t - a);
    return d <= len + 1e-9 ? 0 : Math.min(d - len, step - d);
  };
  const nearest = windows.reduce((w, v) => (away(wanted, v) < away(wanted, w) ? v : w));
  const gap = away(wanted, nearest);
  const phase = gap === 0 ? wanted
    : within(wanted - nearest[0]) - nearest[1] < step - within(wanted - nearest[0])
      ? nearest[0] + nearest[1] : nearest[0];
  return { step, width, phase, allowed: gap === 0 };
}

/**
 * The block's anchor may move or turn its buildings from as they are in
 * `before` to as they are in `b`: a sparse block's, unless one inside it
 * would go out of it (they stop at its edge); an open block's without
 * corners, unless they cannot all keep off the courtyard's corners there,
 * nor at all if they cannot anywhere (see evenSpacing).
 */
export function blockMoveAllowed(before: Block, b: Block): boolean {
  if (b.pattern === "sparse") {
    const [was, now] = [sparseNodes(before), sparseNodes(b)];
    return was.every((n, i) => !n.inside || now[i].inside);
  }
  if (b.pattern !== "open" || b.cornerBuildings || packed(b)) return true;
  const { w, h } = blockFrame(b);
  const band = perimeterBand(blockShape(w, h, b.chamfered).outline);
  const ring = courtyard(band, (Math.min(w, h) / 2) * (b.depth / 100));
  return ring === null || (evenSpacing(ring, b)?.allowed ?? false);
}

/**
 * The block's buildings are packed as a perimeter block's: it is one, or an
 * open block with no space between buildings (its Corners then not heeded).
 */
function packed(b: Block): boolean {
  return b.pattern === "perimeter" || b.spacing === 0;
}

/**
 * A perimeter or open block's buildings with no courtyard (100 deep), in its
 * own frame: two rows of rectangles along its longer sides, back to back
 * along its middle line, the first row taking the odd one (one building:
 * the whole block); each row divided evenly, as a side round a courtyard
 * is, with the same randomness. A chamfered block's cuts clip its end
 * buildings. The shift does not move them: they have nowhere to go round.
 */
function rowBuildings(b: Block, w: number, h: number, outline: Point[], random: () => number,
  deep: () => number): BlockBuilding[] {
  const r = b.randomness / 100;
  const along = w >= h;
  const [len, across] = along ? [w, h] : [h, w];
  const rows = b.count === 1 ? [1] : [Math.ceil(b.count / 2), Math.floor(b.count / 2)];
  return rows.flatMap((k, row) => {
    const step = len / k;
    const cuts = [0, ...Array.from({ length: k - 1 }, (_, i) => (i + 1) * step + (random() * r * step) / 6), len];
    return cuts.slice(1).map((hi, i) => {
      let [lo, top] = [cuts[i], hi];
      if (!packed(b)) {
        const slot = top - lo;
        const width = Math.min(slot, ((1 + (random() * r) / 3) * slot) / (1 + b.spacing / 100));
        const mid = (lo + top) / 2 + (random() * r * (slot - width)) / 2;
        [lo, top] = [mid - width / 2, mid + width / 2];
      }
      const depth = rows.length === 1 ? across : deep();
      const [v1, v2] = row === 0 ? [0, depth] : [across - depth, across];
      const rect = ([[lo, v1], [top, v1], [top, v2], [lo, v2]] as Point[])
        .map(([u, v]): Point => (along ? [u, v] : [v, u]));
      const shape = b.chamfered ? convexIntersection(rect, outline) : rect;
      return { outline: shape, pieces: [shape] };
    }).filter((bb) => bb.outline.length >= 3);
  });
}

/**
 * A sparse block's buildings in its own frame, one per node of its grid
 * (see blockBuildings), whether wholly inside its outline or not.
 */
function sparseNodes(b: Block): { corners: Point[]; inside: boolean }[] {
  const { w, h } = blockFrame(b);
  const { outline } = blockShape(w, h, b.chamfered);
  const [cw, ch] = [w / b.columns, h / b.rows];
  const r = b.randomness / 100;
  const keep = 1 - b.spacing / 100;
  const a = (b.angle * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  const [sx, sy] = b.shift;
  return Array.from({ length: b.columns * b.rows }, (_, n) => {
    const [i, j] = [n % b.columns, Math.floor(n / b.columns)];
    // Each building's random values its own, whatever the shift.
    const random = seededRandom((b.seed + Math.imul(i, 73856093) + Math.imul(j, 19349663)) >>> 0);
    let bw = Math.min(cw, cw * keep * (1 + (random() * r) / 3));
    let bh = Math.min(ch, ch * keep * (1 + (random() * r) / 3));
    const fit = Math.min(1, cw / (bw * cos + bh * sin || 1), ch / (bw * sin + bh * cos || 1));
    [bw, bh] = [bw * fit, bh * fit];
    const [ew, eh] = [bw * cos + bh * sin, bw * sin + bh * cos]; // its extent
    const cx = (i + 0.5 + sx) * cw + (random() * r * (cw - ew)) / 2;
    const cy = (j + 0.5 + sy) * ch + (random() * r * (ch - eh)) / 2;
    const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Point[]).map(([dx, dy]) =>
      rotatePoint([cx + (dx * bw) / 2, cy + (dy * bh) / 2], [cx, cy], a));
    return { corners, inside: corners.every((p) => inConvex(p, outline)) };
  });
}

/** A sparse block's buildings in its own frame (see blockBuildings): those wholly inside it. */
function sparseBuildings(b: Block): BlockBuilding[] {
  return sparseNodes(b).filter((n) => n.inside).map(({ corners }) => ({ outline: corners, pieces: [corners] }));
}

/**
 * A suburban block's plots and houses in its own frame. The block is split
 * along its middle, parallel to its longer sides, into two rows of plots
 * back to back, the first row taking the odd one; one plot is the whole
 * block. Each row is divided evenly, randomness moving each cut by up to a
 * sixth of a plot's width. A plot's front is on its row's outer side,
 * the street. Its house is a rectangle of the plot's proportions, `spacing`
 * % smaller in each direction, in the middle of the plot's width, `offset`
 * % of the depth the house leaves free behind its front. Randomness
 * changes a house's size by up to a third and moves it across and into
 * its plot. Houses shrunk to points are left out.
 */
function suburbanLayout(b: Block): { plots: Point[][]; houses: BlockBuilding[] } {
  const { w, h } = blockFrame(b);
  const r = b.randomness / 100;
  const random = seededRandom(b.seed);
  const along = w >= h;
  const [len, across] = along ? [w, h] : [h, w];
  const rows = b.count === 1 ? [1] : [Math.ceil(b.count / 2), Math.floor(b.count / 2)];
  const depth = across / rows.length;
  const plots: Point[][] = [];
  const houses: BlockBuilding[] = [];
  // In the block's frame, u along its longer sides and v across them.
  const rect = (u1: number, u2: number, v1: number, v2: number) =>
    ([[u1, v1], [u2, v1], [u2, v2], [u1, v2]] as Point[]).map(([u, v]): Point => (along ? [u, v] : [v, u]));
  rows.forEach((k, row) => {
    const step = len / k;
    const cuts = [0, ...Array.from({ length: k - 1 }, (_, i) => (i + 1) * step + (random() * r * step) / 6), len];
    // The row's front (its street side) and the direction into its plots.
    const [front, inward] = row === 0 ? [0, 1] : [across, -1];
    cuts.slice(1).forEach((hi, i) => {
      const lo = cuts[i];
      const width = hi - lo;
      plots.push(rect(lo, hi, front, front + inward * depth));
      const size = Math.min(1, (1 - b.spacing / 100) * (1 + (random() * r) / 3));
      const [hw, hd] = [width * size, depth * size];
      if (hw * hd < 1e-9) return;
      const mid = (lo + hi) / 2 + (random() * r * (width - hw)) / 2;
      const set = Math.min(1, Math.max(0, b.offset / 100 + (random() * r) / 2)) * (depth - hd);
      const [v1, v2] = [front + inward * set, front + inward * (set + hd)];
      const house = rect(mid - hw / 2, mid + hw / 2, Math.min(v1, v2), Math.max(v1, v2));
      houses.push({ outline: house, pieces: [house] });
    });
  });
  return { plots, houses };
}

/** A suburban block's plots (see suburbanLayout), in map coordinates. */
export function suburbanPlots(b: Block): Point[][] {
  const toMap = blockPoint(b);
  return suburbanLayout(b).plots.map((p) => p.map(toMap));
}

/**
 * A city block's anchor (see Block.shift): perimeter and open, halfway
 * through the buildings' depth across the middle of the top side, moved
 * along the outline by the shift; sparse, the first node of its grid, moved
 * by the shift.
 */
export function blockAnchor(b: Block): Point {
  const { w, h } = blockFrame(b);
  const toMap = blockPoint(b);
  if (b.pattern === "sparse") {
    return toMap([(0.5 + b.shift[0]) * (w / b.columns), (0.5 + b.shift[1]) * (h / b.rows)]);
  }
  const { outline } = blockShape(w, h, b.chamfered);
  const band = perimeterBand(outline);
  const depth = (Math.min(w, h) / 2) * (b.depth / 100);
  // Placed as the buildings are, along the courtyard (see blockBuildings).
  const ring = courtyard(band, depth) ?? band.inner(0);
  const { k, x } = band.at(band.outerOf(ring, ring.spans[0].len / 2 + b.shift[0] * ring.innerTotal, 0));
  const { a, e, n } = band.edges[k];
  return toMap([a[0] + x * e[0] + (n[0] * depth) / 2, a[1] + x * e[1] + (n[1] * depth) / 2]);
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
    return "corners" in r ? seaOutline(r) : shapeOutline(r.shape, r.points);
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

/**
 * Pairs of ways (by pairKey) other than water that meet at a junction with
 * water: they cannot cross there (see upperStreet).
 */
export function wetPairs(junctions: Junction[]): Set<string> {
  return new Set(junctions
    .filter((j) => j.ways.some(isWater))
    .flatMap((j) => j.pairs.filter(([a, b]) => !isWater(a) && !isWater(b)))
    .map(([a, b]) => pairKey(a, b)));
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
function nearestOnPath(path: Point[], [x, y]: Point): { dist: number; at: number; length: number } {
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
function pathDistances(path: Point[]): number[] {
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
function densify(path: Point[], step: number): Point[] {
  return path.flatMap((q, i): Point[] => {
    if (i === 0) return [q];
    const p = path[i - 1];
    const n = Math.ceil(dist(p, q) / step);
    return Array.from({ length: n }, (_, k): Point => lerp(p, q, (k + 1) / n));
  });
}

// ---------- shorelines and their fringes ----------

/** A beach or thicket narrows to nothing over this many of its widths at each end. */
const BEACH_TAPER = 2;

/** Which way a fringe's band lies from its shoreline: 1 toward land, -1 toward the water (a beach). */
function fringeSide(f: Fringe): number {
  return f.type === "beach" ? -1 : 1;
}
/** Ends of shoreline runs this close (map px) join: where shorelines of two waters merge. */
const JOIN_DISTANCE = 1e-3;

/**
 * Which way land lies from shoreline `side` of the water: 1 along the normal
 * (-dy, dx) of offsetPolyline, -1 against it.
 */
function landSide(w: Shore, side: number): number {
  if ("controls" in w) return side === 0 ? 1 : -1;
  // A positive area runs clockwise on screen, with its inside on the normal's side: water,
  // or an island's land.
  const inside = signedArea(roadOutline(w)) > 0 ? 1 : -1;
  return isIsland(w) ? inside : -inside;
}

/**
 * Water and islands lie in layers by id: one drawn later lies over those
 * drawn before. An island covers the water under it; water drawn on an
 * island lies on it as on the mainland. The shores under the shore given,
 * as layers of what lies topmost along its outline (see partsByLayer): its
 * outline shows where no later shore covers it and, outside it, the topmost
 * earlier shore is of the other surface (water against land), or none, for
 * water, the mainland being land.
 */
export function shoreLayers(s: Shore, shores: Shore[]): { layers: LineLayer[]; rest: boolean } {
  const box = roadBox(s);
  const near = shores.filter((o) => o !== s && boxesOverlap(box, roadBox(o)))
    .sort((a, b) => b.id - a.id);
  return {
    layers: near.map((o) => ({ pieces: roadPieces(o), keep: o.id < s.id && isIsland(o) !== isIsland(s) })),
    rest: !isIsland(s),
  };
}

/**
 * A basin of this outline, lying over these shores (layered by id, see
 * shoreLayers), is a bay: somewhere along its outline the topmost of them
 * is a waterway or a sea (the open sea included), not a basin, an island
 * or land.
 */
export function isBay(outline: Point[], shores: Shore[]): boolean {
  const box = boundingBox(outline);
  const under = shores.filter((o) => boxesOverlap(box, roadBox(o)))
    .sort((a, b) => b.id - a.id);
  const layers = under.map((o) => ({ pieces: roadPieces(o), keep: o.type === "water" || o.type === "sea" }));
  return partsByLayer([...outline, outline[0]], layers, false).length > 0;
}

/**
 * A run of shoreline: a part of shoreline `side` of water or an island
 * `water` that shows (see shoreLayers), running with land on its right on
 * screen (along the normal (-dy, dx)). Runs join end to start into the
 * merged shorelines of the map: `next` and `prev` are the indexes of the
 * runs joining it, if any.
 */
export interface ShoreRun {
  water: number;
  side: number;
  line: Point[];
  length: number;
  next: number | null;
  prev: number | null;
}

/** The runs of shoreline of the waters and islands given (see ShoreRun). */
export function shoreRuns(waters: Shore[]): ShoreRun[] {
  const runs: ShoreRun[] = [];
  waters.forEach((w) => {
    const { layers, rest } = shoreLayers(w, waters);
    roadSides(w).forEach((side, s) => {
      const reverse = landSide(w, s) < 0;
      for (const run of partsByLayer(side, layers, rest)) {
        const length = pathLength(run);
        if (length < 1e-6) continue;
        runs.push({
          water: w.id, side: s, line: reverse ? run.reverse() : run, length, next: null, prev: null,
        });
      }
    });
  });
  runs.forEach((r, i) => {
    const end = r.line[r.line.length - 1];
    let best = JOIN_DISTANCE;
    runs.forEach((o, j) => {
      const d = dist(end, o.line[0]);
      if (o.prev === null && d < best) {
        best = d;
        r.next = j;
      }
    });
    if (r.next !== null) runs[r.next].prev = i;
  });
  return runs;
}

/** The point of a shoreline end (see ShoreEnd) on the map. */
export function shorePoint(end: ShoreEnd, waters: Shore[]): Point {
  const w = waters.find((o) => o.id === end.water)!;
  return pointOnPath(roadSides(w)[end.side], end.pos);
}

/** The point of the water's own shorelines nearest to p, as a shoreline end of it. */
export function nearestShoreEnd(w: Shore, p: Point): ShoreEnd {
  let best = { end: { water: w.id, side: 0, pos: 0 }, d: Infinity };
  roadSides(w).forEach((line, side) => {
    const pos = projectOnPath(line, ...p);
    const d = dist(pointOnPath(line, pos), p);
    if (d < best.d) best = { end: { water: w.id, side, pos }, d };
  });
  return best.end;
}

/** Where a shoreline end lies on the runs: run index and distance along it; null if covered. */
interface RunPlace {
  run: number;
  at: number;
}

function placeOnRuns(end: ShoreEnd, runs: ShoreRun[], waters: Shore[]): RunPlace | null {
  const [x, y] = shorePoint(end, waters);
  let best: RunPlace | null = null;
  let bestDist = JOIN_DISTANCE;
  runs.forEach((r, run) => {
    if (r.water !== end.water || r.side !== end.side) return;
    const t = projectOnPath(r.line, x, y);
    const d = dist(pointOnPath(r.line, t), [x, y]);
    if (d < bestDist) {
      best = { run, at: t * r.length };
      bestDist = d;
    }
  });
  return best;
}

/** Stretches of runs walked: [run, from, to], distances along the run. */
type Walk = { steps: [number, number, number][]; reached: boolean; broken: boolean };

/**
 * Walk the merged shoreline from place `start`, forward (dir 1) or back
 * (-1), through runs `allowed` accepts, until reaching place `target`
 * (reached), a run it does not accept (broken) or the end of the shoreline.
 */
function walkShore(
  runs: ShoreRun[], start: RunPlace, dir: 1 | -1, target: RunPlace | null,
  allowed: (r: ShoreRun) => boolean,
): Walk {
  const steps: Walk["steps"] = [];
  let i = start.run;
  let from = start.at;
  for (let n = 0; n <= runs.length; n++) {
    const r = runs[i];
    const ahead = target && target.run === i && (dir > 0 ? target.at >= from : target.at <= from);
    if (ahead) {
      steps.push([i, from, target.at]);
      return { steps, reached: true, broken: false };
    }
    steps.push([i, from, dir > 0 ? r.length : 0]);
    const next = dir > 0 ? r.next : r.prev;
    if (next === null) break;
    if (!allowed(runs[next])) return { steps, reached: false, broken: true };
    i = next;
    from = dir > 0 ? 0 : runs[next].length;
  }
  return { steps, reached: false, broken: false };
}

/** The line of the stretches of a walk, in the direction walked. */
function walkLine(runs: ShoreRun[], walk: Walk): Point[] {
  const out: Point[] = [];
  for (const [i, a, b] of walk.steps) {
    const r = runs[i];
    const part = subPath(r.line, Math.min(a, b) / r.length, Math.max(a, b) / r.length);
    if (a > b) part.reverse();
    const last = out.at(-1);
    out.push(...(last && dist(last, part[0]) < JOIN_DISTANCE ? part.slice(1) : part));
  }
  return out;
}

/**
 * The course of a fringe between shoreline points a and b, on one merged
 * shoreline: its ends in the direction the shoreline runs, the water
 * shorelines it runs along, and its line. Around a closed shoreline it runs
 * clockwise on screen from a to b, or, if keepOrder, from a to b in the
 * shoreline's direction. On an open one it runs either way, unless keepOrder:
 * then only from a to b. If `via` is given, it runs only along those water
 * shorelines ([water id, side]). Null if a and b are not on one shoreline.
 */
export function fringeCourse(
  a: ShoreEnd, b: ShoreEnd, runs: ShoreRun[], waters: Shore[], keepOrder: boolean,
  via?: [number, number][],
): (Pick<Fringe, "from" | "to" | "via"> & { line: Point[] }) | null {
  const pa = placeOnRuns(a, runs, waters);
  const pb = placeOnRuns(b, runs, waters);
  if (!pa || !pb) return null;
  const all = (r: ShoreRun) => !via || via.some(([w, s]) => w === r.water && s === r.side);
  const forth = walkShore(runs, pa, 1, pb, all);
  const back = walkShore(runs, pb, 1, pa, all);
  let use: { walk: Walk; from: ShoreEnd; to: ShoreEnd } | null = null;
  if (forth.reached && back.reached && !keepOrder) {
    // A closed shoreline, running counterclockwise on screen if water is inside.
    const loop = [...walkLine(runs, forth), ...walkLine(runs, back)];
    use = signedArea(loop) > 0 ? { walk: forth, from: a, to: b } : { walk: back, from: b, to: a };
  } else if (forth.reached) {
    use = { walk: forth, from: a, to: b };
  } else if (back.reached && !keepOrder) {
    use = { walk: back, from: b, to: a };
  }
  if (!use) return null;
  const along: [number, number][] = [];
  for (const [i] of use.walk.steps) {
    const { water, side } = runs[i];
    if (!along.some(([w, s]) => w === water && s === side)) along.push([water, side]);
  }
  return { from: use.from, to: use.to, via: along, line: walkLine(runs, use.walk) };
}

/**
 * The stretches of merged shoreline a fringe runs along, each with land on
 * its right: one from end to end, through the shorelines of its `via`. A
 * beach shows only where its shoreline does: where water not among them
 * breaks it, it runs from either end to that water. A quay runs on along
 * its own shorelines, over such water by a bridge (`runs` are not used for
 * it); along an island's, in the water the island lies in (drawn before
 * it). None if its ends are no longer on one shoreline.
 */
export function fringeShores(f: Fringe, runs: ShoreRun[], waters: Shore[]): Point[][] {
  const along = (id: number, side?: number) => f.via.some(([w, s]) =>
    w === id && (side === undefined || s === side));
  if (f.type === "quay") {
    const own = waters.filter((w) => along(w.id));
    const islands = own.filter(isIsland);
    const around = waters.filter((w) => !isIsland(w) && !along(w.id) && islands.some((i) =>
      w.id < i.id && boxesOverlap(roadBox(i), roadBox(w))));
    runs = shoreRuns([...own, ...around]);
  }
  const allowed = (r: ShoreRun) => along(r.water, r.side);
  const pa = placeOnRuns(f.from, runs, waters);
  const pb = placeOnRuns(f.to, runs, waters);
  const lines: Point[][] = [];
  if (pa) {
    const forth = walkShore(runs, pa, 1, pb, allowed);
    if (forth.reached) return [walkLine(runs, forth)];
    if (forth.broken) lines.push(walkLine(runs, forth));
  }
  if (pb) {
    const back = walkShore(runs, pb, -1, null, allowed);
    if (back.broken) lines.push(walkLine(runs, back).reverse());
  }
  return lines.filter((line) => pathLength(line) > 1e-6);
}

/** A fringe's band along a stretch of its shoreline: the shoreline and its outer border. */
export type Band = [Point[], Point[]];

/** A fringe and the stretches of shoreline it runs along (see fringeShores). */
export interface FringeShores {
  fringe: Fringe;
  shores: Point[][];
}

/** 0 to 1 smoothly, with level ends, for t from 0 to 1. */
function smoothStep(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

/** A stretch of a fringe, densified, as blended with others (see fringeBands). */
interface Stretch {
  fringe: Fringe;
  line: Point[];
  along: number[];
  length: number;
  box: Box;
  /** Lengths it overlaps others of its type at its start and its end; 0 if not. */
  overlap: [number, number];
}

/**
 * The bands of the fringes, by id: along each stretch of shoreline, the
 * outer border lies toward land for a quay or thicket, toward the water for a
 * beach. A quay keeps its width; a beach or thicket narrows to nothing at its ends. Where
 * beaches or thickets overlap along a shoreline, they merge: across the
 * overlap the width passes smoothly from the one's to the other's, and an
 * end inside another is not narrowed. Their bands there coincide. Quays never
 * merge: overlapping, each keeps its own band, as streets do (see render.meetQuays).
 */
export function fringeBands(all: FringeShores[]): Map<number, Band[]> {
  const stretches: Stretch[] = all.flatMap(({ fringe, shores }) => shores.map((shore) => {
    const line = densify(shore, CURVE_STEP);
    const along = pathDistances(line);
    return {
      fringe, line, along, length: along[along.length - 1], box: boundingBox(line),
      overlap: [0, 0] as [number, number],
    };
  }));
  const on = (s: Stretch, p: Point) => nearestOnPath(s.line, p).dist < JOIN_DISTANCE;
  /** The others of its type it overlaps; none for a quay. */
  const others = stretches.map((s) => stretches.filter((o) => o.fringe !== s.fringe
    && o.fringe.type === s.fringe.type && s.fringe.type !== "quay" && boxesOverlap(s.box, o.box, 1)));
  stretches.forEach((s, i) => {
    const [start, end] = [s.line[0], s.line[s.line.length - 1]];
    for (const o of others[i]) {
      const [oStart, oEnd] = [o.line[0], o.line[o.line.length - 1]];
      if (on(o, start)) {
        const until = on(s, oEnd) ? nearestOnPath(s.line, oEnd).at : s.length;
        s.overlap[0] = Math.max(s.overlap[0], until);
      }
      if (on(o, end)) {
        const from = on(s, oStart) ? nearestOnPath(s.line, oStart).at : 0;
        s.overlap[1] = Math.max(s.overlap[1], s.length - from);
      }
    }
    // Inside another: the width blends in toward the middle from either end.
    const sum = s.overlap[0] + s.overlap[1];
    if (sum > s.length) s.overlap = [s.overlap[0] * s.length / sum, s.overlap[1] * s.length / sum];
  });
  /** A stretch's weight at distance `at` along it: falling to 0 at an end inside another. */
  const weight = (s: Stretch, at: number) => {
    const [a, b] = s.overlap;
    return (a > 0 ? smoothStep(at / a) : 1) * (b > 0 ? smoothStep((s.length - at) / b) : 1);
  };
  /** A stretch's own width at distance `at` along it: a beach or thicket narrows at a free end. */
  const width = (s: Stretch, at: number) => {
    const w = s.fringe.width;
    if (s.fringe.type === "quay") return w;
    const taper = Math.min(BEACH_TAPER * w, s.length / 2);
    const end = Math.min(s.overlap[0] > 0 ? Infinity : at, s.overlap[1] > 0 ? Infinity : s.length - at);
    return end < taper ? w * Math.sin((Math.PI / 2) * (end / taper)) : w;
  };
  const bands = new Map<number, Band[]>(all.map(({ fringe }) => [fringe.id, []]));
  stretches.forEach((s, i) => {
    const widths = s.line.map((p, k) => {
      let sum = weight(s, s.along[k]);
      let total = sum * width(s, s.along[k]);
      for (const o of others[i]) {
        const near = nearestOnPath(o.line, p);
        if (near.dist >= JOIN_DISTANCE) continue;
        const g = weight(o, near.at);
        sum += g;
        total += g * width(o, near.at);
      }
      return sum > 0 ? total / sum : width(s, s.along[k]);
    });
    const unit = offsetPolyline(s.line, fringeSide(s.fringe));
    const outer = s.line.map(([x, y], k): Point =>
      [x + (unit[k][0] - x) * widths[k], y + (unit[k][1] - y) * widths[k]]);
    bands.get(s.fringe.id)!.push([s.line, cutLoops(s.line, outer)]);
  });
  return bands;
}

/**
 * The fringes among the waters: the runs of the merged shorelines (see
 * shoreRuns), and per id of fringe its stretches of shoreline (see
 * fringeShores) and its bands (see fringeBands); and the quays, with the
 * pieces of their bands, to find junctions by (see findJunctions).
 */
export function fringeLayout(fringes: Fringe[], waters: Shore[]): {
  runs: ShoreRun[];
  shores: Map<number, Point[][]>;
  bands: Map<number, Band[]>;
  quays: QuayPieces[];
} {
  const runs = shoreRuns(waters);
  const shores = new Map(fringes.map((f) => [f.id, fringeShores(f, runs, waters)]));
  const bands = fringeBands(fringes.map((f) => ({ fringe: f, shores: shores.get(f.id)! })));
  const quays = fringes.filter((f) => f.type === "quay")
    .map((quay) => ({ quay, pieces: bands.get(quay.id)!.flatMap(bandPieces) }))
    .filter((q) => q.pieces.length > 0);
  return { runs, shores, bands, quays };
}

/** The fringe's band along a stretch of its shoreline, alone (see fringeBands). */
export function fringeBand(f: Fringe, shore: Point[]): Band {
  return fringeBands([{ fringe: f, shores: [shore] }]).get(f.id)![0];
}

/** Outline of a band: the shoreline forth, the outer border back. */
export function bandOutline([shore, outer]: Band): Point[] {
  return [...shore, ...outer.slice().reverse()];
}

/**
 * The line a fringe's label runs along: the middle of its longest band, or,
 * if none shows, the straight line between its ends.
 */
export function fringeLabelLine(f: Fringe, shores: Point[][], waters: Shore[]): Point[] {
  if (shores.length === 0) return [shorePoint(f.from, waters), shorePoint(f.to, waters)];
  const longest = shores.reduce((p, q) => (pathLength(q) > pathLength(p) ? q : p));
  return offsetPolyline(longest, (fringeSide(f) * f.width) / 2);
}

// ---------- street grids ----------

/** Segments of a grid's ring, cropped by its polygon. */
const GRID_RING_SEGMENTS = 96;
/** Distance from a grid's origin to its anchor if its centre has no edge above it. */
const GRID_ANCHOR_REACH = 20;
/** Most times an irregular grid's parts are split in turn: at most 2^depth - 1 cuts. */
const GRID_SPLIT_DEPTH = 10;
/** Most an irregular grid's cut turns at random, at randomness 100: degrees. */
const GRID_CUT_TURN = 30;
/** How much narrower an irregular grid's street is than those of the rank above it. */
const GRID_RANK_NARROWING = 0.8;
/** Narrowest a braided grid's street is: this share of the grid's width. */
const BRAID_MIN_WIDTH = 0.5;
/** How far a braided grid's street drifts sideways at a turn, at most: this share of its bends' depth. */
const BRAID_DRIFT = 0.5;
/** Shallowest a braided grid's bend control is: this share of the bends' depth. */
const BRAID_SHALLOWEST = 0.3;
/** How far a braided grid's bend is shifted forward or back, at most, at winding 100: a share of a bend's length. */
const BRAID_LEAN = 0.8;
/** A braided grid's branch is this share of its street's width, give or take a third. */
const BRAID_BRANCH_WIDTH = 0.5;
/** Least a braided grid's branch strays from its street round an island: its street's widths; at most twice. */
const BRAID_ISLAND = 1.5;

/** A street of a grid, or a piece of one cropped by the grid's polygon (see Street). */
export interface GridStreet {
  points: Point[];
  controls: number[];
  ring: boolean;
  width: number;
}

/**
 * A grid's frame: the origin its streets are laid out from, the direction u
 * of its horizontal streets and its "up", u turned 90 degrees counter-
 * clockwise on screen.
 */
export function gridFrame(g: Grid): { origin: Point; u: Point; up: Point } {
  const [cx, cy] = polygonCenter(g.points);
  const a = (g.angle * Math.PI) / 180;
  return {
    origin: [cx + g.dx, cy + g.dy], u: [Math.cos(a), Math.sin(a)], up: [Math.sin(a), -Math.cos(a)],
  };
}

/** Distance from p along unit direction d to the nearest polygon edge ahead; null if none. */
function rayToEdge(p: Point, d: Point, poly: Point[]): number | null {
  const ts = edgeCrossings(p, d, poly).filter((t) => t > 1e-9);
  return ts.length > 0 ? Math.min(...ts) : null;
}

/**
 * Where the line p + t·d crosses the polygon's edges: the values of t, in
 * the order of the edges. Edges parallel to it are skipped.
 */
function edgeCrossings([px, py]: Point, [dx, dy]: Point, poly: Point[]): number[] {
  const ts: number[] = [];
  poly.forEach(([ax, ay], i) => {
    const [bx, by] = poly[(i + 1) % poly.length];
    const den = cross(dx, dy, bx - ax, by - ay);
    if (Math.abs(den) < 1e-12) return;
    const s = cross(ax - px, ay - py, dx, dy) / den;
    if (s >= 0 && s <= 1) ts.push(cross(ax - px, ay - py, bx - ax, by - ay) / den);
  });
  return ts;
}

/** Distance from p to the segment a-b. */
function segmentDistance(p: Point, a: Point, b: Point): number {
  return nearestOnPath([a, b], p).dist;
}

/**
 * A grid's anchor: above its origin, as far as midway from the polygon's
 * centre to the edge above it.
 */
export function gridAnchor(g: Grid): Point {
  const { origin, up } = gridFrame(g);
  const reach = rayToEdge(polygonCenter(g.points), up, g.points);
  const h = reach === null ? GRID_ANCHOR_REACH : reach / 2;
  return [origin[0] + up[0] * h, origin[1] + up[1] * h];
}

/** Parts of segment p-q inside the polygon (even-odd rule), as parameter ranges. */
function segmentInPolygon(p: Point, q: Point, poly: Point[]): [number, number][] {
  const ts = [0, 1, ...edgeCrossings(p, [q[0] - p[0], q[1] - p[1]], poly).filter((t) => t > 0 && t < 1)];
  ts.sort((a, b) => a - b);
  const out: [number, number][] = [];
  ts.slice(1).forEach((t, i) => {
    if (t - ts[i] < 1e-12 || !pointInPolygon(lerp(p, q, (ts[i] + t) / 2), poly)) return;
    const last = out.at(-1);
    if (last && last[1] === ts[i]) last[1] = t;
    else out.push([ts[i], t]);
  });
  return out;
}

/** Unbroken runs of the polyline inside the polygon. */
function polylineInPolygon(line: Point[], poly: Point[]): Point[][] {
  const runs: Point[][] = [];
  line.slice(1).forEach((q, i) => {
    const p = line[i];
    for (const [a, b] of segmentInPolygon(p, q, poly)) {
      const run = runs.at(-1);
      if (run && a === 0 && dist(run[run.length - 1], p) < 1e-9) run.push(lerp(p, q, b));
      else runs.push([lerp(p, q, a), lerp(p, q, b)]);
    }
  });
  return runs;
}

/** Random numbers in [-1, 1), the same for the same seed (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/**
 * The control points of a curved street along the arc of the circle of
 * centre c and radius r, from angle a by span (radians, clockwise on screen):
 * the ends, and between them the corners of tangents to arcs of at most 45
 * degrees, so that the street's quadratic Beziers (see curvePoints) follow it.
 */
function arcPoints([cx, cy]: Point, r: number, a: number, span: number): Point[] {
  const n = Math.max(1, Math.ceil(span / (Math.PI / 4)));
  const step = span / n;
  const at = (angle: number, radius: number): Point =>
    [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  const corners = Array.from({ length: n },
    (_, k) => at(a + (k + 0.5) * step, r / Math.cos(step / 2)));
  return [at(a, r), ...corners, at(a + span, r)];
}

/**
 * The streets of a grid (see Grid), cropped by its polygon; pieces shorter
 * than minLength are left out. A rectangular grid's streets of each
 * direction are spaced evenly across the polygon's extent, the middle one
 * (or pair) around the origin; a radial grid's radii run from the origin at
 * even angles, the first up, and its rings around the origin are spaced
 * evenly from it to the polygon's farthest vertex, with a gap of one spacing
 * left beyond the last, as a rectangular grid's. Randomness shifts each
 * from its even place by up to that share of the spacing. A ring the polygon
 * crops is cut into curved streets. An irregular grid's streets split the
 * polygon in turn (see splitStreets); a braided grid's wind across it (see
 * braidedStreets).
 */
export function gridStreets(g: Grid, minLength: number): GridStreet[] {
  if (g.type === "irregular") return splitStreets(g, minLength);
  if (g.type === "braided") return braidedStreets(g, minLength);
  const poly = g.points;
  const { origin: o, u, up } = gridFrame(g);
  const random = seededRandom(g.seed);
  const shift = (step: number) => (random() * g.randomness * step) / 100;
  const [x1, y1, x2, y2] = boundingBox([...poly, o]);
  const reach = 2 * Math.hypot(x2 - x1, y2 - y1);
  const out: GridStreet[] = [];
  const straight = (from: Point, dir: Point) => {
    const to: Point = [from[0] + dir[0] * reach, from[1] + dir[1] * reach];
    for (const run of polylineInPolygon([from, to], poly)) {
      const ends = [run[0], run[run.length - 1]];
      if (dist(ends[0], ends[1]) < minLength) continue;
      out.push({ points: ends, controls: [], ring: false, width: g.width });
    }
  };
  const [n1, n2] = g.counts;
  if (g.type === "rectangular") {
    // Horizontal streets run along u, spaced along up; vertical ones the other way round.
    for (const [n, along, across] of [[n1, u, up], [n2, up, u]] as [number, Point, Point][]) {
      const offsets = poly.map(([x, y]) => (x - o[0]) * across[0] + (y - o[1]) * across[1]);
      const step = (Math.max(...offsets) - Math.min(...offsets)) / (n + 1);
      for (let k = 0; k < n; k++) {
        const off = (k - (n - 1) / 2) * step + shift(step);
        const c: Point = [o[0] + across[0] * off, o[1] + across[1] * off];
        straight([c[0] - along[0] * reach / 2, c[1] - along[1] * reach / 2], along);
      }
    }
    return out;
  }
  // Radii start half a street width behind the origin, so that together they cover it.
  for (let k = 0; k < n1; k++) {
    const step = (2 * Math.PI) / n1;
    const dir = rotatePoint(up, [0, 0], k * step + shift(step));
    straight([o[0] - (dir[0] * g.width) / 2, o[1] - (dir[1] * g.width) / 2], dir);
  }
  // Rings are spaced evenly from the origin out to the polygon's farthest point, wherever the origin is.
  const ringStep = Math.max(...poly.map((p) => dist(p, o))) / (n2 + 1);
  for (let k = 1; k <= n2; k++) {
    const r = ringStep * k + shift(ringStep);
    if (r * Math.PI < minLength) continue;
    const circle = Array.from({ length: GRID_RING_SEGMENTS + 1 }, (_, i): Point => {
      const a = (2 * Math.PI * i) / GRID_RING_SEGMENTS;
      return [o[0] + r * Math.cos(a), o[1] + r * Math.sin(a)];
    });
    const runs = polylineInPolygon(circle, poly);
    const whole = runs.length === 1 && pathLength(runs[0]) > pathLength(circle) - 1e-6;
    if (whole) {
      out.push({ points: boxCorners(o, u, r, r), controls: [], ring: true, width: g.width });
      continue;
    }
    // A run through the circle's start is cut there: join its two parts.
    const [first, last] = [runs[0], runs[runs.length - 1]];
    if (runs.length > 1 && dist(first[0], circle[0]) < 1e-9
      && dist(last[last.length - 1], circle[0]) < 1e-9) {
      runs[0] = [...last, ...first.slice(1)];
      runs.pop();
    }
    for (const run of runs.filter((w) => pathLength(w) >= minLength)) {
      const angle = ([x, y]: Point) => Math.atan2(y - o[1], x - o[0]);
      const a = angle(run[0]);
      const turn = 2 * Math.PI;
      const span = (((angle(run[run.length - 1]) - a) % turn) + turn) % turn;
      const points = arcPoints(o, r, a, span);
      out.push({ points, controls: innerIndexes(points), ring: false, width: g.width });
    }
  }
  return out;
}

/**
 * The streets of an irregular grid, as in a medieval town. They are laid out
 * in the grid's frame (x along u, y along up), in a square around the origin
 * that covers the polygon whatever the angle, so that the anchor moves and
 * turns them as a whole: a straight cut splits the square in two through the
 * origin; each part is split in turn across its longer side, near its middle,
 * until it is smaller than the block size (counts[0]). Randomness shifts a cut
 * by up to that share of a quarter of the part's size, and turns it by up to
 * that share of GRID_CUT_TURN. Each cut is cropped by the part it splits, so
 * it ends on earlier cuts. A share of the cuts (counts[1], in %) are dead
 * ends: cropped at one end, midway between that end and the nearest cut
 * ending on it. The cuts are then cropped by the polygon. The first cut is as
 * wide as the grid's streets; each rank of cuts after it, splitting the parts
 * of the rank above, is GRID_RANK_NARROWING times as wide as that rank.
 */
function splitStreets(g: Grid, minLength: number): GridStreet[] {
  const { origin, u, up } = gridFrame(g);
  const random = seededRandom(g.seed);
  const [block, deadEnds] = g.counts;
  // The square's half side: twice the polygon's reach from its centre, more if the origin is
  // farther off than that, so that moving the anchor within the polygon only shifts the streets.
  const centre = polygonCenter(g.points);
  const r = Math.max(...g.points.map((p) => dist(p, centre)));
  const h = Math.max(2 * r, r + Math.hypot(g.dx, g.dy));
  const reach = 4 * h;
  const cuts: { ends: Point[]; deadEnd: 0 | 1 | null; width: number }[] = [];
  // The side of the line through c along d to the left of it, as a polygon.
  const halfPlane = (c: Point, [dx, dy]: Point): Point[] => {
    const at = (s: number, t: number): Point =>
      [c[0] + dx * s + dy * t, c[1] + dy * s - dx * t];
    return [at(-reach, 0), at(reach, 0), at(reach, reach), at(-reach, reach)];
  };
  // Parts are convex: a square split by straight lines.
  const split = (part: Point[], depth: number) => {
    const [x1, y1, x2, y2] = boundingBox(part);
    const size = Math.max(x2 - x1, y2 - y1);
    if (depth >= GRID_SPLIT_DEPTH || size < block) return;
    const across: Point = x2 - x1 >= y2 - y1 ? [1, 0] : [0, 1];
    const off = (random() * g.randomness * size) / 400;
    const base: Point = depth === 0 ? [0, 0] : polygonCenter(part);
    const c: Point = [base[0] + across[0] * off, base[1] + across[1] * off];
    const turn = (random() * g.randomness * GRID_CUT_TURN * Math.PI) / (100 * 180);
    const along = rotatePoint([-across[1], across[0]], [0, 0], turn);
    const deadEnd = (random() + 1) / 2 < deadEnds / 100 ? (random() < 0 ? 0 : 1) : null;
    const from: Point = [c[0] - along[0] * reach, c[1] - along[1] * reach];
    const [run] = polylineInPolygon([from, [c[0] + along[0] * reach, c[1] + along[1] * reach]], part);
    if (!run) return;
    const width = g.width * GRID_RANK_NARROWING ** depth;
    cuts.push({ ends: [run[0], run[run.length - 1]], deadEnd, width });
    for (const side of [halfPlane(c, along), halfPlane(c, [-along[0], -along[1]])]) {
      const half = convexIntersection(part, side);
      if (half.length >= 3 && Math.abs(signedArea(half)) > 1e-6) split(half, depth + 1);
    }
  };
  split([[-h, -h], [h, -h], [h, h], [-h, h]], 0);
  const place = ([x, y]: Point): Point =>
    [origin[0] + u[0] * x + up[0] * y, origin[1] + u[1] * x + up[1] * y];
  const out: GridStreet[] = [];
  for (const { ends, deadEnd, width } of cuts) {
    let [a, b] = ends;
    if (deadEnd !== null) {
      if (deadEnd === 0) [a, b] = [b, a];
      // Where other cuts end on this one, as shares of the way from a to b.
      const len = dist(a, b);
      const hits = cuts.flatMap((other) => other.ends)
        .filter((p) => segmentDistance(p, a, b) < 1e-6)
        .map((p) => dist(a, p) / len)
        .filter((t) => t < 1 - 1e-6);
      const t = (Math.max(0, ...hits) + 1) / 2;
      // Cropped only if the gap left is at least as wide as the street.
      if ((1 - t) * len >= width) b = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    for (const run of polylineInPolygon([place(a), place(b)], g.points)) {
      const points = [run[0], run[run.length - 1]];
      if (dist(points[0], points[1]) >= minLength) out.push({ points, controls: [], ring: false, width });
    }
  }
  return out;
}

/**
 * The streets of a braided grid, as channels of a river delta or a maze of
 * trails. They are laid out in the grid's frame (x along u, y along up):
 * counts[0] curved streets along u, spaced as a rectangular grid's
 * horizontal streets. Each runs between where the straight line at its place
 * enters the polygon and where it last leaves it, and is not cropped by it,
 * so it may wind out of it. It makes counts[1] turns: bends about evenly
 * apart, each to the other side than the one before, of two curve controls
 * each, at random depths up to `winding`% of a bend's length, and leaning
 * forward or back at random, the more the higher the winding, so that bends
 * are lopsided and may overhang; at each it drifts sideways at random too,
 * so streets may cross. Its width is
 * random, from BRAID_MIN_WIDTH to 1 times the grid's width. Every second
 * turn, a branch splits off it at random and rejoins it a turn or two on,
 * round an island, or joins the next street.
 */
function braidedStreets(g: Grid, minLength: number): GridStreet[] {
  const { origin: o, u, up } = gridFrame(g);
  const random = seededRandom(g.seed);
  const between = (a: number, b: number) => a + ((random() + 1) / 2) * (b - a);
  const side = () => (random() < 0 ? -1 : 1);
  const frame = ([x, y]: Point): Point =>
    [(x - o[0]) * u[0] + (y - o[1]) * u[1], (x - o[0]) * up[0] + (y - o[1]) * up[1]];
  const place = ([x, y]: Point): Point => [o[0] + u[0] * x + up[0] * y, o[1] + u[1] * x + up[1] * y];
  const poly = g.points.map(frame);
  const [x1, y1, x2, y2] = boundingBox(poly);
  const [n, turns] = g.counts;
  const step = (y2 - y1) / (n + 1);
  const lines: { path: Point[]; ctrl: Point[]; width: number }[] = [];
  for (let k = 0; k < n; k++) {
    const y = (k - (n - 1) / 2) * step;
    const runs = polylineInPolygon([[x1 - 1, y], [x2 + 1, y]], poly);
    if (runs.length === 0) continue;
    const [a, b] = [runs[0][0][0], runs[runs.length - 1].at(-1)![0]];
    if (b - a < minLength) continue;
    const bend = (b - a) / (turns + 1);
    const depth = (bend * g.winding) / 100;
    const ctrl: Point[] = [[a, y]];
    let drift = 0;
    let towards = side();
    for (let i = 1; i <= turns; i++) {
      drift += random() * depth * BRAID_DRIFT;
      // A bend of two controls on its side, well apart so that it stays round, at unequal
      // depths: lopsided or flat topped. It is shifted forward or back as far as the winding
      // allows: where the next leans the other way, the stretch between them runs back,
      // overhanging.
      const x = a + (i + (random() * g.winding * BRAID_LEAN) / 100) * bend;
      const half = bend * between(0.2, 0.35);
      for (const dx of [-half, half]) {
        ctrl.push([x + dx, y + drift + towards * depth * between(BRAID_SHALLOWEST, 1)]);
      }
      towards = -towards;
    }
    ctrl.push([b, y + drift]);
    lines.push({ path: curvePoints(ctrl), ctrl, width: g.width * between(BRAID_MIN_WIDTH, 1) });
  }
  const branches = lines.flatMap((line, k) => Array.from({ length: Math.floor(turns / 2) }, () => {
    const t1 = between(0.05, 0.75);
    const t2 = Math.min(0.98, t1 + between(1, 2) / (turns + 1));
    const next = lines[k + 1];
    const join = next !== undefined && random() < 0;
    const away = side() * line.width * between(BRAID_ISLAND, 2 * BRAID_ISLAND);
    // Its controls, one per half bend, follow its street: off to one side and back round an
    // island, or over to the next street.
    const m = Math.max(2, Math.round((t2 - t1) * (turns + 1) * 2));
    const ctrl = Array.from({ length: m + 1 }, (_, i): Point => {
      const [s, t] = [i / m, t1 + ((t2 - t1) * i) / m];
      const [x, y] = pointOnPath(line.path, t);
      if (!join) return [x, y + away * Math.sin(Math.PI * s)];
      const [nx, ny] = pointOnPath(next.path, t);
      const w = smoothStep(s);
      return [x + (nx - x) * w, y + (ny - y) * w];
    });
    return { ctrl, width: line.width * BRAID_BRANCH_WIDTH * between(2 / 3, 4 / 3) };
  }));
  return [...lines, ...branches]
    .filter(({ ctrl }) => dist(ctrl[0], ctrl[ctrl.length - 1]) >= minLength)
    .map(({ ctrl, width }) => ({
      points: ctrl.map(place), controls: innerIndexes(ctrl), ring: false, width,
    }));
}

/**
 * Direction of a straight street normalised to [-90, 90) so text is never
 * upside down. Vertical streets get -90: text reads bottom-to-top.
 */
export function labelAngle(s: Street): number {
  const [[x1, y1], [x2, y2]] = s.points;
  let angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  if (angle >= 90) angle -= 180;
  else if (angle < -90) angle += 180;
  return angle;
}

/**
 * Font size of a label inside a street, waterway or fringe of the width: the
 * map's, or smaller, to fit with LABEL_PADDING above and below.
 */
export function labelFontSize(width: number, fontSize: number): number {
  return Math.min(fontSize, width / (1 + 2 * LABEL_PADDING));
}

export interface LabelPlacement {
  /** Centre of the text. */
  x: number;
  y: number;
  angle: number;
  fontSize: number;
}

/**
 * Label at `pos` (one of s.labels) along a straight street, inside it, in
 * the font size that fits (labelFontSize).
 */
export function labelPlacement(s: Street, fontSize: number, pos: number): LabelPlacement {
  const [[x1, y1], [x2, y2]] = s.points;
  return {
    x: x1 + pos * (x2 - x1),
    y: y1 + pos * (y2 - y1),
    angle: labelAngle(s),
    fontSize: labelFontSize(s.width, fontSize),
  };
}

export interface CurvedLabelPlacement {
  /** Line the text runs along, left to right. */
  path: Point[];
  /** Position of the text centre along the path: 0 = start, 1 = end. */
  pos: number;
  fontSize: number;
}

/**
 * Label at `pos` (one of s.labels) along a curved street, bent along it,
 * inside it, in the font size that fits.
 */
export function curvedLabelPlacement(s: Street, fontSize: number, pos: number): CurvedLabelPlacement {
  if (!s.ring) return pathLabelPlacement(streetPath(s), { width: s.width, labelPos: pos }, fontSize);
  // A ring's label runs along the half of it centred on the label, so as not to be upside down.
  const path = streetPath(s);
  const [a, b] = [pos - 0.25, pos + 0.25];
  const half = a < 0 ? [...subPath(path, a + 1, 1), ...subPath(path, 0, b).slice(1)]
    : b > 1 ? [...subPath(path, a, 1), ...subPath(path, 0, b - 1).slice(1)]
      : subPath(path, a, b);
  return pathLabelPlacement(half, { width: s.width, labelPos: 0.5 }, fontSize);
}

/**
 * Label at b.labelPos along a band of b.width around the centre line `path`,
 * bent along it, inside the band, in the font size that fits. The text runs
 * the way the line goes at the label's centre that is not upside down:
 * rightwards, or up if the line is vertical there.
 */
export function pathLabelPlacement(
  path: Point[], b: { width: number; labelPos: number }, fontSize: number,
): CurvedLabelPlacement {
  let pos = b.labelPos;
  if (leftwardsAt(path, pos)) {
    path = path.slice().reverse();
    pos = 1 - pos;
  }
  return { path, pos, fontSize: labelFontSize(b.width, fontSize) };
}

/** The polyline goes leftwards at position t (0 = start, 1 = end, by length), or down if vertical. */
function leftwardsAt(path: Point[], t: number): boolean {
  const along = pathDistances(path);
  const s = t * along[along.length - 1];
  // The segment at t (of the two meeting there, the one after it; at the end, the last),
  // but none of no length.
  let i = -1;
  for (let k = 1; k < path.length; k++) {
    if (along[k] <= along[k - 1]) continue;
    i = k;
    if (along[k] > s) break;
  }
  if (i < 0) return false;
  const [dx, dy] = [path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]];
  return Math.abs(dx) > 1e-9 * Math.abs(dy) ? dx < 0 : dy > 0;
}
