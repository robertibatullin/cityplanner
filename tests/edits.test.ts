import { describe, expect, it } from "vitest";
import {
  controlPoints, cropMap, freeLabelPos, labelsApart, mapPoints, movableRefs, pageMap, shiftObject,
  stationRailways, withoutPoint, withPoint,
} from "../src/edits";
import { areaCenter, type Point, pointInPolygon } from "../src/geometry";
import { labelSpot } from "../src/labels";
import { CityMap, DEFAULT_SCALE_BAR, DEFAULT_TITLE, isWater, type Page } from "../src/model";
import { renderMap } from "../src/render";
import { fringeCourse, fringeShores, shoreRuns } from "../src/shores";

describe("points deleted and inserted", () => {
  const curve: Point[] = [[0, 0], [100, 0], [200, 100], [300, 100], [400, 0]]; // controls 1, 2, 3

  it("delete a point: controls renumbered, an open line's new end no control", () => {
    expect(withoutPoint({ points: curve, controls: [1, 2, 3] }, 2, false))
      .toEqual({ points: [[0, 0], [100, 0], [300, 100], [400, 0]], controls: [1, 2] });
    // The first end gone: the control next to it is the new end, the end segment lost.
    expect(withoutPoint({ points: curve, controls: [1, 2, 3] }, 0, false))
      .toEqual({ points: curve.slice(1), controls: [1, 2] });
    expect(withoutPoint({ points: curve, controls: [1, 2, 3] }, 4, false).controls).toEqual([1, 2]);
    // A polygon's first vertex: the rest stay, in order.
    expect(withoutPoint({ points: [[0, 0], [100, 0], [100, 100], [0, 100]], controls: [] }, 0, true).points)
      .toEqual([[100, 0], [100, 100], [0, 100]]);
  });

  it("insert a point on the nearest segment: a corner on a straight one, a control among controls", () => {
    const polyline: Point[] = [[0, 0], [100, 0], [100, 100]];
    expect(withPoint({ points: polyline, controls: [] }, [50, 8], false))
      .toEqual({ points: [[0, 0], [50, 0], [100, 0], [100, 100]], controls: [], index: 1 });
    expect(withPoint({ points: curve, controls: [1, 2, 3] }, [250, 103], false))
      .toEqual({ points: [...curve.slice(0, 3), [250, 100], ...curve.slice(3)], controls: [1, 2, 3, 4], index: 3 });
    // A polygon's closing edge, from its last vertex to its first.
    const square: Point[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    expect(withPoint({ points: square, controls: [] }, [-3, 50], true))
      .toEqual({ points: [...square, [0, 50]], controls: [], index: 4 });
    // Too close to a point next to it.
    expect(withPoint({ points: polyline, controls: [] }, [3, 0], false)).toBeNull();
  });
});

describe("map edits", () => {
  it("move a station with its railways, and a grid's streets with its polygon", () => {
    const map = new CityMap();
    const s = map.addStation([[100, 100], [200, 100], [200, 160], [100, 160]], 1);
    s.railways.push(map.addRailway([[100, 130], [60, 130], [20, 130]]).id);
    shiftObject(map, { kind: "station", id: s.id }, 10, 5);
    expect(s.points[0]).toEqual([110, 105]);
    expect(stationRailways(map, s)[0].points[2]).toEqual([30, 135]);

    const g = map.addGrid("rectangular", [[300, 300], [500, 300], [500, 500], [300, 500]]);
    mapPoints(map, { kind: "grid", id: g.id }, ([x, y]) => [x + 100, y]);
    expect(g.streets.length).toBeGreaterThan(0);
    const xs = g.streets.flatMap((id) => map.getStreet(id)!.points.map(([x]) => x));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(400 - 1e-9);
  });

  it("list as movable all but seas and fringes, a network's railways with their station", () => {
    const map = new CityMap();
    const s = map.addStation([[100, 100], [200, 100], [200, 160], [100, 160]], 1);
    s.railways.push(map.addRailway([[100, 130], [60, 130], [20, 130]]).id);
    map.addPark([[0, 0], [50, 0], [50, 50]]);
    expect(movableRefs(map, () => true)).toEqual([{ kind: "park", id: 1 }, { kind: "station", id: 1 }]);
    expect(controlPoints(map, { kind: "park", id: 1 })).toHaveLength(4);
  });

  it("keep a street's labels a label's length apart, finding the nearest free place", () => {
    const map = new CityMap();
    const s = map.addStreet([[0, 0], [400, 0]]);
    expect(labelsApart(map, s, [0.2, 0.25])).toBe(false);
    expect(labelsApart(map, s, [0.2, 0.8])).toBe(true);
    const free = freeLabelPos(map, s, 0.5)!;
    expect(labelsApart(map, s, [...s.labels, free])).toBe(true);
  });

  it("crop a map: what lies outside goes, what lies inside is shifted by the box's corner", () => {
    const map = new CityMap();
    map.addPark([[10, 10], [50, 10], [50, 50]]); // outside
    map.addPark([[110, 110], [150, 110], [150, 150]]); // inside
    const cutStreet = map.addStreet([[50, 150], [250, 150]]); // cut by the box's left edge
    cropMap(map, [100, 100, 300, 300]);
    expect(map.parks).toHaveLength(1);
    expect(map.parks[0].points[0]).toEqual([10, 10]);
    expect(map.streets[0].points).toEqual([[-50, 50], [150, 50]]);
    expect(cutStreet.labels[0]).toBeGreaterThan(0.5); // to the middle of its part inside
    expect([map.width, map.height]).toEqual([200, 200]);
  });

  it("crop a map: inside kept with its labels, outside deleted, labels of what is cut moved inside", () => {
    const map = new CityMap();
    const cutStreet = map.addStreet([[0, 200], [300, 200]]);
    map.addStreet([[600, 600], [700, 600]]);
    const inner = map.addPark([[200, 100], [300, 100], [300, 200], [200, 200]]);
    inner.labelDx = 10;
    const cutPark = map.addPark([[450, 100], [600, 100], [600, 200], [450, 200]]);
    map.addLandmark("Architectural monument", 150, 100);
    map.addLandmark("Architectural monument", 1000, 700);
    map.title = { ...DEFAULT_TITLE };
    cropMap(map, [100, 50, 500, 350]);
    expect([map.width, map.height]).toEqual([400, 300]);
    expect(map.title).not.toBeNull();
    expect(map.streets.map((s) => s.id)).toEqual([cutStreet.id]);
    expect(map.streets[0].points).toEqual([[-100, 150], [200, 150]]);
    // Middle of its part inside, kept half its font size (12) in from the edge.
    expect(map.streets[0].labels[0]).toBeCloseTo((100 + 6 + 300) / 2 / 300);
    expect(map.parks.map((p) => p.id)).toEqual([inner.id, cutPark.id]);
    expect(map.parks[0]).toMatchObject({ points: [[100, 50], [200, 50], [200, 150], [100, 150]], labelDx: 10 });
    // In the middle of its part inside, to a grid step (see labels.labelSpot).
    expect(Math.abs(map.parks[1].labelDx + 50)).toBeLessThan(1);
    expect(Math.abs(map.parks[1].labelDy)).toBeLessThan(2);
    expect(map.landmarks).toMatchObject([{ x: 50, y: 50 }]);
  });

  it("crop a map: a fringe whose band reaches inside is kept, with its water outside", () => {
    const map = new CityMap();
    const basin = map.addBasin("rectangle", [[0, 0], [100, 0], [100, 100], [0, 100]]); // wholly outside
    const waters = map.roads().filter(isWater);
    // Along its right side, x 100, its band on land from x 100 to 120, its middle at 110.
    const c = fringeCourse({ water: basin.id, side: 0, pos: 0.3 }, { water: basin.id, side: 0, pos: 0.45 },
      shoreRuns(waters), waters, false)!;
    const quay = map.addFringe("quay", c);
    quay.width = 20;
    map.addBasin("rectangle", [[0, 200], [100, 200], [100, 300], [0, 300]]); // outside, with no fringe
    cropMap(map, [115, 0, 300, 300]);
    expect(map.fringes.map((f) => f.id)).toEqual([quay.id]);
    expect(map.basins.map((b) => b.id)).toEqual([basin.id]);
    const shores = map.shores();
    expect(fringeShores(quay, shoreRuns(shores), shores)).toHaveLength(1);
    cropMap(map, [10, 0, 185, 300]); // now the band, at x -15 to 5, is outside
    expect(map.fringes).toHaveLength(0);
    expect(map.basins).toHaveLength(0);
  });

  it("crop a map: the title and scale bar scale with the canvas width, the bar to whole 100 m", () => {
    const map = new CityMap(1200, 800);
    map.title = { ...DEFAULT_TITLE, fontSize: 36 };
    map.scaleBar = { ...DEFAULT_SCALE_BAR, length: 500 };
    cropMap(map, [0, 0, 400, 400]); // a third of the width
    expect(map.title.fontSize).toBeCloseTo(12);
    expect(map.scaleBar.length).toBe(200); // 166.7 m, rounded
    map.scaleBar.length = 100;
    cropMap(map, [0, 0, 100, 100]);
    expect(map.scaleBar.length).toBe(100); // never shorter
  });

  it("crop a map: a cut area's label lies inside its part; a label with no room inside is left out "
    + "where drawn, not hidden, and shows when zooming in lets it fit", () => {
    const map = new CityMap();
    // A district whose part inside is a U round the central one: its centroid lies in the central one.
    const u = map.addDistrict([[0, 0], [100, 0], [100, 300], [500, 300], [500, 0], [600, 0], [600, 500], [0, 500]]);
    u.name = "Outer";
    map.addDistrict([[100, 0], [500, 0], [500, 300], [100, 300]]).name = "Central";
    // Streets cut by the top edge: one reaching well inside, one barely.
    const long = map.addStreet([[300, -100], [300, 350]]);
    long.name = "Long";
    const short = map.addStreet([[400, -100], [400, 30]]);
    short.name = "Short street";
    // A landmark whose label sticks out at the top, and an area name there.
    const museum = map.addLandmark("Architectural monument", 450, 4);
    museum.labelDy = -10;
    const area = map.addLandmark("Area", 300, 2);
    area.name = "Old town";
    cropMap(map, [0, 0, 600, 400]);

    const [cx, cy] = areaCenter(u);
    expect(pointInPolygon([cx + u.labelDx, cy + u.labelDy], u.points)).toBe(true);
    for (const o of [long, short, museum, area]) expect(o.labelMode).toBeUndefined();
    expect(map.landmarks.map((l) => l.kind)).toEqual(["Architectural monument", "Area"]);
    const labelled = (svg: SVGSVGElement, kind: string, id: number) =>
      svg.querySelector(`text.label[data-${kind}="${id}"]`) !== null;
    // In the file: left out where they stick out of the canvas.
    const file = renderMap(document, map);
    expect(labelled(file, "street", long.id)).toBe(true);
    expect(labelled(file, "street", short.id)).toBe(false);
    expect(labelled(file, "landmark", museum.id)).toBe(false);
    expect(labelled(file, "landmark", area.id)).toBe(false);
    // Zoomed in 4 times, as the editor draws it (see Editor.viewMap): the street's label fits.
    map.style = { ...map.style, fontSize: map.style.fontSize / 4 };
    expect(labelled(renderMap(document, map, 4), "street", short.id)).toBe(true);
  });

  it("derive a page: the master cut to its box, with the page's own frame, the master unchanged", () => {
    const master = new CityMap(1200, 800);
    master.title = { ...DEFAULT_TITLE, text: "City" };
    master.addPark([[100, 100], [150, 100], [150, 150]]); // inside the page
    master.addPark([[900, 600], [950, 600], [950, 650]]); // outside it
    master.pages = [{
      id: 1, name: "Centre", box: [0, 0, 600, 400], border: null,
      title: { ...DEFAULT_TITLE, text: "Centre" }, scaleBar: { ...DEFAULT_SCALE_BAR }, labels: [],
      districtsShown: true, iconsShown: true,
    }];
    const page = master.pages[0];
    const before = master.clone();
    const map = pageMap(master, page);
    expect([map.width, map.height]).toEqual([600, 400]);
    expect(map.parks).toHaveLength(1);
    expect(map.title?.text).toBe("Centre");
    expect(map.title).not.toBe(page.title); // a copy: the page is not changed through it
    expect(map.scaleBar).toEqual(DEFAULT_SCALE_BAR);
    expect(map.pages).toEqual([]);
    expect(master).toEqual(before);
  });

  it("derive a page: its label values win over the master's and over cropping's placement", () => {
    const master = new CityMap(1200, 800);
    const cut = master.addStreet([[-200, 100], [400, 100]]); // cut by the page's left edge
    cut.name = "Long street";
    const hidden = master.addStreet([[100, 300], [500, 300]]);
    hidden.name = "Quiet street";
    hidden.labelMode = "hidden";
    const park = master.addPark([[200, 200], [300, 200], [300, 260], [200, 260]]);
    park.name = "Green";
    park.labelMode = "shown";
    const district = master.addDistrict([[0, 0], [300, 0], [300, 300], [0, 300]]);
    const other = master.addDistrict([[300, 0], [500, 0], [500, 300], [300, 300]]);
    other.opacity = 0.9; // the whole-canvas page's own: not the page's
    const page: Page = {
      id: 1, name: "West", box: [0, 0, 600, 400], border: null, title: null, scaleBar: null,
      labels: [
        { ref: { kind: "street", id: cut.id }, labels: [0.4] },
        { ref: { kind: "street", id: hidden.id }, labelMode: null },
        { ref: { kind: "park", id: park.id }, labelDx: 10, labelDy: -5, labelMode: "hidden" },
        { ref: { kind: "street", id: 99 }, labelMode: "hidden" }, // of no object: ignored
        { ref: { kind: "district", id: district.id }, opacity: 0.5 },
      ],
      districtsShown: true, iconsShown: false,
    };
    const map = pageMap(master, page);
    // Its districts' opacities and what it shows are its own.
    expect(map.districts.map((d) => d.opacity)).toEqual([0.5, undefined]);
    expect([district.opacity, other.opacity]).toEqual([undefined, 0.9]);
    expect([map.districtsShown, map.iconsShown]).toEqual([true, false]);
    expect(map.getStreet(cut.id)!.labels).toEqual([0.4]); // not cropping's middle of the part inside
    expect(map.getStreet(hidden.id)!.labelMode).toBeUndefined();
    const p = map.get("park", park.id)!;
    expect([p.labelDx, p.labelDy, p.labelMode]).toEqual([10, -5, "hidden"]);
    expect(hidden.labelMode).toBe("hidden"); // the master's own unchanged
    expect(cut.labels).toEqual([0.5]);
  });

  it("find the place with most room for a label inside a polygon and a box", () => {
    const square: Point[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const [x, y] = labelSpot(square, [0, 0, 100, 100], 40, 10)!;
    expect(x).toBeCloseTo(50, -1);
    expect(y).toBeCloseTo(50, -1);
    expect(labelSpot(square, [0, 0, 100, 100], 120, 10)).toBeNull(); // longer than the box
    const [x2] = labelSpot(square, [-100, 0, 200, 100], 120, 10)!; // sticks out of the polygon only
    expect(x2).toBeCloseTo(50, -1);
    expect(labelSpot(square, [0, 0, 100, 8], 40, 10)).toBeNull(); // too low a strip
  });
});
