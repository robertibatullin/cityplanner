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

import {
  type BasinShape, isWater, pairKey, type Park, type Road, type Sea, type Street,
} from "./model";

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

/**
 * Fine closed polyline of the curved polygon of control points (at least 3):
 * a closed chain of quadratic Beziers, each controlled by a vertex and joined
 * at the midpoints of the polygon's edges. The first point is not repeated.
 */
export function closedCurvePoints(ctrl: Point[]): Point[] {
  const join = mid(ctrl[ctrl.length - 1], ctrl[0]);
  return curvePoints([join, ...ctrl, join]).slice(0, -1);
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
 * nearest points of the edge, and find the corners it is closed by.
 */
export function fitSea(sea: Sea, width: number, height: number): void {
  const last = sea.points.length - 1;
  sea.points = sea.points.map((p, i) =>
    (i === 0 || i === last ? nearestEdgePoint(p, width, height) : p));
  sea.corners = edgeCorners(sea.points[last], sea.points[0], sea.clockwise, width, height);
}

/** Centre of a park, district, building, square, basin or sea, its label placed from. */
export function areaCenter(a: Park | Sea): Point {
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

// ---------- shapes of buildings and squares ----------

/** Segments of a quarter of a circle or ellipse in a shape's outline. */
const QUARTER_SEGMENTS = 12;

/** Centre, unit x axis and half sizes of a box given by its corners TL, TR, BR, BL. */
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

/** Corners TL, TR, BR, BL of the box with centre c, x axis u and half sizes hw, hh. */
function boxCorners(c: Point, u: Point, hw: number, hh: number): Point[] {
  const f = { c, u };
  return [boxPoint(f, -hw, -hh), boxPoint(f, hw, -hh), boxPoint(f, hw, hh), boxPoint(f, -hw, hh)];
}

/** Corners TL, TR, BR, BL of the upright box with opposite corners a and b. */
export function boxFromDiagonal([ax, ay]: Point, [bx, by]: Point): Point[] {
  const [x1, x2] = [Math.min(ax, bx), Math.max(ax, bx)];
  const [y1, y2] = [Math.min(ay, by), Math.max(ay, by)];
  return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
}

/** Least width of a shape's box per height: a capsule as wide as high, a D-shape half. */
function minWidthRatio(shape: BasinShape): number {
  return shape === "capsule" ? 1 : shape === "dshape" ? 0.5 : 0;
}

/**
 * The box a shape is drawn in from corner a toward corner b, widened toward
 * b if the shape needs it (see minWidthRatio).
 */
export function shapeBox(shape: BasinShape, a: Point, [bx, by]: Point): Point[] {
  const minWidth = minWidthRatio(shape) * Math.abs(by - a[1]);
  if (Math.abs(bx - a[0]) < minWidth) {
    bx = a[0] + (bx < a[0] ? -minWidth : minWidth);
  }
  return boxFromDiagonal(a, [bx, by]);
}

/** The box is wide enough for the shape (see minWidthRatio). */
export function shapeFits(shape: BasinShape, corners: Point[]): boolean {
  if (shape === "polygon" || shape === "curved") return true;
  const { hw, hh } = boxFrame(corners);
  return hw >= minWidthRatio(shape) * hh - 1e-9;
}

/**
 * The box with corner `index` moved by (dx, dy), and the others moved so that
 * it stays a box of the same centre and direction. Null if a side would get
 * shorter than minSize: a corner is not dragged past the centre.
 */
export function resizeBox(corners: Point[], index: number, [dx, dy]: Point, minSize: number):
  Point[] | null {
  const { c, u } = boxFrame(corners);
  const [x, y] = corners[index];
  const [qx, qy] = [x + dx - c[0], y + dy - c[1]];
  // Corner index has local signs TL (-,-), TR (+,-), BR (+,+), BL (-,+).
  const sx = index === 1 || index === 2 ? 1 : -1;
  const sy = index >= 2 ? 1 : -1;
  const hw = sx * (qx * u[0] + qy * u[1]);
  const hh = sy * (-qx * u[1] + qy * u[0]);
  if (2 * hw < minSize || 2 * hh < minSize) return null;
  return boxCorners(c, u, hw, hh);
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

/** Outline polygon of a building, square or basin: see SHAPE_KINDS and BASIN_SHAPES. */
export function shapeOutline(shape: BasinShape, points: Point[]): Point[] {
  if (shape === "polygon" || shape === "rectangle") return points;
  if (shape === "curved") return closedCurvePoints(points);
  const frame = boxFrame(points);
  const { hw, hh } = frame;
  let local: Point[];
  if (shape === "ellipse") {
    local = Array.from({ length: 4 * QUARTER_SEGMENTS }, (_, k): Point => {
      const a = (k * Math.PI) / (2 * QUARTER_SEGMENTS);
      return [hw * Math.cos(a), hh * Math.sin(a)];
    });
  } else if (shape === "capsule") { // semicircles left and right (see shapeFits)
    const r = Math.min(hw, hh);
    local = roundedBox(hw, hh, r, r);
  } else { // dshape: a semicircle on the right (see shapeFits)
    local = roundedBox(hw, hh, 0, Math.min(hh, 2 * hw));
  }
  const out = local.map(([x, y]) => boxPoint(frame, x, y));
  return out.filter((p, i) => dist(p, out[(i + 1) % out.length]) > 1e-9);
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

/** Outline of a street, square, basin or sea. */
export function roadOutline(r: Road): Point[] {
  if ("curved" in r) return streetOutline(r);
  return "corners" in r ? seaOutline(r) : shapeOutline(r.shape, r.points);
}

/** Convex pieces tiling a street, square, basin or sea. */
export function roadPieces(r: Road): Point[][] {
  return "curved" in r ? streetPieces(r) : convexPieces(roadOutline(r));
}

/**
 * Lines drawn along the sides of a street, square or water: a square's or
 * basin's whole outline; a sea's shoreline only, not the canvas edge. The
 * sides of water are its shorelines.
 */
export function roadSides(r: Road): Point[][] {
  if ("curved" in r) return streetSides(r);
  if ("corners" in r) return [curvePoints(r.points)];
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
 * water) meet. One object however many ways meet there: their layers are
 * arranged together.
 */
export interface Junction {
  /** The ways meeting here, by id. */
  ways: Road[];
  /** The pairs of them that meet here, each once. */
  pairs: [Road, Road][];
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

/**
 * All junctions between the given ways. Places shared by pairs of ways that
 * overlap make one junction: where a third way crosses the junction of two.
 * Places are compared by their exact convex parts, not by a hull around
 * them, which would reach beyond the place where a curve meets a way.
 */
export function findJunctions(roads: Road[]): Junction[] {
  const boxes = roads.map((r) => boundingBox(roadOutline(r)));
  const pieces = roads.map(roadPieces);
  const places: { a: Road; b: Road; parts: { part: Point[]; box: Box }[]; box: Box }[] = [];
  roads.forEach((a, i) => {
    roads.forEach((b, j) => {
      if (j <= i || !boxesOverlap(boxes[i], boxes[j])) return;
      for (const g of touchingGroups(sharedParts(pieces[i], pieces[j]))) {
        const parts = g.map((part) => ({ part, box: boundingBox(part) }));
        places.push({ a, b, parts, box: boundingBox(g.flat()) });
      }
    });
  });
  const group = places.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  places.forEach((p, i) => {
    for (let k = 0; k < i; k++) {
      const q = places[k];
      if (root(i) === root(k) || !boxesOverlap(p.box, q.box)) continue;
      const overlap = p.parts.some((s) => q.parts.some((t) =>
        boxesOverlap(s.box, t.box) && piecesOverlap(s.part, t.part)));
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

/**
 * Parts of segment p-q lying outside all the given convex polygons, or, if
 * inside is true, inside any of them.
 */
export function segmentOutside(
  seg: [Point, Point], polys: Point[][], inside = false,
): [Point, Point][] {
  const cuts = polys
    .map((poly) => segmentInside(seg, poly))
    .filter((c): c is [number, number] => c !== null)
    .sort((u, v) => u[0] - v[0]);
  const [p, q] = seg;
  const at = (t: number): Point => [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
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
  return (inside ? within : outside).map(([u, v]) => [at(u), at(v)]);
}

/**
 * Unbroken runs of a polyline lying outside all the given convex polygons,
 * or, if inside is true, inside any of them.
 */
export function polylineOutside(line: Point[], polys: Point[][], inside = false): Point[][] {
  const runs: Point[][] = [];
  line.slice(1).forEach((q, i) => {
    for (const [a, b] of segmentOutside([line[i], q], polys, inside)) {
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
