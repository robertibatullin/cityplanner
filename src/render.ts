/**
 * Builds the SVG picture of a map. The same element tree is shown in the
 * editor and written to the file, so the screen and the file always match.
 *
 * Layers, bottom to top: land, parks, water and islands in the order drawn
 * (each island with the parks on it again, cut to it), castles, fringes
 * (quays and beaches), street and square fills (with squares' lawns and
 * boulevards' stripes), street
 * and square side lines, shorelines, railways, tunnels, buildings (and
 * railway stations and city blocks), landmarks,
 * districts (see-through fills), labels, street grids (not drawn: their
 * streets are drawn as streets), the border, the title, the scale bar. Streets and squares are split into fills and
 * side lines so that no fill covers another street's side lines. Pedestrian
 * fills lie under the others: a crossing of an auto and a pedestrian street is
 * auto. All labels are on top, street and waterway labels last.
 *
 * Water (waterways, basins and seas) is filled over parks, under all else;
 * its outline is drawn as shorelines, where no other water, nor a street,
 * railway or square above it, nor a castle, covers it: the shorelines of
 * water bodies that meet merge into one. A castle is filled in the land color, covering
 * water and parks; streets pass over its walls (as gates). Where a street or railway goes in a tunnel under
 * water, it is not filled (a mask cuts the water out of its fill) and its
 * sides are drawn dashed.
 *
 * An island is filled in the land color over the water drawn before it;
 * water drawn after it lies on it, as on the mainland. Shorelines are drawn
 * where water meets land (see geometry.shoreRuns). A street in a tunnel
 * comes up where an island lies over its water: there it is filled and its
 * sides are drawn as on land.
 *
 * A map of sea background has its open sea (see CityMap.openSea) filled
 * first of the water, as <polygon class="open-sea">. Its seashores are land,
 * filled as islands. How ways meet at their junctions is kept by the
 * streets, squares and quays keeping it, in data-meetings.
 *
 * A quay meets streets, railways and squares as a street does, whatever its
 * water does. At a crossing, the street's sides are hidden on the quay, and
 * the street's fill covers the quay's border; under the quay, the street's
 * fill is cut out there too; over it, the street is drawn whole. A quay passes
 * over other water than its own by a bridge.
 *
 * Each object's main shape holds its model values in data-* attributes (read
 * back by svgio.parseMap): <g class="street"> (railways and waterways too),
 * <g class="landmark">, <polygon class="park">, <polygon class="district">,
 * <polygon class="building">, <polygon class="castle">, <polygon class="square">,
 * <polygon class="basin">, <polygon class="sea">, <polygon class="island">, <g class="fringe">,
 * <polygon class="grid">, <polygon class="station">, <polygon class="block">, <path class="border">,
 * <g class="title">, <g class="scale-bar">.
 * Every shape and label of an object carries data-<kind> with the object's
 * id; the main shape comes first. The map style is kept in data-* attributes
 * of the root <svg>, as is what is hidden (see model.Shown; data-border-shown,
 * data-districts-shown, ... "false"): it is kept as data, with display="none".
 */

import {
  areaCenter, bandPieces, boundingBox, type Box, boxesOverlap, castleParts, castleWalls, type CloverleafShape, cloverleafShape,
  convexIntersection,
  convexPieces, findJunctions, type InterchangeWay, isWet, pairJunctions, type RoundaboutShape, roundaboutShape, streetWay,
  isStraight, type Junction, lawnOutline, lerp, type LineLayer, offsetPolyline, partsByLayer,
  pathLength, type Point, pointInPolygon, polylineOutside, type QuayPieces, roadBox, roadOutline, roadPieces,
  roadSides, seaOutline, shapeOutline, sharedAreas, sharedParts, streetOutline, streetPath, stripeOutline, subPath,
  withShapeCache,
} from "./geometry";
import { LANDMARK_ICONS } from "./icons";
import { type Band, bandOutline, fringeLabelLine, fringeLayout } from "./shores";
import { blockBuildings, blockOutline, suburbanPlots } from "./blocks";
import {
  type CurvedLabelPlacement, curvedLabelPlacement, declutterLabels, estimatedLength, fittedFontSize, type LabelArea, labelBox,
  labelLength, labelPlacement, MIN_LABEL_SIZE, pathLabelBoxes, pathLabelPlacement,
} from "./labels";
import {
  type Basin, type Block, type Border, type Building, type Castle, type CityMap, type Title, type District, type Fringe, type Grid,
  borderWidth, hasLabel, HIDEABLE, type Hideable, type Island, type LabelMode, isIconless, isIsland, isSquare, isTrafficWay, type ScaleBar,
  type Way, findMeeting, keeperOf, type Meeting, meetingsOf, upperAt,
  isWater, type Landmark, pairKey, type Park, type Road, roadKind, type Sea, type ShapeData,
  type Shore, type ShoreEnd, type Square, type SquareType, type Station, type Street,
} from "./model";
import {
  AREA_FONT_SCALE, AREA_LABEL_COLOR, AREA_LETTER_SPACING, BORDER_COLOR, BORDER_FILL, BORDER_STROKE_WIDTH, TITLE_FRAME_WIDTH,
  TITLE_MARGIN, TITLE_PADDING, SUBTITLE_GAP, SUBTITLE_SCALE, CASTLE_WALL_COLOR, CASTLE_WALL_WIDTH, DISTRICT_COLORS, DISTRICT_FONT_SCALE, DISTRICT_LETTER_SPACING, DISTRICT_STROKE_WIDTH,
  FONT_FAMILY, type MapStyle, PARK_STROKE_WIDTH, RAILWAY_LINE_WIDTH, RAILWAY_TIE_LENGTH, RAILWAY_TIE_SPACING,
  RAILWAY_TIE_WIDTH, SCALE_BAR_FONT_SIZE, SCALE_BAR_HEIGHT, SCALE_BAR_PARTS, STREET_STROKE_WIDTH, toPixels,
  TUNNEL_DASHES,
} from "./style";

export const SVG_NS = "http://www.w3.org/2000/svg";

/** Numbers in the file: at most 3 decimals, no trailing zeros. */
export function fmt(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

export function svgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document, tag: K, attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, typeof value === "number" ? fmt(value) : value);
  }
  return el;
}

export function pointsAttr(points: Point[]): string {
  return points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(" ");
}

/** Root <svg> attribute holding a style value: landColor -> data-land-color. */
export function styleAttr(key: keyof MapStyle): string {
  return dataAttr(key);
}

/** Attribute of the root <svg> or a page's group, "false" where it is hidden: scaleBar -> data-scale-bar-shown. */
export function shownAttr(key: Hideable): string {
  return `${dataAttr(key)}-shown`;
}

function dataAttr(key: string): string {
  return `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/**
 * Label ranks for decluttering: districts matter most, then area names,
 * water, parks, streets (and railways, quays, beaches), squares and castles,
 * buildings and landmarks (labels of what the map does not keep too).
 */
const LABEL_RANKS = {
  district: 5, area: 4.5, water: 4, island: 4, park: 3, street: 2, square: 1, castle: 1, building: 0, station: 0,
  block: 0, landmark: 0,
};

/** What the map's picture is laid out by, and the editor works with: computed once per drawing. */
export interface MapLayout {
  /** The fringes' shorelines and bands (see fringeLayout). */
  fringes: ReturnType<typeof fringeLayout>;
  /** All junctions, quays' included (see findJunctions). */
  junctions: Junction[];
  /** Which of the pair's junctions j is (see pairJunctions, model.Meeting.at). */
  at: (j: Junction, a: Way, b: Way) => number;
  /** How many junctions the pair has. */
  count: (a: Way, b: Way) => number;
  /** How a and b meet at junction j: the id of the way on top, null for a crossing (see model.upperAt). */
  upper: (j: Junction, a: Way, b: Way) => number | null;
  /** The interchanges drawn: set at junctions that may have them, and fit (see junctionInterchange). */
  interchanges: JunctionInterchange[];
}

export function mapLayout(map: CityMap): MapLayout {
  return withShapeCache(() => {
    const fringes = fringeLayout(map.fringes, map.shores());
    const junctions = findJunctions(map.roads(), fringes.quays, map.lands());
    // Each pair's junctions, found in one pass, put in order when first asked (see pairJunctions).
    const byPair = new Map<string, Junction[]>();
    for (const j of junctions) {
      for (const [a, b] of j.pairs) {
        const key = pairKey(a, b);
        byPair.set(key, [...(byPair.get(key) ?? []), j]);
      }
    }
    const ordered = new Set<string>();
    const order = (a: Way, b: Way) => {
      const key = pairKey(a, b);
      const list = byPair.get(key) ?? [];
      if (list.length > 1 && !ordered.has(key)) {
        byPair.set(key, pairJunctions(a, b, list));
        ordered.add(key);
      }
      return byPair.get(key) ?? [];
    };
    const at = (j: Junction, a: Way, b: Way) => order(a, b).indexOf(j);
    const layout: MapLayout = {
      fringes, junctions, at, count: (a, b) => order(a, b).length,
      upper: (j, a, b) => upperAt(a, b, at(j, a, b), isWet(j)), interchanges: [],
    };
    // Only junctions set to have an interchange: their shapes are not computed for others.
    const withInterchanges = [...map.roads(), ...map.fringes].flatMap((keeper) => meetingsOf(keeper)
      .filter((m) => m.interchange)
      .map((m) => {
        const other = map.getWay(m.with);
        return other && pairJunctions(keeper, other, junctions)[m.at];
      }));
    for (const j of new Set(withInterchanges)) {
      if (!j) continue;
      const placed = junctionInterchange(j, layout);
      const kind = placed?.meeting?.interchange;
      // A roundabout where they cross, a cloverleaf where one passes over the other.
      const crossing = placed?.meeting?.upper === null;
      if (kind === "roundabout" ? crossing && placed!.roundabout : kind === "cloverleaf" && !crossing && placed!.cloverleaf) {
        layout.interchanges.push(placed!);
      }
    }
    return layout;
  });
}

/**
 * A junction that may have an interchange: of two ways of traffic only (see
 * isTrafficWay), two streets or a street and a quay; the street keeping how
 * they meet (see model.keeperOf) and the other way; which of their
 * junctions it is (see MapLayout.at); how they meet there, as set, if it
 * is; and the shapes it may have by where they lie (a roundabout is drawn
 * where set and they cross, a cloverleaf where set and one passes over the
 * other: see mapLayout). Null for any other junction.
 */
export interface JunctionInterchange {
  junction: Junction;
  street: Street;
  other: Way;
  at: number;
  meeting: Meeting | undefined;
  /** Its roundabout, if it may have one (see geometry.roundaboutShape). */
  roundabout: RoundaboutShape | null;
  /** Its cloverleaf, of the kept radius if it has one (see geometry.cloverleafShape). */
  cloverleaf: CloverleafShape | null;
}

/** An interchange's elements carry data-interchange: "street:other:at" (see JunctionInterchange). */
export function interchangeKey(i: Pick<JunctionInterchange, "street" | "other" | "at">): string {
  return `${i.street.id}:${i.other.id}:${i.at}`;
}

export function junctionInterchange(j: Junction, layout: MapLayout): JunctionInterchange | null {
  if (j.ways.length !== 2 || !j.ways.every(isTrafficWay)) return null;
  const keeper = keeperOf(j.ways[0], j.ways[1]);
  if (!("controls" in keeper)) return null;
  const street = keeper;
  const other = j.ways.find((w) => w !== street)!;
  const at = layout.at(j, street, other);
  const meeting = findMeeting(street, other, at);
  const asWay = (w: Way): InterchangeWay => {
    if ("controls" in w) return streetWay(w);
    const bands = layout.fringes.bands.get(w.id) ?? [];
    const pieces = layout.fringes.quays.find((q) => q.quay.id === w.id)?.pieces ?? [];
    return { width: (w as Fringe).width, center: null, sides: bands.map(([, outer]) => outer), pieces };
  };
  const roundabout = roundaboutShape(j, asWay(street), asWay(other));
  const cloverleaf = "controls" in other
    ? cloverleafShape(j, street, other, meeting?.interchange === "cloverleaf" ? meeting.radius : undefined) : null;
  return { junction: j, street, other, at, meeting, roundabout, cloverleaf };
}

/**
 * The picture of the map, laid out by its layout (see mapLayout), as the
 * editor shows it at the zoom; the file is the picture at 100 %, the same
 * labels shown and left out as in the editor there. Labels are left out that
 * would overlap more important ones, or that are longer than their streets,
 * or whose text fitted into a street is smaller than MIN_LABEL_SIZE on
 * screen, or that stick out of the canvas (see labels.ts), unless shown from
 * their object's menu (labelMode "shown"): zooming in, they may fit. The ids
 * of its definitions (label paths, masks, clips, filters) begin with
 * `idPrefix`, so that two pictures in one page do not share them. Without
 * `labelModes` (in Draw), every label is automatic, whatever its labelMode.
 */
export function renderMap(
  doc: Document, map: CityMap, zoom = 1, layout?: MapLayout, idPrefix = "", labelModes = true,
): SVGSVGElement {
  // The shapes' outlines and pieces computed once (see withShapeCache).
  return withShapeCache(() => drawMap(doc, map, zoom, layout ?? mapLayout(map), idPrefix, labelModes));
}

/** A picture's <defs>, and the ids of what is put in it (see renderMap). */
interface Defs {
  el: SVGDefsElement;
  id: (name: string) => string;
}

function drawMap(
  doc: Document, map: CityMap, zoom: number, layout: MapLayout, idPrefix: string, labelModes: boolean,
): SVGSVGElement {
  const st = map.style;
  const svg = svgEl(doc, "svg", {
    width: map.width,
    height: map.height,
    viewBox: `0 0 ${map.width} ${map.height}`,
  });
  for (const [key, value] of Object.entries(st)) {
    svg.setAttribute(styleAttr(key as keyof MapStyle),
      typeof value === "number" ? fmt(value) : value);
  }
  for (const key of HIDEABLE) {
    if (!map.shown[key]) svg.setAttribute(shownAttr(key), "false");
  }
  svg.append(svgEl(doc, "rect", {
    class: "land", x: 0, y: 0, width: map.width, height: map.height, fill: st.landColor,
  }));

  const lands = map.lands();
  const { hiders, patches, tunnels } = streetOverlaps(map.roads(), layout);
  for (const i of lands) hiders.set(i.id, []);
  const waters = map.roads().filter(isWater);
  const allShores = map.shores();
  // Streets and squares, not railways nor water.
  const roads = map.roads().filter((r) => r.type !== "railway" && !isWater(r));
  const { runs, shores, bands, quays } = layout.fringes;
  const underQuays = meetQuays(quays, hiders, patches, layout);
  const bridges = quayBridges(map, bands, allShores, hiders);
  const roundabouts = layout.interchanges.filter((i) => i.meeting!.interchange === "roundabout");
  const cloverleaves = layout.interchanges.filter((i) => i.meeting!.interchange === "cloverleaf");
  // Under a roundabout, its ways' side lines are hidden; under a cloverleaf's ramps, those of every way
  // they cross (streets, squares, quays; not railways, which pass over them, nor water), as at a crossing.
  for (const { street, other, roundabout } of roundabouts) {
    for (const id of [street.id, other.id]) hiders.get(id)?.push(roundabout!.hides);
  }
  const crossable = cloverleaves.length === 0 ? [] : [
    ...roads.map((r) => ({ id: r.id, pieces: roadPieces(r) })),
    ...quays.map((q) => ({ id: q.quay.id, pieces: q.pieces })),
  ].map((w) => ({ ...w, box: boundingBox(w.pieces.flat()) }));
  const rampBands = cloverleaves.map(({ cloverleaf }) => {
    const bands = cloverleaf!.ramps.map((r): [Point[], Point[]] =>
      [offsetPolyline(r, cloverleaf!.width / 2), offsetPolyline(r, -cloverleaf!.width / 2)]);
    const pieces = bands.flatMap(bandPieces);
    const box = boundingBox(pieces.flat());
    const crossed = crossable.filter((w) => w.pieces.length > 0 && boxesOverlap(box, w.box));
    for (const w of crossed) hiders.get(w.id)?.push(...pieces);
    // The ramps' side lines end where they run into a way, its own streets or another.
    return { bands, crossed: crossed.flatMap((w) => w.pieces) };
  });
  /**
   * The water over a way's tunnels (where it covers the way at those
   * junctions) and the islands near it (whole), top first, as layers over
   * its lines (see partsByLayer): the topmost is water where it goes under
   * it, an island where it comes up. `under` keeps the first.
   */
  const tunnelShores = (r: Road): { shore: Shore; pieces: Point[][] }[] => {
    const tunnel = tunnels.get(r.id);
    if (!tunnel) return [];
    const box = roadBox(r);
    return [
      ...tunnel.waters,
      ...lands.filter((i) => boxesOverlap(box, roadBox(i))).map((i) => ({ shore: i, pieces: roadPieces(i) })),
    ].sort((a, b) => b.shore.id - a.shore.id);
  };
  const tunnelLayers = (r: Road, under: boolean): LineLayer[] => tunnelShores(r)
    .map(({ shore, pieces }) => ({ pieces, keep: isIsland(shore) !== under }));
  /** Of a way's line, the runs to draw: out of its tunnel, outside all that hides it. */
  const visibleRuns = (r: Road, line: Point[]) => partsByLayer(line, tunnelLayers(r, false), true)
    .flatMap((run) => polylineOutside(run, hiders.get(r.id)!));

  const defs: Defs = { el: svgEl(doc, "defs"), id: (name) => idPrefix + name };
  const districts = svgEl(doc, "g", { class: "districts" });
  const water = svgEl(doc, "g", { class: "water" });
  const fringes = svgEl(doc, "g", { class: "fringes" });
  const parks = svgEl(doc, "g", { class: "parks" });
  const castles = svgEl(doc, "g", { class: "castles" });
  const buildings = svgEl(doc, "g", { class: "buildings" });
  const fills = svgEl(doc, "g", { class: "fills" });
  const sides = svgEl(doc, "g", { class: "sides" });
  const shorelines = svgEl(doc, "g", { class: "shorelines" });
  const railways = svgEl(doc, "g", { class: "railways" });
  const tunnelSides = svgEl(doc, "g", { class: "tunnels" });
  const landmarks = svgEl(doc, "g", { class: "landmarks" });
  // Labels, each with the area it covers, appended at the end: only those shown.
  const labelled: { texts: SVGTextElement[]; area: LabelArea }[] = [];
  const labelShown = (o: { name: string; labelMode?: LabelMode }) => (labelModes ? hasLabel(o) : o.name !== "");
  /** A label of the object; forced if shown from its menu (see LabelArea). */
  const addLabel = (
    of: { labelMode?: LabelMode }, texts: SVGTextElement[], rank: number, boxes: Point[][], weight = 0,
  ) => {
    labelled.push({ texts, area: { boxes, rank, weight, forced: labelModes && of.labelMode === "shown" } });
  };
  /** A label in one straight line, centred at the point. */
  const addPointLabel = (
    kind: keyof typeof LABEL_RANKS | "basin" | "sea", of: Landmark | Park, [x, y]: Point,
    color: string, fontSize = st.fontSize, letterSpacing = 0,
  ) => {
    const text = renderLabel(doc, kind, of.id, of.name, x, y, fontSize, color);
    if (letterSpacing) text.setAttribute("letter-spacing", fmt(letterSpacing));
    const rank = kind === "basin" || kind === "sea" ? LABEL_RANKS.water : LABEL_RANKS[kind];
    addLabel(of, [text], rank, [labelBox([x, y], labelLength(of.name, fontSize, letterSpacing), fontSize)]);
  };
  const addAreaLabel = (kind: Parameters<typeof addPointLabel>[0], a: Park, color: string) => {
    addPointLabel(kind, a, areaLabelCenter(a), color);
  };
  // A nameless object has no label, nor one whose label is hidden. Districts and landmarks with
  // an icon hidden (see model.Shown) stay as data, not shown, with no label.
  if (!map.shown.districts) districts.setAttribute("display", "none");
  for (const d of map.districts) {
    districts.append(renderDistrict(doc, d, st));
    if (!map.shown.districts || !labelShown(d)) continue;
    const fontSize = st.fontSize * DISTRICT_FONT_SCALE;
    addPointLabel("district", d, areaLabelCenter(d), DISTRICT_COLORS[d.color].dark,
      fontSize, fontSize * DISTRICT_LETTER_SPACING);
  }
  for (const p of map.parks) {
    parks.append(renderPark(doc, p, st));
    if (labelShown(p)) addAreaLabel("park", p, st.parkLabelColor);
  }
  for (const l of map.landmarks) {
    const g = renderLandmark(doc, l, st);
    landmarks.append(g);
    const hidden = !map.shown.icons && !isIconless(l.kind);
    if (hidden) g.setAttribute("display", "none");
    if (hidden || !labelShown(l)) continue;
    const at: Point = [l.x + l.labelDx, l.y + l.labelDy];
    if (l.kind === "Area") {
      // Its color is that of the district it lies in, the topmost if any overlap.
      const district = map.districts.slice().reverse().find((d) => pointInPolygon([l.x, l.y], d.points));
      const fontSize = st.fontSize * AREA_FONT_SCALE;
      addPointLabel("landmark", l, at,
        district ? DISTRICT_COLORS[district.color].dark : AREA_LABEL_COLOR, fontSize, fontSize * AREA_LETTER_SPACING);
      labelled[labelled.length - 1].area.rank = LABEL_RANKS.area;
    } else {
      addPointLabel("landmark", l, at, st.labelColor);
    }
  }
  for (const b of map.buildings) {
    buildings.append(...renderBuilding(doc, b, st, map.shown.icons));
    if (labelShown(b)) addAreaLabel("building", b, st.labelColor);
  }
  for (const s of map.stations) {
    buildings.append(renderStation(doc, s, st));
    if (labelShown(s)) addAreaLabel("station", s, st.labelColor);
  }
  for (const b of map.blocks) {
    buildings.append(...renderBlock(doc, b, st));
    if (labelShown(b)) addAreaLabel("block", b, st.labelColor);
  }
  for (const q of map.squares.filter(labelShown)) addAreaLabel("square", q, st.labelColor);
  for (const c of map.castles) {
    const parts = castleParts(c);
    castles.append(...renderCastle(doc, c, parts, st));
    if (labelShown(c)) addAreaLabel("castle", c, st.labelColor);
    // Shorelines are hidden under castles.
    const pieces = parts.flatMap(convexPieces);
    const box = boundingBox(parts.flat());
    for (const w of allShores) {
      if (boxesOverlap(box, roadBox(w))) hiders.get(w.id)!.push(...pieces);
    }
  }
  // Water and islands filled in the order drawn: an island over the water drawn before it, as
  // its land, with the parks on it shown again; water drawn after it on it.
  for (const s of allShores.slice().sort((a, b) => a.id - b.id)) {
    if (s === map.openSea) {
      const attrs: Record<string, string> = { class: "open-sea", points: pointsAttr(seaOutline(s)) };
      water.append(svgEl(doc, "polygon", { ...attrs, fill: st.waterFill, stroke: "none" }));
      continue;
    }
    if (!isIsland(s)) {
      water.append(renderWater(doc, s as Road, st));
      if (!("controls" in s) && labelShown(s)) addAreaLabel(roadKind(s as Road) as "basin" | "sea", s, st.waterStroke);
      continue;
    }
    const land = s as Island | Sea;
    water.append("corners" in land ? renderSeashore(doc, land, st.landColor) : renderIsland(doc, land, st));
    if (labelShown(land)) addAreaLabel("corners" in land ? "sea" : "island", land, st.labelColor);
    const box = roadBox(s);
    const onIt = map.parks.filter((p) => boxesOverlap(box, boundingBox(p.points)));
    if (onIt.length > 0) {
      const clipId = defs.id(`island-clip-${s.id}`);
      const clip = svgEl(doc, "clipPath", { id: clipId });
      clip.append(svgEl(doc, "polygon", { points: pointsAttr(roadOutline(s)) }));
      defs.el.append(clip);
      const g = svgEl(doc, "g", { class: "island-parks", "clip-path": `url(#${clipId})` });
      g.append(...onIt.map((p) => svgEl(doc, "polygon", {
        "data-park": String(p.id), points: pointsAttr(p.points), ...parkPaint(st),
      })));
      water.append(g);
    }
    // A hill's shade lies over the parks on it.
    if (land.type === "hill") water.append(renderHillShade(doc, defs, land as Island));
  }
  // Shorelines (see geometry.shoreRuns), hidden under what passes over them. An island's is
  // hidden under what passes over the water it lies in.
  for (const s of allShores) {
    let hide = hiders.get(s.id)!;
    if (isIsland(s)) {
      const box = roadBox(s);
      hide = [...hide, ...waters.filter((w) => w.id < s.id && boxesOverlap(box, roadBox(w)))
        .flatMap((w) => hiders.get(w.id)!)];
    }
    const attr = `data-${"corners" in s ? "sea" : isIsland(s) ? "island" : roadKind(s as Road)}`;
    for (const run of runs.filter((r) => r.water === s.id)) {
      shorelines.append(...polylineOutside(run.line, hide).map((line) => sideLine(doc, attr, s.id, line, st)));
    }
  }
  for (const f of map.fringes) {
    fringes.append(renderFringe(doc, f, bands.get(f.id)!, bridges.get(f.id) ?? [], st));
  }
  // Pedestrian fills first, under the auto ones.
  for (const r of [...roads.filter((r) => r.type === "pedestrian"),
    ...roads.filter((r) => r.type === "auto")]) {
    // Not filled under the water over its tunnel, but on islands over that water, where it
    // comes up; nor under quays over it.
    const cuts = tunnelShores(r).reverse().flatMap(({ shore, pieces }): [Point[], string][] => (isIsland(shore)
      ? [[roadOutline(shore), "white"]] : pieces.map((p): [Point[], string] => [p, "black"])));
    cuts.push(...(underQuays.get(r.id) ?? []).map((q): [Point[], string] => [q, "black"]));
    const fill = isSquare(r) ? renderSquareFill(doc, r, st) : renderStreetFill(doc, r as Street, st);
    if (cuts.length > 0) {
      (isSquare(r) ? fill : fill.lastElementChild!).setAttribute("mask", cutMask(doc, defs, r, cuts));
    }
    fills.append(fill);
    const lawn = isSquare(r) && r.lawn ? lawnOutline(r, st.streetWidth) : null;
    if (lawn) {
      fills.append(svgEl(doc, "polygon", {
        "data-square": String(r.id), points: pointsAttr(lawn), fill: st.parkFill,
        stroke: st.streetStroke, "stroke-width": STREET_STROKE_WIDTH, "stroke-linejoin": "round",
      }));
    }
  }
  for (const patch of patches) {
    fills.append(svgEl(doc, "polygon", {
      [roadAttr(patch.road)]: String(patch.road.id), points: pointsAttr(patch.area),
      fill: streetFill(patch, st), stroke: "none",
    }));
  }
  // Interchanges, over the fills of their ways: a roundabout's ring road and lawn; a
  // cloverleaf's ramps, their side lines with the ways'.
  for (const i of roundabouts) {
    const { outline, lawn, side } = i.roundabout!;
    const key = interchangeKey(i);
    fills.append(
      svgEl(doc, "polygon", { "data-interchange": key, points: pointsAttr(outline), fill: st.streetFill, stroke: "none" }),
      svgEl(doc, "polygon", {
        "data-interchange": key, points: pointsAttr(lawn), fill: st.parkFill,
        stroke: st.streetStroke, "stroke-width": STREET_STROKE_WIDTH, "stroke-linejoin": "round",
      }),
    );
    // Its outer side, broken where its ways enter it.
    const entering = [...roadPieces(i.street),
      ...("controls" in i.other ? roadPieces(i.other) : quays.find((q) => q.quay.id === i.other.id)?.pieces ?? [])];
    sides.append(...polylineOutside(side, entering).map((line) => sideLine(doc, "data-interchange", key, line, st)));
  }
  cloverleaves.forEach((i, n) => {
    const key = interchangeKey(i);
    // Its ramps' side lines end where they run into its streets, or cross another way.
    const { bands, crossed: streets } = rampBands[n];
    for (const [left, right] of bands) {
      fills.append(svgEl(doc, "polygon", {
        "data-interchange": key, points: pointsAttr([...left, ...right.slice().reverse()]),
        fill: st.streetFill, stroke: "none",
      }));
      sides.append(...[left, right].flatMap((line) => polylineOutside(line, streets))
        .map((line) => sideLine(doc, "data-interchange", key, line, st)));
    }
  });
  // Boulevards' stripes, over the fills: broken where their sides are hidden.
  for (const s of map.streets.filter((r) => r.boulevard)) {
    const line = streetPath(s);
    fills.append(...boulevardStripes(doc, "data-street", s.id, line, visibleRuns(s, line), s.width, st));
  }
  for (const { quay } of quays.filter((q) => q.quay.boulevard)) {
    for (const [shore, outer] of bands.get(quay.id)!) {
      const middle = shore.map((p, i) => lerp(p, outer[i], 0.5));
      fills.append(...boulevardStripes(doc, "data-fringe", quay.id, middle,
        polylineOutside(middle, hiders.get(quay.id)!), quay.width, st));
    }
  }
  for (const r of roads) {
    sides.append(...renderRoadSides(doc, r, (line) => visibleRuns(r, line), st));
  }
  // A quay's land side, as a street's side line: hidden where others cover it (see meetQuays).
  for (const { quay } of quays) {
    for (const [, outer] of bands.get(quay.id)!) {
      sides.append(...polylineOutside(outer, hiders.get(quay.id)!)
        .map((line) => sideLine(doc, "data-fringe", quay.id, line, st)));
    }
  }
  for (const s of map.streets.filter((r) => r.type === "railway")) {
    railways.append(renderRailway(doc, s, (line) => visibleRuns(s, line), st));
  }
  for (const [id, tunnel] of tunnels) {
    const r = map.getRoad(id)!;
    tunnelSides.append(...renderTunnel(doc, r, tunnelLayers(r, true), tunnel.covers, st));
  }
  // A label fitted into a street, waterway or fringe too narrow to read on screen is left out.
  const readable = (fontSize: number) => fontSize * zoom >= MIN_LABEL_SIZE;
  // Where labels can be read: the canvas inside the border, drawn over them.
  const edge = borderWidth(map);
  const room: Box = [edge, edge, map.width - edge, map.height - edge];
  // Street and waterway labels last.
  for (const s of map.streets.filter(labelShown)) {
    // Each label of a street is shown or left out on its own.
    for (const { texts, boxes, length, fontSize } of renderStreetLabels(doc, defs, s,
      isWater(s) ? st.waterStroke : st.labelColor, st, room)) {
      addLabel(s, texts, isWater(s) ? LABEL_RANKS.water : LABEL_RANKS.street,
        readable(fontSize) ? boxes : [], s.width * length);
    }
  }
  for (const f of map.fringes.filter(labelShown)) {
    const line = fringeLabelLine(f, shores.get(f.id)!, allShores);
    const color = f.type === "beach" ? st.beachStroke : st.labelColor;
    // Each label shown or left out on its own, as a street's (see renderStreetLabels).
    f.labels.forEach((labelPos, k) => {
      const lp = fitted(pathLabelPlacement(line, { width: f.width, labelPos }, st.fontSize), f.name, room);
      const boxes = readable(lp.fontSize) ? pathLabelBoxes(lp, labelLength(f.name, lp.fontSize)) : null;
      const text = renderPathLabel(doc, defs, "fringe", f.id, f.name, lp, color, k === 0 ? "" : `-label${k + 1}`);
      text.setAttribute("data-label", String(k));
      addLabel(f, [text], LABEL_RANKS.street, boxes ?? [], f.width * pathLength(line));
    });
  }
  // A label sticking out of the canvas, or under the border, is left out, unless forced.
  const e = 1e-6; // touching the edge is inside
  const inCanvas = (area: LabelArea) => area.boxes.flat()
    .every(([x, y]) => x >= room[0] - e && x <= room[2] + e && y >= room[1] - e && y <= room[3] + e);
  const shown = declutterLabels(labelled.map(({ area }) => (inCanvas(area) ? area : { ...area, boxes: [] })));
  const labels = svgEl(doc, "g", { class: "labels" });
  labelled.forEach((l, i) => {
    if (shown[i]) labels.append(...l.texts);
  });
  const grids = svgEl(doc, "g", { class: "grids" });
  grids.append(...map.grids.map((g) => renderGrid(doc, g)));
  if (defs.el.childElementCount > 0) svg.append(defs.el);
  svg.append(parks, water, castles, fringes, fills, sides, shorelines, railways, tunnelSides,
    buildings, landmarks, districts, labels, grids);
  const addFrame = (key: "border" | "title" | "scaleBar", el: SVGElement) => {
    if (!map.shown[key]) el.setAttribute("display", "none");
    svg.append(el);
  };
  if (map.border) addFrame("border", renderBorder(doc, map, map.border));
  if (map.title) addFrame("title", renderTitle(doc, map, map.title));
  if (map.scaleBar) addFrame("scaleBar", renderScaleBar(doc, map, map.scaleBar));
  return svg;
}

/**
 * The map's atlas pages, for the file: a group not displayed (the file stays
 * a picture of the master map in any viewer), a group per page holding its
 * border, title and scale bar drawn as a map's of its box's size, what it
 * shows and hides (see model.Shown), and one empty group per object whose
 * values (labels, a district's opacity) it sets. Null if it has none.
 */
export function renderPages(doc: Document, map: CityMap): SVGGElement | null {
  if (map.pages.length === 0) return null;
  const pages = svgEl(doc, "g", { class: "pages", display: "none" });
  for (const p of map.pages) {
    const [x1, y1, x2, y2] = p.box;
    const g = svgEl(doc, "g", {
      class: "page", "data-id": p.id, "data-name": p.name, "data-box": p.box.map(fmt).join(" "),
      ...Object.fromEntries(HIDEABLE.map((key) => [shownAttr(key), String(p.shown[key])])),
    });
    // Its canvas: its box, of the master's style, with its border.
    const canvas = { width: x2 - x1, height: y2 - y1, style: map.style, border: p.border, shown: p.shown } as CityMap;
    if (p.border) g.append(renderBorder(doc, canvas, p.border));
    if (p.title) g.append(renderTitle(doc, canvas, p.title));
    if (p.scaleBar) g.append(renderScaleBar(doc, canvas, p.scaleBar));
    for (const o of p.labels) {
      g.append(svgEl(doc, "g", {
        class: "label-override", "data-ref": `${o.ref.kind}:${o.ref.id}`,
        ...(o.labels ? { "data-label-pos": o.labels.map(fmt).join(" ") } : {}),
        ...(o.labelDx !== undefined ? { "data-label-dx": o.labelDx } : {}),
        ...(o.labelDy !== undefined ? { "data-label-dy": o.labelDy } : {}),
        ...(o.labelMode !== undefined ? { "data-label-mode": o.labelMode ?? "auto" } : {}),
        ...(o.opacity !== undefined ? { "data-opacity": o.opacity } : {}),
      }));
    }
    pages.append(g);
  }
  return pages;
}

/**
 * The border: a white band along the canvas edges, inside them, outlined on
 * both sides; the outer line inside the canvas too.
 */
function renderBorder(doc: Document, map: CityMap, b: Border): SVGPathElement {
  const rect = (inset: number) => {
    const [x1, y1, x2, y2] = [inset, inset, map.width - inset, map.height - inset].map(fmt);
    return `M${x1} ${y1}H${x2}V${y2}H${x1}Z`;
  };
  return svgEl(doc, "path", {
    class: "border", "data-border": "1", "data-width": b.width,
    d: rect(BORDER_STROKE_WIDTH / 2) + rect(b.width),
    fill: BORDER_FILL, "fill-rule": "evenodd",
    stroke: BORDER_COLOR, "stroke-width": BORDER_STROKE_WIDTH,
  });
}

/**
 * The title: its text, and its subtitle, if any, centred under it in a
 * smaller font (SUBTITLE_SCALE, SUBTITLE_GAP below), in a framed box filled
 * in the land color if enclosed, TITLE_MARGIN font sizes in from the canvas
 * edges it is placed by (and from the border), its box TITLE_PADDING font
 * sizes round the lines, enclosed or not.
 */
function renderTitle(doc: Document, map: CityMap, t: Title): SVGGElement {
  const g = svgEl(doc, "g", {
    class: "title", "data-title": "1", "data-text": t.text,
    ...(t.subtitle ? { "data-subtitle": t.subtitle } : {}),
    "data-vertical": t.vertical, "data-horizontal": t.horizontal,
    "data-enclosed": String(t.enclosed), "data-font-size": t.fontSize, "data-color": t.color,
  });
  const f = t.fontSize;
  const pad = TITLE_PADDING * f;
  const sub = t.subtitle ? SUBTITLE_SCALE * f : 0;
  // Estimated, not measured: the frame, kept in the file, is the same on every machine.
  const w = Math.max(estimatedLength(t.text, f), t.subtitle ? estimatedLength(t.subtitle, sub) : 0) + 2 * pad;
  const h = f + (t.subtitle ? SUBTITLE_GAP * f + sub : 0) + 2 * pad;
  const [x, y] = slotCorner(map, t, w, h, f);
  if (t.enclosed) {
    g.append(svgEl(doc, "rect", {
      "data-title": "1", x, y, width: w, height: h,
      fill: map.style.landColor, stroke: BORDER_COLOR, "stroke-width": TITLE_FRAME_WIDTH,
    }));
  }
  const line = (content: string, at: number, fontSize: number) => {
    const text = svgEl(doc, "text", {
      "data-title": "1", x: x + w / 2, y: at,
      "text-anchor": "middle", "dominant-baseline": "central",
      "font-family": FONT_FAMILY, "font-size": fontSize, fill: t.color,
    });
    text.textContent = content;
    g.append(text);
  };
  line(t.text, y + pad + f / 2, f);
  if (t.subtitle) line(t.subtitle, y + pad + f + SUBTITLE_GAP * f + sub / 2, sub);
  return g;
}

/**
 * The top left corner of a box w by h placed at the canvas edges as the title
 * or scale bar is: TITLE_MARGIN font sizes in from them, and from the border.
 */
function slotCorner(
  map: CityMap, { vertical, horizontal }: Pick<Title, "vertical" | "horizontal">, w: number, h: number,
  fontSize: number,
): Point {
  const inset = borderWidth(map) + TITLE_MARGIN * fontSize;
  const x = horizontal === "left" ? inset : horizontal === "right" ? map.width - inset - w : (map.width - w) / 2;
  return [x, vertical === "top" ? inset : map.height - inset - h];
}

/** A length in meters as the scale bar marks it: in km from 1000 m. */
export function lengthText(meters: number): string {
  return meters >= 1000 ? `${+(meters / 1000).toFixed(6)} km` : `${+meters.toFixed(3)} m`;
}

/**
 * The scale bar: a bar of its length in meters, on the map's scale, in SCALE_BAR_PARTS parts black and
 * white in turn, marked "0" over its start and its length in meters over its
 * end, in a framed box filled in the land color, placed at the canvas edges
 * as the title is (see renderTitle).
 */
function renderScaleBar(doc: Document, map: CityMap, s: ScaleBar): SVGGElement {
  const g = svgEl(doc, "g", {
    class: "scale-bar", "data-scale-bar": "1", "data-length": s.length,
    "data-vertical": s.vertical, "data-horizontal": s.horizontal,
  });
  const f = SCALE_BAR_FONT_SIZE;
  const pad = TITLE_PADDING * f;
  const end = lengthText(s.length);
  const length = toPixels(s.length, map.style); // kept in meters, drawn on the map's scale
  // The marks are centred over the bar's ends: half of each sticks out of it.
  const [left, right] = [estimatedLength("0", f) / 2, estimatedLength(end, f) / 2]; // as the title's
  const barHeight = SCALE_BAR_HEIGHT * f;
  const [w, h] = [left + length + right + 2 * pad, f + barHeight + 2 * pad];
  const [x, y] = slotCorner(map, s, w, h, f);
  g.append(svgEl(doc, "rect", {
    "data-scale-bar": "1", x, y, width: w, height: h,
    fill: map.style.landColor, stroke: BORDER_COLOR, "stroke-width": TITLE_FRAME_WIDTH,
  }));
  const [x0, barY] = [x + pad + left, y + pad + f];
  const part = length / SCALE_BAR_PARTS;
  for (let i = 0; i < SCALE_BAR_PARTS; i++) {
    g.append(svgEl(doc, "rect", {
      "data-scale-bar": "1", x: x0 + i * part, y: barY, width: part, height: barHeight,
      fill: i % 2 === 0 ? BORDER_COLOR : BORDER_FILL, stroke: BORDER_COLOR, "stroke-width": 1,
    }));
  }
  for (const [mark, at] of [["0", x0], [end, x0 + length]] as const) {
    const text = svgEl(doc, "text", {
      "data-scale-bar": "1", x: at, y: y + pad + f / 2,
      "text-anchor": "middle", "dominant-baseline": "central",
      "font-family": FONT_FAMILY, "font-size": f, fill: BORDER_COLOR,
    });
    text.textContent = mark;
    g.append(text);
  }
  return g;
}

/** A street grid's main shape: its polygon, not drawn; its streets are drawn as streets. */
function renderGrid(doc: Document, g: Grid): SVGPolygonElement {
  const el = svgEl(doc, "polygon", {
    class: "grid",
    "data-grid": String(g.id),
    "data-type": g.type,
    "data-dx": g.dx, "data-dy": g.dy, "data-angle": g.angle,
    "data-counts": g.counts.join(" "),
    "data-width": g.width,
    "data-randomness": g.randomness,
    "data-winding": g.winding,
    "data-seed": String(g.seed),
    "data-streets": g.streets.join(" "),
    points: pointsAttr(g.points), fill: "none", stroke: "none",
  });
  if (g.pedestrian) el.setAttribute("data-pedestrian", "true");
  if (g.water) el.setAttribute("data-water", "true");
  return el;
}

/** How far onto its land a quay's shoreline side is tested for water under it, map px. */
const QUAY_PROBE = 1e-4;

/**
 * Where quays pass over water other than that they run along, by a bridge:
 * per id of quay, the runs of its shoreline side over that water, drawn as a
 * bridge's side. The water's shorelines are hidden under the quay. It passes
 * over water where that lies topmost, of the water and islands (see
 * geometry.shoreLayers), just inside its land side: so not over the water
 * an island it runs along lies in.
 */
function quayBridges(
  map: CityMap, bands: Map<number, Band[]>, shores: Shore[], hiders: Map<number, Point[][]>,
): Map<number, Point[][]> {
  const bridges = new Map<number, Point[][]>();
  for (const f of map.fringes.filter((q) => q.type === "quay")) {
    const pieces = bands.get(f.id)!.flatMap(bandPieces);
    if (pieces.length === 0) continue;
    const box = boundingBox(pieces.flat());
    const near = shores.filter((s) => boxesOverlap(box, roadBox(s)))
      .sort((a, b) => b.id - a.id);
    // Its shoreline side, moved a hair onto its land, so as not to lie on the shoreline.
    const probes = bands.get(f.id)!.map(([shore]) => offsetPolyline(shore, QUAY_PROBE));
    const lines: Point[][] = [];
    for (const w of near) {
      if (isIsland(w) || f.via.some(([id]) => id === w.id)) continue;
      const layers = near.map((s) => ({ pieces: roadPieces(s), keep: s === w }));
      const over = probes.flatMap((probe) => partsByLayer(probe, layers, false));
      if (over.length === 0) continue;
      lines.push(...over);
      hiders.get(w.id)!.push(...pieces);
    }
    bridges.set(f.id, lines);
  }
  return bridges;
}

/** How far (map px) the pieces of a way at a junction reach out of its box (see piecesAt). */
const JUNCTION_MARGIN = 1;

/**
 * The convex pieces of way w acting at junction j of w and `other`: all of
 * them, if the pair meets there only; else those taking part in it (sharing
 * some of its area), cut to its box, a hair larger, so that a long piece of
 * a straight way reaching to another junction of the pair does not act
 * there too.
 */
function piecesAt(pieces: Point[][], j: Junction, w: Way, other: Way, layout: MapLayout): Point[][] {
  return layout.count(w, other) > 1 ? piecesNear(pieces, j) : pieces;
}

function piecesNear(pieces: Point[][], j: Junction): Point[][] {
  const [x1, y1, x2, y2] = boundingBox(j.areas.flat());
  const m = JUNCTION_MARGIN;
  const box: Point[] = [[x1 - m, y1 - m], [x2 + m, y1 - m], [x2 + m, y2 + m], [x1 - m, y2 + m]];
  return pieces
    .filter((p) => boxesOverlap([x1, y1, x2, y2], pieceBox(p)) && sharedParts([p], j.areas).length > 0)
    .map((p) => convexIntersection(p, box))
    .filter((p) => p.length >= 3);
}

/** Boxes of convex pieces, computed once a piece (see piecesNear). */
const pieceBoxes = new WeakMap<Point[], ReturnType<typeof boundingBox>>();

function pieceBox(p: Point[]): ReturnType<typeof boundingBox> {
  let box = pieceBoxes.get(p);
  if (!box) pieceBoxes.set(p, box = boundingBox(p));
  return box;
}

/**
 * Where quays meet streets, railways, squares and one another (see
 * findJunctions), as streets meet, at each junction as they meet there (see
 * MapLayout.upper): unless a way passes over the quay, its side lines (a
 * railway's line) are hidden on the quay there; unless the quay passes over
 * a street or square, the quay's land side is hidden on it (a railway hides
 * none). Quays meeting hide each other's land side. Under a quay, a way's
 * fill is cut out too, so that the quay shows: returned, per id of way, as
 * the quay's pieces over it there. Where a pedestrian way crosses a quay
 * open to traffic, the crossing is filled auto (patches).
 */
function meetQuays(
  quays: QuayPieces[], hiders: Map<number, Point[][]>, patches: Patch[], layout: MapLayout,
): Map<number, Point[][]> {
  const under = new Map<number, Point[][]>();
  for (const { quay } of quays) hiders.set(quay.id, []);
  quays.forEach((a, i) => {
    for (const b of quays.slice(i + 1)) {
      if (sharedParts(a.pieces, b.pieces).length === 0) continue;
      hiders.get(a.quay.id)!.push(...b.pieces);
      hiders.get(b.quay.id)!.push(...a.pieces);
    }
  });
  const pieces = new Map(quays.map((q) => [q.quay.id, q.pieces]));
  for (const j of layout.junctions) {
    for (const [x, y] of j.pairs) {
      const [quay, r] = pieces.has(x.id) ? [x, y] : [y, x];
      if (!pieces.has(quay.id) || pieces.has(r.id) || isWater(r)) continue;
      const quayHere = piecesAt(pieces.get(quay.id)!, j, quay, r, layout);
      const roadHere = piecesAt(roadPieces(r as Road), j, r, quay, layout);
      const top = layout.upper(j, r, quay);
      if (top !== quay.id && r.type !== "railway") hiders.get(quay.id)!.push(...roadHere);
      if (top === r.id) continue;
      hiders.get(r.id)!.push(...quayHere);
      if (top === null && r.type === "pedestrian" && !(quay as Fringe).pedestrian) {
        for (const area of sharedAreas(roadHere, quayHere)) patches.push({ road: r as Road, area, type: "auto" });
      }
      if (top === quay.id) under.set(r.id, [...(under.get(r.id) ?? []), ...quayHere]);
    }
  }
  return under;
}

/** Attribute every shape of a street, square or water carries its id in. */
function roadAttr(r: Road): string {
  return `data-${roadKind(r)}`;
}

/**
 * How streets, squares and water overlap where they meet. hiders: per id,
 * the convex pieces of others that hide its side lines, railway line or
 * shorelines: all it meets, except those it passes over, and water. A
 * railway hides no street's sides nor shorelines: under it they go on, over
 * it they cut it. Water hides no shoreline (see geometry.shoreRuns), nor a
 * way in a tunnel under it: that is left to the tunnel's layers, as islands
 * over the water bring it up. patches: junction areas where a pedestrian
 * street passes over an auto one, so filled pedestrian (see Patch). tunnels:
 * per id of a street or railway in a tunnel, the water over it, and the
 * streets and squares over it there. Each junction of a pair as they meet
 * there (see MapLayout.upper), by their pieces taking part in it.
 */
function streetOverlaps(streets: Road[], layout: MapLayout): {
  hiders: Map<number, Point[][]>;
  patches: Patch[];
  tunnels: Map<number, Tunnel>;
} {
  const hiders = new Map<number, Point[][]>(streets.map((s) => [s.id, []]));
  const patches: Patch[] = [];
  const tunnels = new Map<number, Tunnel>();
  // Per id, pieces of the streets and squares passing over it.
  const covers = new Map<number, Point[][]>(streets.map((s) => [s.id, []]));
  const roads = new Set<Way>(streets);
  for (const j of layout.junctions) {
    for (const [a, b] of j.pairs) {
      if (!roads.has(a) || !roads.has(b)) continue; // quays: see meetQuays
      const upper = layout.upper(j, a, b);
      const [ra, rb] = [a as Road, b as Road];
      const [piecesA, piecesB] = [piecesAt(roadPieces(ra), j, a, b, layout), piecesAt(roadPieces(rb), j, b, a, layout)];
      if (upper !== a.id && !isWater(b) && !(b.type === "railway" && a.type !== "railway")) {
        hiders.get(a.id)!.push(...piecesB);
      }
      if (upper !== b.id && !isWater(a) && !(a.type === "railway" && b.type !== "railway")) {
        hiders.get(b.id)!.push(...piecesA);
      }
      const [top, bottom] = upper === a.id ? [ra, rb] : [rb, ra];
      if (upper !== null && top.type === "pedestrian" && bottom.type === "auto") {
        for (const area of sharedAreas(piecesA, piecesB)) patches.push({ road: top, area, type: "pedestrian" });
      }
      if (upper === null) continue;
      const [topPieces, bottomPieces] = upper === a.id ? [piecesA, piecesB] : [piecesB, piecesA];
      if (!isWater(top) && top.type !== "railway") covers.get(bottom.id)!.push(...topPieces);
      const under = isWater(top) && !isWater(bottom) ? sharedParts(bottomPieces, topPieces) : [];
      if (under.length > 0) {
        const tunnel = tunnels.get(bottom.id) ?? { waters: [], covers: [] };
        tunnel.waters.push({ shore: top, pieces: under });
        tunnels.set(bottom.id, tunnel);
      }
    }
  }
  for (const [id, tunnel] of tunnels) tunnel.covers = covers.get(id)!;
  return { hiders, patches, tunnels };
}

/**
 * Where a street or railway goes under water: the water over it, where it
 * covers it at those junctions, and the pieces of streets and squares
 * passing over the street.
 */
interface Tunnel {
  waters: { shore: Road; pieces: Point[][] }[];
  covers: Point[][];
}

/**
 * A junction area of a street or square filled other than it, over all
 * fills: as the type given, auto or pedestrian.
 */
interface Patch {
  road: Road;
  area: Point[];
  type: SquareType;
}

function streetFill(s: { type: string }, st: MapStyle): string {
  return s.type === "pedestrian" ? st.pedestrianFill : st.streetFill;
}

/**
 * A mask that hides a street's or square's fill where the outlines painted
 * black in turn cover it, and shows it again where those painted white over
 * them do: the water over its tunnel, the islands over that water, where it
 * comes up, and the quays over it; so that what lies there shows.
 */
function cutMask(doc: Document, defs: Defs, r: Road, cuts: [Point[], string][]): string {
  const id = defs.id(`cut-mask-${r.id}`);
  const [x1, y1, x2, y2] = roadBox(r);
  const box = { x: x1 - 1, y: y1 - 1, width: x2 - x1 + 2, height: y2 - y1 + 2 };
  const mask = svgEl(doc, "mask", { id, maskUnits: "userSpaceOnUse", ...box });
  mask.append(svgEl(doc, "rect", { ...box, fill: "white" }));
  for (const [outline, fill] of cuts) {
    mask.append(svgEl(doc, "polygon", { points: pointsAttr(outline), fill }));
  }
  defs.el.append(mask);
  return `url(#${id})`;
}

/**
 * Where a street or railway goes under water: its sides, dashed in the water
 * color, where the water over its tunnel lies topmost (`layers`: see
 * partsByLayer), not on islands over it; except under the streets and
 * squares passing over it (`covers`).
 */
function renderTunnel(
  doc: Document, r: Road, layers: LineLayer[], covers: Point[][], st: MapStyle,
): SVGPolylineElement[] {
  return roadSides(r)
    .flatMap((side) => partsByLayer(side, layers, false))
    .flatMap((run) => polylineOutside(run, covers))
    .map((run) => svgEl(doc, "polyline", {
      [roadAttr(r)]: String(r.id), points: pointsAttr(run), fill: "none",
      stroke: st.waterStroke, "stroke-width": STREET_STROKE_WIDTH,
      "stroke-dasharray": TUNNEL_DASHES,
    }));
}

/**
 * A waterway's, basin's or sea's main shape: its fill. Its outline is drawn
 * with the shorelines.
 */
function renderWater(doc: Document, w: Road, st: MapStyle): SVGElement {
  const paint = { fill: st.waterFill, stroke: "none" };
  if ("controls" in w) {
    const g = streetGroup(doc, w);
    g.append(svgEl(doc, "polygon", {
      "data-street": String(w.id), points: pointsAttr(streetOutline(w)), ...paint,
    }));
    return g;
  }
  if (w.type === "sea") return renderSeashore(doc, w as Sea, st.waterFill);
  const basin = w as Basin;
  return svgEl(doc, "polygon", { ...shapedAttrs("basin", basin), ...paint });
}

/**
 * A seashore's main shape: its fill, in the color given (of water or of
 * land). Land has data-type="land"; a sea, of files of older versions too,
 * none.
 */
function renderSeashore(doc: Document, sea: Sea, fill: string): SVGPolygonElement {
  const attrs = areaAttrs("sea", sea);
  attrs["data-points"] = pointsAttr(sea.points);
  attrs["data-clockwise"] = String(sea.clockwise);
  if (sea.type === "land") attrs["data-type"] = "land";
  return svgEl(doc, "polygon", { ...attrs, points: pointsAttr(seaOutline(sea)), fill, stroke: "none" });
}

/**
 * An island's main shape: its fill, in the land color. Its shoreline is drawn
 * with the water's. A peninsula or hill has its data-type; an island, of
 * files of older versions too, none.
 */
function renderIsland(doc: Document, i: Island, st: MapStyle): SVGPolygonElement {
  const attrs = shapedAttrs("island", i);
  if (i.type !== "island") attrs["data-type"] = i.type;
  return svgEl(doc, "polygon", { ...attrs, fill: st.landColor, stroke: "none" });
}

/** A hill's shade is as wide as this share of the smaller side of its box. */
const HILL_SHADE = 0.08;
const HILL_SHADE_OPACITY = 0.25;

/**
 * A hill's shade, lit from the upper left: a soft dark band inside its
 * outline, widest along its lower right sides, none along the upper left.
 * Its outline is stroked, shifted up left, blurred and clipped to the hill.
 * Clicks pass through it.
 */
function renderHillShade(doc: Document, defs: Defs, h: Island): SVGGElement {
  const outline = roadOutline(h);
  const [x0, y0, x1, y1] = boundingBox(outline);
  const w = HILL_SHADE * Math.min(x1 - x0, y1 - y0);
  const [clipId, blurId] = [defs.id(`hill-clip-${h.id}`), defs.id(`hill-blur-${h.id}`)];
  const clip = svgEl(doc, "clipPath", { id: clipId });
  clip.append(svgEl(doc, "polygon", { points: pointsAttr(outline) }));
  // The filter's region holds the whole blurred stroke.
  const blur = svgEl(doc, "filter", {
    id: blurId, filterUnits: "userSpaceOnUse",
    x: fmt(x0 - 4 * w), y: fmt(y0 - 4 * w), width: fmt(x1 - x0 + 8 * w), height: fmt(y1 - y0 + 8 * w),
  });
  blur.append(svgEl(doc, "feGaussianBlur", { stdDeviation: fmt(w / 2) }));
  defs.el.append(clip, blur);
  const g = svgEl(doc, "g", {
    class: "hill-shade", "data-island": String(h.id), "clip-path": `url(#${clipId})`,
    "pointer-events": "none",
  });
  g.append(svgEl(doc, "polygon", {
    points: pointsAttr(outline.map(([x, y]): Point => [x - w, y - w])),
    fill: "none", stroke: "#000000", "stroke-width": fmt(2 * w), "stroke-linejoin": "round",
    opacity: HILL_SHADE_OPACITY, filter: `url(#${blurId})`,
  }));
  return g;
}

/**
 * A shoreline end as "water,side,pos": the position finer than fmt, as a
 * shoreline may be long.
 */
function shoreEndAttr({ water, side, pos }: ShoreEnd): string {
  return `${water},${side},${Math.round(pos * 1e6) / 1e6}`;
}

/**
 * A quay, beach or thicket: its main shape, an invisible outline of all its bands to
 * click and mark it by; then, per band of it (see geometry.fringeBands), its
 * fill and its outer border. Its inner border is the shoreline, drawn with
 * the water's; where a quay passes over other water by a bridge (`bridges`),
 * it is drawn as the bridge's side.
 */
function renderFringe(
  doc: Document, f: Fringe, bands: Band[], bridges: Point[][], st: MapStyle,
): SVGGElement {
  const g = svgEl(doc, "g", {
    class: "fringe",
    "data-id": String(f.id),
    "data-name": f.name,
    "data-type": f.type,
    "data-from": shoreEndAttr(f.from),
    "data-to": shoreEndAttr(f.to),
    "data-via": f.via.map(([w, s]) => `${w},${s}`).join(" "),
    "data-width": f.width,
    "data-label-pos": f.labels.map(fmt).join(" "),
    ...labelModeAttr(f),
  });
  for (const [key, value] of Object.entries(meetingsAttr(f))) g.setAttribute(key, value);
  if (f.boulevard) g.setAttribute("data-boulevard", "true");
  if (f.pedestrian) g.setAttribute("data-pedestrian", "true");
  const id = String(f.id);
  g.append(svgEl(doc, "path", {
    class: "hit", "data-fringe": id,
    d: bands.map((band) => `${pathData(bandOutline(band))}Z`).join(""),
    fill: "none", stroke: "none",
  }));
  // A thicket is painted as a park.
  const [fill, stroke, strokeWidth] = f.type === "quay"
    ? [f.pedestrian ? st.pedestrianFill : st.streetFill, st.streetStroke, STREET_STROKE_WIDTH]
    : f.type === "beach" ? [st.beachFill, st.beachStroke, STREET_STROKE_WIDTH]
      : [st.parkFill, st.parkLabelColor, PARK_STROKE_WIDTH];
  for (const band of bands) {
    g.append(svgEl(doc, "polygon", {
      "data-fringe": id, points: pointsAttr(bandOutline(band)), fill, stroke: "none",
    }));
    // A quay's land side is drawn with the side lines of streets (see renderMap).
    if (f.type !== "quay") {
      g.append(svgEl(doc, "polyline", {
        "data-fringe": id, points: pointsAttr(band[1]), fill: "none",
        stroke, "stroke-width": strokeWidth,
      }));
    }
  }
  g.append(...bridges.map((line) => sideLine(doc, "data-fringe", f.id, line, st)));
  return g;
}

/** The street's main shape, holding its model values. */
function streetGroup(doc: Document, s: Street): SVGGElement {
  const attrs: Record<string, string | number> = {
    class: "street",
    "data-id": String(s.id),
    "data-name": s.name,
    "data-type": s.type,
    "data-points": pointsAttr(s.points),
    "data-width": s.width,
    "data-label-pos": s.labels.map(fmt).join(" "),
    ...labelModeAttr(s),
  };
  if (s.controls.length > 0) attrs["data-controls"] = s.controls.join(" ");
  if (s.ring) attrs["data-ring"] = "true";
  if (s.closed) attrs["data-closed"] = "true";
  if (s.boulevard) attrs["data-boulevard"] = "true";
  Object.assign(attrs, meetingsAttr(s));
  return svgEl(doc, "g", attrs);
}

/**
 * data-meetings of a way keeping meetings (see model.Meeting), if it keeps
 * any: "other,at,upper" each, upper "-" for a crossing, then its
 * interchange and a cloverleaf's radius, if any.
 */
function meetingsAttr(w: Way): Record<string, string> {
  const all = meetingsOf(w);
  if (all.length === 0) return {};
  return {
    "data-meetings": all.map((m) => [
      m.with, m.at, m.upper ?? "-", ...(m.interchange ? [m.interchange] : []),
      ...(m.radius === undefined ? [] : [fmt(m.radius)]),
    ].join(",")).join(" "),
  };
}

function renderStreetFill(doc: Document, s: Street, st: MapStyle): SVGGElement {
  const g = streetGroup(doc, s);
  g.append(svgEl(doc, "polygon", {
    "data-street": String(s.id),
    points: pointsAttr(streetOutline(s)), fill: streetFill(s, st), stroke: "none",
  }));
  return g;
}

/** A boulevard's stripe is this share of its way's width. */
export const BOULEVARD_STRIPE = 1 / 3;

/**
 * A boulevard's stripe along the runs of its way's middle `line` that show:
 * painted as a park, its ends rounded and kept a stripe's width short of
 * the run's ends, so as not to reach into a way crossing it at an angle of
 * 30° or more. A run too short for that has none. A closed line shown whole
 * is a ring.
 */
function boulevardStripes(
  doc: Document, attr: string, id: number, line: Point[], runs: Point[][], width: number, st: MapStyle,
): SVGElement[] {
  const near = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
  const closed = line.length > 2 && near(line[0], line[line.length - 1]);
  const r = (width * BOULEVARD_STRIPE) / 2;
  const paint = { [attr]: String(id), ...parkPaint(st) };
  if (runs.length === 0) return [];
  const [first, last] = [runs[0], runs[runs.length - 1]];
  if (closed && runs.length === 1 && near(first[0], last[last.length - 1])) {
    const d = [offsetPolyline(first, r), offsetPolyline(first, -r)].map((ring) => `${pathData(ring)}Z`).join("");
    return [svgEl(doc, "path", { d, "fill-rule": "evenodd", ...paint })];
  }
  // A closed line's run over its seam comes as two: one again.
  if (closed && runs.length > 1 && near(first[0], line[0]) && near(last[last.length - 1], line[0])) {
    runs = [[...last, ...first.slice(1)], ...runs.slice(1, -1)];
  }
  const gap = 2 * r;
  return runs.flatMap((run) => {
    const length = pathLength(run);
    if (length <= 2 * gap) return [];
    const outline = stripeOutline(subPath(run, gap / length, 1 - gap / length), r);
    return [svgEl(doc, "polygon", { points: pointsAttr(outline), ...paint })];
  });
}

/** The sides of a street or square: the runs `show` gives of each. */
function renderRoadSides(
  doc: Document, r: Road, show: (line: Point[]) => Point[][], st: MapStyle,
): SVGPolylineElement[] {
  return roadSides(r).flatMap(show).map((run) => sideLine(doc, roadAttr(r), r.id, run, st));
}

/** A run of a street's side line, shoreline or the like, of the object `attr` and `id` name. */
function sideLine(doc: Document, attr: string, id: number | string, line: Point[], st: MapStyle): SVGPolylineElement {
  return svgEl(doc, "polyline", {
    [attr]: String(id), points: pointsAttr(line), fill: "none",
    stroke: st.streetStroke, "stroke-width": STREET_STROKE_WIDTH,
  });
}

/** A square's main shape: its fill; its outline is drawn with the street sides. */
function renderSquareFill(doc: Document, q: Square, st: MapStyle): SVGPolygonElement {
  const attrs = shapedAttrs("square", q);
  attrs["data-type"] = q.type;
  if (q.lawn) attrs["data-lawn"] = "true";
  return svgEl(doc, "polygon", { ...attrs, ...meetingsAttr(q), fill: streetFill(q, st), stroke: "none" });
}

/** A building: its main shape, then its landmark icon, if any, in its centre, unless icons are hidden. */
function renderBuilding(doc: Document, b: Building, st: MapStyle, iconShown: boolean): SVGElement[] {
  const attrs = shapedAttrs("building", b);
  if (b.icon) attrs["data-icon"] = b.icon;
  const shapes: SVGElement[] = [svgEl(doc, "polygon", {
    ...attrs, fill: st.buildingFill, stroke: st.streetStroke,
    "stroke-width": STREET_STROKE_WIDTH, "stroke-linejoin": "round",
  })];
  if (b.icon && iconShown) {
    const [cx, cy] = areaCenter(b); // as its label is placed from
    shapes.push(svgEl(doc, "path", {
      "data-building": String(b.id), d: LANDMARK_ICONS[b.icon],
      transform: `translate(${fmt(cx)} ${fmt(cy)})`,
      fill: st.landmarkColor, "fill-rule": "evenodd",
    }));
  }
  return shapes;
}

/** A railway station: a rectangular building; its railways are drawn as railways. */
function renderStation(doc: Document, s: Station, st: MapStyle): SVGPolygonElement {
  return svgEl(doc, "polygon", {
    ...areaAttrs("station", s),
    "data-sides": String(s.sides),
    "data-railways": s.railways.join(" "),
    fill: st.buildingFill, stroke: st.streetStroke,
    "stroke-width": STREET_STROKE_WIDTH, "stroke-linejoin": "round",
  });
}

/**
 * A city block: its main shape, its outline, not drawn, holding its values
 * (data-points its polygon, data-building-depth its depth, map px); then its
 * buildings (see blocks.blockBuildings), drawn as buildings, a ring with its
 * hole. A suburban block's outline is filled as a park and its plots are
 * outlined in thin lines (see blocks.suburbanPlots), under its houses.
 */
function renderBlock(doc: Document, b: Block, st: MapStyle): SVGElement[] {
  const id = String(b.id);
  const suburban = b.pattern === "suburban";
  const main = svgEl(doc, "polygon", {
    ...areaAttrs("block", b),
    "data-pattern": b.pattern,
    "data-chamfered": String(b.chamfered),
    "data-randomness": b.randomness, "data-seed": String(b.seed),
    "data-count": b.count, "data-building-depth": fmt(b.depth), "data-spacing": b.spacing,
    "data-rows": b.rows, "data-columns": b.columns,
    "data-shift": `${fmt(b.shift[0])} ${fmt(b.shift[1])}`, "data-angle": b.angle,
    "data-offset": b.offset,
    "data-points": pointsAttr(b.points),
    points: pointsAttr(blockOutline(b)), fill: suburban ? st.parkFill : "none", stroke: "none",
  });
  const ring = (points: Point[]) => `${pathData(points)}Z`;
  const plots = suburban
    ? [svgEl(doc, "path", {
      "data-block": id, d: suburbanPlots(b, st).map(ring).join(""), fill: "none",
      stroke: st.parkLabelColor, "stroke-width": PARK_STROKE_WIDTH, "stroke-linejoin": "round",
    })]
    : [];
  return [main, ...plots, ...blockBuildings(b, st).map((bb) => svgEl(doc, "path", {
    "data-block": id, d: ring(bb.outline) + (bb.hole ? ring(bb.hole) : ""), "fill-rule": "evenodd",
    fill: st.buildingFill, stroke: st.streetStroke,
    "stroke-width": STREET_STROKE_WIDTH, "stroke-linejoin": "round",
  }))];
}

/**
 * A castle of the parts (see geometry.castleParts): its main shape, the fill
 * of its own polygon (corners cut under round towers), then the fills of its
 * towers, all in the land color;
 * then its walls (see geometry.castleWalls).
 */
function renderCastle(doc: Document, c: Castle, parts: Point[][], st: MapStyle): SVGElement[] {
  const attrs = shapedAttrs("castle", c);
  attrs["data-towers"] = c.towers;
  attrs["data-protrusion"] = String(c.protrusion);
  const id = String(c.id);
  const paint = { fill: st.landColor, stroke: "none" };
  return [
    svgEl(doc, "polygon", { ...attrs, points: pointsAttr(parts[0]), ...paint }),
    ...parts.slice(1).map((tower) => svgEl(doc, "polygon", {
      "data-castle": id, points: pointsAttr(tower), ...paint,
    })),
    ...castleWalls(parts).map((wall) => svgEl(doc, "polyline", {
      "data-castle": id, points: pointsAttr(wall), fill: "none",
      stroke: CASTLE_WALL_COLOR, "stroke-width": CASTLE_WALL_WIDTH,
      "stroke-linejoin": "round", "stroke-linecap": "round",
    })),
  ];
}

/**
 * A railway: its main shape holds an invisible band to click it by, then the
 * visible runs of its line (as `show` gives them), each a thin line and a
 * dashed wide one (the ties).
 */
function renderRailway(
  doc: Document, s: Street, show: (line: Point[]) => Point[][], st: MapStyle,
): SVGGElement {
  const g = streetGroup(doc, s);
  const id = String(s.id);
  g.append(svgEl(doc, "polygon", {
    "data-street": id, points: pointsAttr(streetOutline(s)), fill: "none", stroke: "none",
  }));
  for (const run of show(streetPath(s))) {
    const points = pointsAttr(run);
    g.append(
      svgEl(doc, "polyline", {
        "data-street": id, points, fill: "none",
        stroke: st.railwayColor, "stroke-width": RAILWAY_LINE_WIDTH,
      }),
      svgEl(doc, "polyline", {
        "data-street": id, points, fill: "none",
        stroke: st.railwayColor, "stroke-width": RAILWAY_TIE_LENGTH,
        "stroke-dasharray": `${fmt(RAILWAY_TIE_WIDTH)} ${fmt(RAILWAY_TIE_SPACING)}`,
      }),
    );
  }
  return g;
}

function pathData(points: Point[]): string {
  return `M${points.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join("L")}`;
}

/**
 * A street's labels, one per position of s.labels, inside it, in the font
 * size that fits it: a straight street's is rotated along it; another's bends
 * along it. A ring's label is 2 alike, on opposite sides: at its position and
 * half the ring further, shown or left out together. Each text carries the
 * index of its label in data-label. Sized down if a little too long for its
 * room, on the street and inside `room` (see fittedFontSize). With the boxes
 * the text covers (none if it runs past an end of the street) and the
 * street's length.
 */
function renderStreetLabels(
  doc: Document, defs: Defs, s: Street, color: string, st: MapStyle, room: Box,
): { texts: SVGTextElement[]; boxes: Point[][]; length: number; fontSize: number }[] {
  return s.labels.map((pos, k) => {
    const label = renderStreetLabel(doc, defs, s, color, st, room, pos, k);
    for (const text of label.texts) text.setAttribute("data-label", String(k));
    return label;
  });
}

/**
 * Label k of the street, at `pos` along it (see renderStreetLabels), sized
 * down if a little too long for its room (see fittedFontSize).
 */
function renderStreetLabel(
  doc: Document, defs: Defs, s: Street, color: string, st: MapStyle, room: Box, pos: number, k: number,
): { texts: SVGTextElement[]; boxes: Point[][]; length: number; fontSize: number } {
  if (isStraight(s)) {
    const at = labelPlacement(s, st.fontSize, pos);
    const lp = { ...at, fontSize: fittedFontSize(s.points, pos, s.name, at.fontSize, room) };
    const text = renderLabel(doc, "street", s.id, s.name, lp.x, lp.y, lp.fontSize, color);
    text.setAttribute("transform", `rotate(${fmt(lp.angle)} ${fmt(lp.x)} ${fmt(lp.y)})`);
    const length = labelLength(s.name, lp.fontSize);
    // Of the text, only what lies along the street (see pathLabelBoxes).
    const along = pathLabelBoxes({ path: s.points, pos, fontSize: lp.fontSize }, length);
    return {
      texts: [text],
      boxes: along ? [labelBox([lp.x, lp.y], length, lp.fontSize, lp.angle)] : [],
      length: pathLength(s.points),
      fontSize: lp.fontSize,
    };
  }
  const placements = (s.ring ? [pos, (pos + 0.5) % 1] : [pos])
    .map((p) => fitted(curvedLabelPlacement(s, st.fontSize, p), s.name, room));
  const boxes = placements.map((lp) => pathLabelBoxes(lp, labelLength(s.name, lp.fontSize)));
  // The first label's paths keep the ids of files of older versions, of one label.
  const part = k === 0 ? "" : `-label${k + 1}`;
  return {
    texts: placements.map((lp, i) => renderPathLabel(doc, defs, "street", s.id, s.name, lp, color,
      i === 0 ? part : `${part}-2`)),
    boxes: boxes.every((b) => b !== null) ? boxes.flat() as Point[][] : [],
    length: placements.reduce((sum, lp) => sum + pathLength(lp.path), 0),
    fontSize: placements[0].fontSize,
  };
}

/** The label bent along a line, sized down if a little too long for its room (see fittedFontSize). */
function fitted(lp: CurvedLabelPlacement, name: string, room: Box): CurvedLabelPlacement {
  return { ...lp, fontSize: fittedFontSize(lp.path, lp.pos, name, lp.fontSize, room) };
}

/**
 * A label bent along a line, of a curved street or a fringe; `part` tells
 * apart the paths of an object's labels, if it has more than one.
 */
function renderPathLabel(
  doc: Document, defs: Defs, kind: string, id: number, name: string,
  lp: CurvedLabelPlacement, color: string, part = "",
): SVGTextElement {
  const pathId = defs.id(`${kind}-label-path-${id}${part}`);
  defs.el.append(svgEl(doc, "path", { id: pathId, d: pathData(lp.path) }));
  const text = renderLabel(doc, kind, id, "", 0, 0, lp.fontSize, color);
  text.removeAttribute("x");
  text.removeAttribute("y");
  const textPath = svgEl(doc, "textPath", { href: `#${pathId}`, startOffset: `${fmt(lp.pos * 100)}%` });
  textPath.textContent = name;
  text.append(textPath);
  return text;
}

function renderLabel(
  doc: Document, kind: string, id: number, name: string, x: number, y: number,
  fontSize: number, color: string,
): SVGTextElement {
  const text = svgEl(doc, "text", {
    class: "label",
    [`data-${kind}`]: String(id),
    x, y,
    "text-anchor": "middle", "dominant-baseline": "central",
    "font-family": FONT_FAMILY, "font-size": fontSize,
    fill: color,
  });
  text.textContent = name;
  return text;
}

function renderLandmark(doc: Document, l: Landmark, st: MapStyle): SVGGElement {
  const g = svgEl(doc, "g", {
    class: "landmark",
    "data-landmark": String(l.id),
    "data-kind": l.kind,
    "data-name": l.name,
    "data-x": l.x, "data-y": l.y,
    "data-label-dx": l.labelDx, "data-label-dy": l.labelDy,
    ...labelModeAttr(l),
    transform: `translate(${fmt(l.x)} ${fmt(l.y)})`,
  });
  // One with no icon is only its label: its group is empty.
  if (!isIconless(l.kind)) {
    g.append(svgEl(doc, "path", {
      d: LANDMARK_ICONS[l.kind], fill: st.landmarkColor, "fill-rule": "evenodd",
    }));
  }
  return g;
}

function areaAttrs(kind: string, a: Park): Record<string, string | number> {
  return {
    class: kind,
    [`data-${kind}`]: String(a.id),
    "data-name": a.name,
    "data-label-dx": a.labelDx, "data-label-dy": a.labelDy,
    ...labelModeAttr(a),
    points: pointsAttr(a.points),
  };
}

/** data-label-mode, only on an object whose label is hidden or shown from its menu. */
function labelModeAttr(o: { labelMode?: LabelMode }): Record<string, string> {
  return o.labelMode ? { "data-label-mode": o.labelMode } : {};
}

/**
 * A building's, square's or basin's polygon shows its outline; data-points
 * holds its points, data-arc an arc's band: width, start and end (see Arc).
 */
function shapedAttrs(
  kind: string, a: Park & ShapeData,
): Record<string, string | number> {
  return {
    ...areaAttrs(kind, a),
    "data-shape": a.shape,
    "data-points": pointsAttr(a.points),
    ...(a.arc ? { "data-arc": `${a.arc.width},${a.arc.start},${a.arc.end}` } : {}),
    points: pointsAttr(shapeOutline(a)),
  };
}

/** A park: filled, outlined in thin lines of the park label color. */
function renderPark(doc: Document, p: Park, st: MapStyle): SVGPolygonElement {
  return svgEl(doc, "polygon", { ...areaAttrs("park", p), ...parkPaint(st) });
}

function parkPaint(st: MapStyle) {
  return {
    fill: st.parkFill, stroke: st.parkLabelColor, "stroke-width": PARK_STROKE_WIDTH, "stroke-linejoin": "round",
  };
}

/** A district: its fill see-through (its own opacity, or MapStyle.districtOpacity), its outline not. */
function renderDistrict(doc: Document, d: District, st: MapStyle): SVGPolygonElement {
  const color = DISTRICT_COLORS[d.color];
  return svgEl(doc, "polygon", {
    ...areaAttrs("district", d),
    "data-color": String(d.color),
    ...(d.opacity !== undefined ? { "data-opacity": String(d.opacity) } : {}),
    fill: color.fill, "fill-opacity": d.opacity ?? st.districtOpacity,
    stroke: color.dark, "stroke-width": DISTRICT_STROKE_WIDTH,
    "stroke-linejoin": "round",
  });
}

/** Centre of an area's label: its centre moved by its label offset. */
function areaLabelCenter(a: Park | Sea): Point {
  const [cx, cy] = areaCenter(a);
  return [cx + a.labelDx, cy + a.labelDy];
}
