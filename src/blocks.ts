/** City blocks: their outlines, and the buildings laid out in them (see Block). No DOM. */

import {
  boundingBox, convexHull, cross, dist, minWidth, nearestOnPath, type Point, pointInPolygon, rotatePoint, seededRandom,
  signedArea,
} from "./geometry";
import { type Block, MAX_BLOCK_DEPTH_METERS, MIN_LANE_METERS, minBuildingWidth } from "./model";
import { type MapStyle, toPixels } from "./style";

/**
 * How much of the shorter side at a chamfered block's corner each cut
 * takes: as in Barcelona's Eixample (about 14 of 113 m).
 */
export const BLOCK_CHAMFER = 1 / 8;

/** The sharpest corner a city block may have, degrees inside it. */
export const MIN_BLOCK_ANGLE = 45;
/** The widest inner (concave) corner a city block may have, degrees inside it. */
export const MAX_BLOCK_ANGLE = 225;

/** Phases tried for perimeter and open blocks' cuts (see packedCuts). */
const PHASES = 36;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1];

/** The polygon running clockwise on screen (see geometry.signedArea). */
function clockwise(points: Point[]): Point[] {
  return signedArea(points) < 0 ? points.slice().reverse() : points.slice();
}

/** How far a clockwise polygon turns at vertex i, radians: positive at a convex corner. */
function turnAt(poly: Point[], i: number): number {
  const n = poly.length;
  const e1 = sub(poly[i], poly[(i + n - 1) % n]);
  const e2 = sub(poly[(i + 1) % n], poly[i]);
  return Math.atan2(cross(e1[0], e1[1], e2[0], e2[1]), dot(e1, e2));
}

/**
 * The clockwise polygon with no side shorter than `least` (but a triangle's):
 * the shortest side's end where the outline turns less is dropped, until
 * none is; and vertices where it does not turn at all.
 */
function mergeShortSides(poly: Point[], least: number): Point[] {
  let p = poly.filter((q, i) => dist(q, poly[(i + 1) % poly.length]) > 1e-9);
  p = p.filter((_, i) => Math.abs(turnAt(p, i)) > 1e-6);
  while (p.length > 3) {
    let k = -1;
    let shortest = least;
    p.forEach((q, i) => {
      const l = dist(q, p[(i + 1) % p.length]);
      if (l < shortest) [shortest, k] = [l, i];
    });
    if (k < 0) break;
    const j = (k + 1) % p.length;
    const drop = Math.abs(turnAt(p, k)) <= Math.abs(turnAt(p, j)) ? k : j;
    p = p.filter((_, i) => i !== drop);
  }
  return p;
}

/**
 * A block's outline, clockwise on screen: its polygon, or, if chamfered
 * (never a suburban one), the polygon with every convex corner cut off,
 * each cut taking BLOCK_CHAMFER of the shorter side there from both sides.
 */
export function blockOutline(b: Pick<Block, "points" | "chamfered" | "pattern">): Point[] {
  const poly = clockwise(b.points);
  if (!b.chamfered || b.pattern === "suburban") return poly;
  const n = poly.length;
  return poly.flatMap((v, i): Point[] => {
    if (turnAt(poly, i) <= 1e-9) return [v];
    const [a, c] = [poly[(i + n - 1) % n], poly[(i + 1) % n]];
    const cut = BLOCK_CHAMFER * Math.min(dist(a, v), dist(v, c));
    const toward = (q: Point): Point => {
      const l = dist(v, q);
      return [v[0] + ((q[0] - v[0]) * cut) / l, v[1] + ((q[1] - v[1]) * cut) / l];
    };
    return [toward(a), toward(c)];
  });
}

/**
 * The polygon may be a city block's: no corner sharper than MIN_BLOCK_ANGLE
 * inside, no inner (concave) corner wider than MAX_BLOCK_ANGLE, its sides
 * shorter than a building may be wide merged first (see mergeShortSides),
 * as its buildings are laid out.
 */
export function blockAnglesFit(points: Point[], st: MapStyle): boolean {
  if (points.length < 3 || Math.abs(signedArea(points)) < 1e-9) return false;
  const poly = mergeShortSides(clockwise(points), minBuildingWidth(st));
  return poly.length >= 3 && poly.every((_, i) => {
    const inside = 180 - (turnAt(poly, i) * 180) / Math.PI;
    return inside >= MIN_BLOCK_ANGLE - 1e-6 && inside <= MAX_BLOCK_ANGLE + 1e-6;
  });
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

// ---------- the straight skeleton ----------

/**
 * A polygon's straight skeleton: the lines its sides, moving inward all at
 * one speed, sweep out at their ends. `nodes` are its points, the polygon's
 * vertices first, in order; `faces[k]` is the area side k sweeps (null if
 * it could not be followed): its node ids round it from the side's start,
 * and per stretch from one to the next, whose face lies across it (-1 the
 * outside, -2 unknown); `arcs` are its lines, each once.
 */
interface Skeleton {
  nodes: Point[];
  faces: ({ ids: number[]; others: number[] } | null)[];
  arcs: [number, number][];
}

/** The straight skeleton of a clockwise polygon (see Skeleton), by its moving sides, one event at a time. */
function straightSkeleton(poly: Point[]): Skeleton {
  const n = poly.length;
  const lines = poly.map((a, k) => {
    const b = poly[(k + 1) % n];
    const len = dist(a, b);
    const e: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const nn: Point = [-e[1], e[0]];
    return { e, n: nn, c: dot(a, nn) };
  });
  const [x0, y0, x1, y1] = boundingBox(poly);
  const size = Math.hypot(x1 - x0, y1 - y0) || 1;
  const near = 1e-7 * size;
  const nodes: Point[] = poly.slice();
  const segs: { a: number; b: number; other: number }[][] = poly.map(() => []);
  const arcKeys = new Set<string>();
  const arcs: [number, number][] = [];
  const nodeAt = (p: Point): number => {
    const i = nodes.findIndex((q) => dist(q, p) < near * 10);
    if (i >= 0) return i;
    nodes.push(p);
    return nodes.length - 1;
  };
  const addArc = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (a === b || arcKeys.has(key)) return;
    arcKeys.add(key);
    arcs.push([a, b]);
  };
  /** A wavefront vertex: where lines l and r meet, at p at time t, moving by v (null: l and r face each other). */
  interface Vertex { start: number; l: number; r: number; p: Point; t: number; v: Point | null }
  const at = (w: Vertex, t: number): Point => (w.v ? [w.p[0] + (t - w.t) * w.v[0], w.p[1] + (t - w.t) * w.v[1]] : w.p);
  const make = (l: number, r: number, start: number, p: Point, t: number): Vertex => {
    const [nl, nr] = [lines[l].n, lines[r].n];
    const det = cross(nl[0], nl[1], nr[0], nr[1]);
    const v: Point | null = Math.abs(det) < 1e-9 ? (dot(nl, nr) > 0 ? nl : null)
      : [(nr[1] - nl[1]) / det, (nl[0] - nr[0]) / det];
    return { start, l, r, p, t, v };
  };
  /** The vertex stops at the node: its line is the skeleton's, between its two faces. */
  const end = (w: Vertex, node: number) => {
    if (node === w.start) return;
    addArc(w.start, node);
    segs[w.l].push({ a: w.start, b: node, other: w.r });
    if (w.r !== w.l) segs[w.r].push({ a: w.start, b: node, other: w.l });
  };
  /** The cycle with the consecutive vertices from index i (count of them) replaced by w. */
  const replace = (c: Vertex[], i: number, count: number, w: Vertex): Vertex[] => {
    const rotated = [...c.slice(i), ...c.slice(0, i)];
    return [w, ...rotated.slice(count)];
  };
  /** A wavefront closed to nothing: its vertices stop, its sides lie on the skeleton, face to face. */
  const collapse = (c: Vertex[], t: number) => {
    const ids = c.map((w) => nodeAt(at(w, t)));
    c.forEach((w, i) => end(w, ids[i]));
    c.forEach((w, i) => {
      const [a, b] = [ids[i], ids[(i + 1) % c.length]];
      if (a === b) return;
      const mid: Point = [(nodes[a][0] + nodes[b][0]) / 2, (nodes[a][1] + nodes[b][1]) / 2];
      let partner = -2;
      let nearest = Infinity;
      c.forEach((u, j) => {
        if (j === i || dot(lines[u.r].n, lines[w.r].n) > -0.99) return;
        const [p, q] = [nodes[ids[j]], nodes[ids[(j + 1) % c.length]]];
        const d = Math.min(dist(mid, p), dist(mid, q), dist(mid, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]));
        if (d < nearest) [nearest, partner] = [d, u.r];
      });
      segs[w.r].push({ a, b, other: partner });
      addArc(a, b);
    });
  };
  /** Ends that met merged, spikes of sides face to face closed; empty if the wavefront closed. */
  const tidy = (cycle: Vertex[], t: number): Vertex[] => {
    let c = cycle;
    for (let guard = 0; guard < 1000; guard++) {
      if (c.length <= 2 || Math.abs(signedArea(c.map((w) => at(w, t)))) < near * size) {
        collapse(c, t);
        return [];
      }
      const i = c.findIndex((w, k) => dist(at(w, t), at(c[(k + 1) % c.length], t)) < near);
      if (i >= 0) {
        const [a, b] = [c[i], c[(i + 1) % c.length]];
        const p = at(a, t);
        const node = nodeAt(p);
        end(a, node);
        end(b, node);
        c = replace(c, i, 2, make(a.l, b.r, node, p, t));
        continue;
      }
      const s = c.findIndex((w) => w.v === null);
      if (s < 0) return c;
      // A spike: two sides face to face, lying on one another from its tip to the nearer end.
      const m = c.length;
      const [prev, tip, next] = [c[(s + m - 1) % m], c[s], c[(s + 1) % m]];
      const [pp, pt, pn] = [at(prev, t), at(tip, t), at(next, t)];
      const [dp, dn] = [dist(pt, pp), dist(pt, pn)];
      const nodeT = nodeAt(pt);
      end(tip, nodeT);
      const both = Math.abs(dp - dn) < near;
      const [far, farNode] = dp <= dn ? [pp, nodeAt(pp)] : [pn, nodeAt(pn)];
      if (farNode !== nodeT) {
        segs[tip.l].push({ a: nodeT, b: farNode, other: tip.r });
        segs[tip.r].push({ a: nodeT, b: farNode, other: tip.l });
        addArc(nodeT, farNode);
      }
      if (both || dp <= dn) end(prev, farNode);
      if (both || dn < dp) end(next, farNode);
      const w = make(both || dp <= dn ? prev.l : tip.l, both || dn < dp ? next.r : tip.r, farNode, far, t);
      c = both ? replace(c, (s + m - 1) % m, 3, w) : dp <= dn ? replace(c, (s + m - 1) % m, 2, w) : replace(c, s, 2, w);
    }
    return c;
  };
  type Event = { t: number; i: number; j: number };
  /** The next event after time t: a side shrinking to nothing (j < 0), or a concave vertex reaching side j. */
  const nextEvent = (c: Vertex[], t: number): Event | null => {
    const m = c.length;
    let best: Event | null = null;
    const consider = (e: Event) => {
      if (!best || e.t < best.t - 1e-12 * size) best = e;
    };
    c.forEach((a, i) => {
      const b = c[(i + 1) % m];
      if (!a.v || !b.v) return;
      const e = lines[a.r].e;
      const len = dot(sub(at(b, t), at(a, t)), e);
      const rate = dot(sub(b.v, a.v), e);
      if (rate < -1e-12) consider({ t: t + Math.max(0, len) / -rate, i, j: -1 });
    });
    c.forEach((w, i) => {
      if (!w.v || cross(lines[w.l].e[0], lines[w.l].e[1], lines[w.r].e[0], lines[w.r].e[1]) > -1e-9) return;
      const pw = at(w, t);
      c.forEach((a, j) => {
        const b = c[(j + 1) % m];
        if (j === i || (j + 1) % m === i || !a.v || !b.v) return;
        const L = lines[a.r];
        const ahead = dot(pw, L.n) - L.c - t;
        const closing = 1 - dot(w.v!, L.n);
        if (closing <= 1e-12 || ahead < -near) return;
        const te = t + Math.max(0, ahead) / closing;
        const h = at(w, te);
        const pa = at(a, te);
        const s = dot(sub(h, pa), L.e);
        if (s < -near || s > dot(sub(at(b, te), pa), L.e) + near) return;
        consider({ t: te, i, j });
      });
    });
    return best;
  };
  const queue: { cycle: Vertex[]; t: number }[] = [{
    cycle: poly.map((p, i) => make((i + n - 1) % n, i, i, p, 0)), t: 0,
  }];
  for (let guard = 0; queue.length > 0 && guard < 20 * n + 100;) {
    let { cycle, t } = queue.pop()!;
    for (; guard < 20 * n + 100; guard++) {
      cycle = tidy(cycle, t);
      if (cycle.length === 0) break;
      const ev = nextEvent(cycle, t);
      if (!ev) {
        collapse(cycle, t);
        break;
      }
      t = ev.t;
      const m = cycle.length;
      if (ev.j < 0) {
        const [a, b] = [cycle[ev.i], cycle[(ev.i + 1) % m]];
        const p = at(a, t);
        const node = nodeAt(p);
        end(a, node);
        end(b, node);
        cycle = replace(cycle, ev.i, 2, make(a.l, b.r, node, p, t));
        continue;
      }
      // A split: the concave vertex cuts side k in two, and the wavefront in two.
      const w = cycle[ev.i];
      const k = cycle[ev.j].r;
      const h = at(w, t);
      const node = nodeAt(h);
      end(w, node);
      const run = (from: number, to: number) => {
        const out: Vertex[] = [];
        for (let x = from % m; x !== to % m; x = (x + 1) % m) out.push(cycle[x]);
        return out;
      };
      queue.push({ cycle: [make(w.l, k, node, h, t), ...run(ev.j + 1, ev.i)], t });
      queue.push({ cycle: [make(k, w.r, node, h, t), ...run(ev.i + 1, ev.j + 1)], t });
      break;
    }
  }
  const faces = poly.map((_, k) => {
    const all = [{ a: k, b: (k + 1) % n, other: -1 }, ...segs[k].filter((s) => s.a !== s.b)];
    const used = new Set([0]);
    const ids = [k, (k + 1) % n];
    const others = [-1];
    let cur = (k + 1) % n;
    while (cur !== k) {
      const i = all.findIndex((s, x) => !used.has(x) && (s.a === cur || s.b === cur));
      if (i < 0 || ids.length > all.length + 2) return null;
      used.add(i);
      const s = all[i];
      cur = s.a === cur ? s.b : s.a;
      others.push(s.other);
      if (cur !== k) ids.push(cur);
    }
    return { ids, others };
  });
  return { nodes, faces, arcs };
}

// ---------- the band along the outline ----------

/**
 * A side's face of the skeleton in the side's own frame: x along the side
 * from its start, y in from it. `pts` round it from the side's start, as
 * the skeleton's face; `others` and `ids` as there.
 */
interface Face {
  k: number;
  o: Point;
  e: Point;
  n: Point;
  len: number;
  pts: Point[];
  ids: number[];
  others: number[];
}

/** A face's height (see Face) from x on: linear between breaks, and the area up to each break. */
interface Profile { xs: number[]; hs: number[]; areas: number[] }

/** Clip the polygon to where f ≥ 0 (f linear). */
function clipBy(poly: Point[], f: (p: Point) => number): Point[] {
  const out: Point[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const [fp, fq] = [f(p), f(q)];
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}

/** Consecutive points nearer than tol made one, and spikes (a, b, a) closed, round a closed polygon. */
function cancelSpikes(points: Point[], tol: number): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    if (out.length > 0 && dist(out[out.length - 1], p) < tol) continue;
    if (out.length > 1 && dist(out[out.length - 2], p) < tol) {
      out.pop();
      continue;
    }
    out.push(p);
  }
  while (out.length > 2) {
    if (dist(out[0], out[out.length - 1]) < tol) out.pop();
    else if (dist(out[out.length - 1], out[1]) < tol) {
      out.shift();
      out.pop();
    } else if (dist(out[out.length - 2], out[0]) < tol) out.pop();
    else break;
  }
  // Points on a straight run left out.
  return out.filter((p, i) => {
    const [a, b] = [out[(i + out.length - 1) % out.length], out[(i + 1) % out.length]];
    return Math.abs(cross(p[0] - a[0], p[1] - a[1], b[0] - p[0], b[1] - p[1])) > tol * Math.max(dist(a, p), dist(p, b));
  });
}

/** Length round a closed polygon. */
function perimeter(poly: Point[]): number {
  return poly.reduce((s, p, i) => s + dist(p, poly[(i + 1) % poly.length]), 0);
}

/**
 * The band along a clockwise polygon, cut out of its straight skeleton's
 * faces (see Skeleton): each side's buildings come out of its face, cut
 * straight across it, no deeper than the depth; where the band is deeper
 * than the polygon is wide, buildings from opposite sides meet back to back
 * on the skeleton. Null if the skeleton could not be followed.
 */
function band(poly: Point[]) {
  const sk = straightSkeleton(poly);
  if (sk.faces.some((f) => f === null)) return null;
  const n = poly.length;
  const [x0, y0, x1, y1] = boundingBox(poly);
  const tol = 1e-6 * (Math.hypot(x1 - x0, y1 - y0) || 1);
  const faces: Face[] = sk.faces.map((f, k) => {
    const o = poly[k];
    const b = poly[(k + 1) % n];
    const len = dist(o, b);
    const e: Point = [(b[0] - o[0]) / len, (b[1] - o[1]) / len];
    const nn: Point = [-e[1], e[0]];
    const pts = f!.ids.map((id): Point => [dot(sub(sk.nodes[id], o), e), dot(sub(sk.nodes[id], o), nn)]);
    return { k, o, e, n: nn, len, pts, ids: f!.ids, others: f!.others };
  });
  const starts: number[] = [];
  let total = 0;
  for (const f of faces) {
    starts.push(total);
    total += f.len;
  }
  const toMap = (f: Face, [x, y]: Point): Point => [f.o[0] + x * f.e[0] + y * f.n[0], f.o[1] + x * f.e[1] + y * f.n[1]];
  /** The face's lowest and highest y at x, and the stretch giving the highest. */
  const column = (f: Face, x: number): { lo: number; hi: number; top: number } => {
    let [lo, hi, top] = [Infinity, -Infinity, -1];
    f.pts.forEach((p, i) => {
      const q = f.pts[(i + 1) % f.pts.length];
      const [a, b] = p[0] <= q[0] ? [p, q] : [q, p];
      if (x < a[0] - 1e-12 || x > b[0] + 1e-12) return;
      const ys = b[0] - a[0] < 1e-12 ? [a[1], b[1]] : [a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
      for (const y of ys) {
        lo = Math.min(lo, y);
        if (y > hi) [hi, top] = [y, i];
      }
    });
    return { lo: Math.max(0, lo), hi, top };
  };
  /** The face's breaks: its vertices' x, sorted, each once. */
  const breaks = (f: Face): number[] => {
    const xs = f.pts.map((p) => p[0]).sort((a, b) => a - b);
    return xs.filter((x, i) => i === 0 || x > xs[i - 1] + 1e-9);
  };
  /** The face's height at depth d (see Profile): between its lowest and highest y, no more than d. */
  const profile = (f: Face, d: number): Profile => {
    const xs: number[] = [];
    const hs: number[] = [];
    const bx = breaks(f);
    bx.slice(1).forEach((xb, i) => {
      const xa = bx[i];
      const w = xb - xa;
      // lo and hi are linear inside: from 2 points in, at the ends.
      const [ca, cb] = [column(f, xa + w / 3), column(f, xa + (2 * w) / 3)];
      const line = (va: number, vb: number) => (x: number) => va + ((vb - va) * (x - xa - w / 3)) / (w / 3);
      const [lo, hi] = [line(ca.lo, cb.lo), line(ca.hi, cb.hi)];
      const h = (x: number) => Math.max(0, Math.min(hi(x), d) - lo(x));
      const pts = [xa, xb];
      for (const g of [(x: number) => hi(x) - d, (x: number) => lo(x) - d]) {
        const [ga, gb] = [g(xa), g(xb)];
        if (Number.isFinite(ga) && Number.isFinite(gb) && ga * gb < 0) pts.push(xa + (w * ga) / (ga - gb));
      }
      pts.sort((a, b) => a - b).forEach((x, j) => {
        if (j === 0 && xs.length > 0) return;
        xs.push(x);
        hs.push(h(x));
      });
    });
    const areas = [0];
    for (let i = 1; i < xs.length; i++) areas.push(areas[i - 1] + ((hs[i - 1] + hs[i]) * (xs[i] - xs[i - 1])) / 2);
    return { xs, hs, areas };
  };
  /** Area of the profile up to x. */
  const areaTo = (p: Profile, x: number): number => {
    if (p.xs.length === 0 || x <= p.xs[0]) return 0;
    const i = p.xs.findIndex((xi) => xi >= x);
    if (i < 0) return p.areas[p.areas.length - 1];
    const [xa, ha] = [p.xs[i - 1], p.hs[i - 1]];
    const t = (x - xa) / (p.xs[i] - xa || 1);
    const hx = ha + (p.hs[i] - ha) * t;
    return p.areas[i - 1] + ((ha + hx) * (x - xa)) / 2;
  };
  /** The x up to which the profile's area is a. */
  const xOfArea = (p: Profile, a: number): number => {
    const i = p.areas.findIndex((ai) => ai >= a);
    if (i <= 0) return i === 0 ? p.xs[0] : p.xs[p.xs.length - 1];
    const [xa, ha, w] = [p.xs[i - 1], p.hs[i - 1], p.xs[i] - p.xs[i - 1]];
    const want = a - p.areas[i - 1];
    const k = (p.hs[i] - ha) / (2 * (w || 1));
    const u = Math.abs(k) < 1e-12 ? want / (ha || 1) : (-ha + Math.sqrt(Math.max(0, ha * ha + 4 * k * want))) / (2 * k);
    return xa + Math.min(w, Math.max(0, u));
  };
  return { sk, faces, starts, total, n, tol, toMap, column, breaks, profile, areaTo, xOfArea };
}
type Band = NonNullable<ReturnType<typeof band>>;

/**
 * The band at depth d: its area along the outline (C, from the first side's
 * start; a side's overhangs past a concave corner count at that corner),
 * where it may be cut straight across (zones, as positions along the
 * outline), and the buildings between cuts.
 */
function bandAt(bd: Band, d: number, allowed: (f: Face, top: number, hi: number) => boolean, margin: number) {
  const { faces, starts, total, n, tol } = bd;
  const profiles = faces.map((f) => bd.profile(f, d));
  const full = profiles.map((p) => p.areas[p.areas.length - 1] ?? 0);
  const bases: number[] = [];
  let area = 0;
  for (const a of full) {
    bases.push(area);
    area += a;
  }
  const faceAt = (s: number): number => {
    const r = s - Math.floor(s / total) * total;
    let k = n - 1;
    while (k > 0 && starts[k] > r + 1e-12) k--;
    return k;
  };
  /** Area from the outline's start to s (any, wrapping round). */
  const C = (s: number): number => {
    const lap = Math.floor(s / total);
    const k = faceAt(s);
    const x = Math.min(faces[k].len, s - lap * total - starts[k]);
    return lap * area + bases[k] + bd.areaTo(profiles[k], x);
  };
  /** The position along the outline up to which the area is a (any, wrapping round). */
  const position = (a: number): number => {
    const lap = Math.floor(a / (area || 1));
    const r = a - lap * area;
    let k = n - 1;
    while (k > 0 && bases[k] > r + 1e-12) k--;
    const x = Math.min(faces[k].len, Math.max(0, bd.xOfArea(profiles[k], r - bases[k])));
    return lap * total + starts[k] + x;
  };
  // Where cuts may go: per side, stretches where its face's top is allowed, kept `margin` from their ends.
  const zones: [number, number][] = [];
  faces.forEach((f, k) => {
    const xs = [...bd.breaks(f), ...profiles[k].xs].filter((x) => x > 1e-9 && x < f.len - 1e-9);
    const cuts = [0, ...xs.sort((a, b) => a - b), f.len];
    const runs: [number, number][] = [];
    cuts.slice(1).forEach((xb, i) => {
      const xa = cuts[i];
      if (xb - xa < 1e-9) return;
      const c = bd.column(f, (xa + xb) / 2);
      if (!allowed(f, c.top, c.hi)) return;
      if (runs.length > 0 && Math.abs(runs[runs.length - 1][1] - xa) < 1e-9) runs[runs.length - 1][1] = xb;
      else runs.push([xa, xb]);
    });
    for (const [a, b] of runs) {
      const m = Math.min(margin, (b - a) / 4);
      // Off the side's ends: a position there would be the next side's start.
      const [za, zb] = [Math.max(a + m, tol), Math.min(b - m, f.len - tol)];
      if (zb >= za) zones.push([starts[k] + za, starts[k] + zb]);
    }
  });
  /** The point of a zone nearest s (round the outline), or past it in direction dir (1 or -1) only. */
  const snap = (s: number, dir = 0): number | null => {
    let best: number | null = null;
    for (const [a, b] of zones) {
      for (const lap of [-1, 0, 1]) {
        const [za, zb] = [a + lap * total, b + lap * total];
        const p = Math.min(zb, Math.max(za, s));
        if (dir > 0 && p < s - 1e-9) continue;
        if (dir < 0 && p > s + 1e-9) continue;
        if (best === null || Math.abs(p - s) < Math.abs(best - s)) best = p;
      }
    }
    return best;
  };
  /** The point of a zone nearest t (round the outline) from lo to hi (positions as t's), or null. */
  const snapWithin = (t: number, lo: number, hi: number): number | null => {
    let best: number | null = null;
    for (const [a, b] of zones) {
      for (let lap = Math.floor((lo - b) / total); lap <= Math.ceil((hi - a) / total); lap++) {
        const [za, zb] = [Math.max(lo, a + lap * total), Math.min(hi, b + lap * total)];
        if (zb < za) continue;
        const p = Math.min(zb, Math.max(za, t));
        if (best === null || Math.abs(p - t) < Math.abs(best - t)) best = p;
      }
    }
    return best;
  };
  /**
   * A part of a face (its own frame), but its base on the side: from the
   * base's end round to its start (both the one point if the base has no
   * length). Null if it does not reach the side.
   */
  const sideOf = (part: Point[]): Point[] | null => {
    const base = part.map((_, i) => i).filter((i) => Math.abs(part[i][1]) < tol);
    if (base.length === 0) return null;
    const end = base.reduce((m, i) => (part[i][0] > part[m][0] ? i : m));
    const start = base.reduce((m, i) => (part[i][0] < part[m][0] ? i : m));
    const rotated = [...part.slice(end), ...part.slice(0, end)];
    return start === end ? [...rotated, part[end]] : rotated.slice(0, rotated.indexOf(part[start]) + 1);
  };
  /** Height of the band at a cut straight across at s, no deeper than depth. */
  const sideAt = (s: number, depth: number): number => {
    const k = faceAt(s);
    const x = Math.min(faces[k].len, s - Math.floor(s / total) * total - starts[k]);
    return Math.min(bd.column(faces[k], x).hi, depth);
  };
  /**
   * The building from a cut straight across at a to one at b (positions
   * along the outline, b past a, at most a lap) at the depth: its outline,
   * the parts of faces it takes as convex pieces, and its width along the
   * courtyard or the skeleton (its inner side, but for its ends).
   */
  const building = (a: number, b: number, depth: number): BlockBuilding & { inner: number } => {
    const start = faceAt(a);
    const xa = a - Math.floor(a / total) * total - starts[start];
    const stop = faceAt(b);
    const xb = b - Math.floor(b / total) * total - starts[stop];
    const seq: number[] = [start];
    const oneFace = start === stop && xb > xa;
    if (!oneFace) for (let k = (start + 1) % n; seq.length <= n; k = (k + 1) % n) {
      seq.push(k);
      if (k === stop) break;
    }
    const chains: Point[][] = [];
    const pieces: Point[][] = [];
    const outer: Point[] = [];
    seq.forEach((k, i) => {
      const f = faces[k];
      let part = f.pts;
      const [lo, hi] = [i === 0 ? xa : -Infinity, i === seq.length - 1 ? xb : Infinity];
      if (Number.isFinite(lo)) part = clipBy(part, (p) => p[0] - lo);
      if (Number.isFinite(hi)) part = clipBy(part, (p) => hi - p[0]);
      if (Number.isFinite(depth)) part = clipBy(part, (p) => depth - p[1]);
      if (part.length < 3) return;
      const baseX = [Math.max(0, lo), Math.min(f.len, hi)];
      if (i === 0) outer.push(bd.toMap(f, [baseX[0], 0]));
      outer.push(bd.toMap(f, [baseX[1], 0]));
      const chain = sideOf(part);
      if (chain) chains.unshift(chain.map((p) => bd.toMap(f, p)));
      // Convex pieces: strips between its vertices' x.
      const xs = part.map((p) => p[0]).sort((u, v) => u - v).filter((x, y, all) => y === 0 || x > all[y - 1] + tol);
      xs.slice(1).forEach((x2, y) => {
        const x1 = xs[y];
        const strip = clipBy(clipBy(part, (p) => p[0] - x1), (p) => x2 - p[0]);
        if (strip.length >= 3 && Math.abs(signedArea(strip)) > tol * tol) pieces.push(strip.map((p) => bd.toMap(f, p)));
      });
    });
    const outline = cancelSpikes([...outer, ...chains.flat()], tol * 10);
    const outerLength = outer.reduce((s, p, i) => (i === 0 ? s : s + dist(outer[i - 1], p)), 0);
    return { outline, pieces, inner: perimeter(outline) - outerLength - sideAt(a, depth) - sideAt(b, depth) };
  };
  /** The ring of the whole band at the depth: the outline, the courtyard's (if any) and all the band's pieces. */
  const ring = (poly: Point[], depth: number): BlockBuilding => {
    const pieces: Point[][] = [];
    const chains: Point[][] = [];
    faces.forEach((f) => {
      const part = clipBy(f.pts, (p) => depth - p[1]);
      if (part.length < 3) return;
      const chain = sideOf(part);
      if (chain) chains.unshift(chain.map((p) => bd.toMap(f, p)));
      const xs = part.map((p) => p[0]).sort((u, v) => u - v).filter((x, y, all) => y === 0 || x > all[y - 1] + tol);
      xs.slice(1).forEach((x2, y) => {
        const strip = clipBy(clipBy(part, (p) => p[0] - xs[y]), (p) => x2 - p[0]);
        if (strip.length >= 3 && Math.abs(signedArea(strip)) > tol * tol) pieces.push(strip.map((p) => bd.toMap(f, p)));
      });
    });
    const hole = cancelSpikes(chains.flat(), tol * 10);
    const open = hole.length >= 3 && Math.abs(signedArea(hole)) > tol * tol * 100;
    return { outline: poly.slice(), ...(open ? { hole } : {}), pieces };
  };
  return { area, C, position, zones, snap, snapWithin, building, ring };
}
type BandAt = ReturnType<typeof bandAt>;

/** Rounds of evening out cuts (see evenOut). */
const EVENING_ROUNDS = 30;

/**
 * Cuts moved, one at a time, to where they share the area of the two
 * buildings on either side by their weights, within where cuts may go and
 * keeping each building at least `least` long along the outline: a building
 * that must take more (round a corner) has its neighbours share the rest.
 * `bounds` are positions along the outline, increasing: with `closed`, all
 * of them cuts round the outline (building i from cut i to the next);
 * else the first and last stay, and building i lies between bounds i and i + 1.
 */
function evenOut(at: BandAt, bounds: number[], weights: number[], closed: boolean, total: number,
  least: number): number[] {
  const b = bounds.slice();
  const n = b.length;
  const [first, last] = closed ? [0, n - 1] : [1, n - 2];
  for (let round = 0; round < EVENING_ROUNDS; round++) {
    let moved = 0;
    for (let i = first; i <= last; i++) {
      const prev = i > 0 ? b[i - 1] : b[n - 1] - total;
      const next = i < n - 1 ? b[i + 1] : b[0] + total;
      const [wa, wb] = [weights[(i - 1 + weights.length) % weights.length], weights[i % weights.length]];
      const [ca, cb] = [at.C(prev), at.C(next)];
      const t = at.position(ca + ((cb - ca) * wa) / (wa + wb));
      const s = at.snapWithin(t, prev + least, next - least);
      if (s === null) continue;
      moved = Math.max(moved, Math.abs(s - b[i]));
      b[i] = s;
    }
    if (moved < 1e-6 * total) break;
  }
  return b;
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
 * N cuts round the band (see bandAt), straight across, in order from the
 * first, each building (from a cut to the next) its weight's share of the
 * area. The cuts are placed by area from a phase, then moved to where cuts
 * may go (see bandAt's zones); of the phases tried, the one whose areas
 * come nearest their shares, none of its buildings less than `least` long
 * along the outline. Null if there is none.
 */
function packedCuts(at: BandAt, weights: number[], total: number, least: number): number[] | null {
  const sum = weights.reduce((s, w) => s + w, 0);
  const fractions: number[] = [];
  weights.reduce((s, w) => (fractions.push(s / sum), s + w), 0);
  let best: { cuts: number[]; score: number } | null = null;
  for (let ph = 0; ph < PHASES; ph++) {
    const start = at.position((ph / PHASES) * at.area);
    const raw = fractions.map((q) => at.snap(at.position(((ph / PHASES + q) % 1) * at.area)));
    if (raw.some((s) => s === null)) return null;
    // Round the outline in order from the first: snapping must not change it.
    const cuts: number[] = [];
    for (const s of raw as number[]) {
      let u = s - Math.floor((s - start) / total) * total;
      if (cuts.length > 0 && u < cuts[cuts.length - 1] - 1e-9) u += total;
      cuts.push(u);
    }
    if (cuts[cuts.length - 1] > cuts[0] + total + 1e-9) continue;
    const lengths = cuts.map((s, i) => (i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + total) - s);
    if (lengths.some((l) => l < least)) continue;
    const score = cuts.reduce((sc, s, i) => {
      const a = at.C(s + lengths[i]) - at.C(s);
      return sc + (a / ((at.area * weights[i]) / sum) - 1) ** 2;
    }, 0);
    if (!best || score < best.score - 1e-9) best = { cuts, score };
  }
  return best ? evenOut(at, best.cuts, weights, true, total, least) : null;
}

/** Buildings of a block and the widths of the lanes between them (see bandBuildings). */
type Laid = { buildings: BlockBuilding[]; lanes: number[] };

/**
 * An open block's buildings with lanes at its corners first, so that the
 * buildings along its sides are rectangles (see bandBuildings). The band's
 * stretches at its full depth (`runs`: at least two buildings' least width
 * long) hold the buildings; a corner between two of them is a lane while
 * the lanes' area (`spacing`, a fraction of the band's) holds it, the
 * smallest corners first, and no more corners than buildings. Where a
 * corner is no lane, the buildings run on round it, cut as in a closed band
 * (`at`), one of them an L. What the corners leave of the lanes' area each
 * building gives up in proportion to its area, half at either end. Null if
 * no corner can be a lane, or a building would be too narrow.
 */
function cornerLanes(bd: Band, at: BandAt, runsAt: BandAt, count: number, weights: number[], depths: number[],
  spacing: number, least: number): Laid | null {
  const { total, tol } = bd;
  const runs = runsAt.zones.filter(([a, b]) => b - a >= 2 * least);
  if (runs.length === 0) return null;
  // Corner r lies between run r and the next; its area is the band's there.
  const corners = runs.map(([, b], r) => {
    const next = r + 1 < runs.length ? runs[r + 1][0] : runs[0][0] + total;
    return { r, area: at.C(next) - at.C(b) };
  });
  let left = spacing * at.area;
  const lanes = new Set<number>();
  for (const c of corners.slice().sort((p, q) => p.area - q.area)) {
    if (lanes.size >= count || c.area > left + tol) break;
    lanes.add(c.r);
    left -= c.area;
  }
  if (lanes.size === 0) return null;
  // Chains of runs from a corner lane to the next, round the corners that are none.
  const ends = [...lanes].sort((p, q) => p - q);
  const chains = ends.map((r, j) => {
    const start = r + 1 < runs.length ? runs[r + 1][0] : runs[0][0] + total;
    const last = ends[(j + 1) % ends.length];
    let end = runs[last][1];
    while (end <= start + tol) end += total;
    return [start, end];
  });
  const areas = chains.map(([s, e]) => at.C(e) - at.C(s));
  const q = left / areas.reduce((s, a) => s + a, 0);
  const counts = shares(count, areas, 1);
  if (counts.some((c) => c === 0)) return null;
  const buildings: BlockBuilding[] = [];
  const gaps: number[] = [];
  let i = 0;
  let firstStart: number | null = null;
  let lastEnd: number | null = null;
  chains.forEach(([p0, p1], j) => {
    const ws = weights.slice(i, i + counts[j]);
    const sum = ws.reduce((s, w) => s + w, 0);
    const [c0, c1] = [at.C(p0), at.C(p1)];
    let acc = 0;
    const bounds = [p0];
    for (const w of ws.slice(0, -1)) {
      acc += w;
      const s = at.snapWithin(at.position(c0 + ((c1 - c0) * acc) / sum), bounds[bounds.length - 1] + least, p1 - least);
      if (s === null) return;
      bounds.push(s);
    }
    bounds.push(p1);
    const cuts = evenOut(at, bounds, ws, false, total, least);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [s, e] = [cuts[k], cuts[k + 1]];
      const give = ((at.C(e) - at.C(s)) * q) / 2;
      // A chain's ends are in a run, at full depth; inner cuts go where cuts may.
      const within = (t: number) => {
        const p = at.snap(t)!;
        const u = p < s - tol ? p + total : p;
        return Math.min(e, Math.max(s, u));
      };
      const s2 = k === 0 ? at.position(at.C(s) + give) : within(at.position(at.C(s) + give));
      const e2 = k + 2 === cuts.length ? at.position(at.C(e) - give) : within(at.position(at.C(e) - give));
      if (e2 <= s2 + tol) return;
      const bb = at.building(s2, e2, depths[i + k]);
      if (bb.inner < least - 1e-9 || bb.outline.length < 3) return;
      // A corner lane is as wide as what the buildings on either side give up.
      if (lastEnd !== null) gaps.push(k === 0 ? s2 - p0 + (chains[j - 1][1] - lastEnd) : s2 - lastEnd);
      firstStart ??= s2;
      lastEnd = e2;
      buildings.push({ outline: bb.outline, pieces: bb.pieces });
    }
    i += counts[j];
  });
  if (buildings.length < count || firstStart === null || lastEnd === null) return null;
  if (buildings.length > 1) gaps.push(firstStart - chains[0][0] + (chains[chains.length - 1][1] - lastEnd));
  return { buildings, lanes: gaps };
}

/**
 * A perimeter or open block's buildings in map coordinates, in its outline
 * merged (see mergeShortSides). The band along the outline, no deeper than
 * the block's depth (perimeter: at most MAX_BLOCK_DEPTH_METERS; open, the
 * same, unless all lanes are at least MIN_LANE_METERS wide), is cut
 * straight across into the buildings, all of roughly one area (randomness
 * makes the largest up to twice the smallest); never cut near a corner:
 * a corner's building is bent round it, with courtyard on both arms. Where
 * the band meets itself (no courtyard), buildings meet back to back. One
 * building is a ring. Open: `spacing` % of the band's area is lanes, at
 * the corners first, so that the buildings along the sides are rectangles
 * (see cornerLanes); with no corner a lane, each building gives up that
 * share of its area, half at either end, its ends cut straight across. Fewer
 * buildings if any would be narrower along its inner side than a building
 * may be, down to one.
 */
function bandBuildings(b: Block, st: MapStyle): BlockBuilding[] {
  const least = minBuildingWidth(st);
  const poly = mergeShortSides(blockOutline(b), least);
  if (poly.length < 3) return [];
  const bd = band(poly);
  if (!bd) return [];
  const cap = toPixels(MAX_BLOCK_DEPTH_METERS, st);
  const lane = toPixels(MIN_LANE_METERS, st);
  const r = b.randomness / 100;
  const open = b.pattern === "open" ? b.spacing / 100 : 0;
  const lay = (count: number, depth: number): Laid | null => {
    const random = seededRandom(b.seed);
    // Random values are in [-1, 1): weights from 1 to 2, depths from half the depth to all of it.
    const weights = Array.from({ length: count }, () => 1.5 + (r / 2) * random());
    const depths = Array.from({ length: count }, () => depth * (1 - (r * (random() + 1)) / 4));
    // Courtyard frontage, or back to back across the band, but no corner's wedge.
    const at = bandAt(bd, depth, (f, top, hi) => {
      const other = f.others[top];
      return hi >= depth - bd.tol || (other !== (f.k + 1) % bd.n && other !== (f.k + bd.n - 1) % bd.n);
    }, depth / 2);
    if (count === 1) return { buildings: [at.ring(poly, depths[0])], lanes: [] };
    if (open > 0) {
      const runsAt = bandAt(bd, depth, (_f, _top, hi) => hi >= depth - bd.tol, 0);
      const laid = cornerLanes(bd, at, runsAt, count, weights, depths, open, least);
      if (laid) return laid;
    }
    const cuts = packedCuts(at, weights, bd.total, least);
    if (!cuts) return null;
    const buildings: BlockBuilding[] = [];
    const lanes: number[] = [];
    let lastEnd: number | null = null;
    let firstStart: number | null = null;
    for (let i = 0; i < cuts.length; i++) {
      let [s, e] = [cuts[i], i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + bd.total];
      if (s >= bd.total) [s, e] = [s - bd.total, e - bd.total];
      if (open > 0) {
        const [ca, ce] = [at.C(s), at.C(e)];
        const give = ((ce - ca) * open) / 2;
        // Each end where a cut may go nearest its share, within the building: never past a corner.
        const within = (t: number) => {
          const p = at.snap(t)!;
          const u = p < s - bd.tol ? p + bd.total : p;
          return Math.min(e, Math.max(s, u));
        };
        const [s2, e2] = [within(at.position(ca + give)), within(at.position(ce - give))];
        if (e2 <= s2 + bd.tol) continue;
        [s, e] = [s2, e2];
      }
      const bb = at.building(s, e, depths[i]);
      if (bb.inner < least - 1e-9 || bb.outline.length < 3) return null;
      if (lastEnd !== null) lanes.push(s - lastEnd);
      firstStart ??= s;
      lastEnd = e;
      buildings.push({ outline: bb.outline, pieces: bb.pieces });
    }
    if (firstStart !== null && lastEnd !== null && buildings.length > 1) lanes.push(firstStart + bd.total - lastEnd);
    return { buildings, lanes };
  };
  for (let count = Math.max(1, b.count); count >= 1; count--) {
    const capped = lay(count, Math.min(b.depth, cap));
    if (!capped) continue;
    // Lanes wide enough light the buildings from the side: they may be deeper.
    if (open > 0 && b.depth > cap && capped.lanes.length > 0 && capped.lanes.every((l) => l >= lane - 1e-9)) {
      const deep = lay(count, b.depth);
      if (deep) return deep.buildings;
    }
    return capped.buildings;
  }
  return [];
}

// ---------- suburban blocks ----------

/** Where the ray from o along d meets segment ab: t along the ray (d's lengths), u along ab (0 to 1). */
function rayHit(o: Point, d: Point, a: Point, b: Point): { t: number; u: number } | null {
  const e = sub(b, a);
  const den = cross(d[0], d[1], e[0], e[1]);
  if (Math.abs(den) < 1e-12) return null;
  const w = sub(a, o);
  const u = cross(w[0], w[1], d[0], d[1]) / den;
  return u >= -1e-9 && u <= 1 + 1e-9 ? { t: cross(w[0], w[1], e[0], e[1]) / den, u } : null;
}

/**
 * The polygon's vertices (their indexes) that are its corners: those of a
 * run of vertices nearly in line, none further than `tol` from the line
 * between the run's ends, only the ends are; the rest are dropped, the one
 * whose dropping moves the outline least first. A suburban block drawn along
 * a gently curving street has one side there, not dozens.
 */
function cornerIndexes(poly: Point[], tol: number): number[] {
  const n = poly.length;
  const kept = poly.map((_, i) => i);
  /** How far the outline between kept vertices a and c lies from the line ac, at most. */
  const deviation = (a: number, c: number) => {
    const [p, q] = [poly[a], poly[c]];
    const len = dist(p, q);
    let far = 0;
    for (let i = (a + 1) % n; i !== c; i = (i + 1) % n) {
      const r = poly[i];
      far = Math.max(far, len < 1e-12 ? dist(p, r) : Math.abs(cross(q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1])) / len);
    }
    return far;
  };
  while (kept.length > 3) {
    let best = -1;
    let least = tol;
    kept.forEach((_, j) => {
      const d = deviation(kept[(j + kept.length - 1) % kept.length], kept[(j + 1) % kept.length]);
      if (d < least) [least, best] = [d, j];
    });
    if (best < 0) break;
    kept.splice(best, 1);
  }
  return kept;
}

/** A clockwise polygon's sides: start, unit direction, inward normal, length, and position along the outline. */
function sidesOf(poly: Point[]) {
  let s = 0;
  return poly.map((a, k) => {
    const b = poly[(k + 1) % poly.length];
    const len = dist(a, b);
    const e: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const side = { a, e, n: [-e[1], e[0]] as Point, len, start: s };
    s += len;
    return side;
  });
}

/**
 * A suburban block's central line, from the outline to the outline: the
 * longest path through the inner points of the straight skeleton of its
 * corners (see cornerIndexes: `tol`; the skeleton's lines running to the
 * corners left out), its end stretches shorter than their end's distance
 * from the outline dropped (they only turn into a corner, as at a short side
 * of a block's corners), each end carried straight on, along its last
 * stretch, to the outline. With one inner point only, or a path shorter than a
 * quarter of the block's length, the line through its middle along the
 * length of the block's frame (see blockFrame; a square's along its first
 * side). Its points, and its ends' positions along the outline (see
 * sidesOf). Null if it cannot be made.
 */
function centralLine(poly: Point[], tol: number): { line: Point[]; from: number; to: number } | null {
  const corners = cornerIndexes(poly, tol).map((i) => poly[i]);
  const n = corners.length;
  const sk = straightSkeleton(corners);
  const adj = new Map<number, { to: number; len: number }[]>();
  for (const [a, b] of sk.arcs) {
    if (a < n || b < n) continue;
    const len = dist(sk.nodes[a], sk.nodes[b]);
    adj.set(a, [...(adj.get(a) ?? []), { to: b, len }]);
    adj.set(b, [...(adj.get(b) ?? []), { to: a, len }]);
  }
  const farthest = (from: number) => {
    const d = new Map([[from, 0]]);
    const prev = new Map<number, number>();
    const stack = [from];
    while (stack.length > 0) {
      const u = stack.pop()!;
      for (const { to, len } of adj.get(u) ?? []) {
        if (d.has(to)) continue;
        d.set(to, d.get(u)! + len);
        prev.set(to, u);
        stack.push(to);
      }
    }
    let best = from;
    d.forEach((v, k) => {
      if (v > d.get(best)!) best = k;
    });
    return { best, prev };
  };
  const sides = sidesOf(poly);
  let path: Point[];
  if (adj.size === 0) {
    if (sk.nodes.length <= n) return null;
    path = [sk.nodes[n]];
  } else {
    const a = farthest(adj.keys().next().value!).best;
    const { best: z, prev } = farthest(a);
    path = [sk.nodes[z]];
    for (let u = z; u !== a;) {
      u = prev.get(u)!;
      path.push(sk.nodes[u]);
    }
    // An end stretch shorter than its end's distance from the outline only turns into a corner.
    const ring = [...corners, corners[0]];
    const short = (p: Point, q: Point) => dist(p, q) < nearestOnPath(ring, p).dist;
    while (path.length > 2 && short(path[0], path[1])) path.shift();
    while (path.length > 2 && short(path[path.length - 1], path[path.length - 2])) path.pop();
  }
  /** Where the ray from p along d first meets the outline: the point and its position along it. */
  const out = (p: Point, d: Point): { q: Point; s: number } | null => {
    const l = Math.hypot(d[0], d[1]);
    if (l < 1e-12) return null;
    const dir: Point = [d[0] / l, d[1] / l];
    let best: { t: number; s: number } | null = null;
    for (const sd of sides) {
      const hit = rayHit(p, dir, sd.a, [sd.a[0] + sd.e[0] * sd.len, sd.a[1] + sd.e[1] * sd.len]);
      if (hit && hit.t > 1e-9 && (!best || hit.t < best.t)) best = { t: hit.t, s: sd.start + Math.min(1, Math.max(0, hit.u)) * sd.len };
    }
    return best && { q: [p[0] + dir[0] * best.t, p[1] + dir[1] * best.t], s: best.s };
  };
  let d0: Point;
  let d1: Point;
  const frame = blockFrame({ points: poly });
  if (path.length === 1 || dist(path[0], path[path.length - 1]) < Math.max(frame.w, frame.h) / 4) {
    // No direction of its own: through its middle, along the block's length.
    const mid: Point = [path.reduce((s, p) => s + p[0], 0) / path.length, path.reduce((s, p) => s + p[1], 0) / path.length];
    path = [mid];
    const along = frame.w >= frame.h ? frame.u : frame.v;
    [d0, d1] = [[-along[0], -along[1]], along];
  } else {
    d0 = sub(path[0], path[1]);
    d1 = sub(path[path.length - 1], path[path.length - 2]);
  }
  const [e0, e1] = [out(path[0], d0), out(path[path.length - 1], d1)];
  if (!e0 || !e1 || Math.abs(e0.s - e1.s) < 1e-9) return null;
  return { line: [e0.q, ...path, e1.q], from: e0.s, to: e1.s };
}

/**
 * A plot's front: a side of the block between two of its corners (see
 * cornerIndexes), from its start `o` in its direction `e`, from and to along
 * it.
 */
interface Front { o: Point; e: Point; from: number; to: number }

/**
 * A suburban block's plots in map coordinates: its outline merged (see
 * mergeShortSides) split by its central line (see centralLine) into two
 * sides, each cut straight across, from the outline to the central line,
 * into plots of roughly one area (randomness makes the largest up to twice
 * the smallest), none less than a building may be wide along the outline.
 * Cuts are made only where they reach the central line without meeting
 * the outline or one another; a plot round a corner bends round it. The
 * count is the total, the sides sharing it by their areas; one plot is the
 * whole block. The block's structure, its central line and the plots'
 * fronts, is that of its corners (see cornerIndexes), runs of vertices
 * within half a building's least width of a line taken as one side; the
 * plots follow its outline. Also each plot's front (the side between two
 * corners it has most of).
 */
function suburbanLayout(b: Block, st: MapStyle): { plots: Point[][]; fronts: Front[] } {
  const least = minBuildingWidth(st);
  const poly = mergeShortSides(blockOutline(b), least);
  if (poly.length < 3) return { plots: [], fronts: [] };
  const sides = sidesOf(poly);
  const total = sides.reduce((s, sd) => s + sd.len, 0);
  const tol = least / 2;
  /** The point of the outline at position s along it, and its side. */
  const at = (s: number): { p: Point; k: number } => {
    const r = s - Math.floor(s / total) * total;
    let k = sides.length - 1;
    while (k > 0 && sides[k].start > r + 1e-12) k--;
    const sd = sides[k];
    const x = r - sd.start;
    return { p: [sd.a[0] + sd.e[0] * x, sd.a[1] + sd.e[1] * x], k };
  };
  // The sides between corners: from one corner's position along the outline to the next one's.
  const runs = cornerIndexes(poly, tol).map((i, j, ks) => {
    const next = ks[(j + 1) % ks.length];
    const [start, end] = [sides[i].start, next > i ? sides[next].start : sides[next].start + total];
    const len = dist(poly[i], poly[next]);
    return { o: poly[i], e: [(poly[next][0] - poly[i][0]) / len, (poly[next][1] - poly[i][1]) / len] as Point, start, end };
  });
  /** Where along the run the point of the outline at position s lies. */
  const along = (run: (typeof runs)[number], s: number) => dot(sub(at(s).p, run.o), run.e);
  const frontOf = (s0: number, s1: number): Front => {
    let front: Front = { o: poly[0], e: sides[0].e, from: 0, to: 0 };
    let most = 0;
    for (let lap = -1; lap <= 1; lap++) {
      for (const run of runs) {
        const [from, to] = [Math.max(s0, run.start + lap * total), Math.min(s1, run.end + lap * total)];
        if (to - from > most + 1e-9) {
          most = to - from;
          front = { o: run.o, e: run.e, from: along(run, from), to: along(run, to) };
        }
      }
    }
    return front;
  };
  const whole = { plots: [poly], fronts: [frontOf(0, total)] };
  const central = b.count > 1 ? centralLine(poly, tol) : null;
  if (!central) return whole;
  const { line } = central;
  const ts = [0];
  line.slice(1).forEach((p, i) => ts.push(ts[i] + dist(line[i], p)));
  const length = ts[ts.length - 1];
  /** The central line's points strictly between t and u, in order from t. */
  const lineBetween = (t: number, u: number): Point[] => {
    const inside = line.filter((_, i) => ts[i] > Math.min(t, u) + 1e-9 && ts[i] < Math.max(t, u) - 1e-9);
    return t < u ? inside : inside.reverse();
  };
  /** The outline's vertices strictly between positions s and u (u past s). */
  const corners = (s: number, u: number): Point[] => {
    const out: Point[] = [];
    for (let lap = Math.floor(s / total); lap <= Math.floor(u / total); lap++) {
      sides.forEach((sd) => {
        const v = sd.start + lap * total;
        if (v > s + 1e-9 && v < u - 1e-9) out.push(sd.a);
      });
    }
    return out;
  };
  /** A cut: at s along the outline, from o straight across to q, t along the central line. */
  interface Cut { s: number; o: Point; q: Point; t: number }
  const cutAt = (s: number): Cut | null => {
    const { p, k } = at(s);
    const dir = sides[k].n;
    let toLine: { t: number; along: number } | null = null;
    line.slice(1).forEach((q, i) => {
      const hit = rayHit(p, dir, line[i], q);
      if (hit && hit.t > 1e-9 && (!toLine || hit.t < toLine.t)) toLine = { t: hit.t, along: ts[i] + hit.u * (ts[i + 1] - ts[i]) };
    });
    if (!toLine) return null;
    const { t: reach, along } = toLine as { t: number; along: number };
    const blocked = sides.some((sd, j) => {
      if (j === k) return false;
      const hit = rayHit(p, dir, sd.a, [sd.a[0] + sd.e[0] * sd.len, sd.a[1] + sd.e[1] * sd.len]);
      return hit !== null && hit.t > 1e-6 * total && hit.t < reach - 1e-9;
    });
    return blocked ? null : { s, o: p, q: [p[0] + dir[0] * reach, p[1] + dir[1] * reach], t: along };
  };
  const crossing = (a: Cut, c: Cut) => {
    const s1 = cross(a.q[0] - a.o[0], a.q[1] - a.o[1], c.o[0] - a.o[0], c.o[1] - a.o[1]);
    const s2 = cross(a.q[0] - a.o[0], a.q[1] - a.o[1], c.q[0] - a.o[0], c.q[1] - a.o[1]);
    const s3 = cross(c.q[0] - c.o[0], c.q[1] - c.o[1], a.o[0] - c.o[0], a.o[1] - c.o[1]);
    const s4 = cross(c.q[0] - c.o[0], c.q[1] - c.o[1], a.q[0] - c.o[0], a.q[1] - c.o[1]);
    return s1 * s2 < -1e-9 && s3 * s4 < -1e-9;
  };
  /** The plot between two cuts (b past a along the outline). */
  const plotOf = (a: Cut, c: Cut): Point[] => cancelSpikes([a.o, ...corners(a.s, c.s), c.o, c.q,
    ...lineBetween(c.t, a.t), a.q], 1e-9 * total);
  const [f, g] = [central.from, central.to < central.from ? central.to + total : central.to];
  // The two sides: round the outline from one end of the central line to the other.
  const halves = [
    { start: { s: f, o: line[0], q: line[0], t: 0 }, end: { s: g, o: line[line.length - 1], q: line[line.length - 1], t: length } },
    { start: { s: g, o: line[line.length - 1], q: line[line.length - 1], t: length }, end: { s: f + total, o: line[0], q: line[0], t: 0 } },
  ];
  const areas = halves.map((h) => Math.abs(signedArea(plotOf(h.start, h.end))));
  const counts = shares(b.count, areas, 1);
  const random = seededRandom(b.seed);
  const r = b.randomness / 100;
  const plots: Point[][] = [];
  const fronts: Front[] = [];
  halves.forEach((h, side) => {
    const m = counts[side];
    const weights = Array.from({ length: m }, () => 1.5 + (r / 2) * random()); // from 1 to 2
    const sum = weights.reduce((s, w) => s + w, 0);
    // Where it may be cut, every so often along its outline, and the area up to there.
    const span = h.end.s - h.start.s;
    const steps = Math.max(50, Math.min(1500, Math.ceil(span / (least / 10))));
    const rising = h.end.t > h.start.t;
    const samples: (Cut & { area: number })[] = [];
    for (let i = 1; i < steps; i++) {
      const c = cutAt(h.start.s + (span * i) / steps);
      if (!c) continue;
      samples.push({ ...c, area: Math.abs(signedArea(plotOf(h.start, c))) });
    }
    // A plot from a side's end is no triangle: it has a corner of the outline or a bend of the central line.
    const bent = (a: Cut, c: Cut) => corners(a.s, c.s).length > 0 || lineBetween(c.t, a.t).length > 0;
    const fits = (c: Cut, before: Cut, after: Cut) => c.s >= before.s + least && c.s <= after.s - least
      && (rising ? c.t >= before.t - 1e-9 && c.t <= after.t + 1e-9 : c.t <= before.t + 1e-9 && c.t >= after.t - 1e-9)
      && !crossing(c, before) && !crossing(c, after)
      && (before !== h.start || bent(before, c)) && (after !== h.end || bent(c, after));
    const areaOf = (c: Cut) => (c === h.start ? 0 : c === h.end ? areas[side] : (c as Cut & { area: number }).area);
    const nearest = (want: number, before: Cut, after: Cut): Cut | null => samples.reduce<Cut & { area: number } | null>(
      (best, c) => (fits(c, before, after) && (!best || Math.abs(c.area - want) < Math.abs(best.area - want)) ? c : best), null);
    // From the start, each by its share of the area; then evened out between their neighbours.
    const cuts: Cut[] = [h.start];
    let acc = 0;
    for (let j = 0; j + 1 < m; j++) {
      acc += weights[j];
      const c = nearest((areas[side] * acc) / sum, cuts[cuts.length - 1], h.end);
      if (c) cuts.push(c);
    }
    cuts.push(h.end);
    for (let round = 0; round < EVENING_ROUNDS; round++) {
      let moved = false;
      for (let i = 1; i < cuts.length - 1; i++) {
        const [wa, wb] = [weights[i - 1], weights[i]];
        const [ca, cb] = [areaOf(cuts[i - 1]), areaOf(cuts[i + 1])];
        const c = nearest(ca + ((cb - ca) * wa) / (wa + wb), cuts[i - 1], cuts[i + 1]);
        if (c && c !== cuts[i]) {
          cuts[i] = c;
          moved = true;
        }
      }
      if (!moved) break;
    }
    cuts.slice(1).forEach((c, j) => {
      const plot = plotOf(cuts[j], c);
      if (plot.length < 3) return;
      plots.push(plot);
      fronts.push(frontOf(cuts[j].s, c.s));
    });
  });
  return { plots, fronts };
}

/** The convex shape's corners are inside the polygon or on its outline, and no side of the polygon crosses its sides. */
function holds(poly: Point[], shape: Point[]): boolean {
  const [x0, y0, x1, y1] = boundingBox(poly);
  const tol = 1e-7 * (Math.hypot(x1 - x0, y1 - y0) || 1);
  const onOutline = (p: Point) => poly.some((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < tol;
  });
  if (!shape.every((p) => pointInPolygon(p, poly) || onOutline(p))) return false;
  /** p and q lie on opposite sides of the line through a and b, each further than tol from it. */
  const apart = (a: Point, b: Point, p: Point, q: Point) => {
    const len = dist(a, b) || 1;
    const sp = cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]) / len;
    const sq = cross(b[0] - a[0], b[1] - a[1], q[0] - a[0], q[1] - a[1]) / len;
    return (sp > tol && sq < -tol) || (sp < -tol && sq > tol);
  };
  const crosses = (a: Point, b: Point, c: Point, d: Point) => apart(a, b, c, d) && apart(c, d, a, b);
  return poly.every((a, i) => {
    const b = poly[(i + 1) % poly.length];
    return shape.every((c, j) => !crosses(a, b, c, shape[(j + 1) % shape.length]));
  });
}

/**
 * A suburban block's houses: on each plot (see suburbanLayout), a rectangle
 * of the proportions of the box of the plot's part along its front (the
 * side between two corners it has most of), `spacing` % smaller in each
 * direction, in the middle of its width, `offset` % of the depth the house
 * leaves free behind its front. It keeps clear of the plot's sides and back
 * by half the space the spacing leaves (in the box's smaller direction), so
 * houses never touch: one that does not is moved toward the front, then
 * along it (nearest its place first: a plot bent round a corner has room at
 * one end), then made smaller, until it does. Randomness changes a house's
 * size by up to a third and moves it across and into its plot, within the
 * room its clearance leaves.
 */
function suburbanHouses(b: Block, st: MapStyle): BlockBuilding[] {
  const { plots, fronts } = suburbanLayout(b, st);
  const random = seededRandom(b.seed ^ 0x5bd1e995);
  const r = b.randomness / 100;
  const houses: BlockBuilding[] = [];
  plots.forEach((plot, i) => {
    const { o, e, from: x0, to: x1 } = fronts[i];
    const size = Math.min(1, (1 - b.spacing / 100) * (1 + (random() * r) / 3));
    const [move, set] = [random(), random()];
    const nn: Point = [-e[1], e[0]];
    const local = clipBy(clipBy(plot.map((p): Point => [dot(sub(p, o), e), dot(sub(p, o), nn)]),
      (p) => p[0] - x0), (p) => x1 - p[0]);
    if (local.length < 3) return;
    const ys = local.map((p) => p[1]);
    const [lx, hx, ly, hy] = [x0, x1, Math.min(...ys), Math.max(...ys)];
    const [width, depth] = [hx - lx, hy - ly];
    if (size * width * size * depth < 1e-9) return;
    const clear = ((b.spacing / 100) * Math.min(width, depth)) / 2;
    const toMap = ([x, y]: Point): Point => [o[0] + x * e[0] + y * nn[0], o[1] + x * e[1] + y * nn[1]];
    const offset = Math.min(1, Math.max(0, b.offset / 100 + (set * r) / 2));
    /**
     * The house at the scale, `back` of its offset from the front, `across`
     * (-1 to 1) from the middle to either end of the room its clearance
     * leaves, grown by `grow` at its sides and back.
     */
    const rectAt = (scale: number, back: number, across: number, grow: number): Point[] => {
      const [hw, hd] = [width * size * scale, depth * size * scale];
      const mid = (lx + hx) / 2 + (across * Math.max(0, width - hw - 2 * clear)) / 2;
      const from = ly + offset * back * Math.max(0, depth - hd - clear);
      return ([[mid - hw / 2 - grow, from], [mid + hw / 2 + grow, from], [mid + hw / 2 + grow, from + hd + grow],
        [mid - hw / 2 - grow, from + hd + grow]] as Point[]).map(toMap);
    };
    // Across: its own place first, then the others nearest it (a plot bent round a corner has room at one end).
    const places = [move * r, ...Array.from({ length: 9 }, (_, j) => j / 4 - 1)
      .sort((p, q) => Math.abs(p - move * r) - Math.abs(q - move * r))];
    const fit = (scale: number): Point[] | null => {
      for (const across of places) {
        for (let step = 8; step >= 0; step--) {
          if (holds(plot, rectAt(scale, step / 8, across, clear))) return rectAt(scale, step / 8, across, 0);
        }
      }
      return null;
    };
    let house = fit(1);
    if (!house) {
      let [lo, hi] = [0, 1];
      for (let j = 0; j < 20; j++) {
        const m = (lo + hi) / 2;
        if (fit(m)) lo = m;
        else hi = m;
      }
      house = lo > 1e-3 ? fit(lo) : null;
    }
    if (house) houses.push({ outline: house, pieces: [house] });
  });
  return houses;
}

// ---------- sparse blocks ----------

/**
 * A sparse block's frame: the smallest rectangle round its polygon (of the
 * directions of its sides and its hull's, the first side's when as small):
 * its corner nearest the start of both directions, their unit vectors u
 * (along) and v (across, u turned clockwise on screen), and its width and
 * height.
 */
export function blockFrame(b: Pick<Block, "points">): { origin: Point; u: Point; v: Point; w: number; h: number } {
  const pts = b.points;
  const hull = convexHull(pts);
  const dirs = [...pts.map((p, i) => sub(pts[(i + 1) % pts.length], p)), ...hull.map((p, i) => sub(hull[(i + 1) % hull.length], p))];
  let best: { origin: Point; u: Point; v: Point; w: number; h: number } | null = null;
  for (const d of dirs) {
    const l = Math.hypot(d[0], d[1]);
    if (l < 1e-9) continue;
    const u: Point = [d[0] / l, d[1] / l];
    const v: Point = [0 - u[1], u[0]]; // never -0
    const us = pts.map((p) => dot(p, u));
    const vs = pts.map((p) => dot(p, v));
    const [mu, mv] = [Math.min(...us), Math.min(...vs)];
    const [w, h] = [Math.max(...us) - mu, Math.max(...vs) - mv];
    if (!best || w * h < best.w * best.h * (1 - 1e-9)) {
      best = { origin: [mu * u[0] + mv * v[0], mu * u[1] + mv * v[1]], u, v, w, h };
    }
  }
  return best ?? { origin: pts[0] ?? [0, 0], u: [1, 0], v: [0, 1], w: 0, h: 0 };
}

/** The block's point at (x, y) in its frame (see blockFrame). */
function framePoint(b: Pick<Block, "points">): (p: Point) => Point {
  const { origin: [ox, oy], u, v } = blockFrame(b);
  return ([x, y]) => [ox + x * u[0] + y * v[0], oy + x * u[1] + y * v[1]];
}

/**
 * A sparse block's buildings in its frame (see blockFrame), one per node of
 * its grid of rows and columns over the frame, whether wholly inside its
 * outline or not.
 */
function sparseNodes(b: Block): { corners: Point[]; inside: boolean }[] {
  const { origin, u, v, w, h } = blockFrame(b);
  const outline = blockOutline(b).map((p): Point => [dot(sub(p, origin), u), dot(sub(p, origin), v)]);
  const [cw, ch] = [w / b.columns, h / b.rows];
  const r = b.randomness / 100;
  const keep = 1 - b.spacing / 100;
  const a = (b.angle * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  const [sx, sy] = b.shift;
  return Array.from({ length: b.columns * b.rows }, (_, k) => {
    const [i, j] = [k % b.columns, Math.floor(k / b.columns)];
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
    return { corners, inside: holds(outline, corners) };
  });
}

/**
 * The block's anchor may move or turn its buildings from as they are in
 * `before` to as they are in `b`: a sparse block's, unless one inside it
 * would go out of it (they stop at its edge). Others have no anchor.
 */
export function blockMoveAllowed(before: Block, b: Block): boolean {
  if (b.pattern !== "sparse") return false;
  const [was, now] = [sparseNodes(before), sparseNodes(b)];
  return was.every((n, i) => !n.inside || now[i].inside);
}

/** A sparse block's anchor (see Block.shift): the first node of its grid, moved by the shift. */
export function blockAnchor(b: Block): Point {
  const { w, h } = blockFrame(b);
  return framePoint(b)([(0.5 + b.shift[0]) * (w / b.columns), (0.5 + b.shift[1]) * (h / b.rows)]);
}

// ---------- all patterns ----------

/**
 * The buildings of a city block (see Block), in map coordinates.
 *
 * Perimeter and open: see bandBuildings. Sparse: one at each node of the
 * grid of rows and columns over its frame (see blockFrame), as large as its
 * cell less the spacing, shifted by `shift` cells and turned by `angle`,
 * shrunk to fit its cell; those not wholly inside the outline, or narrower
 * than a building may be, are left out. Randomness changes sizes by up to a
 * third and moves each within its cell. Suburban: a house on each plot (see
 * suburbanHouses), none narrower than a building may be.
 */
export function blockBuildings(b: Block, st: MapStyle): BlockBuilding[] {
  const least = minBuildingWidth(st);
  if (b.pattern === "perimeter" || b.pattern === "open") return bandBuildings(b, st);
  const toMap = framePoint(b);
  const local = b.pattern === "sparse"
    ? sparseNodes(b).filter((n) => n.inside).map(({ corners }) => corners.map(toMap))
    : suburbanHouses(b, st).map((h) => h.outline);
  return local.filter((o) => minWidth(o) >= least - 1e-9).map((outline) => ({ outline, pieces: [outline] }));
}

/** A suburban block's plots (see suburbanLayout), in map coordinates. */
export function suburbanPlots(b: Block, st: MapStyle): Point[][] {
  return suburbanLayout(b, st).plots;
}

/**
 * How many buildings the block has fewer than asked, none being narrower
 * than a building may be: perimeter and open, of its number; suburban, of
 * its number of houses; sparse, those inside it left out as too narrow.
 */
export function blockShortfall(b: Block, st: MapStyle): number {
  if (b.pattern === "sparse") {
    return sparseNodes(b).filter((n) => n.inside).length - blockBuildings(b, st).length;
  }
  if (b.pattern === "open" && b.spacing > 0) {
    // Lanes may take whole buildings: counted as laid out with none.
    return Math.max(0, b.count - bandBuildings({ ...b, spacing: 0 }, st).length);
  }
  return Math.max(0, b.count - blockBuildings(b, st).length);
}
