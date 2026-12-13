/**
 * Edits of a map that depend on the map alone, not on the editor's view or
 * state: control points, moving points, laying out a grid's streets anew,
 * railway networks, label positions along ways, cropping. No DOM.
 */

import { blockAnchor, blockOutline } from "./blocks";
import {
  areaCenter, type Box, convexPieces, fitSea, pathLength, type Point, pointOnPath, polygonCenter, polylineOutside,
  projectOnPath, projectOnStreet, roadPieces, shapeOutline, sharedAreas, signedArea, stationEnds, streetCenter,
  streetPath,
} from "./geometry";
import { gridAnchor, gridStreets } from "./grids";
import { labelFontSize, labelLength } from "./labels";
import {
  type Block, type Building, type Castle, type CityMap, type Fringe, type Grid, minStreetWidth, mustBePedestrian,
  OBJECT_KINDS, type ObjectKind, type ObjectRef, type Park, type Sea, type Shore, type Station, type Street,
} from "./model";
import { fringeLabelLine, fringeShores, shorePoint, type ShoreRun, shoreRuns } from "./shores";

/** Shortest street, and closest two points of a street may be (map px). */
export const MIN_STREET_LENGTH = 10;

/**
 * Point `index` of the line comes closer than MIN_STREET_LENGTH to a point
 * next to it. Other points may lie closer: a piece of a split curve may
 * have them so (see geometry.splitLine).
 */
export function tooShort(points: Point[], index: number): boolean {
  const [x, y] = points[index];
  return [points[index - 1], points[index + 1]].some((q) =>
    q !== undefined && Math.hypot(x - q[0], y - q[1]) < MIN_STREET_LENGTH);
}

/**
 * Points an object is dragged by. A street has its control points (ends of
 * a straight one, box corners of a ring; a closed line's last point, its
 * first, left out) and centre, a park or district its
 * vertices and centre, a building, castle, square or basin its vertices or
 * box corners and centre, a sea its shoreline's control points and centre,
 * a landmark its position. The last point moves the whole object; the
 * others reshape it, or rotate it around the last one. A fringe has only its
 * ends, on its shoreline. A street grid has its vertices, its anchor (see
 * grids.gridAnchor) and centre; a city block its box corners, anchor (see
 * blocks.blockAnchor; a suburban block has none) and centre. A railway
 * network has its station's corners, the points of its railways but their
 * ends attached to the station, and the station's centre.
 */
export function controlPoints(map: CityMap, ref: ObjectRef): Point[] {
  if (ref.kind === "station") {
    const s = map.get("station", ref.id)!;
    return [...s.points, ...stationRailways(map, s).flatMap((r) => r.points.slice(1)), areaCenter(s)];
  }
  if (ref.kind === "grid") {
    const g = map.get("grid", ref.id)!;
    return [...g.points, gridAnchor(g), polygonCenter(g.points)];
  }
  if (ref.kind === "block") {
    const b = map.get("block", ref.id)!;
    return [...b.points, ...(b.pattern === "suburban" ? [] : [blockAnchor(b)]), areaCenter(b)];
  }
  if (ref.kind === "fringe") {
    const f = map.get("fringe", ref.id)!;
    const shores = map.shores();
    return [shorePoint(f.from, shores), shorePoint(f.to, shores)];
  }
  if (ref.kind === "street") {
    const s = map.get("street", ref.id)!;
    return [...(s.closed ? s.points.slice(0, -1) : s.points), streetCenter(s)];
  }
  if (ref.kind === "landmark") {
    const l = map.get("landmark", ref.id)!;
    return [[l.x, l.y]];
  }
  const area = map.get(ref.kind, ref.id)!;
  return [...area.points, areaCenter(area)];
}

/**
 * Move each point of the object by f, as it is: a landmark's position, a
 * grid's polygon (its streets laid out anew), a station with its railways;
 * not the vertices other districts share. A fringe, bound to its
 * shoreline, has none.
 */
export function mapPoints(map: CityMap, ref: ObjectRef, f: (p: Point) => Point): void {
  const obj = map.get(ref.kind, ref.id)!;
  if ("x" in obj) [obj.x, obj.y] = f([obj.x, obj.y]);
  else if ("points" in obj) obj.points = obj.points.map(f);
  if (ref.kind === "grid") fitGrid(map, obj as Grid);
  if (ref.kind === "station") {
    for (const r of stationRailways(map, obj as Station)) r.points = r.points.map(f);
  }
}

/** Move the object by (dx, dy), as mapPoints does. */
export function shiftObject(map: CityMap, ref: ObjectRef, dx: number, dy: number): void {
  mapPoints(map, ref, ([x, y]) => [x + dx, y + dy]);
}

/**
 * Rebuild the grid's streets (see grids.gridStreets): its streets so far
 * take the new places in order, keeping their ids and how they meet other
 * ways; new ones are added, those left over deleted. A street grid's are
 * none narrower than a street may be (see minStreetWidth); one too narrow
 * for traffic is pedestrian (see mustBePedestrian).
 */
export function fitGrid(map: CityMap, g: Grid): void {
  const places = gridStreets(g, MIN_STREET_LENGTH);
  const old = g.streets.map((id) => map.getStreet(id)).filter((s): s is Street => s !== undefined);
  old.slice(places.length).forEach((s) => map.deleteStreet(s.id));
  g.streets = places.map((place, i) => {
    const s = old[i] ?? map.addStreet(place.points, place.controls);
    const width = g.water ? place.width : Math.max(place.width, minStreetWidth(map.style));
    const pedestrian = g.pedestrian || mustBePedestrian(width, map.style);
    Object.assign(s, place, { width, name: "", type: g.water ? "water" : pedestrian ? "pedestrian" : "auto" });
    return s.id;
  });
}

/** The station's railways, in order (see Station). */
export function stationRailways(map: CityMap, s: Station): Street[] {
  return s.railways.map((id) => map.getStreet(id)!);
}

/**
 * The railway and index of its point that is control point `index` of the
 * station (see controlPoints): after its 4 corners, the points of its
 * railways but their attached ends.
 */
export function stationPoint(map: CityMap, s: Station, index: number): [Street, number] {
  let k = index - 4;
  for (const r of stationRailways(map, s)) {
    if (k < r.points.length - 1) return [r, k + 1];
    k -= r.points.length - 1;
  }
  throw new Error(`No control point ${index} of station ${s.id}`);
}

/**
 * Give the station these corners, its railways' attached ends following
 * its sides, the rest of them staying. Refused, changing nothing, if an
 * attached end would come closer than MIN_STREET_LENGTH to the next point.
 */
export function fitStation(map: CityMap, s: Station, corners: Point[]): boolean {
  const railways = stationRailways(map, s);
  const ends = stationEnds(corners, s.sides, railways.length / s.sides);
  if (railways.some((r, i) => tooShort([ends[i].at, r.points[1]], 0))) return false;
  s.points = corners;
  railways.forEach((r, i) => {
    r.points = [ends[i].at, ...r.points.slice(1)];
  });
  return true;
}

/**
 * The objects a group may hold: all but seas, bound to the canvas edge, and
 * quays and beaches, which move with their water; a grid's streets are its
 * grid's, a railway network's railways its station's. Those whose control
 * points all pass the test.
 */
export function movableRefs(map: CityMap, test: (p: Point) => boolean): ObjectRef[] {
  const owned = new Set([...map.grids.flatMap((g) => g.streets), ...map.stations.flatMap((s) => s.railways)]);
  return OBJECT_KINDS.filter((kind) => kind !== "sea" && kind !== "fringe")
    .flatMap((kind) => map.items(kind)
      .filter((o) => kind !== "street" || !owned.has(o.id))
      .map((o): ObjectRef => ({ kind, id: o.id })))
    .filter((ref) => controlPoints(map, ref).every(test));
}

// ---------- labels along ways ----------

/** The line a fringe's labels lie along (see shores.fringeLabelLine), on the shoreline runs given. */
export function fringeLabelPath(map: CityMap, f: Fringe, runs: ShoreRun[] = shoreRuns(map.shores())): Point[] {
  const shores = map.shores();
  return fringeLabelLine(f, fringeShores(f, runs, shores), shores);
}

/** The position (see Street.labels) of the point of the street or fringe nearest p. */
export function labelPosAt(map: CityMap, way: Street | Fringe, [x, y]: Point, runs?: ShoreRun[]): number {
  return "controls" in way ? projectOnStreet(way, x, y) : projectOnPath(fringeLabelPath(map, way, runs), x, y);
}

/** How long a label of the street or fringe is, as a fraction of its length (see Street.labels). */
function labelSize(map: CityMap, way: Street | Fringe, runs?: ShoreRun[]): number {
  const line = "controls" in way ? streetPath(way) : fringeLabelPath(map, way, runs);
  return labelLength(way.name, labelFontSize(way.width, map.style.fontSize)) / (pathLength(line) || 1);
}

/**
 * No two of the street's or fringe's labels at these positions overlap:
 * their centres lie at least a label's length apart along it (the halves
 * of a ring's label, half the ring apart, are one label). A nameless
 * one's do not.
 */
export function labelsApart(map: CityMap, way: Street | Fringe, labels: number[], runs?: ShoreRun[]): boolean {
  const ring = "controls" in way && way.ring;
  const size = labelSize(map, way, runs);
  const at = labels.flatMap((p, k) => (ring ? [p, (p + 0.5) % 1] : [p]).map((q) => ({ q, k })));
  return at.every((a, i) => at.slice(i + 1).every((b) => {
    const d = Math.abs(a.q - b.q);
    return a.k === b.k || (ring ? Math.min(d, 1 - d) : d) >= size - 1e-9;
  }));
}

/**
 * The position nearest `pos` for another label of the street or fringe
 * where it overlaps none of its labels (see labelsApart) and, unless the
 * way is a ring, runs past neither of its ends: `pos` itself, or a letter
 * beyond the end of another label; undefined if there is none.
 */
export function freeLabelPos(map: CityMap, way: Street | Fringe, pos: number, runs?: ShoreRun[]): number | undefined {
  const ring = "controls" in way && way.ring;
  const size = labelSize(map, way, runs);
  const half = Math.min(size / 2, 0.5);
  const place = (q: number) => (ring ? ((q % 1) + 1) % 1 : Math.min(1 - half, Math.max(half, q)));
  const apart = (q: number) => {
    const d = Math.abs(q - pos);
    return ring ? Math.min(d, 1 - d) : d;
  };
  // The nearest free place is the point clicked or next to another label: a letter apart, so
  // that on a curve they do not overlap on its inner side.
  const step = size * (1 + 1 / Math.max(1, way.name.length));
  const taken = way.labels.flatMap((q) => (ring ? [q, q + 0.5] : [q]));
  return [pos, ...taken.flatMap((q) => [q - step, q + step])].map(place)
    .filter((q) => labelsApart(map, way, [...way.labels, q], runs))
    .sort((a, b) => apart(a) - apart(b))[0];
}

// ---------- cropping ----------

/**
 * Cut the map to the box (map px, within the canvas). Border, title and
 * scale bar keep their places by the canvas edges. What lies wholly outside
 * is deleted: a grid or a railway network only if all of it does, a fringe
 * with its water or if its label line does. What the edge cuts keeps its
 * whole shape, and its label goes to the middle of its part inside: an
 * area's to that part's centre, a street's or fringe's (one label) to the
 * middle of its longest run inside. What lies wholly inside keeps its
 * labels where they were. Everything is then shifted by the box's corner.
 */
export function cropMap(map: CityMap, [x1, y1, x2, y2]: Box): void {
  const frame: Point[] = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  const within = ([x, y]: Point) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  const runs = shoreRuns(map.shores());
  /** Of a shape by its convex pieces: null if wholly inside, else its parts inside (none if outside). */
  const cut = (pieces: Point[][]) => pieces.flat().every(within) ? null : sharedAreas(pieces, [frame]);
  const centerLabel = (a: Park | Sea, inside: Point[][]) => {
    let [sx, sy, sw] = [0, 0, 0];
    for (const piece of inside) {
      const w = Math.abs(signedArea(piece));
      const [cx, cy] = polygonCenter(piece);
      [sx, sy, sw] = [sx + cx * w, sy + cy * w, sw + w];
    }
    if (sw === 0) return;
    const [cx, cy] = areaCenter(a);
    a.labelDx = sx / sw - cx;
    a.labelDy = sy / sw - cy;
  };
  const lineLabel = (way: Street | Fringe, line: Point[]) => {
    const inside = polylineOutside(line, [frame], true);
    if (!way.name || inside.length === 0) return;
    const longest = inside.reduce((a, b) => (pathLength(b) > pathLength(a) ? b : a));
    way.labels = [labelPosAt(map, way, pointOnPath(longest, 0.5), runs)];
  };
  /** The street or area is (partly) inside, its label placed if cut. */
  const kept = (o: Street | Park | Sea, pieces: Point[][]): boolean => {
    const inside = cut(pieces);
    if (inside === null) return true;
    if (inside.length === 0) return false;
    if ("controls" in o) lineLabel(o, streetPath(o));
    else centerLabel(o, inside);
    return true;
  };
  const doomed: ObjectRef[] = [];
  const owned = new Set([...map.grids.flatMap((g) => g.streets), ...map.stations.flatMap((s) => s.railways)]);
  for (const s of map.streets) {
    if (!owned.has(s.id) && !kept(s, roadPieces(s))) doomed.push({ kind: "street", id: s.id });
  }
  for (const g of map.grids) {
    const streets = g.streets.map((id) => map.getStreet(id)).filter((s): s is Street => s !== undefined);
    if (cut(convexPieces(g.points))?.length === 0 && streets.every((s) => cut(roadPieces(s))?.length === 0)) {
      doomed.push({ kind: "grid", id: g.id });
    }
  }
  for (const s of map.stations) {
    const railways = stationRailways(map, s).map((r) => kept(r, roadPieces(r)));
    if (!kept(s, convexPieces(s.points)) && !railways.some(Boolean)) doomed.push({ kind: "station", id: s.id });
  }
  const polygon = (a: Park) => convexPieces(a.points);
  const shaped = (a: Park) => convexPieces(shapeOutline((a as Building | Castle).shape, a.points));
  const shore = (a: Park) => roadPieces(a as Shore);
  const areas: [ObjectKind, (a: Park) => Point[][]][] = [
    ["park", polygon], ["district", polygon], ["building", shaped], ["castle", shaped],
    ["block", (a) => convexPieces(blockOutline(a as Block))],
    ["square", shore], ["basin", shore], ["sea", shore], ["island", shore],
  ];
  for (const [kind, pieces] of areas) {
    for (const a of map.items(kind) as Park[]) {
      if (!kept(a, pieces(a))) doomed.push({ kind, id: a.id });
    }
  }
  for (const l of map.landmarks) {
    if (!within([l.x, l.y])) doomed.push({ kind: "landmark", id: l.id });
  }
  for (const f of map.fringes) {
    const line = fringeLabelPath(map, f, runs);
    if (line.length < 2 || line.every(within)) continue;
    if (polylineOutside(line, [frame], true).length === 0) doomed.push({ kind: "fringe", id: f.id });
    else lineLabel(f, line);
  }
  for (const ref of doomed) map.delete(ref);
  for (const ref of movableRefs(map, () => true)) shiftObject(map, ref, -x1, -y1);
  for (const sea of map.seas) shiftObject(map, { kind: "sea", id: sea.id }, -x1, -y1);
  map.width = x2 - x1;
  map.height = y2 - y1;
  for (const sea of map.seas) fitSea(sea, map.width, map.height);
  if (map.openSea) fitSea(map.openSea, map.width, map.height);
}
