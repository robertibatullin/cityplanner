/**
 * Builds the SVG picture of a map. The same element tree is shown in the
 * editor and written to the file, so the screen and the file always match.
 *
 * Layers, bottom to top: land, districts, parks, street fills, street side
 * lines, landmarks, labels. Streets are split into fills and side lines so
 * that no street's fill covers another street's side lines. All labels are on
 * top, street labels last.
 *
 * Each object's main shape holds its model values in data-* attributes (read
 * back by svgio.parseMap): <g class="street">, <g class="landmark">,
 * <polygon class="park">, <polygon class="district">. Every shape and label
 * of an object carries data-<kind> with the object's id; the main shape comes
 * first. The map style is kept in data-* attributes of the root <svg>.
 */

import {
  findJunctions, labelPlacement, type Point, polygonCenter, segmentOutside, streetLongSides,
  streetPolygon,
} from "./geometry";
import {
  type CityMap, type District, type Landmark, type LandmarkKind, type Park, type Street,
  upperStreet,
} from "./model";
import {
  DISTRICT_COLORS, DISTRICT_FONT_SCALE, DISTRICT_LETTER_SPACING, DISTRICT_STROKE_WIDTH,
  FONT_FAMILY, type MapStyle, STREET_STROKE_WIDTH,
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

  // Side lines of a street are hidden inside the streets it meets,
  // except those it passes over by a bridge.
  const hiders = new Map<number, Point[][]>(map.streets.map((s) => [s.id, []]));
  for (const { a, b } of findJunctions(map.streets)) {
    const upper = upperStreet(a, b);
    if (upper !== a.id) hiders.get(a.id)!.push(streetPolygon(b));
    if (upper !== b.id) hiders.get(b.id)!.push(streetPolygon(a));
  }

  const districts = svgEl(doc, "g", { class: "districts" });
  const parks = svgEl(doc, "g", { class: "parks" });
  const fills = svgEl(doc, "g", { class: "fills" });
  const sides = svgEl(doc, "g", { class: "sides" });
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
  for (const street of map.streets) {
    fills.append(renderStreetFill(doc, street, st));
    sides.append(...renderStreetSides(doc, street, hiders.get(street.id)!, st));
    labels.append(renderStreetLabel(doc, street, st));
  }
  svg.append(districts, parks, fills, sides, landmarks, labels);
  return svg;
}

function renderStreetFill(doc: Document, s: Street, st: MapStyle): SVGGElement {
  const attrs: Record<string, string | number> = {
    class: "street",
    "data-id": String(s.id),
    "data-name": s.name,
    "data-x1": s.x1, "data-y1": s.y1,
    "data-x2": s.x2, "data-y2": s.y2,
    "data-width": s.width,
    "data-label-pos": s.labelPos,
  };
  if (s.over.length > 0) attrs["data-over"] = s.over.join(" ");
  const g = svgEl(doc, "g", attrs);
  g.append(svgEl(doc, "polygon", {
    "data-street": String(s.id),
    points: pointsAttr(streetPolygon(s)), fill: st.streetFill, stroke: "none",
  }));
  return g;
}

function renderStreetSides(
  doc: Document, s: Street, hiders: Point[][], st: MapStyle,
): SVGLineElement[] {
  return streetLongSides(s)
    .flatMap((side) => segmentOutside(side, hiders))
    .map(([[ax, ay], [bx, by]]) => svgEl(doc, "line", {
      "data-street": String(s.id),
      x1: ax, y1: ay, x2: bx, y2: by,
      stroke: st.streetStroke, "stroke-width": STREET_STROKE_WIDTH,
    }));
}

function renderStreetLabel(doc: Document, s: Street, st: MapStyle): SVGTextElement {
  const lp = labelPlacement(s, st.fontSize);
  const text = renderLabel(doc, "street", s.id, s.name, lp.x, lp.y, st.fontSize, st.labelColor);
  text.setAttribute("transform", `rotate(${fmt(lp.angle)} ${fmt(lp.x)} ${fmt(lp.y)})`);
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
