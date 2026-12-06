import { describe, expect, it } from "vitest";
import {
  findJunctions, junctionArea, LABEL_GAP, labelAngle, labelPlacement, type Point,
  polygonCenter, projectOnStreet, segmentOutside, streetLongSides, streetPolygon,
} from "../src/geometry";
import type { Street } from "../src/model";

const FONT = 12;

function street(x1: number, y1: number, x2: number, y2: number, width = 20, id = 1): Street {
  return { id, name: "S", x1, y1, x2, y2, width, labelPos: 0.5, over: [] };
}

function expectPoints(actual: Point[], expected: Point[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach(([x, y], i) => {
    expect(x).toBeCloseTo(expected[i][0]);
    expect(y).toBeCloseTo(expected[i][1]);
  });
}

describe("street shape", () => {
  it("builds the rectangle of a horizontal street", () => {
    expectPoints(streetPolygon(street(0, 0, 100, 0, 20)),
      [[0, 10], [100, 10], [100, -10], [0, -10]]);
  });

  it("has long sides parallel to the street", () => {
    const [[a, b], [c, d]] = streetLongSides(street(0, 0, 0, 50, 10));
    expect(a[0]).toBeCloseTo(b[0]);
    expect(c[0]).toBeCloseTo(d[0]);
    expect(new Set([Math.round(a[0]), Math.round(c[0])])).toEqual(new Set([-5, 5]));
  });
});

describe("label", () => {
  it.each([
    [[0, 0, 100, 0], 0],
    [[100, 0, 0, 0], 0], // drawn right-to-left: text still upright
    [[0, 0, 100, 100], 45],
    [[100, 100, 0, 0], 45],
    [[0, 100, 100, 0], -45],
    [[0, 0, 0, 100], -90], // vertical: reads bottom-to-top
    [[0, 100, 0, 0], -90],
  ])("angle of %j is %d", ([x1, y1, x2, y2], expected) => {
    expect(labelAngle(street(x1, y1, x2, y2))).toBeCloseTo(expected);
  });

  it("goes inside a wide street", () => {
    const lp = labelPlacement(street(0, 0, 100, 0, 20), FONT);
    expect(lp.inside).toBe(true);
    expect(lp.x).toBeCloseTo(50);
    expect(lp.y).toBeCloseTo(0);
  });

  it("goes above a narrow street", () => {
    const lp = labelPlacement(street(0, 0, 100, 0, 6), FONT);
    expect(lp.inside).toBe(false);
    expect(lp.x).toBeCloseTo(50);
    expect(lp.y).toBeCloseTo(-(3 + LABEL_GAP + FONT / 2));
  });

  it("goes left of a narrow vertical street", () => {
    const lp = labelPlacement(street(40, 0, 40, 100, 6), FONT);
    expect(lp.inside).toBe(false);
    expect(lp.angle).toBeCloseTo(-90);
    expect(lp.x).toBeCloseTo(40 - (3 + LABEL_GAP + FONT / 2));
    expect(lp.y).toBeCloseTo(50);
  });

  it("goes above-left of a narrow street rising to the right", () => {
    const lp = labelPlacement(street(0, 100, 100, 0, 6), FONT);
    expect(lp.x).toBeLessThan(50);
    expect(lp.y).toBeLessThan(50);
  });

  it("sits at labelPos along the street", () => {
    const s = street(0, 0, 200, 0);
    s.labelPos = 0.25;
    expect(labelPlacement(s, FONT).x).toBeCloseTo(50);
  });

  it("projects a point onto the street, clamped to its ends", () => {
    const s = street(100, 0, 300, 0);
    expect(projectOnStreet(s, 150, 40)).toBeCloseTo(0.25);
    expect(projectOnStreet(s, 0, 0)).toBe(0);
    expect(projectOnStreet(s, 999, 0)).toBe(1);
  });
});

describe("junctions", () => {
  const horizontal = street(0, 0, 200, 0, 20, 1);
  const vertical = street(100, -100, 100, 100, 10, 2);

  it("is the area shared by two crossing streets", () => {
    const area = junctionArea(horizontal, vertical)!;
    const xs = area.map(([x]) => x);
    const ys = area.map(([, y]) => y);
    expect(Math.min(...xs)).toBeCloseTo(95);
    expect(Math.max(...xs)).toBeCloseTo(105);
    expect(Math.min(...ys)).toBeCloseTo(-10);
    expect(Math.max(...ys)).toBeCloseTo(10);
  });

  it("exists where a street ends on another one's side", () => {
    expect(junctionArea(horizontal, street(50, 5, 50, 100, 10))).not.toBeNull();
  });

  it("does not exist between apart streets", () => {
    expect(junctionArea(horizontal, street(0, 50, 200, 50))).toBeNull();
    expect(findJunctions([horizontal, vertical, street(0, 50, 30, 50, 20, 3)]))
      .toHaveLength(1);
  });
});

describe("segmentOutside", () => {
  const square: Point[] = [[40, -10], [60, -10], [60, 10], [40, 10]];

  it("cuts out the part inside a polygon", () => {
    const parts = segmentOutside([[0, 0], [100, 0]], [square]);
    expect(parts).toHaveLength(2);
    expectPoints(parts.flat(), [[0, 0], [40, 0], [60, 0], [100, 0]]);
  });

  it("merges overlapping cuts and keeps segments that miss", () => {
    const wider: Point[] = [[50, -10], [80, -10], [80, 10], [50, 10]];
    expectPoints(segmentOutside([[0, 0], [100, 0]], [wider, square]).flat(),
      [[0, 0], [40, 0], [80, 0], [100, 0]]);
    expect(segmentOutside([[0, 50], [100, 50]], [square])).toHaveLength(1);
  });

  it("drops a segment wholly inside", () => {
    expect(segmentOutside([[45, 0], [55, 0]], [square])).toEqual([]);
  });
});

describe("polygonCenter", () => {
  it("is the centroid, not the vertex average", () => {
    // An extra vertex on the bottom edge would pull the vertex average to y = 4.
    expectPoints([polygonCenter([[0, 0], [10, 0], [20, 0], [20, 10], [0, 10]])], [[10, 5]]);
    expectPoints([polygonCenter([[0, 0], [30, 0], [0, 30]])], [[10, 10]]);
  });

  it("falls back to the vertex average for a polygon without area", () => {
    expectPoints([polygonCenter([[0, 0], [10, 0], [20, 0]])], [[10, 0]]);
  });
});