import { describe, expect, it } from "vitest";
import {
  controlPoints, cropMap, freeLabelPos, labelsApart, mapPoints, movableRefs, shiftObject, stationRailways,
} from "../src/edits";
import { CityMap } from "../src/model";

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
});
