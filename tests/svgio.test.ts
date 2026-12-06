import { describe, expect, it } from "vitest";
import { CityMap } from "../src/model";
import { SVG_NS } from "../src/render";
import { DEFAULT_STYLE } from "../src/style";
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

  it("draws districts, parks, streets, landmarks, then labels, street labels last", () => {
    const m = new CityMap();
    m.addStreet(0, 0, 100, 0);
    m.addLandmark("Church", 50, 50);
    m.addPark([[0, 0], [10, 0], [10, 10]]);
    m.addDistrict([[0, 0], [10, 0], [10, 10]]);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const layers = Array.from(doc.documentElement.children).map((el) => el.getAttribute("class"));
    expect(layers).toEqual(
      ["land", "districts", "parks", "fills", "sides", "landmarks", "labels"]);
    const labels = Array.from(doc.querySelectorAll("text.label")).map((el) => el.textContent);
    expect(labels).toEqual(["District #1", "Park #1", "Church #1", "Street #1"]);
  });

  it("round-trips landmarks, parks, districts and the map style", () => {
    const m = new CityMap();
    m.style = { ...m.style, landColor: "#123456", fontSize: 15, streetWidth: 9 };
    const l = m.addLandmark("Theatre", 10.5, 20);
    l.labelDx = -3;
    l.name = "Opera";
    const p = m.addPark([[0, 0], [100, 0], [50, 80.25]]);
    p.labelDy = 7;
    m.addDistrict([[0, 0], [10, 0], [10, 10], [0, 10]]);
    m.addDistrict([[5, 5], [20, 5], [20, 20]]).name = "Old <Town>";

    const loaded = parseMap(serializeMap(m));
    expect(loaded.style).toEqual(m.style);
    expect(loaded.landmarks).toEqual(m.landmarks);
    expect(loaded.parks).toEqual(m.parks);
    expect(loaded.districts).toEqual(m.districts);
  });

  it("gives files without a style the default one", () => {
    const old = `<svg xmlns="${SVG_NS}"/>`;
    expect(parseMap(old).style).toEqual(DEFAULT_STYLE);
  });

  it("rejects malformed landmarks and areas", () => {
    const bad = (body: string) => () => parseMap(`<svg xmlns="${SVG_NS}">${body}</svg>`);
    expect(bad('<g class="landmark" data-landmark="1" data-kind="Castle" data-x="0" data-y="0"/>'))
      .toThrow("data-kind");
    expect(bad('<polygon class="park" data-park="1" points="0,0 1,1"/>')).toThrow("points");
    expect(bad('<polygon class="district" data-district="1" data-color="99" points="0,0 1,0 1,1"/>'))
      .toThrow("data-color");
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
