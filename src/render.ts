/**
 * Builds the SVG picture of a map. The same element tree is shown in the
 * editor and written to the file, so the screen and the file always match.
 *
 * Streets are drawn in three layers, so that no street's fill covers another
 * street's side lines or label: fills, then side lines, then labels.
 * Each fill is wrapped in a <g class="street"> whose data-* attributes hold the
 * model values (read back by svgio.parseMap). Every shape of a street carries
 * data-street with the street's id.
 */

import {
  findJunctions, labelPlacement, type Point, segmentOutside, streetLongSides, streetPolygon,
} from "./geometry";
import { type CityMap, type Street, upperStreet } from "./model";
import * as style from "./style";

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

export function renderMap(doc: Document, map: CityMap): SVGSVGElement {
  const svg = svgEl(doc, "svg", {
    width: map.width,
    height: map.height,
    viewBox: `0 0 ${map.width} ${map.height}`,
  });
  svg.append(svgEl(doc, "rect", {
    class: "land", x: 0, y: 0, width: map.width, height: map.height,
    fill: style.LAND_FILL,
  }));

  // Side lines of a street are hidden inside the streets it meets,
  // except those it passes over by a bridge.
  const hiders = new Map<number, Point[][]>(map.streets.map((s) => [s.id, []]));
  for (const { a, b } of findJunctions(map.streets)) {
    const upper = upperStreet(a, b);
    if (upper !== a.id) hiders.get(a.id)!.push(streetPolygon(b));
    if (upper !== b.id) hiders.get(b.id)!.push(streetPolygon(a));
  }

  const fills = svgEl(doc, "g", { class: "fills" });
  const sides = svgEl(doc, "g", { class: "sides" });
  const labels = svgEl(doc, "g", { class: "labels" });
  for (const street of map.streets) {
    fills.append(renderStreetFill(doc, street));
    sides.append(...renderStreetSides(doc, street, hiders.get(street.id)!));
    labels.append(renderStreetLabel(doc, street));
  }
  svg.append(fills, sides, labels);
  return svg;
}

function renderStreetFill(doc: Document, s: Street): SVGGElement {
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
    points: pointsAttr(streetPolygon(s)), fill: style.STREET_FILL, stroke: "none",
  }));
  return g;
}

function renderStreetSides(doc: Document, s: Street, hiders: Point[][]): SVGLineElement[] {
  return streetLongSides(s)
    .flatMap((side) => segmentOutside(side, hiders))
    .map(([[ax, ay], [bx, by]]) => svgEl(doc, "line", {
      "data-street": String(s.id),
      x1: ax, y1: ay, x2: bx, y2: by,
      stroke: style.STREET_STROKE, "stroke-width": style.STREET_STROKE_WIDTH,
    }));
}

function renderStreetLabel(doc: Document, s: Street): SVGTextElement {
  const lp = labelPlacement(s, style.FONT_SIZE);
  const text = svgEl(doc, "text", {
    class: "label",
    "data-street": String(s.id),
    x: lp.x, y: lp.y,
    transform: `rotate(${fmt(lp.angle)} ${fmt(lp.x)} ${fmt(lp.y)})`,
    "text-anchor": "middle", "dominant-baseline": "central",
    "font-family": style.FONT_FAMILY, "font-size": style.FONT_SIZE,
    fill: style.LABEL_COLOR,
  });
  text.textContent = s.name;
  return text;
}
