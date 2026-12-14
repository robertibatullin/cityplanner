/** Shorelines where water meets land, and the fringes along them: quays, beaches, thickets. No DOM. */

import {
  bandPieces, boundingBox, type Box, boxesOverlap, CURVE_STEP, cutLoops, densify, dist, type LineLayer, nearestOnPath,
  offsetPolyline, partsByLayer, pathDistances, pathLength, type Point, pointInPolygon, pointOnPath, projectOnPath,
  type QuayPieces,
  roadBox, roadOutline, roadPieces, roadSides, signedArea, smoothStep, subPath,
} from "./geometry";
import { type Fringe, isIsland, type Shore, type ShoreEnd } from "./model";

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
 * The point lies on water: the topmost water or land there of these shores
 * (by id, see shoreLayers) is water. Where none is, on the background: the
 * open sea is the bottom water.
 */
export function onWater(p: Point, shores: Shore[]): boolean {
  let top: Shore | null = null;
  for (const s of shores) {
    if ((!top || s.id > top.id) && pointInPolygon(p, roadOutline(s))) top = s;
  }
  return top !== null && !isIsland(top);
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
