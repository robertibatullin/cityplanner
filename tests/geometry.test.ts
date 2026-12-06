import { describe, expect, it } from "vitest";
import {
  boundingBox, boxFromDiagonal, closedCurvePoints, convexPieces, curvedLabelPlacement,
  curvePoints, edgeCorners, findJunctions, fitSea, junctionAreas, LABEL_GAP, labelAngle,
  labelPlacement, nearestEdgePoint, offsetPolyline, type Point, pointInPolygon, polygonCenter,
  polylineOutside, projectOnStreet, resizeBox, roadSides, rotatePoint, seaOutline,
  segmentOutside, shapeBox, shapeFits, shapeOutline, streetOutline, streetPieces, streetSides,
} from "../src/geometry";
import { CityMap, type Sea, type Square, type Street } from "../src/model";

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

  it("is one for any number of ways meeting at one place", () => {
    const diagonal = street(50, -50, 150, 50, 10, 3);
    const elsewhere = street(0, -10, 0, 10, 10, 4);
    const junctions = findJunctions([horizontal, vertical, diagonal, elsewhere]);
    expect(junctions.map((j) => j.ways.map((w) => w.id))).toEqual([[1, 2, 3], [1, 4]]);
    expect(junctions[0].pairs).toHaveLength(3);
  });

  it("joins ways only where their places really overlap, not a hull around a curve's", () => {
    const m = new CityMap();
    m.addStreet([[125, 240], [560, 190]]); // 1: runs along the river's edge for a while
    m.addWaterway("canal", [[270, 30], [400, 660]]); // 2
    m.addWaterway("river", [[15, 130], [300, 200], [700, 235]]); // 3
    m.addRailway([[110, 140], [220, 210], [270, 560], [540, 580]]); // 4: crosses all, apart
    expect(findJunctions(m.roads()).map((j) => j.ways.map((w) => w.id)))
      .toEqual([[1, 2, 3], [1, 4], [2, 4], [3, 4]]);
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

describe("shapes of buildings and squares", () => {
  const box = boxFromDiagonal([100, 60], [0, 0]); // 100 x 60

  it("make an upright box of 2 opposite corners, in the order TL, TR, BR, BL", () => {
    expect(box).toEqual([[0, 0], [100, 0], [100, 60], [0, 60]]);
  });

  it("fill their bounding box", () => {
    for (const shape of ["rectangle", "ellipse", "capsule", "dshape"] as const) {
      const [x1, y1, x2, y2] = boundingBox(shapeOutline(shape, box));
      expect([x1, y1, x2, y2].map((v) => Math.round(v))).toEqual([0, 0, 100, 60]);
    }
  });

  it("draw a capsule at least as wide as high, toward the second corner", () => {
    expect(shapeBox("capsule", [100, 0], [60, 100]))
      .toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
    expect(shapeBox("ellipse", [100, 0], [60, 100]))
      .toEqual([[60, 0], [100, 0], [100, 100], [60, 100]]);
    expect(shapeBox("dshape", [100, 0], [60, 100]))
      .toEqual([[50, 0], [100, 0], [100, 100], [50, 100]]);
    expect(shapeBox("dshape", [0, 0], [60, 100]))
      .toEqual([[0, 0], [60, 0], [60, 100], [0, 100]]);
    expect(shapeFits("dshape", [[0, 0], [40, 0], [40, 100], [0, 100]])).toBe(false);
    expect(shapeFits("dshape", [[0, 0], [50, 0], [50, 100], [0, 100]])).toBe(true);
    expect(shapeFits("capsule", [[0, 0], [40, 0], [40, 100], [0, 100]])).toBe(false);
    expect(shapeFits("ellipse", [[0, 0], [40, 0], [40, 100], [0, 100]])).toBe(true);
  });

  it("round a capsule at its left and right sides, a D-shape at its right side only", () => {
    const capsule = shapeOutline("capsule", box);
    expect(capsule.some(([x, y]) => x === 0 && y === 0)).toBe(false);
    expect(capsule.some(([x, y]) => Math.abs(x - 30) < 1e-9 && Math.abs(y) < 1e-9)).toBe(true);
    const d = shapeOutline("dshape", box);
    expect(d).toContainEqual([0, 0]);
    expect(d).toContainEqual([0, 60]);
    expect(d.some(([x, y]) => Math.abs(x - 100) < 1e-9 && Math.abs(y - 30) < 1e-9)).toBe(true);
    expect(d.some(([x, y]) => x === 100 && y === 0)).toBe(false);
  });

  it("turn with their box", () => {
    const turned = box.map((p) => rotatePoint(p, [50, 30], Math.PI / 2));
    const [x1, y1, x2, y2] = boundingBox(shapeOutline("ellipse", turned));
    expect([x1, y1, x2, y2].map((v) => Math.round(v))).toEqual([20, -20, 80, 80]);
  });

  it("are resized by a corner around the centre, not below the minimum", () => {
    // The bottom right corner 10 right and 20 down: 20 wider, 40 higher.
    expectPoints(resizeBox(box, 2, [10, 20], 10)!, [[-10, -20], [110, -20], [110, 80], [-10, 80]]);
    // The top left corner the same way: smaller.
    expectPoints(resizeBox(box, 0, [10, 20], 10)!, [[10, 20], [90, 20], [90, 40], [10, 40]]);
    expect(resizeBox(box, 0, [10, 26], 10)).toBeNull(); // 8 high
    expect(resizeBox(box, 0, [10, 40], 10)).toBeNull(); // past the centre
  });

  it("keep their direction when resized after a turn", () => {
    const turned = box.map((p) => rotatePoint(p, [50, 30], Math.PI / 2));
    // Turned clockwise: the old bottom right corner is now bottom left, at (20, 80).
    expectPoints([turned[2]], [[20, 80]]);
    const resized = resizeBox(turned, 2, [-10, 0], 10)!;
    expectPoints(resized, [[90, -20], [90, 80], [10, 80], [10, -20]]);
  });

  it("are cut into convex pieces when concave", () => {
    const square: Point[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    expect(convexPieces(square)).toEqual([square]);
    const ell: Point[] = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]];
    const pieces = convexPieces(ell);
    expect(pieces).toHaveLength(4);
    expect(pieces.every((p) => p.length === 3)).toBe(true);
    const area = (p: Point[]) => Math.abs(p.reduce((s, [x, y], i) => {
      const [nx, ny] = p[(i + 1) % p.length];
      return s + x * ny - nx * y;
    }, 0)) / 2;
    expect(pieces.reduce((s, p) => s + area(p), 0)).toBeCloseTo(area(ell));
  });

  it("of a square meet streets like a street, only where the square is", () => {
    const square: Square = {
      id: 2, name: "Q", shape: "polygon", type: "auto", over: [], labelDx: 0, labelDy: 0,
      points: [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]],
    };
    expect(junctionAreas(street(-50, 20, 150, 20), square)).toHaveLength(1);
    expect(junctionAreas(street(70, 70, 150, 70), square)).toEqual([]); // in the notch
    expect(findJunctions([street(-50, 20, 150, 20), square])).toHaveLength(1);
  });
});

describe("water", () => {
  it("keeps the parts of a polyline inside the polygons too", () => {
    const square: Point[] = [[40, -10], [60, -10], [60, 10], [40, 10]];
    const wider: Point[] = [[50, -10], [80, -10], [80, 10], [50, 10]];
    expectPoints(polylineOutside([[0, 0], [100, 0]], [square, wider], true)[0],
      [[40, 0], [80, 0]]);
  });

  it("draws a curved polygon through its edge midpoints, inside its vertices", () => {
    const vertices: Point[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const curve = closedCurvePoints(vertices);
    expect(curve).toContainEqual([50, 0]);
    expect(curve.some(([x, y]) => x === 0 && y === 0)).toBe(false);
    expect(curve.every((p) => pointInPolygon(p, [[-1, -1], [101, -1], [101, 101], [-1, 101]])))
      .toBe(true);
    expect(shapeOutline("curved", vertices)).toEqual(curve);
    expect(shapeFits("curved", vertices)).toBe(true);
  });

  it("snaps to the nearest canvas edge, from inside or outside", () => {
    expect(nearestEdgePoint([5, 50], 200, 100)).toEqual([0, 50]);
    expect(nearestEdgePoint([150, 97], 200, 100)).toEqual([150, 100]);
    expect(nearestEdgePoint([250, -20], 200, 100)).toEqual([200, 0]);
  });

  it("finds the canvas corners passed along the edge either way", () => {
    // From the right edge to the top edge.
    expect(edgeCorners([200, 50], [100, 0], true, 200, 100))
      .toEqual([[200, 100], [0, 100], [0, 0]]);
    expect(edgeCorners([200, 50], [100, 0], false, 200, 100)).toEqual([[200, 0]]);
    // Both on the top edge.
    expect(edgeCorners([150, 0], [50, 0], false, 200, 100)).toEqual([]);
    expect(edgeCorners([150, 0], [50, 0], true, 200, 100)).toHaveLength(4);
  });

  function sea(points: Point[], clockwise: boolean): Sea {
    const s: Sea = {
      id: 1, name: "Sea", type: "sea", points, clockwise, corners: [], labelDx: 0, labelDy: 0,
      over: [],
    };
    fitSea(s, 200, 100);
    return s;
  }

  it("closes a sea along the canvas edge, on its side of the shoreline", () => {
    // A shoreline across the canvas from the top edge to the bottom edge.
    const east = sea([[100, 0], [100, 100]], false);
    expect(east.corners).toEqual([[200, 100], [200, 0]]);
    expect(pointInPolygon([150, 50], seaOutline(east))).toBe(true);
    expect(pointInPolygon([50, 50], seaOutline(east))).toBe(false);
    const west = sea([[100, 0], [100, 100]], true);
    expect(pointInPolygon([50, 50], seaOutline(west))).toBe(true);
  });

  it("keeps the ends of a sea's shoreline on the canvas edge", () => {
    const s = sea([[100, 3], [100, 50], [190, 99]], true);
    expect(s.points).toEqual([[100, 0], [100, 50], [190, 100]]);
    expect(roadSides(s)).toHaveLength(1); // the shoreline, not the canvas edge
  });
});