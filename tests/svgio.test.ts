import { describe, expect, it } from "vitest";
import { CityMap } from "../src/model";
import { SVG_NS } from "../src/render";
import { parseMap, serializeMap } from "../src/svgio";

describe("SVG file format", () => {
  it("round-trips a map", () => {
    const m = new CityMap(900, 600);
    m.addStreet(10, 20, 300, 40.5);
    const s2 = m.addStreet(50, 50, 50, 400, 8);
    s2.name = 'Main & "Old" <Street>';
    s2.labelPos = 0.125;
    s2.over = [1, 7];

    const loaded = parseMap(serializeMap(m));
    expect([loaded.width, loaded.height]).toEqual([900, 600]);
    expect(loaded.streets).toEqual(m.streets);
    expect(loaded.nextStreetId()).toBe(3);
  });

  it("reads files written before label positions and bridges", () => {
    const old = `<svg xmlns="${SVG_NS}"><g class="street" data-id="1" data-name="A"
      data-x1="0" data-y1="0" data-x2="10" data-y2="0" data-width="5"/></svg>`;
    expect(parseMap(old).streets[0]).toMatchObject({ labelPos: 0.5, over: [] });
  });

  it("writes a standalone SVG picture", () => {
    const m = new CityMap();
    m.addStreet(0, 0, 100, 0);
    const text = serializeMap(m);
    expect(text.startsWith("<?xml")).toBe(true);

    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    expect(doc.documentElement.namespaceURI).toBe(SVG_NS);
    const shapes = (tag: string) => Array.from(doc.getElementsByTagNameNS(SVG_NS, tag))
      .filter((el) => el.getAttribute("data-street") === "1");
    expect(shapes("polygon")[0].getAttribute("stroke")).toBe("none");
    expect(shapes("line")).toHaveLength(2); // long sides only
    expect(shapes("text")[0].textContent).toBe("Street #1");
  });

  function sideLines(m: CityMap, id: number): number {
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    return Array.from(doc.getElementsByTagNameNS(SVG_NS, "line"))
      .filter((el) => el.getAttribute("data-street") === String(id)).length;
  }

  it("hides side lines of both streets at a crossing, of the lower one at a bridge", () => {
    const m = new CityMap();
    const a = m.addStreet(0, 100, 200, 100);
    const b = m.addStreet(100, 0, 100, 200);
    expect([sideLines(m, a.id), sideLines(m, b.id)]).toEqual([4, 4]);
    b.over = [a.id];
    expect([sideLines(m, a.id), sideLines(m, b.id)]).toEqual([4, 2]);
  });

  it("draws all fills under all side lines, and labels on top", () => {
    const m = new CityMap();
    m.addStreet(0, 0, 100, 0);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const layers = Array.from(doc.documentElement.children).map((el) => el.getAttribute("class"));
    expect(layers).toEqual(["land", "fills", "sides", "labels"]);
  });

  it("rejects non-SVG input", () => {
    expect(() => parseMap("<html/>")).toThrow("Not an SVG file");
    expect(() => parseMap("not xml at all <")).toThrow();
  });

  it("rejects malformed street data", () => {
    expect(() => parseMap(`<svg xmlns="${SVG_NS}"><g class="street" data-id="1"/></svg>`))
      .toThrow("Malformed");
  });
});
