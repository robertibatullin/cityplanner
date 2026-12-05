import { describe, expect, it } from "vitest";
import { CityMap, DEFAULT_STREET_WIDTH, setUpperStreet, upperStreet } from "../src/model";

describe("CityMap", () => {
  it("names and numbers new streets", () => {
    const m = new CityMap();
    const s1 = m.addStreet(0, 0, 100, 0);
    const s2 = m.addStreet(0, 50, 100, 50);
    expect([s1.id, s1.name]).toEqual([1, "Street #1"]);
    expect([s2.id, s2.name]).toEqual([2, "Street #2"]);
    expect(s1.width).toBe(DEFAULT_STREET_WIDTH);
    expect(m.getStreet(2)).toBe(s2);
    expect(m.getStreet(99)).toBeUndefined();
  });

  it("continues numbering after the highest existing id", () => {
    const m = new CityMap();
    m.addStreet(0, 0, 10, 0).id = 7;
    expect(m.addStreet(0, 0, 0, 10).name).toBe("Street #8");
  });

  it("rejects zero-length streets", () => {
    expect(() => new CityMap().addStreet(5, 5, 5, 5)).toThrow();
  });

  it("deletes a street and the bridges over it", () => {
    const m = new CityMap();
    const a = m.addStreet(0, 0, 100, 0);
    const b = m.addStreet(50, -50, 50, 50);
    b.over = [a.id];
    m.deleteStreet(a.id);
    expect(m.streets).toEqual([b]);
    expect(b.over).toEqual([]);
  });

  it("switches a junction between crossing and either bridge", () => {
    const m = new CityMap();
    const a = m.addStreet(0, 0, 100, 0);
    const b = m.addStreet(50, -50, 50, 50);
    expect(upperStreet(a, b)).toBeNull();
    setUpperStreet(a, b, a.id);
    expect([upperStreet(a, b), upperStreet(b, a)]).toEqual([a.id, a.id]);
    setUpperStreet(a, b, b.id);
    expect([a.over, b.over]).toEqual([[], [a.id]]);
    setUpperStreet(b, a, null);
    expect([a.over, b.over]).toEqual([[], []]);
  });
});
