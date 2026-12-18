import { describe, expect, it } from "vitest";
import {
  CityMap, defaultUpper, keeperOf, LANDMARK_LABEL_OFFSET, possibleLayers, RAILWAY_WIDTH, type Road, setMeeting,
  upperAt, upperIn, validLayers, type Way, wayLevels,
} from "../src/model";
import { DEFAULT_STYLE, DISTRICT_COLORS } from "../src/style";
describe("Water", () => {
  it("makes waterways as wide as new streets, numbered apart from them", () => {
    const m = new CityMap();
    m.addStreet([[0, 0], [100, 100]]);
    const a = m.addWaterway([[0, 0], [100, 0]]);
    const b = m.addWaterway([[0, 50], [50, 80], [100, 50]], [1]);
    expect(a).toMatchObject({ type: "water", controls: [], name: "Waterway #1",
      width: DEFAULT_STYLE.streetWidth });
    expect(b).toMatchObject({ type: "water", controls: [1], name: "Waterway #2",
      width: DEFAULT_STYLE.streetWidth });
  });

  it("numbers basins and seas with streets, and deletes them with their tunnels", () => {
    const m = new CityMap();
    const s = m.addStreet([[0, 0], [100, 0]]);
    const b = m.addBasin("curved", [[0, 0], [50, 0], [50, 50]]);
    const sea = m.addSea([[0, 100], [200, 0]], true, []);
    expect([b.id, b.name, sea.id, sea.name]).toEqual([2, "Basin #1", 3, "Sea #1"]);
    expect(m.getRoad(3)).toBe(sea);
    setMeeting(s, b, 0, b.id, false); // kept by the street
    expect(s.meetings).toEqual([{ with: b.id, at: 0, upper: b.id }]);
    m.delete({ kind: "basin", id: b.id });
    expect([m.basins, s.meetings]).toEqual([[], undefined]);
  });

  it("meets streets by a bridge unless set to a tunnel, water by a crossing, squares below", () => {
    const m = new CityMap();
    const s = m.addStreet([[0, 0], [100, 0]]);
    const rail = m.addRailway([[0, 10], [100, 10]]);
    const river = m.addWaterway([[50, -50], [50, 50]]);
    const basin = m.addBasin("rectangle", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    const q = m.addSquare("rectangle", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(upperAt(s, river, 0)).toBe(s.id);
    expect(upperAt(river, rail, 0)).toBe(rail.id);
    setMeeting(s, river, 0, river.id, false);
    expect(upperAt(s, river, 0)).toBe(river.id);
    expect(upperAt(s, river, 1)).toBe(s.id); // another junction of theirs: as by default
    expect(upperAt(river, basin, 0)).toBeNull(); // fixed
    expect(upperAt(basin, q, 0)).toBe(q.id);
  });
});

describe("Layers of a junction", () => {
  const m = new CityMap();
  const down = m.addStreet([[0, 0], [100, 0]]);
  const up = m.addStreet([[0, 10], [100, 10]]);
  const river = m.addWaterway([[0, 20], [100, 20]]);
  const ways = [down, up, river];
  const pairs: [Road, Road][] = [[down, up], [down, river], [up, river]];

  it("allow one tunnel at most, and no crossing at a junction with water", () => {
    const valid = (layers: number[][]) =>
      validLayers(ways, pairs, (a, b) => upperIn(layers, a, b));
    expect(valid([[2], [1], [3]])).toBe(true);
    expect(valid([[2], [3], [1]])).toBe(true); // Down Street in a tunnel
    expect(valid([[1, 2], [3]])).toBe(false); // two bridges crossing over water
    expect(valid([[3], [1, 2]])).toBe(false); // crossing under water: two tunnels
    expect(valid([[3], [1], [2]])).toBe(false); // two tunnels
    expect(valid([[1, 2, 3]])).toBe(false); // a street level with water
    expect(possibleLayers(ways, pairs)).toHaveLength(4);
  });

  it("put the later of two ways meeting in water over the earlier one by default", () => {
    expect(upperAt(down, up, 0)).toBeNull();
    expect(upperAt(down, up, 0, true)).toBe(up.id);
    setMeeting(down, up, 0, down.id, true);
    expect(upperAt(down, up, 0, true)).toBe(down.id);
    setMeeting(down, up, 0, up.id, true); // the default: nothing kept
    expect(down.meetings).toBeUndefined();
  });

  it("are found from how each pair meets, unless they contradict", () => {
    expect(wayLevels(ways, pairs, (a, b) => defaultUpper(a, b))).toEqual(new Map([[1, 0], [2, 0], [3, 1]]));
    // Down over Up, Up over the river, the river over Down: a cycle.
    const cycle = (a: Way, b: Way) =>
      (a === down && b === up ? down.id : a === down && b === river ? river.id : up.id);
    expect(wayLevels(ways, pairs, cycle)).toBeNull();
  });
});

describe("CityMap", () => {
  it("names and numbers new streets", () => {
    const m = new CityMap();
    const s1 = m.addStreet([[0, 0], [100, 0]]);
    const s2 = m.addStreet([[0, 50], [100, 50]]);
    expect([s1.id, s1.name]).toEqual([1, "Street #1"]);
    expect([s2.id, s2.name]).toEqual([2, "Street #2"]);
    expect(s1.width).toBe(DEFAULT_STYLE.streetWidth);
    expect(m.getStreet(2)).toBe(s2);
    expect(m.getStreet(99)).toBeUndefined();
  });

  it("continues numbering after the highest existing id", () => {
    const m = new CityMap();
    m.addStreet([[0, 0], [10, 0]]).id = 7;
    expect(m.addStreet([[0, 0], [0, 10]]).name).toBe("Street #8");
  });

  it("rejects zero-length streets", () => {
    expect(() => new CityMap().addStreet([[5, 5], [5, 5]])).toThrow();
  });

  it("deletes a street and how others meet it", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 0], [100, 0]]);
    const b = m.addStreet([[50, -50], [50, 50]]);
    const c = m.addStreet([[60, -50], [60, 50]]);
    setMeeting(a, c, 0, c.id, false); // kept by a
    setMeeting(b, c, 0, b.id, false); // kept by b
    m.deleteStreet(c.id);
    expect(m.streets).toEqual([a, b]);
    expect([a.meetings, b.meetings]).toEqual([undefined, undefined]);
  });

  it("numbers squares with streets, names buildings and squares apart", () => {
    const m = new CityMap();
    const box: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    m.addStreet([[0, 0], [100, 0]]);
    const q = m.addSquare("ellipse", box);
    const b = m.addBuilding("rectangle", box);
    expect([q.id, q.name, q.type]).toEqual([2, "Square #1", "auto"]);
    expect([b.id, b.name, b.icon]).toEqual([1, "Building #1", null]);
    expect(m.addStreet([[0, 50], [100, 50]]).id).toBe(3);
    expect(m.getRoad(2)).toBe(q);
    expect(m.addCopy("square", q).id).toBe(4);
  });

  it("deletes a square and how a street meets it", () => {
    const m = new CityMap();
    const s = m.addStreet([[0, 0], [100, 0]]);
    const q = m.addSquare("rectangle", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    setMeeting(s, q, 0, s.id, false);
    m.delete({ kind: "square", id: q.id });
    expect([m.squares, s.meetings]).toEqual([[], undefined]);
  });

  it("puts a square over a railway by default, meets a street by a crossing", () => {
    const m = new CityMap();
    const q = m.addSquare("rectangle", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    const rail = m.addRailway([[0, 0], [100, 0]]);
    const s = m.addStreet([[0, 0], [100, 50]]);
    expect(upperAt(q, rail, 0)).toBe(q.id);
    expect(upperAt(q, s, 0)).toBeNull();
    expect(keeperOf(q, s)).toBe(s); // the street keeps how they meet
  });

  it("names landmarks per kind, places their labels below them", () => {
    const m = new CityMap();
    m.addLandmark("Church", 0, 0);
    m.addLandmark("Architectural monument", 0, 0);
    const c2 = m.addLandmark("Church", 10, 20);
    expect(m.landmarks.map((l) => l.name)).toEqual(["Church #1", "Architectural monument #1", "Church #2"]);
    expect(c2).toMatchObject({ id: 3, labelDx: 0, labelDy: LANDMARK_LABEL_OFFSET });
  });

  it("gives new districts the next color in turn", () => {
    const m = new CityMap();
    const tri: [number, number][] = [[0, 0], [10, 0], [0, 10]];
    for (let i = 0; i <= DISTRICT_COLORS.length; i++) m.addDistrict(tri);
    expect(m.districts.map((d) => d.color))
      .toEqual([...DISTRICT_COLORS.keys(), 0]);
    expect(m.addPark(tri).name).toBe("Park #1");
  });

  it("deletes objects of any kind", () => {
    const m = new CityMap();
    m.addLandmark("Monument", 0, 0);
    m.addPark([[0, 0], [10, 0], [0, 10]]);
    m.delete({ kind: "landmark", id: 1 });
    m.delete({ kind: "park", id: 1 });
    expect([m.landmarks, m.parks]).toEqual([[], []]);
  });

  it("clones deeply", () => {
    const m = new CityMap();
    m.addPark([[0, 0], [10, 0], [0, 10]]);
    const copy = m.clone();
    copy.parks[0].points[0][0] = 99;
    copy.style.fontSize = 30;
    expect(m.parks[0].points[0][0]).toBe(0);
    expect(m.style.fontSize).toBe(DEFAULT_STYLE.fontSize);
  });

  it("switches each junction of a pair between crossing and either bridge, kept by the earlier street", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 0], [100, 0]]);
    const b = m.addStreet([[50, -50], [50, 50]]);
    expect(upperAt(a, b, 0)).toBeNull();
    setMeeting(a, b, 0, a.id, false);
    expect([upperAt(a, b, 0), upperAt(b, a, 0), upperAt(a, b, 1)]).toEqual([a.id, a.id, null]);
    setMeeting(b, a, 1, b.id, false);
    expect(a.meetings).toEqual([{ with: b.id, at: 0, upper: a.id }, { with: b.id, at: 1, upper: b.id }]);
    expect(b.meetings).toBeUndefined();
    setMeeting(b, a, 0, null, false, "roundabout");
    expect(a.meetings).toContainEqual({ with: b.id, at: 0, upper: null, interchange: "roundabout" });
  });

  it("makes railways unnamed, fixed-width and curved, met by bridges", () => {
    const m = new CityMap();
    const street = m.addStreet([[0, 0], [100, 0]]);
    const r1 = m.addRailway([[50, -50], [50, 50]]);
    const r2 = m.addRailway([[0, -10], [100, 10]]);
    expect(r1).toMatchObject({ type: "railway", name: "", width: RAILWAY_WIDTH });
    expect(upperAt(street, r1, 0)).toBe(street.id); // street above by default
    expect(upperAt(r1, r2, 0)).toBe(r2.id); // the later railway above by default
    setMeeting(r1, r2, 0, r1.id, false);
    expect(upperAt(r2, r1, 0)).toBe(r1.id);
  });

  it("adds a copy with a new id, meeting others by default", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 0], [100, 0]]);
    a.meetings = [{ with: 5, at: 0, upper: 5 }];
    const copy = m.addCopy("street", a);
    expect(copy).toMatchObject({ id: 2, name: "Street #1" });
    expect(copy.meetings).toBeUndefined();
    expect(copy.points).not.toBe(a.points);
    expect(a.meetings).toHaveLength(1);
  });
});
