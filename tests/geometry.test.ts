import { describe, expect, it } from "vitest";
import {
  curvedLabelPlacement, curvePoints, findJunctions, junctionAreas, LABEL_GAP, labelAngle,
  labelPlacement, offsetPolyline, type Point, polygonCenter, polylineOutside, projectOnStreet,
  rotatePoint, segmentOutside, streetOutline, streetPieces, streetSides,
} from "../src/geometry";
import type { Street } from "../src/model";

const FONT = 12;

function street(x1: number, y1: number, x2: number, y2: number, width = 20, id = 1): Street {
  return {
    id, name: "S", type: "auto", points: [[x1, y1], [x2, y2]], curved: false, width,
    labelPos: 0.5, over: [],
  };
}

function curve(points: Point[], width = 20, id = 1): Street {
  return { ...street(0, 0, 1, 0, width, id), points, curved: true };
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
    expectPoints(streetOutline(street(0, 0, 100, 0, 20)),
      [[0, 10], [100, 10], [100, -10], [0, -10]]);
    expect(streetPieces(street(0, 0, 100, 0, 20))).toHaveLength(1);
  });

  it("has long sides parallel to the street", () => {
    const [[a, b], [c, d]] = streetSides(street(0, 0, 0, 50, 10));
    expect(a[0]).toBeCloseTo(b[0]);
    expect(c[0]).toBeCloseTo(d[0]);
    expect(new Set([Math.round(a[0]), Math.round(c[0])])).toEqual(new Set([-5, 5]));
  });

  it("keeps a side at the same distance around a bend (mitre)", () => {
    const side = offsetPolyline([[0, 0], [100, 0], [100, 100]], 10);
    // Normal (-dy, dx) of a rightward line points down: the side runs inside the bend.
    expectPoints(side, [[0, 10], [90, 10], [90, 100]]);
  });
});

describe("curve", () => {
  it("runs from the first control point to the last, pulled toward the inner ones", () => {
    const pts = curvePoints([[0, 0], [50, 100], [100, 0]]);
    expectPoints([pts[0], pts[pts.length - 1]], [[0, 0], [100, 0]]);
    const top = Math.max(...pts.map(([, y]) => y));
    expect(top).toBeCloseTo(50); // a quadratic Bezier reaches half way to its control point
    expect(pts.length).toBeGreaterThan(10);
  });

  it("joins its pieces at the midpoints between inner control points", () => {
    const pts = curvePoints([[0, 0], [100, 0], [100, 100], [200, 100]]);
    expect(pts.some(([x, y]) => Math.hypot(x - 100, y - 50) < 1e-9)).toBe(true);
  });

  it("of two points is a straight line", () => {
    expect(curvePoints([[0, 0], [10, 0]])).toEqual([[0, 0], [10, 0]]);
  });

  it("meets a straight street once per crossing", () => {
    // An arch from (0,0) up to y = -50 and down to (200,0), crossed by a horizontal street.
    const arch = curve([[0, 0], [100, -100], [200, 0]], 10, 1);
    const across = street(-50, -20, 250, -20, 10, 2);
    const areas = junctionAreas(arch, across);
    expect(areas).toHaveLength(2);
    expect(findJunctions([arch, across])).toHaveLength(2);
  });

  it("projects a point onto its length", () => {
    const c = curve([[0, 0], [100, 0], [100, 100]]);
    expect(projectOnStreet(c, -10, 0)).toBe(0);
    expect(projectOnStreet(c, 100, 200)).toBe(1);
  });

  it("has its label path left to right, flipping the label position", () => {
    const c = curve([[200, 0], [100, 50], [0, 0]], 20);
    c.labelPos = 0.25;
    const lp = curvedLabelPlacement(c, FONT);
    expect(lp.path[0][0]).toBeLessThan(lp.path[lp.path.length - 1][0]);
    expect(lp.pos).toBeCloseTo(0.75);
    expect(lp.inside).toBe(true);
  });

  it("has its label above a narrow street", () => {
    const lp = curvedLabelPlacement(curve([[0, 0], [100, 0], [200, 0]], 6), FONT);
    expect(lp.inside).toBe(false);
    expect(lp.path[0][1]).toBeCloseTo(-(3 + LABEL_GAP + FONT / 2));
  });
});

describe("rotatePoint", () => {
  it("turns clockwise on screen for a positive angle", () => {
    expectPoints([rotatePoint([10, 0], [0, 0], Math.PI / 2)], [[0, 10]]);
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
    const [area] = junctionAreas(horizontal, vertical);
    const xs = area.map(([x]) => x);
    const ys = area.map(([, y]) => y);
    expect(Math.min(...xs)).toBeCloseTo(95);
    expect(Math.max(...xs)).toBeCloseTo(105);
    expect(Math.min(...ys)).toBeCloseTo(-10);
    expect(Math.max(...ys)).toBeCloseTo(10);
  });

  it("exists where a street ends on another one's side", () => {
    expect(junctionAreas(horizontal, street(50, 5, 50, 100, 10))).toHaveLength(1);
  });

  it("does not exist between apart streets", () => {
    expect(junctionAreas(horizontal, street(0, 50, 200, 50))).toEqual([]);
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

  it("joins the outside parts of a polyline into unbroken runs", () => {
    const runs = polylineOutside([[0, 0], [20, 0], [50, 0], [100, 0], [100, 50]], [square]);
    expect(runs).toHaveLength(2);
    expectPoints(runs[0], [[0, 0], [20, 0], [40, 0]]);
    expectPoints(runs[1], [[60, 0], [100, 0], [100, 50]]);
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