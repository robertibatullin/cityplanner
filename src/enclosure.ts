/**
 * Block selection: the area round a point that a map's streets, quays,
 * railways, shorelines and park borders close in (enclosureAt), and the
 * loop of lines round a point it is found by (enclosingLoop). No DOM.
 */

import {
  type Box, boundingBox, cross, dist, lerp, offsetPolyline, type Point, pointInPolygon, roadOutline,
} from "./geometry";
import type { CityMap } from "./model";
import { mapLayout, type MapLayout } from "./render";
import { bandOutline, onWater } from "./shores";

/** Open lines' ends this close (map px) meet; an end meeting none is taken this much further (see enclosingLoop). */
const LOOP_REACH = 0.01;

/** Points of a loop this close (map px) are one. */
const LOOP_TOLERANCE = 1e-6;

/** Direction of the ray cast from the point (radians): off the axes, so that it seldom meets a vertex exactly. */
const RAY_ANGLE = 0.3871;

/** Most points a loop is followed through before it is given up (see enclosingLoop). */
const MAX_LOOP_STEPS = 5000;

/** A curved polygon taking a loop strays from it by no more than this at a vertex (map px; see curvedControls). */
const CURVE_TOLERANCE = 0.5;

/**
 * The control points of a curved polygon (see geometry.closedCurvePoints)
 * along the loop: a vertex the curve passes within CURVE_TOLERANCE, as on a
 * curved edge's fine polyline, is one control; a corner is put twice, so
 * that the curve keeps it sharp and its edges straight up to it.
 */
export function curvedControls(loop: Point[]): Point[] {
  const n = loop.length;
  return loop.flatMap((p, i) => {
    const [a, b] = [loop[(i + n - 1) % n], loop[(i + 1) % n]];
    // The curve passes the vertex at a quarter of the way from it to the midpoint of its neighbours.
    const stray = Math.hypot(a[0] + b[0] - 2 * p[0], a[1] + b[1] - 2 * p[1]) / 8;
    return stray > CURVE_TOLERANCE ? [p, p] : [p];
  });
}

/**
 * The block round point p: the outline of the area there closed in by the
 * edges of streets, railways (their tunnels' sides), squares, quays and
 * cloverleaves' ramps, by shorelines and park borders; holes in it (a park
 * inside) left out. Null if p lies on a street, railway, square, quay, ramp
 * or water, or the area is not closed all round: the canvas edge closes
 * nothing. Laid out by the map's layout (see render.mapLayout).
 */
export function enclosureAt(map: CityMap, p: Point, layout: MapLayout = mapLayout(map)): Point[] | null {
  const shores = map.shores();
  const { runs, bands } = layout.fringes;
  const ramps = layout.interchanges.flatMap(({ cloverleaf }) => cloverleaf?.ramps.map((r) => [
    ...offsetPolyline(r, cloverleaf.width / 2), ...offsetPolyline(r, -cloverleaf.width / 2).reverse(),
  ]) ?? []);
  const ways = [
    ...[...map.streets.filter((s) => s.type !== "water"), ...map.squares].map(roadOutline),
    ...map.fringes.filter((f) => f.type === "quay").flatMap((f) => bands.get(f.id) ?? []).map(bandOutline),
    ...ramps,
  ];
  if (ways.some((o) => pointInPolygon(p, o)) || onWater(p, shores)) return null;
  const closed = (o: Point[]) => [...o, o[0]];
  return enclosingLoop([...ways.map(closed), ...runs.map((r) => r.line), ...map.parks.map((k) => closed(k.points))], p);
}

/**
 * The loop of the lines given closest round point p: the outline of the
 * area around p that no line crosses, holes in it left out; its points where
 * the lines meet or bend, none on a straight run between. Null if the area
 * is not closed: it reaches out past all the lines. A line ending where it
 * starts is closed. Ends of open lines within LOOP_REACH of each other
 * meet; an end meeting none is taken LOOP_REACH further, so that a line
 * ending that close to another crosses it.
 */
export function enclosingLoop(lines: Point[][], p: Point): Point[] | null {
  const segs = loopSegments(lines);
  const boxes = segs.map(([a, b]) => boundingBox([a, b]));
  const near = (k: number, [x1, y1, x2, y2]: Box) => {
    const [a1, b1, a2, b2] = boxes[k];
    return a1 <= x2 + LOOP_TOLERANCE && a2 >= x1 - LOOP_TOLERANCE
      && b1 <= y2 + LOOP_TOLERANCE && b2 >= y1 - LOOP_TOLERANCE;
  };
  const at = (i: number, t: number) => lerp(segs[i][0], segs[i][1], t);
  const ray: Point = [Math.cos(RAY_ANGLE), Math.sin(RAY_ANGLE)];
  /** How far along the ray from p it crosses segment ab, and where along ab (0..1); null if it does not. */
  const rayCrossing = ([ax, ay]: Point, [bx, by]: Point): { s: number; u: number } | null => {
    const [ex, ey] = [bx - ax, by - ay];
    const den = cross(ray[0], ray[1], ex, ey);
    if (Math.abs(den) < 1e-12) return null;
    const [wx, wy] = [ax - p[0], ay - p[1]];
    const s = cross(wx, wy, ex, ey) / den;
    const u = cross(wx, wy, ray[0], ray[1]) / den;
    return u >= 0 && u <= 1 && s > 0 ? { s, u } : null;
  };

  /** Along segment i from place t (0..1) in direction dir (±1): the place where another segment next meets it, or its end. */
  const nextPlace = (i: number, t: number, dir: number): number => {
    const [[ax, ay], [bx, by]] = segs[i];
    const [ex, ey] = [bx - ax, by - ay];
    const length = Math.hypot(ex, ey);
    let best = dir > 0 ? 1 : 0;
    segs.forEach(([[cx, cy], [dx, dy]], j) => {
      if (j === i || !near(j, boxes[i])) return;
      const [fx, fy] = [dx - cx, dy - cy];
      const other = Math.hypot(fx, fy);
      const den = cross(ex, ey, fx, fy);
      if (Math.abs(den) <= 1e-12 * length * other) return;
      const [wx, wy] = [cx - ax, cy - ay];
      const tj = cross(wx, wy, fx, fy) / den;
      const uj = cross(wx, wy, ex, ey) / den;
      const slack = LOOP_TOLERANCE / other;
      if (uj < -slack || uj > 1 + slack) return;
      if ((tj - t) * dir * length > LOOP_TOLERANCE && (tj - best) * dir < 0) best = tj;
    });
    return best;
  };

  /** The segments through point x, each a way along it away from x: its place there, direction and unit vector. */
  const waysFrom = (x: Point): { i: number; t: number; dir: number; d: Point }[] => {
    const out: { i: number; t: number; dir: number; d: Point }[] = [];
    const box: Box = [x[0], x[1], x[0], x[1]];
    segs.forEach(([a, b], i) => {
      if (!near(i, box)) return;
      const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x[0] - a[0]) * ex + (x[1] - a[1]) * ey) / (ex * ex + ey * ey)));
      if (dist(at(i, t), x) > LOOP_TOLERANCE) return;
      for (const dir of [1, -1]) {
        const end = dir > 0 ? b : a;
        const length = dist(end, x);
        if (length > LOOP_TOLERANCE) out.push({ i, t, dir, d: [(end[0] - x[0]) / length, (end[1] - x[1]) / length] });
      }
    });
    return out;
  };

  /** How far direction o turns from d toward p's side, in radians; turning back is the least. */
  const turn = ([dx, dy]: Point, [ox, oy]: Point) => {
    const c = cross(dx, dy, ox, oy);
    const dot = dx * ox + dy * oy;
    return Math.abs(c) < 1e-12 && dot < 0 ? -Math.PI : Math.atan2(c, dot);
  };

  /**
   * The loop followed from place t0 of segment i0, p's side of it (where
   * cross products are positive) on its left, turning at every meeting as
   * far left as it can, so keeping to the area there: back to where it
   * began. Null if it does not get back.
   */
  const follow = (i0: number, t0: number): Point[] | null => {
    const [a, b] = segs[i0];
    const start = at(i0, t0);
    const dir0 = cross(b[0] - a[0], b[1] - a[1], p[0] - start[0], p[1] - start[1]) > 0 ? 1 : -1;
    const loop: Point[] = [start];
    let [i, t, dir] = [i0, t0, dir0];
    for (let step = 0; step < MAX_LOOP_STEPS; step++) {
      const next = nextPlace(i, t, dir);
      if (step > 0 && i === i0 && dir === dir0 && (t0 - t) * dir >= 0 && (next - t0) * dir >= 0) return loop;
      const x = at(i, next);
      loop.push(x);
      const [from, to] = dir > 0 ? segs[i] : [segs[i][1], segs[i][0]];
      const length = dist(from, to);
      const d: Point = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
      const ways = waysFrom(x);
      if (ways.length === 0) return null;
      ({ i, t, dir } = ways.reduce((w, o) => (turn(d, o.d) > turn(d, w.d) ? o : w)));
    }
    return null;
  };

  // The first line the ray from p meets bounds p's area: followed, it gives
  // the outline, or that of a hole in the area; then the ray goes on past
  // the hole to the next line beyond it.
  let from = 0;
  for (let tries = 0; tries < segs.length; tries++) {
    let hit: { i: number; s: number; u: number } | null = null;
    segs.forEach(([a, b], i) => {
      const c = rayCrossing(a, b);
      if (c && c.s > from && (!hit || c.s < hit.s)) hit = { i, ...c };
    });
    if (!hit) return null;
    const { i, s, u } = hit as { i: number; s: number; u: number };
    const loop = follow(i, u);
    if (!loop) return null;
    const outline = simplifiedLoop(loop);
    if (outline.length >= 3 && pointInPolygon(p, outline)) return outline;
    from = loop.reduce((far, q, k) => Math.max(far, rayCrossing(q, loop[(k + 1) % loop.length])?.s ?? 0), s)
      + LOOP_TOLERANCE;
  }
  return null;
}

/**
 * The segments of the lines (see enclosingLoop): ends of open lines within
 * LOOP_REACH of each other put together, those meeting none taken
 * LOOP_REACH further; none of no length.
 */
function loopSegments(lines: Point[][]): [Point, Point][] {
  const isClosed = (l: Point[]) => dist(l[0], l[l.length - 1]) <= LOOP_TOLERANCE;
  const closed = lines.filter((l) => l.length >= 2 && isClosed(l));
  const open = lines.filter((l) => l.length >= 2 && !isClosed(l)).map((l) => l.slice());
  const ends = open.flatMap((l) => [{ l, k: 0 }, { l, k: l.length - 1 }]);
  const met = new Set<(typeof ends)[number]>();
  ends.forEach((e, n) => {
    for (const o of ends.slice(n + 1)) {
      if (o.l === e.l || dist(e.l[e.k], o.l[o.k]) > LOOP_REACH) continue;
      o.l[o.k] = e.l[e.k];
      met.add(e).add(o);
    }
  });
  for (const e of ends) {
    if (met.has(e)) continue;
    const end = e.l[e.k];
    const before = e.l[e.k === 0 ? 1 : e.k - 1];
    const d = dist(before, end);
    if (d > 0) e.l[e.k] = lerp(before, end, 1 + LOOP_REACH / d);
  }
  return [...closed, ...open].flatMap((l) => l.slice(1).map((q, k): [Point, Point] => [l[k], q]))
    .filter(([a, b]) => dist(a, b) > LOOP_TOLERANCE);
}

/** The loop without points it does not need: those on a straight run, turning back, or at the point before. */
function simplifiedLoop(points: Point[]): Point[] {
  const pts = points.slice();
  let k = 0;
  let kept = 0; // points kept in a row
  while (pts.length >= 3 && kept < pts.length) {
    const n = pts.length;
    k %= n;
    const [prev, cur, next] = [pts[(k + n - 1) % n], pts[k], pts[(k + 1) % n]];
    const [ux, uy] = [cur[0] - prev[0], cur[1] - prev[1]];
    const [vx, vy] = [next[0] - cur[0], next[1] - cur[1]];
    const lu = Math.hypot(ux, uy);
    if (lu < LOOP_TOLERANCE || Math.abs(cross(ux, uy, vx, vy)) <= 1e-9 * lu * Math.hypot(vx, vy)) {
      pts.splice(k, 1);
      kept = 0;
      if (k > 0) k--;
    } else {
      k++;
      kept++;
    }
  }
  return pts.length >= 3 ? pts : [];
}
