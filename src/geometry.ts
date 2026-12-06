/**
 * Geometry of map primitives, independent of rendering.
 *
 * Coordinates are screen-like: x grows to the right, y grows downwards.
 * Angles are in degrees, clockwise on screen (as in SVG rotate()).
 */

import { type Street, streetLength } from "./model";

export type Point = [number, number];

/** Min free space between label and street side, per side. */
export const LABEL_PADDING = 2;
/** Gap between street side and a label placed outside the street. */
export const LABEL_GAP = 3;

/**
 * Corners of the street rectangle: start-left, end-left, end-right, start-right.
 * Edges 0-1 and 3-2 are the long sides; edges 1-2 and 3-0 are the caps.
 */
export function streetPolygon(s: Street): Point[] {
  const length = streetLength(s);
  if (length === 0) throw new Error("Zero-length street");
  const half = s.width / 2;
  const nx = (-(s.y2 - s.y1) / length) * half;
  const ny = ((s.x2 - s.x1) / length) * half;
  return [
    [s.x1 + nx, s.y1 + ny],
    [s.x2 + nx, s.y2 + ny],
    [s.x2 - nx, s.y2 - ny],
    [s.x1 - nx, s.y1 - ny],
  ];
}

export function streetLongSides(s: Street): [Point, Point][] {
  const p = streetPolygon(s);
  return [[p[0], p[1]], [p[3], p[2]]];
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

/**
 * Area shared by two streets, or null if they do not meet.
 * Two straight streets meet at most once, so this is their junction.
 */
export function junctionArea(a: Street, b: Street): Point[] | null {
  const area = convexIntersection(streetPolygon(a), streetPolygon(b));
  return area.length >= 3 && Math.abs(signedArea(area)) > 1e-6 ? area : null;
}

export interface Junction {
  a: Street;
  b: Street;
  area: Point[];
}

/** All junctions between the given streets. */
export function findJunctions(streets: Street[]): Junction[] {
  const result: Junction[] = [];
  streets.forEach((a, i) => {
    for (const b of streets.slice(i + 1)) {
      const area = junctionArea(a, b);
      if (area) result.push({ a, b, area });
    }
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

/** Position (0 = start, 1 = end) of the point of the street nearest to (x, y). */
export function projectOnStreet(s: Street, x: number, y: number): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const t = ((x - s.x1) * dx + (y - s.y1) * dy) / (dx * dx + dy * dy);
  return Math.min(1, Math.max(0, t));
}

/**
 * Street direction normalised to [-90, 90) so text is never upside down.
 * Vertical streets get -90: text reads bottom-to-top.
 */
export function labelAngle(s: Street): number {
  let angle = (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI;
  if (angle >= 90) angle -= 180;
  else if (angle < -90) angle += 180;
  return angle;
}

export interface LabelPlacement {
  /** Centre of the text. */
  x: number;
  y: number;
  angle: number;
  inside: boolean;
}

/**
 * Label at s.labelPos along the street: inside the street if wide enough, otherwise beside it: on the side
 * above the text baseline, i.e. above a non-vertical street, left of a vertical one.
 */
export function labelPlacement(s: Street, fontSize: number): LabelPlacement {
  const angle = labelAngle(s);
  const cx = s.x1 + s.labelPos * (s.x2 - s.x1);
  const cy = s.y1 + s.labelPos * (s.y2 - s.y1);
  if (s.width >= fontSize + 2 * LABEL_PADDING) {
    return { x: cx, y: cy, angle, inside: true };
  }
  const rad = (angle * Math.PI) / 180;
  const nx = Math.sin(rad); // text "up" direction
  const ny = -Math.cos(rad);
  const offset = s.width / 2 + LABEL_GAP + fontSize / 2;
  return { x: cx + nx * offset, y: cy + ny * offset, angle, inside: false };
}
