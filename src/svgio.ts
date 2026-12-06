/** Converting maps to and from SVG file text. */

import type { Point } from "./geometry";
import {
  CityMap, DEFAULT_MAP_HEIGHT, DEFAULT_MAP_WIDTH, type District, LANDMARK_KINDS, type Landmark,
  type LandmarkKind, type Park, type Street,
} from "./model";
import { renderMap, styleAttr, SVG_NS } from "./render";
import { DEFAULT_STYLE, DISTRICT_COLORS, type MapStyle } from "./style";

export function serializeMap(map: CityMap): string {
  const svg = renderMap(document, map);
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
  const map = new CityMap(
    optionalNumber(root, "width", DEFAULT_MAP_WIDTH),
    optionalNumber(root, "height", DEFAULT_MAP_HEIGHT),
  );
  map.style = parseStyle(root);
  const all = (selector: string) => Array.from(root.querySelectorAll(selector));
  map.streets = all("g.street").map(parseStreet);
  map.landmarks = all("g.landmark").map(parseLandmark);
  map.parks = all("polygon.park").map((el) => parseArea(el, "park"));
  map.districts = all("polygon.district").map(parseDistrict);
  return map;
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

function parseStreet(g: Element): Street {
  return {
    id: requiredNumber(g, "data-id"),
    name: g.getAttribute("data-name") ?? "",
    x1: requiredNumber(g, "data-x1"),
    y1: requiredNumber(g, "data-y1"),
    x2: requiredNumber(g, "data-x2"),
    y2: requiredNumber(g, "data-y2"),
    width: requiredNumber(g, "data-width"),
    labelPos: optionalNumber(g, "data-label-pos", 0.5),
    over: parseIds(g, "data-over"),
  };
}

function parseLandmark(g: Element): Landmark {
  const kind = g.getAttribute("data-kind") as LandmarkKind;
  if (!LANDMARK_KINDS.includes(kind)) malformed("data-kind", kind ?? "");
  return {
    id: requiredNumber(g, "data-landmark"),
    kind,
    name: g.getAttribute("data-name") ?? "",
    x: requiredNumber(g, "data-x"),
    y: requiredNumber(g, "data-y"),
    labelDx: optionalNumber(g, "data-label-dx", 0),
    labelDy: optionalNumber(g, "data-label-dy", 0),
  };
}

function parseArea(el: Element, kind: string): Park {
  return {
    id: requiredNumber(el, `data-${kind}`),
    name: el.getAttribute("data-name") ?? "",
    points: parsePoints(el),
    labelDx: optionalNumber(el, "data-label-dx", 0),
    labelDy: optionalNumber(el, "data-label-dy", 0),
  };
}

function parseDistrict(el: Element): District {
  const color = requiredNumber(el, "data-color");
  if (!Number.isInteger(color) || color < 0 || color >= DISTRICT_COLORS.length) {
    malformed("data-color", String(color));
  }
  return { ...parseArea(el, "district"), color };
}

/** Polygon vertices: "x,y x,y ...", at least 3. */
function parsePoints(el: Element): Point[] {
  const raw = el.getAttribute("points") ?? "";
  const points = raw.split(/\s+/).filter((part) => part !== "").map((part): Point => {
    const [x, y] = part.split(",").map(Number);
    return [x, y];
  });
  if (points.length < 3 || points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
    malformed("points", raw);
  }
  return points;
}

/** Space-separated street ids; a missing attribute means none. */
function parseIds(el: Element, attr: string): number[] {
  const raw = el.getAttribute(attr) ?? "";
  return raw.split(/\s+/).filter((part) => part !== "").map((part) => {
    const id = Number(part);
    if (!Number.isInteger(id)) malformed(attr, raw);
    return id;
  });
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
