import { describe, expect, it } from "vitest";
import {
  CityMap, LANDMARK_LABEL_OFFSET, RAILWAY_WIDTH, setUpperStreet, upperStreet,
} from "../src/model";
import { DEFAULT_STYLE, DISTRICT_COLORS } from "../src/style";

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

  it("deletes a street and the bridges over it", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 0], [100, 0]]);
    const b = m.addStreet([[50, -50], [50, 50]]);
    b.over = [a.id];
    m.deleteStreet(a.id);
    expect(m.streets).toEqual([b]);
    expect(b.over).toEqual([]);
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

  it("deletes a square and the bridges over it, and a street under a square", () => {
    const m = new CityMap();
    const s = m.addStreet([[0, 0], [100, 0]]);
    const q = m.addSquare("rectangle", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    s.over = [q.id];
    m.delete({ kind: "square", id: q.id });
    expect([m.squares, s.over]).toEqual([[], []]);
    const q2 = m.addSquare("rectangle", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    q2.over = [s.id];
    m.delete({ kind: "street", id: s.id });
    expect(q2.over).toEqual([]);
  });

  it("puts a square over a railway by default, meets a street by a crossing", () => {
    const m = new CityMap();
    const q = m.addSquare("rectangle", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    const rail = m.addRailway([[0, 0], [100, 0]]);
    const s = m.addStreet([[0, 0], [100, 50]]);
    expect(upperStreet(q, rail)).toBe(q.id);
    expect(upperStreet(q, s)).toBeNull();
  });

  it("names landmarks per kind, places their labels below them", () => {
    const m = new CityMap();
    m.addLandmark("Church", 0, 0);
    m.addLandmark("Museum", 0, 0);
    const c2 = m.addLandmark("Church", 10, 20);
    expect(m.landmarks.map((l) => l.name)).toEqual(["Church #1", "Museum #1", "Church #2"]);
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

  it("switches a junction between crossing and either bridge", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 0], [100, 0]]);
    const b = m.addStreet([[50, -50], [50, 50]]);
    expect(upperStreet(a, b)).toBeNull();
    setUpperStreet(a, b, a.id);
    expect([upperStreet(a, b), upperStreet(b, a)]).toEqual([a.id, a.id]);
    setUpperStreet(a, b, b.id);
    expect([a.over, b.over]).toEqual([[], [a.id]]);
    setUpperStreet(b, a, null);
    expect([a.over, b.over]).toEqual([[], []]);
  });

  it("makes railways unnamed, fixed-width and curved, met by bridges", () => {
    const m = new CityMap();
    const street = m.addStreet([[0, 0], [100, 0]]);
    const r1 = m.addRailway([[50, -50], [50, 50]]);
    const r2 = m.addRailway([[0, -10], [100, 10]]);
    expect(r1).toMatchObject({ type: "railway", name: "", curved: true, width: RAILWAY_WIDTH });
    expect(upperStreet(street, r1)).toBe(street.id); // street above by default
    expect(upperStreet(r1, r2)).toBe(r2.id); // the later railway above by default
    setUpperStreet(r1, r2, r1.id);
    expect(upperStreet(r2, r1)).toBe(r1.id);
  });

  it("adds a copy with a new id, passing over nothing", () => {
    const m = new CityMap();
    const a = m.addStreet([[0, 0], [100, 0]]);
    a.over = [5];
    const copy = m.addCopy("street", a);
    expect(copy).toMatchObject({ id: 2, name: "Street #1", over: [] });
    expect(copy.points).not.toBe(a.points);
    expect(a.over).toEqual([5]);
  });
});
