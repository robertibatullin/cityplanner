/** Converting maps to and from SVG file text. */

import { CityMap, DEFAULT_MAP_HEIGHT, DEFAULT_MAP_WIDTH, type Street } from "./model";
import { renderMap, SVG_NS } from "./render";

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

/** Parse a map written by serializeMap. Throws Error on unusable input. */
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
  for (const g of Array.from(root.getElementsByTagNameNS(SVG_NS, "g"))) {
    if (g.getAttribute("class") === "street") {
      map.streets.push(parseStreet(g));
    }
  }
  return map;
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

/** Space-separated street ids; a missing attribute means none. */
function parseIds(el: Element, attr: string): number[] {
  const raw = el.getAttribute(attr) ?? "";
  return raw.split(/\s+/).filter((part) => part !== "").map((part) => {
    const id = Number(part);
    if (!Number.isInteger(id)) {
      throw new Error(`Malformed CityPlanner data: ${attr}="${raw}"`);
    }
    return id;
  });
}

function requiredNumber(el: Element, attr: string): number {
  const raw = el.getAttribute(attr);
  const value = raw === null ? NaN : Number(raw);
  if (raw === null || raw.trim() === "" || !Number.isFinite(value)) {
    throw new Error(`Malformed CityPlanner data: ${attr}="${raw ?? ""}"`);
  }
  return value;
}

function optionalNumber(el: Element, attr: string, fallback: number): number {
  return el.hasAttribute(attr) ? requiredNumber(el, attr) : fallback;
}
