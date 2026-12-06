/**
 * Geometry of map primitives, independent of rendering.
 *
 * Coordinates are screen-like: x grows to the right, y grows downwards.
 * Angles are in degrees, clockwise on screen (as in SVG rotate()).
 *
 * A street is a band around its centre line: the line of a straight street,
 * a fine polyline along a curved one. The band is cut into convex pieces, one
 * per segment of the centre line, so junctions and hidden side lines are
 * found with convex polygon clipping.
 */

import type { Street } from "./model";

export type Point = [number, number];

/** Min free space between label and street side, per side. */
export const LABEL_PADDING = 2;
/** Gap between street side and a label placed outside the street. */
export const LABEL_GAP = 3;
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

/** Centre line of the street. */
export function streetPath(s: Street): Point[] {
  return s.curved ? curvePoints(s.points) : s.points;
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

/** The polyline moved sideways by d, along the normal (-dy, dx) for d > 0; mitred at bends. */
export function offsetPolyline(line: Point[], d: number): Point[] {
  const ns = normals(line);
  return line.map(([x, y], i): Point => {
    const a = ns[Math.max(0, i - 1)];
    const b = ns[Math.min(ns.length - 1, i)];
    let mx = a[0] + b[0];
    let my = a[1] + b[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-9) [mx, my] = b; // the line turns back
    else [mx, my] = [mx / ml, my / ml];
    const k = d / Math.max(mx * b[0] + my * b[1], 1 / MITER_LIMIT);
    return [x + mx * k, y + my * k];
  });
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
  const [left, right] = streetSides(s);
  return left.slice(1).map((p, i) => [left[i], p, right[i + 1], right[i]]);
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

/** Signed area: its sign tells the direction the vertices run in. */
function signedArea(poly: Point[]): number {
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
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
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

/**
 * Areas shared by two streets: one per place where they meet (a curve may
 * meet another street more than once). Empty if they do not meet.
 */
export function junctionAreas(a: Street, b: Street): Point[][] {
  const piecesB = streetPieces(b).map((p) => ({ p, box: boundingBox(p) }));
  const parts: Point[][] = [];
  for (const pa of streetPieces(a)) {
    const boxA = boundingBox(pa);
    for (const { p, box } of piecesB) {
      if (!boxesOverlap(boxA, box)) continue;
      const area = convexIntersection(pa, p);
      if (area.length >= 3 && Math.abs(signedArea(area)) > 1e-6) parts.push(area);
    }
  }
  // Parts of neighbouring pieces touch: group them into one junction each.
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
  return Array.from(groups.values(), (g) => (g.length === 1 ? g[0] : convexHull(g.flat())));
}

export interface Junction {
  a: Street;
  b: Street;
  area: Point[];
}

/** All junctions between the given streets. */
export function findJunctions(streets: Street[]): Junction[] {
  const boxes = streets.map((s) => boundingBox(streetOutline(s)));
  const result: Junction[] = [];
  streets.forEach((a, i) => {
    streets.forEach((b, j) => {
      if (j <= i || !boxesOverlap(boxes[i], boxes[j])) return;
      for (const area of junctionAreas(a, b)) result.push({ a, b, area });
    });
  });
  return result;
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

/** Parts of segment p-q lying outside all the given convex polygons. */
export function segmentOutside(seg: [Point, Point], polys: Point[][]): [Point, Point][] {
  const cuts = polys
    .map((poly) => segmentInside(seg, poly))
    .filter((c): c is [number, number] => c !== null)
    .sort((u, v) => u[0] - v[0]);
  const [p, q] = seg;
  const at = (t: number): Point => [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
  const parts: [Point, Point][] = [];
  let t = 0;
  for (const [tIn, tOut] of cuts) {
    if (tIn > t) parts.push([at(t), at(tIn)]);
    t = Math.max(t, tOut);
  }
  if (t < 1) parts.push([at(t), at(1)]);
  return parts;
}

/** Unbroken runs of a polyline lying outside all the given convex polygons. */
export function polylineOutside(line: Point[], polys: Point[][]): Point[][] {
  const runs: Point[][] = [];
  line.slice(1).forEach((q, i) => {
    for (const [a, b] of segmentOutside([line[i], q], polys)) {
      const run = runs.at(-1);
      if (run && dist(run[run.length - 1], a) < 1e-9) run.push(b);
      else runs.push([a, b]);
    }
  });
  return runs;
}

/** Position (0 = start, 1 = end, by length) of the point of the polyline nearest to (x, y). */
export function projectOnPath(path: Point[], x: number, y: number): number {
  let best = Infinity;
  let bestAt = 0;
  let travelled = 0;
  path.slice(1).forEach((q, i) => {
    const p = path[i];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const length = Math.hypot(dx, dy);
    const t = length === 0 ? 0
      : Math.min(1, Math.max(0, ((x - p[0]) * dx + (y - p[1]) * dy) / (length * length)));
    const d = Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y);
    if (d < best) {
      best = d;
      bestAt = travelled + t * length;
    }
    travelled += length;
  });
  return travelled === 0 ? 0 : bestAt / travelled;
}

/** Position (0 = start, 1 = end) of the point of the street nearest to (x, y). */
export function projectOnStreet(s: Street, x: number, y: number): number {
  return projectOnPath(streetPath(s), x, y);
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

/** A street's label goes inside the street if the street is wide enough. */
export function labelInside(s: Street, fontSize: number): boolean {
  return s.width >= fontSize + 2 * LABEL_PADDING;
}

/** How far beside the centre line a label outside the street goes. */
function labelOffset(s: Street, fontSize: number): number {
  return s.width / 2 + LABEL_GAP + fontSize / 2;
}

export interface LabelPlacement {
  /** Centre of the text. */
  x: number;
  y: number;
  angle: number;
  inside: boolean;
}

/**
 * Label at s.labelPos along a straight street: inside the street if wide enough, otherwise beside it: on the side
 * above the text baseline, i.e. above a non-vertical street, left of a vertical one.
 */
export function labelPlacement(s: Street, fontSize: number): LabelPlacement {
  const angle = labelAngle(s);
  const [[x1, y1], [x2, y2]] = s.points;
  const cx = x1 + s.labelPos * (x2 - x1);
  const cy = y1 + s.labelPos * (y2 - y1);
  if (labelInside(s, fontSize)) {
    return { x: cx, y: cy, angle, inside: true };
  }
  const rad = (angle * Math.PI) / 180;
  const nx = Math.sin(rad); // text "up" direction
  const ny = -Math.cos(rad);
  const offset = labelOffset(s, fontSize);
  return { x: cx + nx * offset, y: cy + ny * offset, angle, inside: false };
}

export interface CurvedLabelPlacement {
  /** Line the text runs along, left to right. */
  path: Point[];
  /** Position of the text centre along the path: 0 = start, 1 = end. */
  pos: number;
  inside: boolean;
}

/**
 * Label at s.labelPos along a curved street, bent along it: inside the street
 * if wide enough, otherwise beside it, above the text baseline.
 */
export function curvedLabelPlacement(s: Street, fontSize: number): CurvedLabelPlacement {
  let path = streetPath(s);
  let pos = s.labelPos;
  if (path[path.length - 1][0] < path[0][0]) { // so the text is not upside down
    path = path.slice().reverse();
    pos = 1 - pos;
  }
  const inside = labelInside(s, fontSize);
  // Text "up" is against the normal (-dy, dx) of a left-to-right line.
  if (!inside) path = offsetPolyline(path, -labelOffset(s, fontSize));
  return { path, pos, inside };
}
