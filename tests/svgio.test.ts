import { describe, expect, it } from "vitest";
import town from "../public/help/img/town.svg?raw";
import { fringeCourse, fringeShores, shoreRuns } from "../src/shores";
import {
  ALL_SHOWN, BLOCK_OFFSET, CASTLE_PROTRUSION, CityMap, DEFAULT_SCALE_BAR, DEFAULT_TITLE, type FringeType, isWater, type ShoreEnd,
} from "../src/model";
import { passOver } from "./helpers";
import { mapLayout, SVG_NS } from "../src/render";
import { pairJunctions } from "../src/geometry";
import { setMeeting } from "../src/model";
import { DEFAULT_STYLE } from "../src/style";
import { parseMap, serializeMap } from "../src/svgio";

describe("SVG file format", () => {
  it("round-trips a map", () => {
    const m = new CityMap(900, 600);
    m.addStreet([[10, 20], [300, 40.5]]).type = "pedestrian";
    const s2 = m.addStreet([[50, 50], [50, 400]], [], 8);
    s2.name = 'Main & "Old" <Street>';
    s2.labels = [0.125, 0.75];
    s2.meetings = [
      { with: 3, at: 0, upper: 3 }, { with: 4, at: 1, upper: null, interchange: "roundabout" },
      { with: 4, at: 2, upper: 2, interchange: "cloverleaf", radius: 33.5 },
    ];
    m.addStreet([[0, 0], [100, 50], [200, 0.5]], [1]).name = "Curve";
    m.addStreet([[0, 0], [100, 50], [200, 0.5], [300, 50]], [2]).name = "Mixed";
    m.addRailway([[0, 300], [400, 250], [800, 300]]);

    const loaded = parseMap(serializeMap(m));
    expect([loaded.width, loaded.height]).toEqual([900, 600]);
    expect(loaded.streets).toEqual(m.streets);
    expect(loaded.nextStreetId()).toBe(6);
  });

  it("round-trips rings, with 2 labels, and nameless objects, which have none", () => {
    const m = new CityMap();
    m.addRing([[100, 100], [300, 100], [300, 200], [100, 200]]).labels = [0.3];
    m.addStreet([[0, 0], [100, 0]]).name = "";
    m.addPark([[0, 0], [50, 0], [0, 50]]).name = "";

    const text = serializeMap(m);
    const loaded = parseMap(text);
    expect(loaded.streets).toEqual(m.streets);
    expect(loaded.parks).toEqual(m.parks);
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    expect(Array.from(doc.querySelectorAll("text.label"), (t) => t.textContent!.trim()))
      .toEqual(["Street #1", "Street #1"]);
  });

  it("round-trips landmarks with no icon: area names and labels", () => {
    const m = new CityMap();
    m.addLandmark("Area", 10.5, 20).name = 'Old "Town" & <Port>';
    m.addLandmark("Label", 300, 400);
    m.addLandmark("Church", 50, 50);

    expect(parseMap(serializeMap(m)).landmarks).toEqual(m.landmarks);
  });

  it("round-trips street grids, their streets drawn as streets", () => {
    const m = new CityMap();
    const g = m.addGrid("radial", [[0, 0], [200, 0], [200, 200], [0, 200]]);
    Object.assign(g, {
      dx: 5.5, dy: -3, angle: 30, counts: [4, 2], randomness: 40, pedestrian: true,
    });
    g.streets = [m.addStreet([[0, 0], [100, 0]]).id];

    const loaded = parseMap(serializeMap(m));
    expect(loaded.grids).toEqual(m.grids);
    expect(loaded.streets).toEqual(m.streets);
  });

  it("round-trips waterways, basins and seas", () => {
    const m = new CityMap(900, 600);
    const s = m.addStreet([[0, 300], [900, 300]]);
    passOver(m, m.addWaterway([[100, 0], [100, 600]]), s);
    expect(s.meetings).toHaveLength(1);
    m.addWaterway([[300, 0], [350, 300], [300, 600]], [1]);
    const b = m.addBasin("curved", [[500, 100], [600, 100], [600, 200]]);
    b.labelDx = 4;
    m.addBasin("capsule", [[500, 400], [600, 400], [600, 450], [500, 450]]);
    m.addSea([[700, 0], [800, 300], [900, 400]], false, [[900, 0]]);
    const loaded = parseMap(serializeMap(m));
    expect(loaded.streets).toEqual(m.streets);
    expect(loaded.basins).toEqual(m.basins);
    expect(loaded.seas).toEqual(m.seas);
  });

  it("round-trips city blocks", () => {
    const m = new CityMap();
    const b = m.addBlock("sparse", [[0, 0], [200, 0], [200, 100], [0, 100]], 14);
    Object.assign(b, { chamfered: true, randomness: 30, shift: [0.25, -1.5], angle: 30, rows: 2, name: "Old town" });
    m.addBlock("open", [[300, 0], [500, 0], [520, 100], [400, 140], [300, 100]], 12.5).spacing = 30;
    m.addBlock("suburban", [[0, 200], [200, 200], [200, 300], [0, 300]], 14).offset = 70;
    const loaded = parseMap(serializeMap(m));
    expect(loaded.blocks).toEqual(m.blocks);
  });

  it("reads city blocks from before polygonal ones: the depth in % of half the box's smaller side", () => {
    const m = new CityMap();
    m.addBlock("perimeter", [[0, 0], [200, 0], [200, 100], [0, 100]], 14);
    const old = serializeMap(m).replace(/ data-building-depth="[^"]*"/, ' data-depth="40" data-corner-buildings="true"');
    expect(parseMap(old).blocks[0].depth).toBeCloseTo(20); // 40 % of 50
  });

  it("keeps the map's scale, 1 m per px in files from before it", () => {
    const m = new CityMap();
    m.style.metersPerPixel = 2.5;
    expect(parseMap(serializeMap(m)).style.metersPerPixel).toBe(2.5);
    const old = serializeMap(new CityMap()).replace(/ data-meters-per-pixel="[^"]*"/, "");
    expect(old).not.toContain("meters-per-pixel");
    expect(parseMap(old).style.metersPerPixel).toBe(1);
  });

  it("keeps a castle's tower protrusion, the default in files from before it", () => {
    const m = new CityMap();
    m.addCastle("rectangle", "round", [[0, 0], [120, 0], [120, 60], [0, 60]]).protrusion = 60;
    expect(parseMap(serializeMap(m)).castles[0].protrusion).toBe(60);
    const old = serializeMap(m).replace(/ data-protrusion="[^"]*"/, "");
    expect(parseMap(old).castles[0].protrusion).toBe(CASTLE_PROTRUSION);
  });

  it("reads city blocks from before suburban ones with the default house offset", () => {
    const m = new CityMap();
    m.addBlock("perimeter", [[0, 0], [200, 0], [200, 100], [0, 100]], 14);
    const loaded = parseMap(serializeMap(m).replace(/ data-offset="[^"]*"/, ""));
    expect(loaded.blocks[0].offset).toBe(BLOCK_OFFSET);
  });

  it("round-trips castles and squares' lawns", () => {
    const m = new CityMap();
    m.addCastle("rectangle", "round", [[0, 0], [120, 0], [120, 60], [0, 60]]);
    m.addCastle("polygon", "bastion", [[300, 0], [400, 0], [410, 20], [350, 90]]);
    m.addCastle("rectangle", "plain", [[0, 200], [120, 200], [120, 260], [0, 260]]);
    m.addSquare("rectangle", [[500, 0], [600, 0], [600, 100], [500, 100]]).lawn = true;
    m.addSquare("ellipse", [[500, 200], [600, 200], [600, 300], [500, 300]]);
    const loaded = parseMap(serializeMap(m));
    expect(loaded.castles).toEqual(m.castles);
    expect(loaded.squares).toEqual(m.squares);
  });

  /** A fringe along the map's merged shorelines from a to b (see geometry.fringeCourse). */
  function addFringe(m: CityMap, type: FringeType, a: ShoreEnd, b: ShoreEnd) {
    const waters = m.roads().filter(isWater);
    return m.addFringe(type, fringeCourse(a, b, shoreRuns(waters), waters, false)!);
  }

  it("round-trips quays, beaches and thickets", () => {
    const m = new CityMap(900, 600);
    const river = m.addWaterway([[300, 0], [350, 300], [300, 600]], [1]);
    const quay = addFringe(m, "quay",
      { water: river.id, side: 1, pos: 0.123456 }, { water: river.id, side: 1, pos: 0.6 });
    quay.labels = [0.25, 0.75];
    quay.pedestrian = true;
    const basin = m.addBasin("rectangle", [[500, 100], [600, 100], [600, 200], [500, 200]]);
    addFringe(m, "beach", { water: basin.id, side: 0, pos: 0.9 }, { water: basin.id, side: 0, pos: 0.2 })
      .width = 35;
    addFringe(m, "thicket", { water: river.id, side: 0, pos: 0.2 }, { water: river.id, side: 0, pos: 0.7 });
    const text = serializeMap(m);
    const loaded = parseMap(text);
    expect(loaded.fringes).toHaveLength(3);
    loaded.fringes.forEach((f, i) => {
      const { from, to } = m.fringes[i];
      expect(f).toEqual({ ...m.fringes[i], from: { ...from, pos: f.from.pos }, to: { ...to, pos: f.to.pos } });
      expect(f.from.pos).toBeCloseTo(from.pos, 6);
      expect(f.to.pos).toBeCloseTo(to.pos, 6);
    });
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const colors = Array.from(doc.querySelectorAll("text.label[data-fringe]"),
      (el) => el.getAttribute("fill"));
    // The quay's 2 labels, the beach's 1.
    expect(colors).toEqual([DEFAULT_STYLE.labelColor, DEFAULT_STYLE.labelColor, DEFAULT_STYLE.beachStroke]);
  });

  it("reads fringes of older files, kept along one water", () => {
    const m = new CityMap(900, 600);
    const canal = m.addWaterway([[0, 300], [900, 300]]);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const g = doc.createElementNS(SVG_NS, "g");
    // The ends in either order on an open shoreline.
    for (const [name, value] of Object.entries({
      class: "fringe", "data-id": "1", "data-name": "Old quay", "data-type": "quay",
      "data-water": String(canal.id), "data-side": "1", "data-from": "0.8", "data-to": "0.2",
      "data-width": "20",
    })) g.setAttribute(name, value);
    doc.querySelector("g.fringes")!.append(g);
    const [f] = parseMap(new XMLSerializer().serializeToString(doc)).fringes;
    expect(f.via).toEqual([[canal.id, 1]]);
    const waters = [canal];
    expect(fringeShores(f, shoreRuns(waters), waters)).toHaveLength(1);
  });

  it("draws a quay broken where water added across it covers its shoreline", () => {
    const m = new CityMap();
    const canal = m.addWaterway([[0, 100], [400, 100]]);
    const quay = addFringe(m, "quay",
      { water: canal.id, side: 0, pos: 0 }, { water: canal.id, side: 0, pos: 1 });
    const doc = () => new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const outer = () => doc().querySelectorAll(`polyline[data-fringe="${quay.id}"]`);
    expect(outer()).toHaveLength(1);
    m.addWaterway([[200, 0], [200, 300]]);
    expect(outer()).toHaveLength(2);
    // Deleting the water deletes its fringes.
    m.deleteStreet(canal.id);
    expect(m.fringes).toEqual([]);
  });

  it("draws a quay over water added across it by a bridge", () => {
    const m = new CityMap();
    // Its quay on the lower bank of the canal, from y = 110 to 130.
    const canal = m.addWaterway([[0, 100], [400, 100]]);
    const quay = addFringe(m, "quay",
      { water: canal.id, side: 0, pos: 0 }, { water: canal.id, side: 0, pos: 1 });
    const cross = m.addWaterway([[200, 0], [200, 300]]); // x from 190 to 210
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    // One band, its outer side (with the sides of streets), and its shoreline side over the crossing canal.
    expect(doc.querySelectorAll(`g.fringe polygon[data-fringe="${quay.id}"]`)).toHaveLength(1);
    expect(doc.querySelectorAll(`g.sides polyline[data-fringe="${quay.id}"]`)).toHaveLength(1);
    const lines = doc.querySelectorAll(`g.fringe polyline[data-fringe="${quay.id}"]`);
    expect(lines).toHaveLength(1);
    const side = lines[0].getAttribute("points")!.split(" ");
    expect([side[0], side.at(-1)]).toEqual(["190,110", "210,110"]);
    // The crossing canal's shorelines stop at the quay's shoreline side.
    const ys = Array.from(doc.querySelectorAll(`g.shorelines [data-street="${cross.id}"]`),
      (el) => el.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[1])));
    expect(ys.flat().some((y) => y > 110 && y < 130)).toBe(false);
  });

  it("hides street sides on a quay, unless the street passes over its water", () => {
    const m = new CityMap();
    // Canal from y=90 to y=110; side 0 (left of its direction) is the lower
    // shoreline: its quay runs from y=110 to 130.
    const canal = m.addWaterway([[0, 100], [400, 100]]);
    addFringe(m, "quay", { water: canal.id, side: 0, pos: 0 }, { water: canal.id, side: 0, pos: 1 });
    const land = m.addStreet([[50, 300], [50, 120]]); // ends on the quay
    const bridge = m.addStreet([[300, 300], [300, 0]]); // crosses the canal
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const topY = (id: number) => Math.min(...Array.from(
      doc.querySelectorAll(`g.sides polyline[data-street="${id}"]`),
      (el) => Math.min(...el.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[1])))));
    expect(topY(land.id)).toBeCloseTo(130);
    expect(topY(bridge.id)).toBeCloseTo(0);
  });

  it("draws shorelines merged where water meets, tunnels dashed", () => {
    const m = new CityMap();
    const s = m.addStreet([[0, 100], [400, 100]]);
    const canal = m.addWaterway([[100, 0], [100, 400]]);
    m.addWaterway([[0, 200], [400, 200]]);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const shores = (id: number) => doc.querySelectorAll(`g.shorelines [data-street="${id}"]`);
    // Each side of the first canal is cut by the street's bridge and the second canal.
    expect(shores(canal.id)).toHaveLength(6);
    expect(doc.querySelectorAll("g.tunnels polyline")).toHaveLength(0);

    passOver(m, canal, s);
    const tunnel =new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    expect(tunnel.querySelectorAll(`g.tunnels [data-street="${s.id}"]`)).toHaveLength(2);
    expect(tunnel.querySelectorAll(`g.shorelines [data-street="${canal.id}"]`)).toHaveLength(4);
    // The street is not filled under the canal: a mask cuts the canal out.
    expect(tunnel.querySelector(`g.fills polygon[data-street="${s.id}"]`)!.getAttribute("mask"))
      .toBe(`url(#cut-mask-${s.id})`);
    expect(tunnel.querySelector(`mask#cut-mask-${s.id} polygon`)).not.toBeNull();
    expect(parseMap(serializeMap(m)).streets).toEqual(m.streets);
  });

  it("draws water over parks, shorelines not hidden by them", () => {
    const m = new CityMap();
    m.addPark([[0, 0], [400, 0], [400, 400], [0, 400]]);
    const canal = m.addWaterway([[200, -50], [200, 450]]);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const layers = Array.from(doc.documentElement.children, (el) => el.getAttribute("class"));
    expect(layers.indexOf("parks")).toBeLessThan(layers.indexOf("water"));
    expect(doc.querySelectorAll(`g.shorelines [data-street="${canal.id}"]`)).toHaveLength(2);
  });

  it("merges the shorelines of overlapping basins", () => {
    const m = new CityMap();
    const a = m.addBasin("rectangle", [[0, 0], [100, 0], [100, 100], [0, 100]]);
    const b = m.addBasin("rectangle", [[50, 50], [150, 50], [150, 150], [50, 150]]);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const points = (id: number) => Array.from(
      doc.querySelectorAll(`g.shorelines polyline[data-basin="${id}"]`),
      (el) => el.getAttribute("points")!.split(" ").map((p) => p.split(",").map(Number)));
    // No shoreline of either runs inside the other.
    expect(points(a.id).flat().some(([x, y]) => x > 50 && y > 50)).toBe(false);
    expect(points(b.id).flat().some(([x, y]) => x < 100 && y < 100)).toBe(false);
    expect(points(a.id).flat()).toContainEqual([100, 50]);
  });

  // A basin 400 x 200 with an island from (150, 50) to (250, 150).
  const lake = () => {
    const m = new CityMap();
    const basin = m.addBasin("rectangle", [[0, 0], [400, 0], [400, 200], [0, 200]]);
    const island = m.addIsland("rectangle", [[150, 50], [250, 50], [250, 150], [150, 150]]);
    return { m, basin, island };
  };
  const xsOf = (els: NodeListOf<Element>) => Array.from(els,
    (el) => el.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0])));

  it("round-trips islands, with quays along them", () => {
    const { m, island } = lake();
    island.name = "Isle";
    const shores = m.shores();
    m.addFringe("quay", fringeCourse({ water: island.id, side: 0, pos: 0.1 },
      { water: island.id, side: 0, pos: 0.3 }, shoreRuns(shores), shores, false)!);
    m.addIsland("curved", [[300, 20], [380, 30], [350, 90]]);
    const loaded = parseMap(serializeMap(m));
    expect(loaded.islands).toEqual(m.islands);
    expect(loaded.fringes.map((f) => f.via)).toEqual([[[island.id, 0]]]);
    expect(loaded.nextStreetId()).toBe(m.nextStreetId());
  });

  it("draws an island over its water in the land color, water drawn later on it", () => {
    const { m, basin, island } = lake();
    const pond = m.addBasin("ellipse", [[180, 80], [220, 80], [220, 120], [180, 120]]);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const order = Array.from(doc.querySelectorAll("g.water > polygon"), (el) => el.getAttribute("class"));
    expect(order).toEqual(["basin", "island", "basin"]);
    const fill = doc.querySelector(`polygon.island[data-island="${island.id}"]`)!;
    expect(fill.getAttribute("fill")).toBe(DEFAULT_STYLE.landColor);
    expect(doc.querySelectorAll(`g.shorelines [data-island="${island.id}"]`)).toHaveLength(1);
    expect(doc.querySelectorAll(`g.shorelines [data-basin="${basin.id}"]`)).toHaveLength(1);
    expect(doc.querySelectorAll(`g.shorelines [data-basin="${pond.id}"]`)).toHaveLength(1);
  });

  it("bridges a quay along an island over water drawn later across it, as on the mainland", () => {
    const { m, island } = lake();
    const shores = m.shores();
    // Along the island's top edge, y = 50, from x 150 to 250; the quay lies below it.
    const quay = m.addFringe("quay", fringeCourse({ water: island.id, side: 0, pos: 0 },
      { water: island.id, side: 0, pos: 0.25 }, shoreRuns(shores), shores, false)!);
    const lines = () => new DOMParser().parseFromString(serializeMap(m), "image/svg+xml")
      .querySelectorAll(`g.fringe polyline[data-fringe="${quay.id}"]`);
    expect(lines()).toHaveLength(0); // no bridge over the lake it lies in
    m.addWaterway([[200, 0], [200, 200]]); // x from 190 to 210
    const [bridge] = xsOf(lines());
    expect([Math.min(...bridge), Math.max(...bridge)]).toEqual([190, 210]);
  });

  it("brings a street in a tunnel under the water up on an island", () => {
    const { m, basin } = lake();
    const s = m.addStreet([[-50, 100], [450, 100]]);
    passOver(m, basin, s);
    const doc =new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    // The mask shows its fill again on the island, after cutting out the water.
    const fills = Array.from(doc.querySelectorAll(`mask#cut-mask-${s.id} polygon`),
      (el) => el.getAttribute("fill"));
    expect(fills).toEqual(["black", "white"]);
    // Dashed in the water on either side of the island, its sides drawn on it.
    const dashed = xsOf(doc.querySelectorAll(`g.tunnels [data-street="${s.id}"]`));
    expect(dashed).toHaveLength(4);
    expect(dashed.flat().some((x) => x > 150 + 1e-6 && x < 250 - 1e-6)).toBe(false);
    const sides = xsOf(doc.querySelectorAll(`g.sides [data-street="${s.id}"]`));
    expect(sides.filter((xs) => Math.min(...xs) >= 150 - 1e-6 && Math.max(...xs) <= 250 + 1e-6))
      .toHaveLength(2);
  });

  it("draws parks on islands over them", () => {
    const { m } = lake();
    const park = m.addPark([[160, 60], [240, 60], [240, 140]]);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const copy = doc.querySelector(`g.island-parks polygon[data-park="${park.id}"]`)!;
    expect(copy.hasAttribute("class")).toBe(false); // not read back as a park
    expect(doc.querySelector("g.island-parks")!.getAttribute("clip-path")).toBe("url(#island-clip-2)");
    expect(parseMap(serializeMap(m)).parks).toEqual(m.parks);
  });

  it("reads files written before label positions, bridges and curves", () => {
    const old = `<svg xmlns="${SVG_NS}"><g class="street" data-id="1" data-name="A"
      data-x1="0" data-y1="0" data-x2="10" data-y2="0" data-width="5"/></svg>`;
    expect(parseMap(old).streets[0]).toMatchObject({
      labels: [0.5], type: "auto", controls: [], points: [[0, 0], [10, 0]],
    });
    expect(parseMap(old).streets[0].meetings).toBeUndefined();
  });

  it("keeps the bridges of a quay, by the street; numbers fringes of older files on after streets", () => {
    const m = new CityMap();
    m.addWaterway([[0, 200], [400, 200]]);
    const street = m.addStreet([[200, 0], [200, 180]]);
    const end = (pos: number) => ({ water: 1, side: 1, pos });
    const quay = m.addFringe("quay", { from: end(0.8), to: end(0.2), via: [[1, 1]] });
    passOver(m, quay, street);
    expect(quay.id).toBe(3);
    expect(street.meetings).toEqual([{ with: 3, at: 0, upper: 3 }]);
    expect(parseMap(serializeMap(m)).getStreet(street.id)!.meetings).toEqual(street.meetings);

    delete street.meetings;
    const old = serializeMap(m).replace('data-id="3"', 'data-id="1"'); // the canal's id
    const loaded = parseMap(old);
    expect(loaded.fringes[0].id).toBe(3);
    expect(loaded.getRoad(1)!.type).toBe("water");
  });

  it("fills the crossing of a pedestrian street and a quay as auto", () => {
    const m = new CityMap();
    m.addWaterway([[0, 200], [400, 200]]);
    const s = m.addStreet([[200, 0], [200, 180]], [], 10); // ends on the quay
    s.type = "pedestrian";
    // On the upper bank, from y 190 up to 170; it runs right to left, with land on its right.
    const end = (pos: number) => ({ water: 1, side: 1, pos });
    const quay = m.addFringe("quay", { from: end(0.8), to: end(0.2), via: [[1, 1]] });
    const patches = () => Array.from(parse(m).querySelectorAll('g.fills > polygon[data-street="2"]'));
    expect(patches().map((p) => p.getAttribute("fill"))).toEqual([DEFAULT_STYLE.streetFill]);
    passOver(m, s, quay); // the street over the quay: pedestrian
    expect(patches()).toEqual([]);
  });

  it("reads streets marked curved by older files: all inner points are curve controls", () => {
    const old = `<svg xmlns="${SVG_NS}"><g class="street" data-id="1" data-width="5"
      data-curved="true" data-points="0,0 10,10 20,0 30,10"/></svg>`;
    expect(parseMap(old).streets[0].controls).toEqual([1, 2]);
  });

  it("reads canals and rivers of older files as waterways", () => {
    const old = `<svg xmlns="${SVG_NS}">
      <g class="street" data-id="1" data-width="10" data-type="canal" data-points="0,0 10,10"/>
      <g class="street" data-id="2" data-width="20" data-type="river" data-points="0,0 10,10"/>
    </svg>`;
    expect(parseMap(old).streets.map((s) => s.type)).toEqual(["water", "water"]);
  });

  it("round-trips waterway grids", () => {
    const m = new CityMap();
    const g = m.addGrid("rectangular", [[0, 0], [200, 0], [200, 200], [0, 200]], true);
    g.streets = [m.addWaterway([[0, 0], [100, 0]]).id];
    expect(parseMap(serializeMap(m)).grids[0].water).toBe(true);
  });

  it("writes a standalone SVG picture", () => {
    const m = new CityMap();
    m.addStreet([[100, 100], [200, 100]]); // its label on the canvas
    const text = serializeMap(m);
    expect(text.startsWith("<?xml")).toBe(true);

    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    expect(doc.documentElement.namespaceURI).toBe(SVG_NS);
    const shapes = (tag: string) => Array.from(doc.getElementsByTagNameNS(SVG_NS, tag))
      .filter((el) => el.getAttribute("data-street") === "1");
    expect(shapes("polygon")[0].getAttribute("stroke")).toBe("none");
    expect(shapes("polyline")).toHaveLength(2); // long sides only
    expect(shapes("polyline")[0].getAttribute("fill")).toBe("none");
    expect(shapes("text")[0].textContent).toBe("Street #1");
  });

  function parse(m: CityMap): Document {
    return new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
  }

  /** Visible pieces of a street's sides, or of a railway's line. */
  function lines(m: CityMap, id: number, group = "sides"): number {
    return Array.from(parse(m).querySelectorAll(`g.${group} polyline`))
      .filter((el) => el.getAttribute("data-street") === String(id)
        && !el.hasAttribute("stroke-dasharray")).length;
  }

  it("hides side lines of both streets at a crossing, of the lower one at a bridge", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 100], [200, 100]]);
    const b = m.addStreet([[100, 0], [100, 200]]);
    expect([lines(m, a.id), lines(m, b.id)]).toEqual([4, 4]);
    passOver(m, b, a);
    expect([lines(m, a.id), lines(m, b.id)]).toEqual([4, 2]);
  });

  it("lets a pair meet differently at each junction: a curve over a street once, crossing it once", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 100], [400, 100]]);
    const b = m.addStreet([[100, 0], [200, 300], [300, 0]], [1]); // crosses a twice
    const layout = mapLayout(m);
    const [first, second] = pairJunctions(a, b, layout.junctions);
    expect(layout.at(second, a, b)).toBe(1);
    expect([lines(m, a.id), lines(m, b.id)]).toEqual([6, 6]); // both crossings: sides broken twice
    setMeeting(a, b, layout.at(first, a, b), b.id, false);
    // The curve's sides are kept over its bridge, broken at the crossing only.
    expect([lines(m, a.id), lines(m, b.id)]).toEqual([6, 4]);
    const back = parseMap(serializeMap(m));
    expect(back.streets[0].meetings).toEqual([{ with: b.id, at: 0, upper: b.id }]);
  });

  it("reads files of older versions, keeping how a pair met at all its junctions", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 100], [400, 100]]);
    const b = m.addStreet([[100, 0], [200, 300], [300, 0]], [1]);
    const old = serializeMap(m).replace(`data-id="${b.id}"`, `data-id="${b.id}" data-over="${a.id}"`);
    expect(parseMap(old).streets[0].meetings).toEqual([
      { with: b.id, at: 0, upper: b.id }, { with: b.id, at: 1, upper: b.id },
    ]);
  });

  it("opens the help's sample map, of an older version", () => {
    expect(parseMap(town).streets.length).toBeGreaterThan(0);
  });

  it("reads files of older versions with a square or water over a street, ids in data-square, data-basin", () => {
    const m = new CityMap();
    const s = m.addStreet([[0, 100], [600, 100]]);
    const q = m.addSquare("rectangle", [[50, 50], [150, 50], [150, 150], [50, 150]]);
    const b = m.addBasin("rectangle", [[300, 0], [400, 0], [400, 200], [300, 200]]);
    const old = serializeMap(m)
      .replace(`data-square="${q.id}"`, `data-square="${q.id}" data-over="${s.id}"`)
      .replace(`data-basin="${b.id}"`, `data-basin="${b.id}" data-over="${s.id}"`);
    expect(parseMap(old).streets[0].meetings).toEqual([
      { with: q.id, at: 0, upper: q.id }, { with: b.id, at: 0, upper: b.id },
    ]);
  });

  it("bends a curved street's label along a path", () => {
    const m = new CityMap();
    m.addStreet([[0, 0], [100, 80], [200, 0]], [1]);
    const doc = parse(m);
    const textPath = doc.querySelector("text.label textPath")!;
    expect(textPath.textContent).toBe("Street #1");
    const path = doc.querySelector(textPath.getAttribute("href")!)!;
    expect(path.parentElement!.localName).toBe("defs");
  });

  it("puts pedestrian fills under auto ones, but over them at a pedestrian bridge", () => {
    const m = new CityMap();
    const ped = m.addStreet([[0, 100], [200, 100]]);
    ped.type = "pedestrian";
    const auto = m.addStreet([[100, 0], [100, 200]]);
    const fills = () => Array.from(parse(m).querySelectorAll("g.fills polygon"))
      .map((el) => [el.getAttribute("data-street"), el.getAttribute("fill")]);
    const pedFill = m.style.pedestrianFill;
    expect(fills()).toEqual([["1", pedFill], ["2", m.style.streetFill]]);
    passOver(m, ped, auto);
    expect(fills()).toEqual([["1", pedFill], ["2", m.style.streetFill], ["1", pedFill]]);
  });

  it("draws a railway over the streets, cut where a street passes over it", () => {
    const m = new CityMap();
    const street = m.addStreet([[0, 100], [200, 100]]);
    const rail = m.addRailway([[100, 0], [100, 200]]);
    const ties = () => parse(m).querySelectorAll("g.railways polyline[stroke-dasharray]").length;
    expect([lines(m, rail.id, "railways"), ties()]).toEqual([2, 2]); // the street above
    expect(lines(m, street.id)).toBe(2); // ... keeps its sides
    passOver(m, rail, street);
    expect([lines(m, rail.id, "railways"), ties()]).toEqual([1, 1]);
    expect(lines(m, street.id)).toBe(2);
    expect(parse(m).querySelector(`text.label[data-street="${rail.id}"]`)).toBeNull();
  });

  it("draws parks, water and islands, streets, buildings, landmarks, districts, then labels, "
    + "street labels last", () => {
      const m = new CityMap();
      // All labels on the canvas.
      m.addStreet([[100, 100], [200, 100]]);
      m.addLandmark("Church", 100, 150);
      m.addPark([[100, 200], [110, 200], [110, 210]]);
      m.addDistrict([[100, 250], [110, 250], [110, 260]]);
      m.addBuilding("rectangle", [[200, 200], [240, 200], [240, 230], [200, 230]]);
      m.addSquare("ellipse", [[300, 300], [360, 300], [360, 340], [300, 340]]);
      const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
      const layers = Array.from(doc.documentElement.children)
        .map((el) => el.getAttribute("class"));
      expect(layers).toEqual(["land", "parks", "water", "castles", "fringes", "fills",
        "sides", "shorelines", "railways", "tunnels", "buildings", "landmarks", "districts", "labels",
        "grids"]);
      const labels = Array.from(doc.querySelectorAll("text.label")).map((el) => el.textContent);
      expect(labels).toEqual(
        ["District #1", "Park #1", "Church #1", "Building #1", "Square #1", "Street #1"]);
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

  it("keeps labels hidden or shown from the menu, writing none of the hidden", () => {
    const m = new CityMap();
    m.addLandmark("Theatre", 10, 20).labelMode = "hidden";
    m.addPark([[0, 0], [100, 0], [50, 80]]).labelMode = "hidden";
    m.addStreet([[0, 200], [300, 200]]).labelMode = "hidden";
    const shown = m.addStreet([[0, 300], [300, 300]]);
    shown.labelMode = "shown";
    const plain = m.addStreet([[0, 400], [300, 400]]);
    const text = serializeMap(m);
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    expect(Array.from(doc.querySelectorAll("text.label"), (el) => el.textContent?.trim()))
      .toEqual([shown.name, plain.name]);
    const loaded = parseMap(text);
    expect(loaded.landmarks).toEqual(m.landmarks);
    expect(loaded.parks).toEqual(m.parks);
    expect(loaded.streets.map((s) => s.labelMode)).toEqual(["hidden", "shown", undefined]);
  });

  it("reads a label hidden in files of the previous version (data-label-hidden)", () => {
    const m = new CityMap();
    m.addStreet([[0, 200], [300, 200]]);
    const text = serializeMap(m).replace('class="street"', 'class="street" data-label-hidden="true"');
    expect(parseMap(text).streets[0].labelMode).toBe("hidden");
  });

  const BOX: [number, number][] = [[100, 100], [200, 100], [200, 160], [100, 160]];

  it("round-trips the border, the title and the scale bar, drawn over everything", () => {
    const m = new CityMap();
    m.addStreet([[0, 0], [100, 0]]);
    expect(parseMap(serializeMap(m))).toMatchObject({ border: null, title: null, scaleBar: null });
    m.border = { width: 12 };
    m.title = {
      text: "Old Town & Port", subtitle: "", vertical: "bottom", horizontal: "right", enclosed: false,
      fontSize: 40, color: "#aa0000",
    };
    // No subtitle: no attribute, as in files of older versions.
    expect(serializeMap(m)).not.toContain("data-subtitle");
    expect(parseMap(serializeMap(m)).title).toEqual(m.title);
    m.title.subtitle = "1850";
    m.scaleBar = { length: 250, vertical: "top", horizontal: "left" };
    const loaded = parseMap(serializeMap(m));
    expect(loaded.border).toEqual(m.border);
    expect(loaded.title).toEqual(m.title);
    expect(loaded.scaleBar).toEqual(m.scaleBar);
    const doc = new DOMParser().parseFromString(serializeMap(m), "image/svg+xml");
    const layers = Array.from(doc.documentElement.children).map((el) => el.getAttribute("class"));
    expect(layers.slice(-3)).toEqual(["border", "title", "scale-bar"]);
    const lines = Array.from(doc.querySelectorAll("g.title text"));
    expect(lines.map((t) => t.textContent)).toEqual(["Old Town & Port", "1850"]);
    expect(lines.map((t) => Number(t.getAttribute("font-size")))).toEqual([40, 30]); // the subtitle smaller
    expect(Number(lines[1].getAttribute("y"))).toBeGreaterThan(Number(lines[0].getAttribute("y")));
    expect(doc.querySelector("g.title rect")).toBeNull(); // not enclosed
  });

  it("round-trips atlas pages, in a group not displayed, apart from the map's own frame", () => {
    const m = new CityMap();
    m.addStreet([[0, 200], [300, 200]]);
    m.addPark([[200, 100], [300, 100], [300, 150], [200, 150]]);
    m.addLandmark("Architectural monument", 150, 100);
    m.addDistrict([[0, 0], [300, 0], [300, 300], [0, 300]]).opacity = 0.3;
    expect(serializeMap(m)).not.toContain("pages"); // none: nothing written
    m.pages = [
      {
        id: 1, name: "Old Town", box: [100, 50, 500, 350],
        border: { width: 8 }, title: { ...DEFAULT_TITLE, text: "Old Town" }, scaleBar: { ...DEFAULT_SCALE_BAR },
        labels: [
          { ref: { kind: "street", id: 1 }, labels: [0.25, 0.75], labelMode: null },
          { ref: { kind: "park", id: 1 }, labelDx: 10, labelDy: -5 },
          { ref: { kind: "landmark", id: 1 }, labelMode: "hidden" },
          { ref: { kind: "district", id: 1 }, opacity: 0.6 },
        ],
        shown: { ...ALL_SHOWN, icons: false, title: false },
      },
      {
        id: 2, name: "Port", box: [0, 0, 600, 400], border: null, title: null, scaleBar: null, labels: [],
        shown: { ...ALL_SHOWN, districts: false },
      },
    ];
    const text = serializeMap(m);
    const loaded = parseMap(text);
    expect(loaded.pages).toEqual(m.pages);
    expect(loaded.districts[0].opacity).toBe(0.3);
    expect(() => parseMap(text.replace('data-opacity="0.6"', 'data-opacity="2"'))).toThrow(/data-opacity/);
    // Files of older versions: pages show what the map does.
    const older = text.replace(/ data-[a-z-]+-shown="(true|false)"/g, "");
    expect(parseMap(older).pages.map((p) => p.shown)).toEqual([ALL_SHOWN, ALL_SHOWN]);
    // The map has no frame of its own: a page's is not taken for it.
    expect(loaded).toMatchObject({ border: null, title: null, scaleBar: null });
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const pages = doc.documentElement.lastElementChild!;
    expect([pages.getAttribute("class"), pages.getAttribute("display")]).toEqual(["pages", "none"]);
    // The page's frame is drawn on a canvas of its box's size.
    expect(pages.querySelector("path.border")!.getAttribute("d")).toContain("H399V299");
  });

  it("round-trips districts and icons hidden, kept as data, not shown; older files show both", () => {
    const m = new CityMap();
    m.addDistrict([[0, 0], [300, 0], [300, 300], [0, 300]]);
    m.addLandmark("Architectural monument", 150, 100);
    m.addLandmark("Label", 150, 200).name = "Old Bridge";
    m.addBuilding("rectangle", [[400, 400], [460, 400], [460, 440], [400, 440]]).icon = "Church";
    const shown = serializeMap(m);
    expect(shown).not.toContain("-shown");
    expect(parseMap(shown).shown).toEqual(ALL_SHOWN);
    m.shown.districts = false;
    m.shown.icons = false;
    const text = serializeMap(m);
    const loaded = parseMap(text);
    expect(loaded.shown).toEqual({ ...ALL_SHOWN, districts: false, icons: false });
    expect([loaded.districts.length, loaded.landmarks.length, loaded.buildings[0].icon]).toEqual([1, 2, "Church"]);
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    expect(doc.querySelector("g.districts")!.getAttribute("display")).toBe("none");
    expect(doc.querySelector('g.landmark[data-kind="Architectural monument"]')!.getAttribute("display")).toBe("none");
    expect(doc.querySelector("path[data-building]")).toBeNull();
    // Only the text label is shown: no district label, no landmark's with an icon.
    expect(Array.from(doc.querySelectorAll("text.label"), (t) => t.textContent)).toEqual(["Old Bridge", "Building #1"]);
  });

  it("round-trips the border, title and scale bar hidden, kept as data, not shown", () => {
    const m = new CityMap();
    m.border = { width: 12 };
    m.title = { ...DEFAULT_TITLE };
    m.scaleBar = { ...DEFAULT_SCALE_BAR };
    m.shown = { ...ALL_SHOWN, border: false, title: false, scaleBar: false };
    const text = serializeMap(m);
    const loaded = parseMap(text);
    expect(loaded).toMatchObject({ border: m.border, title: m.title, scaleBar: m.scaleBar, shown: m.shown });
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    expect(["path.border", "g.title", "g.scale-bar"].map((s) => doc.querySelector(s)!.getAttribute("display")))
      .toEqual(["none", "none", "none"]);
  });

  it("reads an older file's Museum, landmark or building icon, as an architectural monument; its name kept", () => {
    const m = new CityMap();
    m.addLandmark("Architectural monument", 150, 100).name = "Museum #1";
    m.addBuilding("rectangle", [[400, 400], [460, 400], [460, 440], [400, 440]]).icon = "Architectural monument";
    const old = serializeMap(m).replace(/"Architectural monument"/g, '"Museum"');
    expect(old).toContain('data-icon="Museum"');
    const loaded = parseMap(old);
    expect(loaded.landmarks[0]).toMatchObject({ kind: "Architectural monument", name: "Museum #1" });
    expect(loaded.buildings[0].icon).toBe("Architectural monument");
  });

  it("refuses a page of a malformed box or ref, and drops label values of objects not on the map", () => {
    const m = new CityMap();
    m.addStreet([[0, 200], [300, 200]]);
    m.pages = [{
      id: 1, name: "A", box: [0, 0, 100, 100], border: null, title: null, scaleBar: null,
      labels: [{ ref: { kind: "street", id: 9 }, labels: [0.5] }], shown: { ...ALL_SHOWN },
    }];
    const text = serializeMap(m);
    expect(parseMap(text).pages[0].labels).toEqual([]);
    expect(() => parseMap(text.replace('data-box="0 0 100 100"', 'data-box="0 0 -5 100"'))).toThrow(/data-box/);
    expect(() => parseMap(text.replace('data-ref="street:9"', 'data-ref="tower:9"'))).toThrow(/data-ref/);
  });

  it("round-trips buildings and squares", () => {
    const m = new CityMap();
    m.addStreet([[0, 0], [100, 0]]);
    const b = m.addBuilding("dshape", BOX);
    b.icon = "Church";
    b.labelDy = 12.5;
    m.addBuilding("polygon", [[0, 300], [50, 300], [20, 350]]);
    m.addBuilding("lshape", [...BOX, [120, 130]]);
    m.addBuilding("hshape", [...BOX, [130, 110], [130, 150]]);
    m.addBuilding("cross", [...BOX, [120, 110], [140, 150]]);
    const q = m.addSquare("capsule", [[300, 100], [400, 100], [400, 140], [300, 140]]);
    q.type = "pedestrian";
    q.meetings = [{ with: 9, at: 0, upper: 9 }]; // as a square keeps them, of a way that is no street
    m.addSquare("cross", [[300, 200], [400, 200], [400, 300], [300, 300], [330, 230], [370, 270]]);

    const loaded = parseMap(serializeMap(m));
    expect(loaded.buildings).toEqual(m.buildings);
    expect(loaded.squares).toEqual(m.squares);
    expect(loaded.nextStreetId()).toBe(4);
  });

  it("round-trips arcs' bands; an arc with none takes a new arc's", () => {
    const m = new CityMap();
    m.addBuilding("arc", BOX, { width: 12.5, start: 300, end: 45 });
    m.addSquare("arc", [[300, 100], [400, 100], [400, 140], [300, 140]], { width: 8, start: 0, end: 180 });
    m.addBasin("arc", [[0, 300], [100, 300], [100, 400], [0, 400]], false, { width: 30, start: 90, end: 270 });
    m.addIsland("arc", [[200, 300], [300, 300], [300, 400], [200, 400]], "hill", { width: 10, start: 10, end: 20 });
    const text = serializeMap(m);
    expect(text).toContain('data-arc="12.5,300,45"');
    const loaded = parseMap(text);
    expect(loaded.buildings).toEqual(m.buildings);
    expect(loaded.squares).toEqual(m.squares);
    expect(loaded.basins).toEqual(m.basins);
    expect(loaded.islands).toEqual(m.islands);
    expect(parseMap(text.replace(/ data-arc="12.5,300,45"/, "")).buildings[0].arc)
      .toEqual({ width: 15, start: 270, end: 90 }); // half way to the centre of its box, 100 by 60
    expect(() => parseMap(text.replace('data-arc="12.5,300,45"', 'data-arc="12.5,300"'))).toThrow("data-arc");
    expect(() => parseMap(text.replace('data-arc="12.5,300,45"', 'data-arc="0,300,45"'))).toThrow("data-arc");
  });

  it("rejects malformed buildings and squares", () => {
    const bad = (body: string) => () => parseMap(`<svg xmlns="${SVG_NS}">${body}</svg>`);
    const pts = 'points="0,0 1,0 1,1"';
    expect(bad(`<polygon class="building" data-building="1" data-shape="star" ${pts}
      data-points="0,0 1,0 1,1"/>`)).toThrow("data-shape");
    expect(bad(`<polygon class="building" data-building="1" data-shape="ellipse" ${pts}
      data-points="0,0 1,0 1,1"/>`)).toThrow("data-points"); // a box has 4 corners
    expect(bad(`<polygon class="square" data-square="1" data-shape="polygon" ${pts}
      data-points="0,0 1,0 1,1" data-type="railway"/>`)).toThrow("data-type");
  });

  it("round-trips a railway network", () => {
    const m = new CityMap();
    const s = m.addStation([[100, 100], [200, 100], [200, 160], [100, 160]], 2);
    s.name = "Central";
    s.railways.push(m.addRailway([[100, 130], [60, 130], [20, 130]]).id,
      m.addRailway([[200, 130], [240, 130], [280, 130]]).id);
    const loaded = parseMap(serializeMap(m));
    expect(loaded.stations).toEqual(m.stations);
    expect(loaded.streets).toEqual(m.streets);
  });

  it("rejects a railway network of missing railways, or uneven sides", () => {
    const bad = (sides: number, railways: string) => () => parseMap(`<svg xmlns="${SVG_NS}">
      <polygon class="station" data-station="1" points="0,0 10,0 10,10 0,10"
        data-sides="${sides}" data-railways="${railways}"/></svg>`);
    expect(bad(1, "5")).toThrow("data-railways");
    expect(bad(3, "")).toThrow("data-sides");
    const m = new CityMap();
    const s = m.addStation([[0, 0], [10, 0], [10, 10], [0, 10]], 2);
    s.railways.push(m.addRailway([[0, 5], [-40, 5], [-80, 5]]).id);
    expect(() => parseMap(serializeMap(m))).toThrow("data-railways");
  });

  it("draws a square like a street: sides hidden at a crossing, kept over a bridge", () => {
    const m = new CityMap();
    const q = m.addSquare("rectangle", BOX);
    const s = m.addStreet([[0, 130], [150, 130]]); // ends inside the square
    const squareSides = () => Array.from(parse(m).querySelectorAll("g.sides polyline"))
      .filter((el) => el.getAttribute("data-square") === String(q.id)).length;
    expect([squareSides(), lines(m, s.id)]).toEqual([2, 2]); // the outline cut by the street
    passOver(m, q, s);
    expect([squareSides(), lines(m, s.id)]).toEqual([1, 2]); // the street's ends hidden
    const fill = parse(m).querySelector("g.fills polygon.square")!;
    expect(fill.getAttribute("fill")).toBe(m.style.streetFill);
  });

  it("puts a square over a railway by default", () => {
    const m = new CityMap();
    m.addSquare("rectangle", BOX);
    const rail = m.addRailway([[150, 0], [150, 300]]);
    expect(lines(m, rail.id, "railways")).toBe(2);
  });

  it("draws a building outlined, with its landmark icon in the centre", () => {
    const m = new CityMap();
    const b = m.addBuilding("rectangle", BOX);
    expect(parse(m).querySelectorAll(`[data-building="${b.id}"]`)).toHaveLength(2); // + label
    b.icon = "Architectural monument";
    const shapes = parse(m).querySelectorAll(`g.buildings [data-building="${b.id}"]`);
    expect(shapes).toHaveLength(2);
    expect(shapes[0].getAttribute("stroke")).toBe(m.style.streetStroke);
    expect(shapes[1].getAttribute("transform")).toBe("translate(150 130)");
    // An H-shape's in the centre of its outline: a U, its 40 x 40 notch at the top.
    const u = m.addBuilding("hshape", [...BOX, [130, 140], [130, 160]]);
    u.icon = "Architectural monument";
    const icon = parse(m).querySelector(`g.buildings path[data-building="${u.id}"]`)!;
    const [x, y] = icon.getAttribute("transform")!.match(/[\d.]+/g)!.map(Number);
    expect(x).toBeCloseTo(150);
    expect(y).toBeCloseTo((6000 * 130 - 1600 * 120) / 4400);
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
    const bad = (attrs: string) => () =>
      parseMap(`<svg xmlns="${SVG_NS}"><g class="street" data-id="1" data-width="5" ${attrs}/></svg>`);
    expect(bad("")).toThrow("Malformed");
    expect(bad('data-points="0,0"')).toThrow("data-points");
    expect(bad('data-points="0,0 1,1 2,0" data-controls="2"')).toThrow("data-controls"); // an end
    expect(bad('data-points="0,0 1,1" data-type="tram"')).toThrow("data-type");
  });

  it("keeps a sea background, with what its open sea passes over, and land seashores", () => {
    const map = new CityMap(1200, 800, true);
    map.addSea([[600, 0], [600, 800]], true, [[1200, 800], [1200, 0]]);
    const street = map.addStreet([[300, 400], [900, 400]]);
    passOver(map, map.openSea!, street);
    const back = parseMap(serializeMap(map));
    expect(back.openSea).toMatchObject({ id: 0, points: [] });
    expect(back.streets[0].meetings).toEqual([{ with: 0, at: 0, upper: 0 }]);
    expect(back.openSea!.corners).toEqual([[0, 0], [1200, 0], [1200, 800], [0, 800]]);
    expect(back.seas[0]).toMatchObject({ type: "land", name: "Land #1" });
    // A map of land background, as files of older versions are.
    const land = parseMap(serializeMap(new CityMap()));
    expect(land.openSea).toBeNull();
  });
});
