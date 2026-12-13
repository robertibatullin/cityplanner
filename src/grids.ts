/** Street and waterway grids: their streets, laid out in their polygons (see Grid). No DOM. */

import {
  boundingBox, boxCorners, convexIntersection, cross, curvePoints, dist, lerp, nearestOnPath, pathLength,
  type Point, pointInPolygon, pointOnPath, polygonCenter, rotatePoint, seededRandom, signedArea, smoothStep,
} from "./geometry";
import { type Grid, innerIndexes } from "./model";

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
