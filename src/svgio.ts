/** Converting maps to and from SVG file text. */

import { defaultArc, fitSea, isWet, type Point } from "./geometry";
import { fringeCourse, shoreRuns } from "./shores";
import {
  type AnyShape, type Arc, type Basin, BASIN_SHAPES, type BasinShape, type Block, BLOCK_OFFSET, BLOCK_PATTERNS,
  type Building, BUILDING_SHAPES, MAX_BLOCK_COUNT,
  type BuildingShape, type Castle, CASTLE_SHAPES, innerCorners,
  CASTLE_PROTRUSION, CASTLE_TOWERS, type CastleShape, CityMap,
  DEFAULT_MAP_HEIGHT,
  DEFAULT_MAP_WIDTH, type District, type Fringe, FRINGE_TYPES, type Grid,
  GRID_TYPES, GRID_WINDING, innerIndexes, isBoxShape, type Island, ISLAND_TYPES, type IslandType, LANDMARK_KINDS, type Landmark, type LandmarkKind, type Park, type Sea, SHAPE_KINDS,
  type ShapeKind, type ShoreEnd, type Square, type Station, STREET_TYPES, type Street, type StreetType,
  ICONLESS_KINDS, type IconlessKind, DEFAULT_TITLE, type Title, TITLE_HORIZONTAL, TITLE_VERTICAL,
  type LabelMode, type LabelOverride, OBJECT_KINDS, type ObjectKind, type ObjectRef, type Page,
  INTERCHANGE_TYPES, type InterchangeType, type Meeting, fixedJunction, setMeeting, type Way,
} from "./model";
import { mapLayout, renderMap, renderPages, styleAttr, SVG_NS } from "./render";
import { DEFAULT_STYLE, DISTRICT_COLORS, type MapStyle } from "./style";

export function serializeMap(map: CityMap): string {
  const svg = renderMap(document, map);
  const pages = renderPages(document, map);
  if (pages) svg.append(pages);
  return svgText(svg);
}

/** The file text of a rendered picture (see serializeMap), each element on its own line. */
export function svgText(svg: SVGSVGElement): string {
  indent(svg, 0);
  const body = new XMLSerializer().serializeToString(svg);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body}\n`;
}

/** Put each child element on its own line, so the file is readable. */
function indent(el: Element, depth: number): void {
  const children = Array.from(el.children);
  if (children.length === 0) return;
  const doc = el.ownerDocument;
  for (const child of children) {
    el.insertBefore(doc.createTextNode("\n" + "  ".repeat(depth + 1)), child);
    indent(child, depth + 1);
  }
  el.append(doc.createTextNode("\n" + "  ".repeat(depth)));
}

/**
 * Parse a map written by serializeMap. Throws Error on unusable input.
 * Values missing in files of older versions get their defaults.
 */
export function parseMap(text: string): CityMap {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("Not a valid XML file");
  }
  if (root.localName !== "svg" || root.namespaceURI !== SVG_NS) {
    throw new Error("Not an SVG file");
  }
  // A map of sea background has its open sea; files of older versions are of land background.
  const openSea = root.querySelector("polygon.open-sea");
  const map = new CityMap(
    optionalNumber(root, "width", DEFAULT_MAP_WIDTH),
    optionalNumber(root, "height", DEFAULT_MAP_HEIGHT),
    openSea !== null,
  );
  map.style = parseStyle(root);
  // Files of older versions show both.
  map.districtsShown = root.getAttribute("data-districts-shown") !== "false";
  map.iconsShown = root.getAttribute("data-icons-shown") !== "false";
  // The pages, read last, are taken out first: their borders, titles and scale bars are not the map's.
  const pages = Array.from(root.children).find((el) => el.matches("g.pages"));
  pages?.remove();
  const all = (selector: string) => Array.from(root.querySelectorAll(selector));
  // Streets are kept in the order drawn, which is by id; the file has them in layers.
  map.streets = all("g.street").map(parseStreet).sort((a, b) => a.id - b.id);
  map.landmarks = all("g.landmark").map(parseLandmark);
  map.parks = all("polygon.park").map((el) => parseArea(el, "park"));
  map.districts = all("polygon.district").map(parseDistrict);
  map.buildings = all("polygon.building").map(parseBuilding);
  map.castles = all("polygon.castle").map(parseCastle);
  map.squares = all("polygon.square").map(parseSquare).sort((a, b) => a.id - b.id);
  map.basins = all("polygon.basin").map(parseBasin).sort((a, b) => a.id - b.id);
  map.seas = all("polygon.sea").map(parseSea).sort((a, b) => a.id - b.id);
  for (const sea of map.seas) fitSea(sea, map.width, map.height);
  map.islands = all("polygon.island").map(parseIsland).sort((a, b) => a.id - b.id);
  map.fringes = all("g.fringe").map(parseFringe).sort((a, b) => a.id - b.id);
  // Fringes of older files are numbered apart from streets: number them on after them.
  const roadIds = new Set(map.roads().map((r) => r.id));
  if (map.fringes.some((f) => roadIds.has(f.id))) {
    const first = map.fringes.length > 0 ? map.nextStreetId() : 0;
    map.fringes.forEach((f, i) => {
      f.id = first + i;
    });
  }
  const waters = map.shores();
  for (const f of map.fringes) {
    for (const [attr, end] of [["data-from", f.from], ["data-to", f.to]] as const) {
      const water = waters.find((w) => w.id === end.water);
      if (!water || end.side > ("controls" in water ? 1 : 0)) malformed(attr, String(end.water));
    }
    f.via = f.via.filter(([w]) => waters.some((o) => o.id === w));
  }
  // Fringes of older files ran along one water's shoreline: find their course on the merged one.
  const runs = shoreRuns(waters);
  for (const f of map.fringes.filter((o) => o.via.length === 0)) {
    f.via = [[f.from.water, f.from.side]];
    const course = fringeCourse(f.from, f.to, runs, waters, false);
    if (course) Object.assign(f, { from: course.from, to: course.to, via: course.via });
  }
  map.grids = all("polygon.grid").map(parseGrid);
  for (const g of map.grids) g.streets = g.streets.filter((id) => map.getStreet(id));
  map.stations = all("polygon.station").map(parseStation);
  for (const s of map.stations) {
    if (s.railways.length % s.sides !== 0
      || s.railways.some((id) => map.getStreet(id)?.type !== "railway")) {
      malformed("data-railways", s.railways.join(" "));
    }
  }
  map.blocks = all("polygon.block").map(parseBlock);
  adoptOver(map, all("[data-over]"));
  Object.assign(map, parseFrame(root));
  // Files of older versions have no pages.
  map.pages = pages ? Array.from(pages.querySelectorAll("g.page")).map((g) => parsePage(g, map)) : [];
  map.prunePages();
  return map;
}

/**
 * Files of older versions keep how a pair of ways meets once for all their
 * junctions, in data-over: the ids of the ways each passes over. Kept as
 * meetings at each of the pair's junctions (see Meeting).
 */
function adoptOver(map: CityMap, elements: Element[]): void {
  if (elements.length === 0) return;
  // A street's or fringe's id is in data-id; a square's, basin's or sea's in data-square, -basin, -sea.
  const id = (el: Element) => (el.matches("polygon.open-sea") ? 0
    : requiredNumber(el, ["data-id", "data-square", "data-basin", "data-sea"].find((a) => el.hasAttribute(a)) ?? "data-id"));
  const over = new Map(elements.map((el): [number, number[]] => [id(el), parseIds(el, "data-over")]));
  const passes = (a: Way, b: Way) => over.get(a.id)?.includes(b.id) ?? false;
  const layout = mapLayout(map);
  for (const j of layout.junctions) {
    for (const [a, b] of j.pairs) {
      const upper = passes(a, b) ? a.id : passes(b, a) ? b.id : null;
      if (upper !== null && !fixedJunction(a, b)) setMeeting(a, b, layout.at(j, a, b), upper, isWet(j));
    }
  }
}

/** The border, title and scale bar of the map or a page, each null if missing. */
function parseFrame(el: Element): Pick<Page, "border" | "title" | "scaleBar"> {
  const border = el.querySelector(".border[data-border]");
  const title = el.querySelector("g.title[data-title]");
  const scaleBar = el.querySelector("g.scale-bar[data-scale-bar]");
  return {
    border: border ? { width: requiredNumber(border, "data-width") } : null,
    title: title ? parseTitle(title) : null,
    scaleBar: scaleBar ? { length: requiredNumber(scaleBar, "data-length"), ...parsePlacement(scaleBar) } : null,
  };
}

/** A page; districts and icons shown as on the master where not set (files of older versions). */
function parsePage(g: Element, master: CityMap): Page {
  const shown = (attr: string, of: boolean) => (g.hasAttribute(attr) ? g.getAttribute(attr) !== "false" : of);
  const box = (g.getAttribute("data-box") ?? "").split(/\s+/).filter((s) => s !== "").map(Number);
  if (box.length !== 4 || box.some((v) => !Number.isFinite(v)) || box[2] <= box[0] || box[3] <= box[1]) {
    malformed("data-box", g.getAttribute("data-box") ?? "");
  }
  return {
    id: requiredNumber(g, "data-id"),
    name: g.getAttribute("data-name") ?? "",
    box: box as Page["box"],
    ...parseFrame(g),
    labels: Array.from(g.querySelectorAll("g.label-override")).map(parseLabelOverride),
    districtsShown: shown("data-districts-shown", master.districtsShown),
    iconsShown: shown("data-icons-shown", master.iconsShown),
  };
}

/** An object ref written as kind:id (see renderPages). */
function parseRef(raw: string, attr: string): ObjectRef {
  const [kind, id] = raw.split(":");
  if (!OBJECT_KINDS.includes(kind as ObjectKind) || !/^\d+$/.test(id ?? "")) malformed(attr, raw);
  return { kind: kind as ObjectKind, id: Number(id) };
}

/** A district's opacity, 0 to 1, if set (data-opacity). */
function parseOpacity(el: Element): number | undefined {
  if (!el.hasAttribute("data-opacity")) return undefined;
  const opacity = requiredNumber(el, "data-opacity");
  if (opacity < 0 || opacity > 1) malformed("data-opacity", String(opacity));
  return opacity;
}

/** A page's values of an object (labels, a district's opacity): only those it sets. */
function parseLabelOverride(g: Element): LabelOverride {
  const o: LabelOverride = { ref: parseRef(g.getAttribute("data-ref") ?? "", "data-ref") };
  const opacity = parseOpacity(g);
  if (opacity !== undefined) o.opacity = opacity;
  if (g.hasAttribute("data-label-pos")) o.labels = parseLabelPositions(g);
  if (g.hasAttribute("data-label-dx")) o.labelDx = requiredNumber(g, "data-label-dx");
  if (g.hasAttribute("data-label-dy")) o.labelDy = requiredNumber(g, "data-label-dy");
  if (g.getAttribute("data-label-mode") === "auto") o.labelMode = null;
  else if (g.hasAttribute("data-label-mode")) o.labelMode = parseLabelMode(g).labelMode;
  return o;
}

/** The placement of the title or scale bar. */
function parsePlacement(el: Element): Pick<Title, "vertical" | "horizontal"> {
  return {
    vertical: parseEnum(el, "data-vertical", TITLE_VERTICAL),
    horizontal: parseEnum(el, "data-horizontal", TITLE_HORIZONTAL),
  };
}

function parseTitle(el: Element): Title {
  return {
    text: el.getAttribute("data-text") ?? "",
    subtitle: el.getAttribute("data-subtitle") ?? "", // none in files of older versions
    ...parsePlacement(el),
    enclosed: el.getAttribute("data-enclosed") === "true",
    fontSize: requiredNumber(el, "data-font-size"),
    color: el.getAttribute("data-color") ?? DEFAULT_TITLE.color,
  };
}

function parseStation(el: Element): Station {
  const sides = requiredNumber(el, "data-sides");
  if (sides !== 1 && sides !== 2) malformed("data-sides", String(sides));
  return {
    ...parseArea(el, "station"),
    points: parsePoints(el, "points", 4, 4),
    sides,
    railways: parseIds(el, "data-railways"),
  };
}

function parseBlock(el: Element): Block {
  const pattern = parseEnum(el, "data-pattern", BLOCK_PATTERNS);
  const whole = (attr: string, min: number) => {
    const n = requiredNumber(el, attr);
    if (!Number.isInteger(n) || n < min || n > MAX_BLOCK_COUNT) malformed(attr, String(n));
    return n;
  };
  const shift = (el.getAttribute("data-shift") ?? "").split(/\s+/).map(Number);
  if (shift.length !== 2 || shift.some((s) => !Number.isFinite(s))) {
    malformed("data-shift", el.getAttribute("data-shift") ?? "");
  }
  const points = parsePoints(el, "data-points", 3);
  // Files from before polygonal blocks kept the depth in % of half the box's smaller side.
  const depth = el.hasAttribute("data-building-depth") ? requiredNumber(el, "data-building-depth")
    : (Math.min(Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]),
      Math.hypot(points[3][0] - points[0][0], points[3][1] - points[0][1])) / 2) * (requiredNumber(el, "data-depth") / 100);
  return {
    ...parseArea(el, "block"),
    points,
    pattern,
    chamfered: el.getAttribute("data-chamfered") === "true",
    randomness: requiredNumber(el, "data-randomness"),
    seed: requiredNumber(el, "data-seed"),
    count: whole("data-count", 1),
    depth,
    spacing: requiredNumber(el, "data-spacing"),
    rows: whole("data-rows", 1),
    columns: whole("data-columns", 1),
    shift: [shift[0], shift[1]],
    angle: requiredNumber(el, "data-angle"),
    // Missing in files from before suburban blocks.
    offset: el.hasAttribute("data-offset") ? requiredNumber(el, "data-offset") : BLOCK_OFFSET,
  };
}

function parseGrid(el: Element): Grid {
  const type = parseEnum(el, "data-type", GRID_TYPES);
  const counts = parseIds(el, "data-counts");
  if (counts.length !== 2 || counts.some((n) => n < 0)) {
    malformed("data-counts", el.getAttribute("data-counts") ?? "");
  }
  return {
    id: requiredNumber(el, "data-grid"),
    type,
    points: parsePoints(el, "points", 3),
    dx: requiredNumber(el, "data-dx"),
    dy: requiredNumber(el, "data-dy"),
    angle: requiredNumber(el, "data-angle"),
    counts: [counts[0], counts[1]],
    width: requiredNumber(el, "data-width"),
    randomness: requiredNumber(el, "data-randomness"),
    winding: optionalNumber(el, "data-winding", GRID_WINDING),
    seed: requiredNumber(el, "data-seed"),
    pedestrian: el.getAttribute("data-pedestrian") === "true",
    water: el.getAttribute("data-water") === "true",
    streets: parseIds(el, "data-streets"),
  };
}

/**
 * Files of an older version keep a fringe's water and side apart from its
 * ends' positions, and no `via`: left empty here, to be found once the
 * waters are read.
 */
function parseFringe(g: Element): Fringe {
  const type = parseEnum(g, "data-type", FRINGE_TYPES);
  const old = g.hasAttribute("data-water");
  const end = (attr: string): ShoreEnd => {
    if (old) {
      return {
        water: requiredNumber(g, "data-water"), side: requiredNumber(g, "data-side"),
        pos: requiredNumber(g, attr),
      };
    }
    const raw = g.getAttribute(attr) ?? "";
    const [water, side, pos] = raw.split(",").map(Number);
    const valid = Number.isInteger(water) && Number.isInteger(side) && side >= 0
      && pos >= 0 && pos <= 1;
    if (!valid) {
      malformed(attr, raw);
    }
    return { water, side, pos };
  };
  const via = old ? [] : (g.getAttribute("data-via") ?? "").split(/\s+/).filter((p) => p !== "")
    .map((part): [number, number] => {
      const [w, s] = part.split(",").map(Number);
      if (!Number.isInteger(w) || !Number.isInteger(s)) malformed("data-via", part);
      return [w, s];
    });
  return {
    id: requiredNumber(g, "data-id"),
    name: g.getAttribute("data-name") ?? "",
    type,
    from: end("data-from"),
    to: end("data-to"),
    via,
    width: requiredNumber(g, "data-width"),
    labels: parseLabelPositions(g),
    ...parseLabelMode(g),
    ...parseMeetings(g),
    ...(g.getAttribute("data-boulevard") === "true" ? { boulevard: true } : {}),
    ...(g.getAttribute("data-pedestrian") === "true" ? { pedestrian: true } : {}),
  };
}

/**
 * labelMode, only for an object whose label is hidden or shown from its menu;
 * files of older versions have none, or data-label-hidden for hidden.
 */
function parseLabelMode(el: Element): { labelMode?: LabelMode } {
  const mode = el.getAttribute("data-label-mode")
    ?? (el.getAttribute("data-label-hidden") === "true" ? "hidden" : null);
  if (mode === null) return {};
  if (mode !== "hidden" && mode !== "shown") malformed("data-label-mode", mode);
  return { labelMode: mode as LabelMode };
}

function parseStyle(root: Element): MapStyle {
  const style = { ...DEFAULT_STYLE };
  for (const key of Object.keys(DEFAULT_STYLE) as (keyof MapStyle)[]) {
    const attr = styleAttr(key);
    if (!root.hasAttribute(attr)) continue;
    const value = typeof DEFAULT_STYLE[key] === "number"
      ? requiredNumber(root, attr) : root.getAttribute(attr)!;
    Object.assign(style, { [key]: value });
  }
  return style;
}

/**
 * Files of older versions have only straight auto streets, with ends in
 * data-x1 ... data-y2; later ones mark a street drawn curved by
 * data-curved, all its inner points being curve controls. A ring has the 4
 * corners of its box. Waterways were of type canal or river. A closed line
 * has data-closed (none in older files: open), a boulevard data-boulevard
 * (a street or quay of older files is none).
 */
function parseStreet(g: Element): Street {
  const raw = g.getAttribute("data-type") ?? "auto";
  const type = (raw === "canal" || raw === "river" ? "water" : raw) as StreetType;
  if (!STREET_TYPES.includes(type)) malformed("data-type", type);
  const ring = g.getAttribute("data-ring") === "true";
  const points: Point[] = g.hasAttribute("data-points")
    ? parsePoints(g, "data-points", ring ? 4 : 2, ring ? 4 : Infinity)
    : [
      [requiredNumber(g, "data-x1"), requiredNumber(g, "data-y1")],
      [requiredNumber(g, "data-x2"), requiredNumber(g, "data-y2")],
    ];
  const controls = ring ? [] : g.getAttribute("data-curved") === "true" ? innerIndexes(points)
    : parseIds(g, "data-controls");
  if (controls.some((i) => i < 1 || i > points.length - 2)) {
    malformed("data-controls", g.getAttribute("data-controls") ?? "");
  }
  return {
    id: requiredNumber(g, "data-id"),
    name: g.getAttribute("data-name") ?? "",
    type,
    points,
    controls,
    ring,
    ...(g.getAttribute("data-closed") === "true" ? { closed: true } : {}),
    ...(g.getAttribute("data-boulevard") === "true" ? { boulevard: true } : {}),
    width: requiredNumber(g, "data-width"),
    labels: parseLabelPositions(g),
    ...parseLabelMode(g),
    ...parseMeetings(g),
  };
}

/**
 * How a street, square or quay meets others at their junctions, where it
 * keeps that (see Meeting; none in older files: see adoptOver):
 * "other,at,upper[,interchange[,radius]]" each, upper "-" for a crossing.
 */
function parseMeetings(el: Element): { meetings?: Meeting[] } {
  const raw = el.getAttribute("data-meetings");
  if (!raw) return {};
  const whole = (s: string | undefined) => s !== undefined && /^\d+$/.test(s);
  return {
    meetings: raw.split(/\s+/).filter((p) => p !== "").map((part): Meeting => {
      const [other, at, upper, interchange, radius] = part.split(",");
      const valid = whole(other) && whole(at) && (upper === "-" || whole(upper))
        && (interchange === undefined || (INTERCHANGE_TYPES as readonly string[]).includes(interchange))
        && (radius === undefined || Number(radius) > 0);
      if (!valid) malformed("data-meetings", part);
      return {
        with: Number(other), at: Number(at), upper: upper === "-" ? null : Number(upper),
        ...(interchange ? { interchange: interchange as InterchangeType } : {}),
        ...(radius === undefined ? {} : { radius: Number(radius) }),
      };
    }),
  };
}

/** A street's or fringe's label positions; files of older versions have one, or none: in the middle. */
function parseLabelPositions(g: Element): number[] {
  const raw = g.getAttribute("data-label-pos") ?? "";
  const labels = raw.split(/\s+/).filter((part) => part !== "").map(Number);
  if (labels.some((p) => !Number.isFinite(p))) malformed("data-label-pos", raw);
  return labels.length > 0 ? labels : [0.5];
}

/** Files of version 1.0.8 and before called the architectural monument "Museum". */
function adoptLandmarkKind(el: Element, attr: string): void {
  if (el.getAttribute(attr) === "Museum") el.setAttribute(attr, "Architectural monument");
}

function parseLandmark(g: Element): Landmark {
  adoptLandmarkKind(g, "data-kind");
  const kind = parseEnum<LandmarkKind | IconlessKind>(g, "data-kind", [...LANDMARK_KINDS, ...ICONLESS_KINDS]);
  return {
    id: requiredNumber(g, "data-landmark"),
    kind,
    name: g.getAttribute("data-name") ?? "",
    x: requiredNumber(g, "data-x"),
    y: requiredNumber(g, "data-y"),
    labelDx: optionalNumber(g, "data-label-dx", 0),
    labelDy: optionalNumber(g, "data-label-dy", 0),
    ...parseLabelMode(g),
  };
}

function parseArea(el: Element, kind: string): Park {
  return {
    id: requiredNumber(el, `data-${kind}`),
    name: el.getAttribute("data-name") ?? "",
    points: parsePoints(el, "points", 3),
    labelDx: optionalNumber(el, "data-label-dx", 0),
    labelDy: optionalNumber(el, "data-label-dy", 0),
    ...parseLabelMode(el),
  };
}

function parseDistrict(el: Element): District {
  const color = requiredNumber(el, "data-color");
  if (!Number.isInteger(color) || color < 0 || color >= DISTRICT_COLORS.length) {
    malformed("data-color", String(color));
  }
  const opacity = parseOpacity(el);
  return { ...parseArea(el, "district"), color, ...(opacity !== undefined ? { opacity } : {}) };
}

/**
 * A building's, square's or basin's shape, one of `shapes`, and points: a box
 * shape has its 4 corners, then its inner corners (see BUILDING_SHAPES); an
 * arc, its band (see parseArc).
 */
function parseShaped<S extends AnyShape>(
  el: Element, kind: string, shapes: readonly S[],
): Park & { shape: S; arc?: Arc } {
  const shape = parseEnum(el, "data-shape", shapes);
  const count = 4 + innerCorners(shape);
  const points = isBoxShape(shape)
    ? parsePoints(el, "data-points", count, count) : parsePoints(el, "data-points", 3);
  return { ...parseArea(el, kind), points, shape, ...(shape === "arc" ? { arc: parseArc(el, points) } : {}) };
}

/** An arc's band, from data-arc: its width, start and end (see Arc); missing, a new arc's (see defaultArc). */
function parseArc(el: Element, points: Point[]): Arc {
  const raw = el.getAttribute("data-arc");
  if (raw === null) return defaultArc(points, 0);
  const values = raw.split(",").map(Number);
  if (values.length !== 3 || !values.every(Number.isFinite) || values[0] <= 0) malformed("data-arc", raw);
  const [width, start, end] = values;
  return { width, start, end };
}

function parseBuilding(el: Element): Building {
  adoptLandmarkKind(el, "data-icon");
  const icon = el.getAttribute("data-icon") as LandmarkKind | null;
  if (icon !== null && !LANDMARK_KINDS.includes(icon)) malformed("data-icon", icon);
  return { ...parseShaped<BuildingShape>(el, "building", BUILDING_SHAPES), icon };
}

function parseCastle(el: Element): Castle {
  const towers = parseEnum(el, "data-towers", CASTLE_TOWERS);
  // Missing in files from before towers' protrusion was set per castle.
  const protrusion = optionalNumber(el, "data-protrusion", CASTLE_PROTRUSION);
  return { ...parseShaped<CastleShape>(el, "castle", CASTLE_SHAPES), towers, protrusion };
}

/** Squares of older files have no lawn. */
function parseSquare(el: Element): Square {
  const type = parseEnum(el, "data-type", ["auto", "pedestrian"], "auto");
  return {
    ...parseShaped<ShapeKind>(el, "square", SHAPE_KINDS), type, ...parseMeetings(el),
    lawn: el.getAttribute("data-lawn") === "true",
  };
}

function parseBasin(el: Element): Basin {
  return { ...parseShaped<BasinShape>(el, "basin", BASIN_SHAPES), type: "basin" };
}

/** An island; of files of older versions, with no type: an island. */
function parseIsland(el: Element): Island {
  const type = parseEnum<IslandType>(el, "data-type", ISLAND_TYPES, "island");
  return { ...parseShaped<BasinShape>(el, "island", BASIN_SHAPES), type };
}

/** A seashore's corners are found from the canvas size once the map is read. */
function parseSea(el: Element): Sea {
  const type = parseEnum(el, "data-type", ["sea", "land"], "sea");
  return {
    ...parseArea(el, "sea"),
    type,
    points: parsePoints(el, "data-points", 2),
    clockwise: el.getAttribute("data-clockwise") === "true",
    corners: [],
  };
}

/** Points "x,y x,y ...", from min to max of them. */
function parsePoints(el: Element, attr: string, min: number, max = Infinity): Point[] {
  const raw = el.getAttribute(attr) ?? "";
  const points = raw.split(/\s+/).filter((part) => part !== "").map((part): Point => {
    const [x, y] = part.split(",").map(Number);
    return [x, y];
  });
  if (points.length < min || points.length > max
    || points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
    malformed(attr, raw);
  }
  return points;
}

/** Space-separated street ids (or other integers); a missing attribute means none. */
function parseIds(el: Element, attr: string): number[] {
  const raw = el.getAttribute(attr) ?? "";
  return raw.split(/\s+/).filter((part) => part !== "").map((part) => {
    const id = Number(part);
    if (!Number.isInteger(id)) malformed(attr, raw);
    return id;
  });
}

/** The attribute's value, one of `values`; missing, the fallback if given. */
function parseEnum<T extends string>(el: Element, attr: string, values: readonly T[], fallback?: T): T {
  const raw = el.getAttribute(attr) ?? fallback ?? null;
  if (raw === null || !values.includes(raw as T)) malformed(attr, raw ?? "");
  return raw as T;
}

function malformed(attr: string, raw: string): never {
  throw new Error(`Malformed CityPlanner data: ${attr}="${raw}"`);
}

function requiredNumber(el: Element, attr: string): number {
  const raw = el.getAttribute(attr);
  const value = raw === null ? NaN : Number(raw);
  if (raw === null || raw.trim() === "" || !Number.isFinite(value)) {
    malformed(attr, raw ?? "");
  }
  return value;
}

function optionalNumber(el: Element, attr: string, fallback: number): number {
  return el.hasAttribute(attr) ? requiredNumber(el, attr) : fallback;
}
