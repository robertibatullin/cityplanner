/** City blocks: their outlines, and the buildings laid out in them (see Block). No DOM. */

import {
  convexIntersection, cross, dist, minWidth, type Point, polygonCenter, rotatePoint, seededRandom, signedArea,
} from "./geometry";
import { type Block } from "./model";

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
 *
 * Buildings narrower than `least` (map px) are left out, the others staying
 * where they are: a perimeter or open building narrower along its front, or
 * less deep; a building of a row, a sparse building or a house narrower in
 * either direction (see geometry.minWidth).
 */
export function blockBuildings(b: Block, least: number): BlockBuilding[] {
  const { w, h } = blockFrame(b);
  const { outline, mains } = blockShape(w, h, b.chamfered);
  const toMap = blockPoint(b);
  const r = b.randomness / 100;
  // A building along the outline, with its width: the lesser of its front and its depth.
  const sized = (bb: BlockBuilding, front: number, depth: number) => ({ ...bb, width: Math.min(front, depth) });
  const local: (BlockBuilding & { width?: number })[] = b.pattern === "sparse" ? sparseBuildings(b)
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
      return moved.map((s, i) => {
        const [end, d] = [i + 1 < m ? moved[i + 1] : moved[0] + band.total, deep()];
        return sized(band.slice(s, end, d), end - s, d);
      });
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
      const depth = band.straightDepth(a, end, d);
      return sized(band.slice(a, end, depth), end - a, depth);
    });
  })();
  return local.filter((bb) => (bb.width ?? minWidth(bb.outline)) >= least - 1e-9).map((bb) => ({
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
