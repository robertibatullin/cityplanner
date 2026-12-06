/**
 * Builds the SVG picture of a map. The same element tree is shown in the
 * editor and written to the file, so the screen and the file always match.
 *
 * Layers, bottom to top: land, districts, parks, street and square fills,
 * street and square side lines, railways, buildings, landmarks, labels. Streets
 * and squares are split into fills and side lines so that no fill covers
 * another street's side lines. Pedestrian fills lie under the others: a
 * crossing of an auto and a pedestrian street is auto. All labels are on top,
 * street labels last.
 *
 * Each object's main shape holds its model values in data-* attributes (read
 * back by svgio.parseMap): <g class="street"> (railways too),
 * <g class="landmark">, <polygon class="park">, <polygon class="district">,
 * <polygon class="building">, <polygon class="square">.
 * Every shape and label of an object carries data-<kind> with the object's
 * id; the main shape comes first. The map style is kept in data-* attributes
 * of the root <svg>.
 */

import {
  boundingBox, boxesOverlap, curvedLabelPlacement, junctionAreas, labelPlacement, type Point,
  polygonCenter, polylineOutside, roadOutline, roadPieces, roadSides, shapeOutline,
  streetOutline, streetPath,
} from "./geometry";
import {
  type Building, type CityMap, type District, isSquare, type Landmark, type LandmarkKind,
  type Park, type Road, type Square, type Street, upperStreet,
} from "./model";
import {
  DISTRICT_COLORS, DISTRICT_FONT_SCALE, DISTRICT_LETTER_SPACING, DISTRICT_STROKE_WIDTH,
  FONT_FAMILY, type MapStyle, RAILWAY_LINE_WIDTH, RAILWAY_TIE_LENGTH, RAILWAY_TIE_SPACING,
  RAILWAY_TIE_WIDTH, STREET_STROKE_WIDTH,
} from "./style";

export const SVG_NS = "http://www.w3.org/2000/svg";

/** Landmark icons: SVG paths about 18 px high, centred on (0, 0), filled even-odd. */
const LANDMARK_ICONS: Record<LandmarkKind, string> = {
  Monument: "M-2-9H2L3 5H5V8H-5V5H-3Z",
  Church: "M-5 0H5V8H-5ZM-6 0L0-5L6 0ZM-0.8-10H0.8V-5H-0.8ZM-2.5-8.6H-0.8V-7.2H-2.5Z"
    + "M0.8-8.6H2.5V-7.2H0.8Z",
  Museum: "M-7-3L0-8L7-3ZM-6-2H-4V5H-6ZM-1-2H1V5H-1ZM4-2H6V5H4ZM-7 6H7V8H-7Z",
  Theatre: "M-7 0A7 7 0 1 1 7 0A7 7 0 1 1-7 0Z"
    + "M-4-2A1.5 1.5 0 1 1-1-2A1.5 1.5 0 1 1-4-2Z"
    + "M1-2A1.5 1.5 0 1 1 4-2A1.5 1.5 0 1 1 1-2Z"
    + "M-4 2Q0 6 4 2Q0 4-4 2Z",
};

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
  return `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

export function renderMap(doc: Document, map: CityMap): SVGSVGElement {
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
  svg.append(svgEl(doc, "rect", {
    class: "land", x: 0, y: 0, width: map.width, height: map.height, fill: st.landColor,
  }));

  const { hiders, patches } = streetOverlaps(map.roads());

  const defs = svgEl(doc, "defs");
  const districts = svgEl(doc, "g", { class: "districts" });
  const parks = svgEl(doc, "g", { class: "parks" });
  const buildings = svgEl(doc, "g", { class: "buildings" });
  const fills = svgEl(doc, "g", { class: "fills" });
  const sides = svgEl(doc, "g", { class: "sides" });
  const railways = svgEl(doc, "g", { class: "railways" });
  const landmarks = svgEl(doc, "g", { class: "landmarks" });
  const labels = svgEl(doc, "g", { class: "labels" });
  for (const d of map.districts) {
    districts.append(renderDistrict(doc, d));
    labels.append(renderDistrictLabel(doc, d, st));
  }
  for (const p of map.parks) {
    parks.append(renderPark(doc, p, st));
    labels.append(renderAreaLabel(doc, "park", p, st.fontSize, st.parkLabelColor));
  }
  for (const l of map.landmarks) {
    landmarks.append(renderLandmark(doc, l, st));
    labels.append(renderLabel(doc, "landmark", l.id, l.name, l.x + l.labelDx, l.y + l.labelDy,
      st.fontSize, st.labelColor));
  }
  for (const b of map.buildings) {
    buildings.append(...renderBuilding(doc, b, st));
    labels.append(renderAreaLabel(doc, "building", b, st.fontSize, st.labelColor));
  }
  for (const q of map.squares) {
    labels.append(renderAreaLabel(doc, "square", q, st.fontSize, st.labelColor));
  }
  // Pedestrian fills first, under the auto ones.
  const roads = map.roads().filter((r) => r.type !== "railway");
  for (const r of [...roads.filter((r) => r.type === "pedestrian"),
    ...roads.filter((r) => r.type === "auto")]) {
    fills.append(isSquare(r) ? renderSquareFill(doc, r, st) : renderStreetFill(doc, r, st));
  }
  for (const { road, area } of patches) {
    fills.append(svgEl(doc, "polygon", {
      [roadAttr(road)]: String(road.id), points: pointsAttr(area),
      fill: streetFill(road, st), stroke: "none",
    }));
  }
  for (const r of roads) {
    sides.append(...renderRoadSides(doc, r, hiders.get(r.id)!, st));
    if (!isSquare(r)) labels.append(renderStreetLabel(doc, defs, r, st));
  }
  for (const s of map.streets.filter((r) => r.type === "railway")) {
    railways.append(renderRailway(doc, s, hiders.get(s.id)!, st));
  }
  if (defs.childElementCount > 0) svg.append(defs);
  svg.append(districts, parks, fills, sides, railways, buildings, landmarks, labels);
  return svg;
}

/** Attribute every shape of a street or square carries its id in. */
function roadAttr(r: Road): string {
  return isSquare(r) ? "data-square" : "data-street";
}

/**
 * How streets and squares overlap where they meet. hiders: per id, the
 * convex pieces of other streets and squares that hide its side lines (or
 * railway line): all it meets, except those it passes over. A railway hides
 * no street's sides: under it they go on, over it they cut it. patches:
 * junction areas where a pedestrian street passes over an auto one, so
 * filled pedestrian.
 */
function streetOverlaps(streets: Road[]): {
  hiders: Map<number, Point[][]>;
  patches: { road: Road; area: Point[] }[];
} {
  const hiders = new Map<number, Point[][]>(streets.map((s) => [s.id, []]));
  const patches: { road: Road; area: Point[] }[] = [];
  const pieces = streets.map(roadPieces);
  const boxes = streets.map((s) => boundingBox(roadOutline(s)));
  streets.forEach((a, i) => {
    streets.forEach((b, j) => {
      if (j <= i || !boxesOverlap(boxes[i], boxes[j])) return;
      const upper = upperStreet(a, b);
      if (upper !== a.id && !(b.type === "railway" && a.type !== "railway")) {
        hiders.get(a.id)!.push(...pieces[j]);
      }
      if (upper !== b.id && !(a.type === "railway" && b.type !== "railway")) {
        hiders.get(b.id)!.push(...pieces[i]);
      }
      const [top, bottom] = upper === a.id ? [a, b] : [b, a];
      if (upper !== null && top.type === "pedestrian" && bottom.type === "auto") {
        for (const area of junctionAreas(a, b)) patches.push({ road: top, area });
      }
    });
  });
  return { hiders, patches };
}

function streetFill(s: Road, st: MapStyle): string {
  return s.type === "pedestrian" ? st.pedestrianFill : st.streetFill;
}

/** The street's main shape, holding its model values. */
function streetGroup(doc: Document, s: Street): SVGGElement {
  const attrs: Record<string, string | number> = {
    class: "street",
    "data-id": String(s.id),
    "data-name": s.name,
    "data-type": s.type,
    "data-curved": String(s.curved),
    "data-points": pointsAttr(s.points),
    "data-width": s.width,
    "data-label-pos": s.labelPos,
  };
  if (s.over.length > 0) attrs["data-over"] = s.over.join(" ");
  return svgEl(doc, "g", attrs);
}

function renderStreetFill(doc: Document, s: Street, st: MapStyle): SVGGElement {
  const g = streetGroup(doc, s);
  g.append(svgEl(doc, "polygon", {
    "data-street": String(s.id),
    points: pointsAttr(streetOutline(s)), fill: streetFill(s, st), stroke: "none",
  }));
  return g;
}

function renderRoadSides(
  doc: Document, r: Road, hiders: Point[][], st: MapStyle,
): SVGPolylineElement[] {
  return roadSides(r)
    .flatMap((side) => polylineOutside(side, hiders))
    .map((run) => svgEl(doc, "polyline", {
      [roadAttr(r)]: String(r.id), points: pointsAttr(run), fill: "none",
      stroke: st.streetStroke, "stroke-width": STREET_STROKE_WIDTH,
    }));
}

/** A square's main shape: its fill; its outline is drawn with the street sides. */
function renderSquareFill(doc: Document, q: Square, st: MapStyle): SVGPolygonElement {
  const attrs = shapedAttrs("square", q);
  attrs["data-type"] = q.type;
  if (q.over.length > 0) attrs["data-over"] = q.over.join(" ");
  return svgEl(doc, "polygon", { ...attrs, fill: streetFill(q, st), stroke: "none" });
}

/** A building: its main shape, then its landmark icon, if any, in its centre. */
function renderBuilding(doc: Document, b: Building, st: MapStyle): SVGElement[] {
  const attrs = shapedAttrs("building", b);
  if (b.icon) attrs["data-icon"] = b.icon;
  const shapes: SVGElement[] = [svgEl(doc, "polygon", {
    ...attrs, fill: st.buildingFill, stroke: st.streetStroke,
    "stroke-width": STREET_STROKE_WIDTH, "stroke-linejoin": "round",
  })];
  if (b.icon) {
    const [cx, cy] = polygonCenter(b.points);
    shapes.push(svgEl(doc, "path", {
      "data-building": String(b.id), d: LANDMARK_ICONS[b.icon],
      transform: `translate(${fmt(cx)} ${fmt(cy)})`,
      fill: st.landmarkColor, "fill-rule": "evenodd",
    }));
  }
  return shapes;
}

/**
 * A railway: its main shape holds an invisible band to click it by, then the
 * visible runs of its line, each a thin line and a dashed wide one (the ties).
 */
function renderRailway(doc: Document, s: Street, hiders: Point[][], st: MapStyle): SVGGElement {
  const g = streetGroup(doc, s);
  const id = String(s.id);
  g.append(svgEl(doc, "polygon", {
    "data-street": id, points: pointsAttr(streetOutline(s)), fill: "none", stroke: "none",
  }));
  for (const run of polylineOutside(streetPath(s), hiders)) {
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

/** A straight street's label is rotated along it; a curved one's bends along it. */
function renderStreetLabel(
  doc: Document, defs: SVGDefsElement, s: Street, st: MapStyle,
): SVGTextElement {
  if (!s.curved) {
    const lp = labelPlacement(s, st.fontSize);
    const text = renderLabel(doc, "street", s.id, s.name, lp.x, lp.y, st.fontSize, st.labelColor);
    text.setAttribute("transform", `rotate(${fmt(lp.angle)} ${fmt(lp.x)} ${fmt(lp.y)})`);
    return text;
  }
  const lp = curvedLabelPlacement(s, st.fontSize);
  const pathId = `street-label-path-${s.id}`;
  defs.append(svgEl(doc, "path", { id: pathId, d: pathData(lp.path) }));
  const text = renderLabel(doc, "street", s.id, "", 0, 0, st.fontSize, st.labelColor);
  text.removeAttribute("x");
  text.removeAttribute("y");
  const textPath = svgEl(doc, "textPath", { href: `#${pathId}`, startOffset: `${fmt(lp.pos * 100)}%` });
  textPath.textContent = s.name;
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
    transform: `translate(${fmt(l.x)} ${fmt(l.y)})`,
  });
  g.append(svgEl(doc, "path", {
    d: LANDMARK_ICONS[l.kind], fill: st.landmarkColor, "fill-rule": "evenodd",
  }));
  return g;
}

function areaAttrs(kind: string, a: Park): Record<string, string | number> {
  return {
    class: kind,
    [`data-${kind}`]: String(a.id),
    "data-name": a.name,
    "data-label-dx": a.labelDx, "data-label-dy": a.labelDy,
    points: pointsAttr(a.points),
  };
}

/** A building's or square's polygon shows its outline; data-points holds its points. */
function shapedAttrs(kind: string, a: Building | Square): Record<string, string | number> {
  return {
    ...areaAttrs(kind, a),
    "data-shape": a.shape,
    "data-points": pointsAttr(a.points),
    points: pointsAttr(shapeOutline(a.shape, a.points)),
  };
}

function renderPark(doc: Document, p: Park, st: MapStyle): SVGPolygonElement {
  return svgEl(doc, "polygon", { ...areaAttrs("park", p), fill: st.parkFill, stroke: "none" });
}

function renderDistrict(doc: Document, d: District): SVGPolygonElement {
  const color = DISTRICT_COLORS[d.color];
  return svgEl(doc, "polygon", {
    ...areaAttrs("district", d),
    "data-color": String(d.color),
    fill: color.fill, stroke: color.dark, "stroke-width": DISTRICT_STROKE_WIDTH,
    "stroke-linejoin": "round",
  });
}

function renderAreaLabel(
  doc: Document, kind: string, a: Park, fontSize: number, color: string,
): SVGTextElement {
  const [cx, cy] = polygonCenter(a.points);
  return renderLabel(doc, kind, a.id, a.name, cx + a.labelDx, cy + a.labelDy, fontSize, color);
}

function renderDistrictLabel(doc: Document, d: District, st: MapStyle): SVGTextElement {
  const fontSize = st.fontSize * DISTRICT_FONT_SCALE;
  const text = renderAreaLabel(doc, "district", d, fontSize, DISTRICT_COLORS[d.color].dark);
  text.setAttribute("letter-spacing", fmt(fontSize * DISTRICT_LETTER_SPACING));
  return text;
}
