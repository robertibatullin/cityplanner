import { describe, expect, it } from "vitest";
import {
  alignInnerCorners, bastionOutline, boundingBox, boxFromDiagonal, castleParts, castleWalls, closedCurvePoints, lawnOutline,
  pathLength, convexPieces, curvedLabelPlacement,
  curvePoints, edgeCorners, findJunctions, fitSea, type Band, fringeBand, fringeBands, fringeCourse, fringeShores,
  junctionAreas,
  LABEL_PADDING, labelAngle,
  labelPlacement, minWidth, nearestEdgePoint, offsetPolyline, type Point, pointInPolygon, polygonCenter,
  polylineOutside, projectOnStreet, resizeBox, roadSides, rotatePoint, seaOutline,
  segmentOutside, shapeBox, shapeFits, shapeOutline, shoreRuns, squareCorner, stationEnds, streetOutline, streetPieces,
  streetLine, streetPath, streetSides, gridAnchor, gridStreets, joinLines, splitLine,
  blockAnchor, blockBuildings, blockMoveAllowed, blockOutline, convexIntersection, signedArea, suburbanPlots,
  roadBox, roadPieces, withShapeCache,
} from "../src/geometry";
import {
  type Block, type BlockPattern, CityMap, type Fringe, type Grid, type GridType, innerIndexes, isWater, type Sea, type ShoreEnd,
  type Square, type Street,
} from "../src/model";

describe("shape cache", () => {
  it("computes a shape's pieces and box once within withShapeCache, anew outside it", () => {
    const s = new CityMap().addStreet([[0, 0], [100, 0]]);
    expect(roadPieces(s)).not.toBe(roadPieces(s));
    withShapeCache(() => {
      expect(roadPieces(s)).toBe(roadPieces(s));
      expect(roadBox(s)).toBe(roadBox(s));
      expect(roadBox(s)).toEqual(boundingBox(streetOutline(s)));
    });
    s.points = [[0, 0], [50, 0]]; // changed after: computed anew
    expect(roadBox(s)[2]).toBeCloseTo(50);
  });
});

describe("railway station", () => {
  it("spaces its railways evenly on its left side, or both sides, going out across them", () => {
    const box: Point[] = [[100, 100], [200, 100], [200, 160], [100, 160]];
    const ends = (sides: 1 | 2, count: number) =>
      JSON.parse(JSON.stringify(stationEnds(box, sides, count))); // -0 as 0
    expect(ends(1, 2)).toEqual([
      { at: [100, 120], out: [-1, 0] }, { at: [100, 140], out: [-1, 0] },
    ]);
    expect(ends(2, 1)).toEqual([
      { at: [100, 130], out: [-1, 0] }, { at: [200, 130], out: [1, 0] },
    ]);
    // Turned by 90 degrees clockwise: the left side is on top.
    const turned = box.map((p) => rotatePoint(p, [150, 130], Math.PI / 2));
    const [end] = stationEnds(turned, 1, 1);
    expect(end.at[0]).toBeCloseTo(150);
    expect(end.at[1]).toBeCloseTo(80);
    expect(end.out[1]).toBeCloseTo(-1);
  });
});

describe("street grid", () => {
  const SQUARE: Point[] = [[0, 0], [200, 0], [200, 200], [0, 200]];

  function grid(type: GridType, points = SQUARE, changes: Partial<Grid> = {}): Grid {
    return { ...new CityMap().addGrid(type, points), seed: 7, ...changes };
  }

  it("rectangular: crosses its streets at the centre, ends on the polygon", () => {
    const streets = gridStreets(grid("rectangular"), 10);
    expect(streets.map((s) => s.points)).toEqual([[[0, 100], [200, 100]], [[100, 200], [100, 0]]]);
    expect(streets.every((s) => s.controls.length === 0 && !s.ring)).toBe(true);
  });

  it("rectangular: spaces streets evenly, the middle one around the origin", () => {
    const streets = gridStreets(grid("rectangular", SQUARE, { counts: [3, 0], dx: 10, dy: 10 }), 10);
    expect(streets.map((s) => s.points[0][1])).toEqual([160, 110, 60]);
  });

  it("crops a street into pieces where the polygon is not convex", () => {
    const u: Point[] = [[0, 0], [60, 0], [60, 100], [140, 100], [140, 0], [200, 0], [200, 200],
      [0, 200]];
    const g = grid("rectangular", u, { counts: [1, 0] });
    g.dy = 50 - (gridStreets(g, 10)[0].points[0][1] - g.dy); // the street at y = 50
    const pieces = gridStreets(g, 10);
    expect(pieces).toHaveLength(2);
    expectPoints(pieces.flatMap((s) => s.points), [[0, 50], [60, 50], [140, 50], [200, 50]]);
  });

  it("radial: radii from the origin, the first up, and a ring halfway to the farthest corner", () => {
    const streets = gridStreets(grid("radial", SQUARE, { width: 10 }), 10);
    expect(streets).toHaveLength(4);
    const [up] = streets;
    expect(up.points[0][0]).toBeCloseTo(100);
    expect(up.points[0][1]).toBeCloseTo(100 + 10 / 2); // half a street width behind the origin
    expect(up.points[1][1]).toBeCloseTo(0);
    expect(streets[3]).toMatchObject({ ring: true, controls: [] });
    const r = Math.hypot(100, 100) / 2;
    expectPoints(streets[3].points,
      [[100 - r, 100 - r], [100 + r, 100 - r], [100 + r, 100 + r], [100 - r, 100 + r]]);
  });

  it("radial: a ring the polygon crops becomes a curved street along its arc", () => {
    const streets = gridStreets(grid("radial", SQUARE, { counts: [0, 1], dx: 50 }), 10);
    expect(streets).toHaveLength(1);
    expect(streets[0]).toMatchObject({ ring: false, controls: innerIndexes(streets[0].points) });
    for (const [x, y] of curvePoints(streets[0].points)) {
      expect(Math.hypot(x - 150, y - 100)).toBeCloseTo(Math.hypot(150, 100) / 2, 0);
      expect(x).toBeLessThanOrEqual(200 + 0.01); // ends found on a polygonal circle
    }
  });

  it("radial: with the origin in a corner, rings fill the polygon evenly out to the far corner", () => {
    const streets = gridStreets(grid("radial", SQUARE, { counts: [0, 5], dx: -100, dy: 100 }), 10);
    expect(streets).toHaveLength(5);
    const step = Math.hypot(200, 200) / 6;
    streets.forEach((s, k) => {
      const [x, y] = s.points[0];
      expect(Math.hypot(x - 0, y - 200)).toBeCloseTo(step * (k + 1));
    });
  });

  it("shifts streets at random, the same for the same seed", () => {
    const g = grid("rectangular", SQUARE, { counts: [4, 4], randomness: 50 });
    const even = gridStreets({ ...g, randomness: 0 }, 10);
    expect(gridStreets(g, 10)).toEqual(gridStreets(g, 10));
    expect(gridStreets(g, 10)).not.toEqual(even);
    gridStreets(g, 10).forEach((s, i) => {
      const k = i < 4 ? 1 : 0; // horizontal streets vary in y, vertical in x
      // At most half the spacing (40) off.
      expect(Math.abs(s.points[0][k] - even[i].points[0][k])).toBeLessThanOrEqual(20);
    });
  });

  it("irregular: splits the polygon in two, then each part, until smaller than a block", () => {
    const cuts = (block: number) =>
      gridStreets(grid("irregular", SQUARE, { counts: [block, 0] }), 10).map((s) => s.points);
    // Split is a square around the origin twice the polygon's reach (141) across: 566.
    expect(cuts(600)).toEqual([]);
    // The first cut runs through the origin; the parts' cuts end on it (T-junctions).
    expectPoints(cuts(201).flat(), [[100, 200], [100, 0], [200, 100], [100, 100],
      [100, 100], [0, 100]]);
    // Each rank of cuts is narrower than the one above it.
    const g = grid("irregular", SQUARE, { counts: [201, 0], width: 20 });
    expect(gridStreets(g, 10).map((s) => s.width)).toEqual([20, 16, 16]);
    // Parts 141 by 141 are split, and 71 by 141; 71 by 71 ones are not.
    expect(cuts(100)).toHaveLength(1 + 2 + 4 + 8);
  });

  it("irregular: the anchor shifts the first cut and turns all of them", () => {
    const g = grid("irregular", SQUARE, { counts: [201, 0], dy: 20, angle: 90 });
    const streets = gridStreets(g, 10).map((s) => s.points);
    expect(streets).toHaveLength(3);
    expectPoints(streets[0], [[0, 120], [200, 120]]);
    expectPoints(streets.slice(1).flat(), [[100, 200], [100, 120], [100, 120], [100, 0]]);
  });

  it("irregular: the anchor turns the streets as a whole, the polygon cropping them", () => {
    // A near-circle of radius 300: inside radius 250 its streets are not cropped.
    const circle = Array.from({ length: 64 }, (_, i): Point =>
      [300 * Math.cos((i * Math.PI) / 32), 300 * Math.sin((i * Math.PI) / 32)]);
    const g = grid("irregular", circle, { counts: [60, 30], randomness: 80 });
    const inner = (angle: number) => gridStreets({ ...g, angle }, 10)
      .map((s) => s.points.map((p) => rotatePoint(p, [0, 0], (-angle * Math.PI) / 180)))
      .filter((s) => s.every((p) => Math.hypot(...p) < 250))
      .map((s) => s.map(([x, y]) => `${x.toFixed(3)} ${y.toFixed(3)}`).sort().join(", "))
      .sort();
    expect(inner(0).length).toBeGreaterThan(10);
    expect(inner(30)).toEqual(inner(0));
  });

  it("irregular: dead ends stop short of one end, past the streets ending on them", () => {
    const g = grid("irregular", SQUARE, { counts: [201, 100] });
    const streets = gridStreets(g, 10).map((s) => s.points);
    expect(streets).toHaveLength(3);
    // The first cut, at x = 100, still reaches the streets ending on it, at y = 100,
    // and stops midway to the square's edge (y = 100 ± 283), if inside the polygon.
    const [a, b] = streets[0];
    expect(Math.min(a[1], b[1])).toBeLessThanOrEqual(100);
    expect(Math.max(a[1], b[1])).toBeGreaterThanOrEqual(100);
    // The others stop midway along the square's half (283), past the polygon's edge.
    for (const [p, q] of streets.slice(1)) {
      expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeCloseTo(100);
    }
  });

  it("irregular: random cuts stay the same for the same seed, and inside the polygon", () => {
    const g = grid("irregular", SQUARE, { counts: [40, 30], randomness: 80 });
    expect(gridStreets(g, 10)).toEqual(gridStreets(g, 10));
    expect(gridStreets(g, 10)).not.toEqual(gridStreets({ ...g, randomness: 0 }, 10));
    for (const [x, y] of gridStreets(g, 10).flatMap((s) => s.points)) {
      expect(x).toBeGreaterThanOrEqual(-1e-6);
      expect(x).toBeLessThanOrEqual(200 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(-1e-6);
      expect(y).toBeLessThanOrEqual(200 + 1e-6);
    }
  });

  it("braided: winding streets across the polygon, with branches splitting off them", () => {
    const g = grid("braided", SQUARE, { counts: [3, 4], winding: 0, width: 20 });
    const streets = gridStreets(g, 10);
    // 3 streets, each with a branch per 2 turns.
    expect(streets).toHaveLength(3 + 3 * 2);
    const lines = streets.slice(0, 3);
    // With no winding, straight across, spaced as a rectangular grid's; each turn 2 curve controls.
    expect(lines.map((s) => s.points.map(([, y]) => y))).toEqual([150, 100, 50].map((y) => Array(10).fill(y)));
    expect(lines.map((s) => [s.points[0][0], s.points[9][0]])).toEqual([[0, 200], [0, 200], [0, 200]]);
    expect(lines.every((s) => s.controls.join() === "1,2,3,4,5,6,7,8")).toBe(true);
    expect(lines.every((s) => s.width >= 10 && s.width <= 20)).toBe(true);
    // Branches split off a street and rejoin it, round an island, or the next one, curved.
    const onLine = (y: number) => [150, 100, 50].some((l) => Math.abs(y - l) < 1e-9);
    for (const b of streets.slice(3)) {
      expect(b.controls).toEqual(innerIndexes(b.points));
      expect(onLine(b.points[0][1]) && onLine(b.points.at(-1)![1])).toBe(true);
      expect(b.points.some(([, y]) => !onLine(y))).toBe(true);
    }
    // Random, the same for the same seed; winding moves them off the straight line.
    expect(gridStreets(g, 10)).toEqual(streets);
    const winding = gridStreets({ ...g, winding: 60 }, 10);
    expect(winding[0].points.some(([, y]) => Math.abs(y - 150) > 1)).toBe(true);
  });

  it("has its anchor above the origin, midway from the centre to the edge", () => {
    expect(gridAnchor(grid("rectangular"))).toEqual([100, 50]);
    expect(gridAnchor(grid("rectangular", SQUARE, { dx: 20, dy: 10 }))).toEqual([120, 60]);
  });
});

const FONT = 12;

function street(x1: number, y1: number, x2: number, y2: number, width = 20, id = 1): Street {
  return {
    id, name: "S", type: "auto", points: [[x1, y1], [x2, y2]], controls: [], ring: false, width,
    labels: [0.5], over: [],
  };
}

/** A ring in the box (x1, y1)-(x2, y2). */
function ring(x1: number, y1: number, x2: number, y2: number, width = 10): Street {
  return {
    ...street(0, 0, 1, 0, width), points: boxFromDiagonal([x1, y1], [x2, y2]), ring: true,
  };
}

describe("ring street", () => {
  it("runs around the ellipse of its box, closed", () => {
    const path = streetPath(ring(0, 0, 200, 100));
    expect(path[0]).toEqual(path[path.length - 1]);
    for (const [x, y] of path) expect(((x - 100) / 100) ** 2 + ((y - 50) / 50) ** 2).toBeCloseTo(1);
  });

  it("has sides mitred at the seam as elsewhere", () => {
    const [outer] = streetSides(ring(0, 0, 100, 100, 10));
    // The ellipse starts at its rightmost point (100, 50): the side there is 5 px off, level.
    expect(outer[0]).toEqual(outer[outer.length - 1]);
    expect(Math.abs(outer[0][0] - 100)).toBeCloseTo(5, 1); // a little more: mitred
    expect(outer[0][1]).toBeCloseTo(50);
  });

  it("meets a street across it at 2 places", () => {
    expect(junctionAreas(ring(0, 0, 100, 100), street(-50, 50, 150, 50))).toHaveLength(2);
  });

  it("bends its label along the half of it around the label, left to right", () => {
    for (const labelPos of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      const lp = curvedLabelPlacement(ring(0, 0, 200, 200, 20), FONT, labelPos);
      expect(lp.pos).toBe(0.5);
      expect(lp.path[lp.path.length - 1][0]).toBeGreaterThanOrEqual(lp.path[0][0]);
    }
  });
});

function curve(points: Point[], width = 20, id = 1): Street {
  return { ...street(0, 0, 1, 0, width, id), points, controls: innerIndexes(points) };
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

  it("ends a side where it turns back, just past a bend tighter than it is moved", () => {
    // The last leg, 5 long, is shorter than the offset: its side would run back into a loop.
    expectPoints(offsetPolyline([[0, 0], [100, 0], [100, 5]], 10), [[0, 10], [90, 10], [90, 10]]);
    expectPoints(offsetPolyline([[100, 5], [100, 0], [0, 0]], -10), [[90, 10], [90, 10], [0, 10]]);
  });

  it("cuts the loop of a side inside a turn tighter than the street is wide", () => {
    /** Segments of the line, not next to each other, that cross: none in a side without loops. */
    const crossings = (line: Point[]) => {
      const pts = line.filter((p, i) => i === 0 || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 1e-9);
      let n = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        for (let j = i + 2; j < pts.length - 1; j++) {
          const [p, q, r, s] = [pts[i], pts[i + 1], pts[j], pts[j + 1]];
          const side = (a: Point, b: Point, c: Point) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
          if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) n++;
        }
      }
      return n;
    };
    // A curved hairpin, 60 wide, turning on a radius of about 21, its legs spreading apart.
    const hairpin: Street = { ...street(0, 0, 0, 40, 60), points: [[0, -60], [300, 20], [0, 100]], controls: [1] };
    const path = streetPath(hairpin);
    const [left, right] = streetSides(hairpin);
    expect(crossings(offsetPolyline(path, 0)) + crossings(left) + crossings(right)).toBe(0);
    expect(left).toHaveLength(path.length);
    expect(right).toHaveLength(path.length);
    // The inner side's loop is cut: its points there are put at one point, the crossing.
    const repeated = (line: Point[]) => line.some((p, i) => i > 0 && p[0] === line[i - 1][0] && p[1] === line[i - 1][1]);
    expect(repeated(left) || repeated(right)).toBe(true);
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

  it("of a street passes through its points other than curve controls, sharply", () => {
    const pts: Point[] = [[0, 0], [100, 0], [100, 100], [200, 100], [300, 0]];
    expect(streetLine(pts, [])).toEqual(pts); // a polyline
    const mixed = streetLine(pts, [3]); // a corner at (100,100), a curve to the end
    expect(mixed.slice(0, 3)).toEqual(pts.slice(0, 3));
    expectPoints([mixed[mixed.length - 1]], [[300, 0]]);
    // Pulled toward the control (200,100), not through it: a Bezier reaches half way to it.
    const [, y200] = mixed.reduce((p, q) => (Math.abs(q[0] - 200) < Math.abs(p[0] - 200) ? q : p));
    expect(Math.abs(y200 - 75)).toBeLessThan(2); // sampled every few px
    expect(streetLine(pts, [1, 2, 3])).toEqual(curvePoints(pts));
  });

  it("of streets joined: on along their tangents, the corner rounded by a circular arc", () => {
    const line = (...points: Point[]) => ({ points, controls: [] });
    // An L: straight on to 30 short of the corner (200,0), then a quarter circle of radius 30.
    const l = joinLines([line([0, 0], [100, 0]), line([200, 100], [200, 200])], 10, 30);
    expect(l.controls).toEqual([3, 4]);
    expectPoints(l.points.slice(0, 3), [[0, 0], [100, 0], [170, 0]]);
    expectPoints(l.points.slice(5), [[200, 30], [200, 100], [200, 200]]);
    const arc = streetLine(l.points, l.controls).filter(([x, y]) => x >= 170 && y <= 30);
    expect(arc.length).toBeGreaterThan(5);
    for (const [x, y] of arc) expect(Math.abs(Math.hypot(x - 170, y - 30) - 30)).toBeLessThan(0.1);
    // A short leg shrinks the arc to fit: it starts at the nearer end, (150,0) 50 from the
    // corner (200,0), a quarter circle of radius 50 on to (200,50).
    const short = joinLines([line([0, 0], [150, 0]), line([200, 200], [200, 300])], 10, 100);
    expectPoints(short.points.slice(-3), [[200, 50], [200, 200], [200, 300]]);
    for (const [x, y] of streetLine(short.points, short.controls).filter(([x, y]) => x >= 150 && y <= 50)) {
      expect(Math.abs(Math.hypot(x - 150, y - 50) - 50)).toBeLessThan(0.2); // 45° Beziers: 0.31%
    }
    // A turn of a curve goes on along its tangent at its end: toward its control.
    const curved = joinLines([{ points: [[0, 100], [0, 0], [100, 0]], controls: [1] },
      line([200, 100], [200, 200])], 10, 30);
    expectPoints(curved.points.slice(2, 4), [[100, 0], [170, 0]]);
    // In line, or not meeting ahead of both ends: a straight join.
    expect(joinLines([line([0, 0], [100, 0]), line([150, 0], [250, 0])], 10, 30).points)
      .toEqual([[0, 0], [100, 0], [150, 0], [250, 0]]);
    expect(joinLines([line([0, 0], [100, 0]), line([150, 50], [250, 50])], 10, 30).controls)
      .toEqual([]);
    expect(joinLines([line([0, 0], [100, 0]), line([200, -100], [200, 100])], 10, 30).controls)
      .toEqual([]);
    // Ends nearer than minLength become one point: the next line is shifted there, not turned.
    expect(joinLines([line([0, 0], [100, 0]), line([105, 0], [200, 0])], 10, 30).points)
      .toEqual([[0, 0], [100, 0], [195, 0]]);
    expect(joinLines([line([0, 0], [100, 0]), line([102, 5], [202, 5])], 10, 30).points)
      .toEqual([[0, 0], [100, 0], [200, 0]]);
    // The next line is the one nearest either end of the line so far, turned as needed.
    const joined = joinLines([
      { points: [[100, 0], [150, 50], [200, 0]], controls: [1] },
      line([500, 0], [300, 0]),
      line([0, 0], [80, 0]),
    ], 10, 30);
    expect(joined.points).toEqual([[0, 0], [80, 0], [100, 0], [150, 50], [200, 0], [300, 0], [500, 0]]);
    expect(joined.controls).toEqual([3]);
  });

  it("split: into its segments and Beziers, each keeping its shape", () => {
    // Straight to (100,0), then a curve of controls (200,100), (300,0) on to (400,100).
    const pts: Point[] = [[0, 0], [100, 0], [200, 100], [300, 0], [400, 100]];
    const pieces = splitLine({ points: pts, controls: [2, 3] });
    expect(pieces).toEqual([
      { points: [[0, 0], [100, 0]], controls: [] },
      { points: [[100, 0], [200, 100], [250, 50]], controls: [1] },
      { points: [[250, 50], [300, 0], [400, 100]], controls: [1] },
    ]);
    const whole = streetLine(pts, [2, 3]);
    const parts = pieces.flatMap((p, i) => streetLine(p.points, p.controls).slice(i === 0 ? 0 : 1));
    expectPoints(parts, whole);
    // A polyline: its segments.
    expect(splitLine({ points: [[0, 0], [100, 0], [100, 100]], controls: [] })).toHaveLength(2);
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
    const lp = curvedLabelPlacement(c, FONT, 0.25);
    expect(lp.path[0][0]).toBeLessThan(lp.path[lp.path.length - 1][0]);
    expect(lp.pos).toBeCloseTo(0.75);
    expect(lp.fontSize).toBe(FONT);
  });

  it("has its label upright where the street runs, whichever way it runs as a whole", () => {
    // A polyline rightwards as a whole, but leftwards in its long middle stretch.
    const s: Street = { ...curve([[0, 0], [100, 0], [100, 50], [-100, 50], [-100, 100], [200, 100]]), controls: [] };
    const lp = curvedLabelPlacement(s, FONT, 0.4); // 280 of 700: in the middle stretch
    expect(lp.path[0]).toEqual([200, 100]); // reversed: rightwards there
    expect(lp.pos).toBeCloseTo(0.6);
    // At its ends, where it runs rightwards, it is not reversed.
    expect(curvedLabelPlacement(s, FONT, 0.05).pos).toBeCloseTo(0.05);
    // Vertical: reads upwards.
    const down: Street = { ...curve([[0, 0], [0, 100], [0, 200]]), controls: [] };
    expect(curvedLabelPlacement(down, FONT, 0.3).pos).toBeCloseTo(0.7);
  });

  it("has its label inside a narrow street, in a font scaled down to fit", () => {
    const lp = curvedLabelPlacement(curve([[0, 0], [100, 0], [200, 0]], 6), FONT, 0.5);
    expect(lp.fontSize).toBeCloseTo(6 / (1 + 2 * LABEL_PADDING));
    expect(lp.path[0][1]).toBeCloseTo(0);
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

  it("goes inside a wide street, in the map's font size", () => {
    const lp = labelPlacement(street(0, 0, 100, 0, 20), FONT, 0.5);
    expect(lp.fontSize).toBe(FONT);
    expect(lp.x).toBeCloseTo(50);
    expect(lp.y).toBeCloseTo(0);
  });

  it("goes inside a narrow street, in a font scaled down to fit", () => {
    const lp = labelPlacement(street(40, 0, 40, 100, 6), FONT, 0.5);
    expect(lp.fontSize).toBeCloseTo(6 / (1 + 2 * LABEL_PADDING));
    expect(lp.angle).toBeCloseTo(-90);
    expect(lp.x).toBeCloseTo(40);
    expect(lp.y).toBeCloseTo(50);
  });

  it("sits at its position along the street", () => {
    const s = street(0, 0, 200, 0);
    expect(labelPlacement(s, FONT, 0.25).x).toBeCloseTo(50);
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
    m.addWaterway([[270, 30], [400, 660]]); // 2
    m.addWaterway([[15, 130], [300, 200], [700, 235]], [1]).width = 40; // 3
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

  it("are resized by a corner, the opposite corner fixed, not below the minimum", () => {
    // The bottom right corner 10 right and 20 down: 10 wider, 20 higher.
    expectPoints(resizeBox(box, 2, [10, 20], 10)!, [[0, 0], [110, 0], [110, 80], [0, 80]]);
    // The top left corner the same way: smaller.
    expectPoints(resizeBox(box, 0, [10, 20], 10)!, [[10, 20], [100, 20], [100, 60], [10, 60]]);
    expect(resizeBox(box, 0, [10, 52], 10)).toBeNull(); // 8 high
    expect(resizeBox(box, 0, [10, 70], 10)).toBeNull(); // past the opposite corner
  });

  it("keep their inner corners in place relative to the box when resized", () => {
    // An L of inner corner (25, 45): a quarter across, three quarters down.
    const l = [...box, [25, 45] as Point];
    expectPoints(resizeBox(l, 2, [100, 20], 10)!.slice(4), [[50, 60]]);
  });

  it("are made square by a corner, the opposite one fixed, by the longer side", () => {
    expectPoints([squareCorner(box, 2, [90, 30])], [[90, 90]]);
    expectPoints([squareCorner(box, 0, [50, 50])], [[50, 10]]);
    const turned = box.map((p) => rotatePoint(p, [50, 30], Math.PI / 2));
    // Turned clockwise: TL at (80, -20), its x axis down. BR wanted 30 across, 60 along.
    expectPoints([squareCorner(turned, 2, [50, 40])], [[20, 40]]);
  });

  it("keep their direction when resized after a turn", () => {
    const turned = box.map((p) => rotatePoint(p, [50, 30], Math.PI / 2));
    // Turned clockwise: the old bottom right corner is now bottom left, at (20, 80).
    expectPoints([turned[2]], [[20, 80]]);
    const resized = resizeBox(turned, 2, [-10, 0], 10)!;
    expectPoints(resized, [[80, -20], [80, 80], [10, 80], [10, -20]]);
  });

  it("of buildings with inner corners: L, T and H", () => {
    const sq = boxFromDiagonal([0, 0], [90, 90]);
    // Drawn with inner corners a third of the box in from their nearest sides.
    expectPoints(shapeBox("lshape", [0, 0], [90, 90]).slice(4), [[30, 60]]);
    expectPoints(shapeBox("tshape", [0, 0], [90, 90]).slice(4), [[60, 30]]);
    expectPoints(shapeBox("hshape", [0, 0], [90, 90]).slice(4), [[60, 30], [60, 60]]);
    expectPoints(shapeOutline("lshape", [...sq, [30, 60]]),
      [[0, 0], [30, 0], [30, 60], [90, 60], [90, 90], [0, 90]]);
    // A T is symmetrical: its inner corner, on either side, sets both.
    const t = [[0, 0], [90, 0], [90, 30], [60, 30], [60, 90], [30, 90], [30, 30], [0, 30]];
    expectPoints(shapeOutline("tshape", [...sq, [60, 30]]), t as Point[]);
    expectPoints(shapeOutline("tshape", [...sq, [30, 30]]), t as Point[]);
    // An H's notches are as wide, by its first inner corner: its side wings alike.
    expectPoints(shapeOutline("hshape", [...sq, [60, 30], [70, 60]]), [
      [0, 0], [30, 0], [30, 30], [60, 30], [60, 0], [90, 0],
      [90, 90], [60, 90], [60, 60], [30, 60], [30, 90], [0, 90],
    ]);
    // Moving either inner corner moves the other across to its x.
    expectPoints(alignInnerCorners("hshape", [...sq, [60, 30], [70, 60]], 5).slice(4), [[70, 30], [70, 60]]);
    expectPoints(alignInnerCorners("hshape", [...sq, [60, 30], [70, 60]], 4).slice(4), [[60, 30], [60, 60]]);
    expect(alignInnerCorners("tshape", [...sq, [60, 30]], 4)).toEqual([...sq, [60, 30]]);
    // |_|: no bottom notch.
    expect(shapeOutline("hshape", [...sq, [60, 60], [60, 90]])).toHaveLength(10);
    // Inner corners must be inside the box; a T's or H's off its middle; an H's in order.
    expect(shapeFits("lshape", [...sq, [30, 60]])).toBe(true);
    expect(shapeFits("lshape", [...sq, [30, 95]])).toBe(false);
    expect(shapeFits("tshape", [...sq, [45, 30]])).toBe(false);
    expect(shapeFits("hshape", [...sq, [60, 60], [60, 90]])).toBe(true);
    expect(shapeFits("hshape", [...sq, [60, 60], [60, 50]])).toBe(false);
    expect(shapeFits("hshape", [...sq, [90, 30], [60, 60]])).toBe(false);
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
      lawn: false, points: [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]],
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

describe("shoreline fringes", () => {
  /** The course of a fringe from a to b on the map's merged shorelines. */
  function course(m: CityMap, a: ShoreEnd, b: ShoreEnd) {
    const waters = m.roads().filter(isWater);
    return fringeCourse(a, b, shoreRuns(waters), waters, false)!;
  }

  /** The stretches a fringe of the course shows along, on the map as it is now. */
  function shores(m: CityMap, f: Fringe) {
    const waters = m.roads().filter(isWater);
    return fringeShores(f, shoreRuns(waters), waters);
  }

  // A square basin, clockwise on screen: its own shoreline is 400 long, from (0, 0).
  const box = () => {
    const m = new CityMap();
    return { m, basin: m.addBasin("rectangle", [[0, 0], [100, 0], [100, 100], [0, 100]]) };
  };

  it("runs clockwise around a basin from the first end to the second", () => {
    const { m, basin } = box();
    const c = course(m, { water: basin.id, side: 0, pos: 0.875 }, { water: basin.id, side: 0, pos: 0.125 });
    // Kept with land on its right: from the second end to the first.
    expect([c.from.pos, c.to.pos]).toEqual([0.125, 0.875]);
    expectPoints(c.line, [[50, 0], [0, 0], [0, 50]]);
    expectPoints(shores(m, m.addFringe("quay", c))[0], [[50, 0], [0, 0], [0, 50]]);
  });

  it("puts a quay on land and a beach on the water, a beach tapering at its ends", () => {
    const { m, basin } = box();
    const c = course(m, { water: basin.id, side: 0, pos: 0.05 }, { water: basin.id, side: 0, pos: 0.2 });
    const quay = m.addFringe("quay", c);
    quay.width = 20;
    const [shore, outer] = fringeBand(quay, c.line);
    expectPoints([shore[0], shore[shore.length - 1]], [[80, 0], [20, 0]]);
    expect(outer.every(([, y]) => Math.abs(y + 20) < 1e-6)).toBe(true);

    const beach = m.addFringe("beach", c);
    beach.width = 10;
    const [, edge] = fringeBand(beach, c.line);
    expect(edge[0][1]).toBeCloseTo(0);
    expect(edge[edge.length - 1][1]).toBeCloseTo(0);
    expect(Math.max(...edge.map(([, y]) => y))).toBeCloseTo(10);
    // Full width from 2 widths in from either end.
    expect(edge.filter(([x]) => x >= 40 && x <= 60).every(([, y]) => y > 10 - 1e-6)).toBe(true);
  });

  it("puts a nameless thicket on land, tapering at its ends", () => {
    const { m, basin } = box();
    const c = course(m, { water: basin.id, side: 0, pos: 0.05 }, { water: basin.id, side: 0, pos: 0.2 });
    const thicket = m.addFringe("thicket", c);
    expect(thicket.name).toBe("");
    thicket.width = 10;
    const [, edge] = fringeBand(thicket, c.line);
    expect(edge[0][1]).toBeCloseTo(0);
    expect(edge[edge.length - 1][1]).toBeCloseTo(0);
    expect(Math.min(...edge.map(([, y]) => y))).toBeCloseTo(-10);
  });

  it("puts a waterway's quays outside it, on either side", () => {
    const m = new CityMap();
    const canal = m.addWaterway([[0, 100], [400, 100]]); // 20 wide
    for (const side of [0, 1]) {
      const c = course(m, { water: canal.id, side, pos: 0.1 }, { water: canal.id, side, pos: 0.9 });
      const [shore, outer] = fringeBand(m.addFringe("quay", c), c.line);
      expect(Math.abs(outer[0][1] - 100)).toBeGreaterThan(Math.abs(shore[0][1] - 100));
    }
  });

  // A canal's lower bank (y = 110) merging into the left side of a basin (x = 250).
  const merged = () => {
    const m = new CityMap();
    const canal = m.addWaterway([[0, 100], [300, 100]]);
    const basin = m.addBasin("rectangle", [[250, 0], [400, 0], [400, 200], [250, 200]]);
    // The canal's lower bank is its side 0; (250, 150) is 550 of the basin's 700.
    const c = course(m, { water: canal.id, side: 0, pos: 0.25 }, { water: basin.id, side: 0, pos: 550 / 700 });
    return { m, canal, basin, c };
  };

  it("follows a shoreline merged of two waters", () => {
    const { canal, basin, c } = merged();
    expectPoints(c.line, [[75, 110], [250, 110], [250, 150]]);
    expect(c.via).toEqual([[canal.id, 0], [basin.id, 0]]);
    expect(c.from.water).toBe(canal.id);
  });

  it("is broken by water added across it if a beach, passes over it if a quay", () => {
    const { m, c } = merged();
    const beach = m.addFringe("beach", c);
    const quay = m.addFringe("quay", c);
    m.addBasin("rectangle", [[100, 50], [150, 50], [150, 150], [100, 150]]);
    const [first, second] = shores(m, beach);
    expectPoints(first, [[75, 110], [100, 110]]);
    expectPoints(second, [[150, 110], [250, 110], [250, 150]]);
    expect(shores(m, quay)).toHaveLength(1);
    expectPoints(shores(m, quay)[0], c.line);
  });

  it("follows its waters moved", () => {
    const { m, c } = merged();
    const f = m.addFringe("beach", c);
    m.basins[0].points = m.basins[0].points.map(([x, y]) => [x - 50, y]);
    expectPoints(shores(m, f)[0], [[75, 110], [200, 110], [200, 150]]);
  });

  it("merges fringes of one type overlapping along a shoreline, blending their widths", () => {
    const m = new CityMap();
    const canal = m.addWaterway([[0, 100], [1000, 100]]);
    // Beaches on the lower bank (y = 110), toward the water: 10 wide, then 30 wide.
    const end = (pos: number): ShoreEnd => ({ water: canal.id, side: 0, pos });
    const a = m.addFringe("beach", course(m, end(0.1), end(0.5)));
    a.width = 10;
    const b = m.addFringe("beach", course(m, end(0.4), end(0.8)));
    b.width = 30;
    const waters = [canal];
    const runs = shoreRuns(waters);
    const bands = fringeBands([a, b].map((f) => ({ fringe: f, shores: fringeShores(f, runs, waters) })));
    /** The band's width at x, between its points (some 6 apart). */
    const depthAt = (band: Band, x: number) => {
      const outer = band[1];
      const k = Math.max(1, outer.findIndex(([px]) => px >= x));
      const [[x0, y0], [x1, y1]] = [outer[k - 1], outer[k]];
      return 110 - (y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1));
    };
    const [[bandA], [bandB]] = [bands.get(a.id)!, bands.get(b.id)!];
    // Each its own width outside the overlap (x 400 to 500), not narrowed at its end inside it.
    expect(depthAt(bandA, 300)).toBeCloseTo(10);
    expect(depthAt(bandB, 600)).toBeCloseTo(30);
    expect(depthAt(bandA, 400)).toBeCloseTo(10, 1);
    expect(depthAt(bandB, 500)).toBeCloseTo(30, 1);
    // In the overlap both pass smoothly from 10 to 30, and coincide to a fraction of a pixel.
    for (const x of [420, 450, 480]) {
      expect(Math.abs(depthAt(bandA, x) - depthAt(bandB, x))).toBeLessThan(0.3);
    }
    expect(depthAt(bandA, 450)).toBeCloseTo(20, 0);
    expect(depthAt(bandA, 420)).toBeLessThan(depthAt(bandA, 480));
  });

  it("never merges quays: overlapping, each keeps its own width", () => {
    const m = new CityMap();
    const canal = m.addWaterway([[0, 100], [1000, 100]]);
    const end = (pos: number): ShoreEnd => ({ water: canal.id, side: 0, pos });
    const a = m.addFringe("quay", course(m, end(0.5), end(0.1))); // land on the right: the lower bank
    a.width = 10;
    const b = m.addFringe("quay", course(m, end(0.8), end(0.4)));
    b.width = 30;
    const waters = [canal];
    const runs = shoreRuns(waters);
    const bands = fringeBands([a, b].map((f) => ({ fringe: f, shores: fringeShores(f, runs, waters) })));
    for (const [f, w] of [[a, 10], [b, 30]] as const) {
      for (const [, y] of bands.get(f.id)![0][1]) expect(y - 110).toBeCloseTo(w);
    }
  });
});

describe("island", () => {
  // A basin 400 x 200, an island in its middle from (150, 50) to (250, 150).
  const lake = () => {
    const m = new CityMap();
    const basin = m.addBasin("rectangle", [[0, 0], [400, 0], [400, 200], [0, 200]]);
    const island = m.addIsland("rectangle", [[150, 50], [250, 50], [250, 150], [150, 150]]);
    return { m, basin, island };
  };
  const isle = (m: CityMap) => shapeOutline("rectangle", m.islands[0].points);

  it("has its outline as a shoreline, with land, the island, on its right", () => {
    const { m, island } = lake();
    const runs = shoreRuns(m.shores()).filter((r) => r.water === island.id);
    expect(runs.reduce((sum, r) => sum + r.length, 0)).toBeCloseTo(400);
    for (const { line } of runs) {
      line.slice(1).forEach(([x2, y2], i) => {
        const [x1, y1] = line[i];
        const len = Math.hypot(x2 - x1, y2 - y1);
        const right: Point = [(x1 + x2) / 2 - (y2 - y1) / len, (y1 + y2) / 2 + (x2 - x1) / len];
        expect(pointInPolygon(right, isle(m))).toBe(true);
      });
    }
  });

  it("has a beach on the water, a quay on itself", () => {
    const { m, island } = lake();
    const shores = m.shores();
    const runs = shoreRuns(shores);
    const c = fringeCourse({ water: island.id, side: 0, pos: 0.05 },
      { water: island.id, side: 0, pos: 0.2 }, runs, shores, false)!;
    expect(c.via).toEqual([[island.id, 0]]);
    for (const type of ["beach", "quay"] as const) {
      const f = m.addFringe(type, c);
      f.width = 10;
      const [shore] = fringeShores(f, runs, shores);
      expect(pathLength(shore)).toBeCloseTo(60);
      const [, outer] = fringeBand(f, shore);
      const inside = outer.slice(1, -1).map((p) => pointInPolygon(p, isle(m)));
      expect(inside.every((v) => v === (type === "quay"))).toBe(true);
    }
  });

  it("over the mainland has a shoreline only in the water, the water's hidden under it", () => {
    const m = new CityMap();
    const basin = m.addBasin("rectangle", [[0, 0], [200, 0], [200, 200], [0, 200]]);
    const island = m.addIsland("ellipse", [[150, 50], [250, 50], [250, 150], [150, 150]]);
    const runs = shoreRuns(m.shores());
    const points = (id: number) => runs.filter((r) => r.water === id).flatMap((r) => r.line);
    expect(points(island.id).every(([x]) => x <= 200 + 1e-6)).toBe(true);
    expect(points(basin.id).some(([x, y]) => x > 151 && y > 51 && y < 149)).toBe(false);
    // One merged shoreline, closed.
    expect(runs.every((r) => r.next !== null && r.prev !== null)).toBe(true);
  });

  it("is land: streets meeting on it meet as on land, not in water", () => {
    const { m, basin, island } = lake();
    const a = m.addStreet([[-50, 100], [450, 100]]);
    const b = m.addStreet([[200, -50], [200, 250]]); // they meet at (200, 100), on the island
    const ids = () => findJunctions(m.roads(), [], m.islands)
      .find((j) => j.ways.includes(a) && j.ways.includes(b))!.ways.map((w) => w.id);
    expect(ids()).toEqual([a.id, b.id]);
    expect(island.id).toBeLessThan(a.id); // numbered with streets
    // Water drawn later on the island is water there, as on the mainland.
    const pond = m.addBasin("rectangle", [[180, 80], [220, 80], [220, 120], [180, 120]]);
    expect(ids()).toEqual([a.id, b.id, pond.id].sort((p, q) => p - q));
    m.deleteStreet(pond.id);
    m.deleteStreet(island.id);
    expect(ids()).toEqual([a.id, b.id, basin.id].sort((p, q) => p - q));
  });

  it("has water drawn later on it, as on the mainland: a lake with its own shoreline", () => {
    const { m, island } = lake();
    const pond = m.addBasin("ellipse", [[180, 80], [220, 80], [220, 120], [180, 120]]);
    const runs = shoreRuns(m.shores());
    // The pond's whole outline is a shoreline; the island's is not broken by it.
    const length = (id: number) => runs.filter((r) => r.water === id).reduce((s, r) => s + r.length, 0);
    expect(length(pond.id)).toBeCloseTo(pathLength(roadSides(pond)[0]));
    expect(length(island.id)).toBeCloseTo(400);
    // A canal drawn later across the island's edge opens the island's shoreline there.
    const canal = m.addWaterway([[200, 100], [200, 250]]); // x from 190 to 210
    const after = shoreRuns(m.shores());
    const islandLength = after.filter((r) => r.water === island.id).reduce((s, r) => s + r.length, 0);
    expect(islandLength).toBeCloseTo(380);
    // The canal's banks show on the island and on the mainland, not in the lake.
    const banks = after.filter((r) => r.water === canal.id).flatMap((r) => r.line);
    expect(banks.some(([, y]) => y > 150 + 1e-6 && y < 200 - 1e-6)).toBe(false);
    expect(banks.some(([, y]) => y < 150)).toBe(true);
  });

  it("has its smallest width measured across, at any angle", () => {
    expect(minWidth([[0, 0], [100, 0], [100, 30], [0, 30]])).toBeCloseTo(30);
    const turned = ([[0, 0], [100, 0], [100, 30], [0, 30]] as Point[])
      .map((p) => rotatePoint(p, [50, 15], Math.PI / 5));
    expect(minWidth(turned)).toBeCloseTo(30);
  });
});

describe("castle", () => {
  const rect: Point[] = [[0, 0], [120, 0], [120, 60], [0, 60]];
  // Walls 120 and 60 at each corner: towers 30 wide, standing 7.5 out.

  it("has a bastion at each corner, part of its polygon: the corner pushed out", () => {
    // Faces 7.5 out from the walls, 30 long, but at most half the 60 wall: there the
    // bastions meet in one face.
    const expected: Point[] = [[-7.5, -7.5], [30, -7.5], [30, 0], [90, 0], [90, -7.5],
      [127.5, -7.5], [127.5, 67.5], [90, 67.5], [90, 60], [30, 60], [30, 67.5], [-7.5, 67.5]];
    for (const points of [rect, rect.slice().reverse()]) { // drawn either way round
      const outline = bastionOutline(points);
      expect(outline).toHaveLength(expected.length);
      for (const [x, y] of expected) {
        expect(outline.some(([u, v]) => Math.hypot(u - x, v - y) < 1e-9)).toBe(true);
      }
    }
    expect(castleParts({ points: rect, towers: "bastion", protrusion: 25 })).toEqual([rect]);
  });

  it("has bastions with faces parallel to the walls at any angle", () => {
    const triangle: Point[] = [[0, 0], [300, 0], [150, 260]];
    const [, faceA, tip, faceB] = bastionOutline(triangle);
    const direction = ([x1, y1]: Point, [x2, y2]: Point) => Math.atan2(y2 - y1, x2 - x1);
    expect(direction(tip, faceB)).toBeCloseTo(direction([0, 0], [300, 0]));
    expect(direction(tip, faceA)).toBeCloseTo(direction([0, 0], [150, 260]));
  });

  it("has round towers, 30 wide, rounding the corners at protrusion 0", () => {
    const [own, ...towers] = castleParts({ points: rect, towers: "round", protrusion: 0 });
    expect(towers).toHaveLength(4);
    const [x1, y1, x2, y2] = boundingBox(towers[2]); // at (120, 60)
    expect([(x1 + x2) / 2, (y1 + y2) / 2]).toEqual([expect.closeTo(105), expect.closeTo(45)]);
    expect(x2 - x1).toBeCloseTo(30);
    // The corners cut off where the walls touch the towers; the towers cover the cuts.
    const cut: Point[] = [[0, 15], [15, 0], [105, 0], [120, 15], [120, 45], [105, 60], [15, 60], [0, 45]];
    expect(own).toHaveLength(8);
    for (const [x, y] of cut) expect(own.some(([u, v]) => Math.hypot(u - x, v - y) < 1e-6)).toBe(true);
    for (const tower of towers) {
      expect(tower.filter((p) => own.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9))).toHaveLength(2);
    }
    // Walls only round the outside: no stubs left along the cuts.
    const walls = castleWalls([own, ...towers]);
    const length = walls.reduce((sum, w) => sum + pathLength(w), 0);
    expect(length).toBeCloseTo(2 * (90 + 30) + 2 * Math.PI * 15, 0);
  });

  it("has round towers touching the corners from outside at protrusion 100", () => {
    const [own, , , tower] = castleParts({ points: rect, towers: "round", protrusion: 100 });
    expect(own).toEqual(rect);
    const [x1, y1, x2] = boundingBox(tower);
    expect((x1 + x2) / 2).toBeCloseTo(120 + 15 / Math.SQRT2);
    expect(y1).toBeGreaterThan(45);
  });

  it("is walled along its outline", () => {
    // Bastions 40 wide, 10 out: faces of 50 and flanks of 10; 40 of each wall free.
    const square: Point[] = [[0, 0], [120, 0], [120, 120], [0, 120]];
    const walls = castleWalls(castleParts({ points: bastionOutline(square), towers: "bastion", protrusion: 25 }));
    expect(walls.reduce((sum, w) => sum + pathLength(w), 0)).toBeCloseTo(4 * 120 + 4 * 40);
  });

  it.each(["bastion", "round"] as const)(
    "has walls only on its outline, with %s towers, none of no length", (towers) => {
      // Long and flat: sharp ends, a high obtuse top, nearly straight corners below.
      const base: Point[] = [[0, 40], [100, 60], [250, 80], [330, 85], [160, 0]];
      const points = towers === "bastion" ? bastionOutline(base) : base;
      const parts = castleParts({ points, towers, protrusion: 25 });
      const inCastle = (p: Point) => parts.some((part) => pointInPolygon(p, part));
      for (const wall of castleWalls(parts)) {
        expect(pathLength(wall)).toBeGreaterThan(0.01);
        wall.slice(1).forEach(([x2, y2], i) => {
          const [x1, y1] = wall[i];
          const len = Math.hypot(x2 - x1, y2 - y1);
          const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
          const [nx, ny] = [(y1 - y2) / len * 0.01, (x2 - x1) / len * 0.01];
          // The castle on one side of it, not on the other.
          expect(inCastle([mx + nx, my + ny])).not.toBe(inCastle([mx - nx, my - ny]));
        });
      }
    });
});

describe("lawn", () => {
  it("of a box shape is the box shrunk on each side", () => {
    const box = boxFromDiagonal([0, 0], [100, 60]);
    expectPoints(lawnOutline("rectangle", box, 20)!, [[20, 20], [80, 20], [80, 40], [20, 40]]);
    expect(lawnOutline("ellipse", box, 30)).toBeNull();
  });

  it("of a polygon has its sides moved in, unless one turns over", () => {
    const l: Point[] = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]];
    expectPoints(lawnOutline("polygon", l, 10)!,
      [[10, 10], [90, 10], [90, 30], [30, 30], [30, 90], [10, 90]]);
    expectPoints(lawnOutline("polygon", l.slice().reverse(), 10)!,
      [[10, 90], [30, 90], [30, 30], [90, 30], [90, 10], [10, 10]]);
    expect(lawnOutline("polygon", l, 25)).toBeNull(); // the arms are 40 wide
  });
});

describe("octagon", () => {
  const sides = (outline: Point[]) => outline.map((p, i) => {
    const q = outline[(i + 1) % outline.length];
    return { length: Math.hypot(q[0] - p[0], q[1] - p[1]), angle: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI };
  });

  it("is regular in a square box", () => {
    const outline = shapeOutline("octagon", boxFromDiagonal([0, 0], [100, 100]));
    expect(outline).toHaveLength(8);
    for (const s of sides(outline)) expect(s.length).toBeCloseTo(100 / (1 + Math.SQRT2));
  });

  it("in a longer box keeps its corners cut at 45°, its long sides longer", () => {
    const outline = shapeOutline("octagon", boxFromDiagonal([0, 0], [200, 100]));
    const s = sides(outline);
    const short = 100 / (1 + Math.SQRT2); // as in a 100 x 100 box
    // From the top side clockwise: top, cut, right, cut, bottom, cut, left, cut.
    s.forEach(({ length, angle }, i) => {
      if (i % 2 === 1) expect(Math.abs(angle) % 90).toBeCloseTo(45);
      expect(length).toBeCloseTo(i === 0 || i === 4 ? 200 - 100 + short : short);
    });
  });
});

describe("city block", () => {
  const block = (pattern: BlockPattern, more: Partial<Block> = {}): Block => {
    const b = new CityMap().addBlock(pattern, [[0, 0], [200, 0], [200, 100], [0, 100]]);
    return Object.assign(b, { randomness: 0, ...more });
  };
  const area = (bb: { outline: Point[]; hole?: Point[] }) =>
    Math.abs(signedArea(bb.outline)) - (bb.hole ? Math.abs(signedArea(bb.hole)) : 0);
  const piecesArea = (bb: { pieces: Point[][] }) => bb.pieces.reduce((s, p) => s + Math.abs(signedArea(p)), 0);
  const round = (points: Point[]) => points.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]);

  it("suburban: a house on each plot, of its proportions, set back by the offset", () => {
    // 5 houses: 3 plots on the top row, 2 on the bottom one, each 50 deep. Spacing 50: houses half
    // the plot's width and depth, in the middle of its width.
    const bs = blockBuildings(block("suburban", { count: 5, spacing: 50, offset: 0 }));
    expect(bs).toHaveLength(5);
    const third = 200 / 3;
    expect(round(bs[0].outline)).toEqual(round([[third / 4, 0], [third * 0.75, 0], [third * 0.75, 25], [third / 4, 25]]));
    // The bottom row's front is the bottom side.
    expect(round(bs[3].outline)).toEqual([[25, 75], [75, 75], [75, 100], [25, 100]]);
    // Offset 100: the back on the plot's back edge, the middle line.
    const back = blockBuildings(block("suburban", { count: 5, spacing: 50, offset: 100 }));
    expect(round(back[0].outline)[2][1]).toBe(50);
    expect(round(back[3].outline)[0][1]).toBe(50);
    // Spacing 0 fills the plots; one house is the whole block.
    expect(blockBuildings(block("suburban", { count: 4, spacing: 0 })).reduce((s, b) => s + area(b), 0))
      .toBeCloseTo(200 * 100);
    expect(round(blockBuildings(block("suburban", { count: 1, spacing: 0 }))[0].outline))
      .toEqual([[0, 0], [200, 0], [200, 100], [0, 100]]);
    // Spacing 100: no houses.
    expect(blockBuildings(block("suburban", { spacing: 100 }))).toEqual([]);
    expect(suburbanPlots(block("suburban", { count: 5 }))).toHaveLength(5);
  });

  it("suburban: randomness keeps each house within its plot", () => {
    const b = block("suburban", { count: 9, spacing: 20, offset: 50, randomness: 100 });
    const plots = suburbanPlots(b);
    blockBuildings(b).forEach((bb, i) => {
      const [x0, y0, x1, y1] = boundingBox(plots[i]);
      for (const [x, y] of bb.outline) {
        expect(x).toBeGreaterThanOrEqual(x0 - 1e-9);
        expect(x).toBeLessThanOrEqual(x1 + 1e-9);
        expect(y).toBeGreaterThanOrEqual(y0 - 1e-9);
        expect(y).toBeLessThanOrEqual(y1 + 1e-9);
      }
    });
  });

  it("perimeter: packed round a courtyard, corner buildings bent round the corners", () => {
    // 6 buildings: 2 on each long side, 1 on each short one; depth 25. Spaced along the
    // courtyard, 150 x 50: 75 wide on the long sides.
    const bs = blockBuildings(block("perimeter", { count: 6, depth: 50 }));
    expect(bs).toHaveLength(6);
    expect(round(bs[0].outline)).toEqual([[62.5, 0], [137.5, 0], [137.5, 25], [62.5, 25]]);
    expect(round(bs[1].outline)).toEqual([[137.5, 0], [200, 0], [200, 50], [175, 50], [175, 25], [137.5, 25]]);
    // The last runs round the top left corner, to the first.
    expect(round(bs[5].outline)).toEqual([[0, 50], [0, 0], [62.5, 0], [62.5, 25], [25, 25], [25, 50]]);
    const total = bs.reduce((s, b) => s + area(b), 0);
    expect(total).toBeCloseTo(200 * 100 - 150 * 50);
    for (const b of bs) expect(piecesArea(b)).toBeCloseTo(area(b));
  });

  it("perimeter: 100 deep leaves no courtyard; one building is a ring; a shift moves them along", () => {
    const full = blockBuildings(block("perimeter", { depth: 100 }));
    expect(full.reduce((s, b) => s + area(b), 0)).toBeCloseTo(200 * 100);
    const [ring] = blockBuildings(block("perimeter", { count: 1, depth: 50 }));
    expect(ring.hole).toHaveLength(4);
    expect(area(ring)).toBeCloseTo(200 * 100 - 150 * 50);
    expect(piecesArea(ring)).toBeCloseTo(area(ring));
    // Shifted by a fraction of the courtyard's outline, 400 long.
    const shifted = blockBuildings(block("perimeter", { count: 6, depth: 50, shift: [10 / 400, 0] }));
    expect(round(shifted[0].outline)).toEqual([[72.5, 0], [147.5, 0], [147.5, 25], [72.5, 25]]);
  });

  it("perimeter: corner buildings are always L-shaped, reaching along the courtyard", () => {
    // A square of 8, 50 deep: cuts straight across the courtyard's 100 long sides, 25 and 75 along.
    const square = (shift: number) => Object.assign(block("perimeter", { count: 8, depth: 50 }),
      { points: [[0, 0], [200, 0], [200, 200], [0, 200]], shift: [shift, 0] });
    const bs = blockBuildings(square(0));
    expect(round(bs[1].outline)).toEqual([[125, 0], [200, 0], [200, 75], [150, 75], [150, 50], [125, 50]]);
    // Shifted so that cuts would reach the courtyard's corners: they stop half the depth short.
    for (const shift of [25 / 400, 0.1, 0.2, 0.3]) {
      const corners = blockBuildings(square(shift)).filter((bb) => bb.outline.length > 4);
      expect(corners).toHaveLength(4);
      for (const bb of corners) expect(bb.outline).toHaveLength(6);
    }
  });

  it("perimeter and open: with no courtyard (100 deep), rectangles in two rows, back to back", () => {
    const isRectangle = (poly: Point[]) => poly.length === 4 && poly.every((p, i) => {
      const [q, s] = [poly[(i + 1) % 4], poly[(i + 3) % 4]];
      return Math.abs((q[0] - p[0]) * (s[0] - p[0]) + (q[1] - p[1]) * (s[1] - p[1])) < 1e-6;
    });
    const square: Point[] = [[0, 0], [200, 0], [200, 200], [0, 200]];
    for (const [pattern, more, count] of [["perimeter", {}, 6], ["perimeter", {}, 7], ["perimeter", {}, 1],
      ["perimeter", { points: square }, 8], ["perimeter", { randomness: 100 }, 9],
      ["open", { spacing: 50 }, 6]] as const) {
      const bs = blockBuildings(block(pattern, { depth: 100, count, ...more }));
      expect(bs).toHaveLength(count);
      for (const bb of bs) expect(isRectangle(bb.outline)).toBe(true);
    }
    // 200 x 100, 7: 4 along the top, 3 along the bottom, 50 deep each, to the middle line.
    const bs = blockBuildings(block("perimeter", { depth: 100, count: 7 }));
    expect(round(bs[0].outline)).toEqual([[0, 0], [50, 0], [50, 50], [0, 50]]);
    expect(bs[4].outline[2][0] - bs[4].outline[0][0]).toBeCloseTo(200 / 3);
    expect(round(blockBuildings(block("perimeter", { depth: 100, count: 1 }))[0].outline))
      .toEqual([[0, 0], [200, 0], [200, 100], [0, 100]]);
    // Chamfered: the cuts clip the end buildings only.
    const chamfered = blockBuildings(block("perimeter", { depth: 100, count: 6, chamfered: true }));
    expect(chamfered.map((bb) => bb.outline.length)).toEqual([5, 4, 5, 5, 4, 5]);
  });

  it("perimeter: chamfered fills an octagon, its buildings bent round the cuts", () => {
    const b = block("perimeter", { count: 6, depth: 100, chamfered: true });
    const octagon = blockOutline(b);
    // Each cut takes an eighth of the smaller side at either end.
    expect(round(octagon.slice(0, 3))).toEqual([[12.5, 0], [187.5, 0], [200, 12.5]]);
    const total = blockBuildings(b).reduce((s, bb) => s + area(bb), 0);
    expect(total).toBeCloseTo(Math.abs(signedArea(octagon)));
    // So deep that the courtyard has no cut corners left: its outline does not cross itself.
    for (const depth of [30, 60, 80, 95]) {
      const bs = blockBuildings(block("perimeter", { count: 6, depth, chamfered: true }));
      expect(bs).toHaveLength(6);
      for (const bb of bs) expect(piecesArea(bb)).toBeCloseTo(area(bb));
    }
  });

  it("perimeter: randomness varies widths and depths, the buildings still not overlapping", () => {
    const b = block("perimeter", { count: 10, depth: 60, randomness: 100 });
    const bs = blockBuildings(b);
    const widths = bs.map((bb) => boundingBox(bb.outline)).map(([x1, , x2]) => x2 - x1);
    expect(new Set(widths.map((x) => Math.round(x))).size).toBeGreaterThan(2);
    // Their outer sides still make up the whole outline.
    for (const bb of bs) expect(piecesArea(bb)).toBeCloseTo(area(bb));
  });

  it("open: spaced out, with or without the corners", () => {
    const withCorners = blockBuildings(block("open", { count: 6, depth: 50, spacing: 100 }));
    // A 75 wide slot holds a building half as wide in its middle.
    expect(round(withCorners[0].outline)).toEqual([[81.25, 0], [118.75, 0], [118.75, 25], [81.25, 25]]);
    const without = blockBuildings(block("open", { count: 6, depth: 50, spacing: 50, cornerBuildings: false }));
    expect(without).toHaveLength(6);
    // Evenly spaced round the courtyard, 400 round: 400 / 6 apart, 44.4 wide, spaces 22.2. The
    // corners lie 0 and 16.7 along a step: the spaces may start from 16.7 to 22.2 along the
    // courtyard, unturned in the middle, 19.4: 44.4 along the outline.
    expect(round(without[0].outline)).toEqual([[44.444444, 0], [88.888889, 0], [88.888889, 25], [44.444444, 25]]);
    for (const bb of without) expect(bb.outline).toHaveLength(4);
  });

  it("open: without corners, rectangles whatever the randomness", () => {
    const isRectangle = (poly: Point[]) => poly.length === 4 && poly.every((p, i) => {
      const [q, s] = [poly[(i + 1) % 4], poly[(i + 3) % 4]];
      return Math.abs((q[0] - p[0]) * (s[0] - p[0]) + (q[1] - p[1]) * (s[1] - p[1])) < 1e-6;
    });
    for (let seed = 1; seed <= 30; seed++) {
      for (const chamfered of [false, true]) {
        const bs = blockBuildings(block("open", {
          count: 9, depth: 60, spacing: 30, randomness: 100, cornerBuildings: false, seed, chamfered,
        }));
        expect(bs).toHaveLength(9);
        for (const bb of bs) expect(isRectangle(bb.outline)).toBe(true);
      }
    }
    // Turned all the way round, where allowed: never bent round a corner, nor overlapping another.
    for (let step = 0; step < 200; step++) {
      for (const [chamfered, randomness, count] of [[false, 0, 8], [true, 0, 8], [false, 100, 8],
        [true, 100, 9], [false, 0, 4]] as const) {
        const b = block("open", {
          count, depth: 60, spacing: 25, randomness, cornerBuildings: false, chamfered, seed: 7,
          shift: [step / 200, 0],
        });
        if (!blockMoveAllowed(b, b)) continue;
        const bs = blockBuildings(b);
        expect(bs).toHaveLength(count);
        for (const bb of bs) expect(isRectangle(bb.outline)).toBe(true);
        bs.forEach((p, i) => bs.slice(i + 1).forEach((q) => {
          expect(Math.abs(signedArea(convexIntersection(p.outline, q.outline)))).toBeLessThan(1e-6);
        }));
      }
    }
  });

  it("open: without corners, evenly spaced, the courtyard's corners in the spaces, turned only so", () => {
    // Courtyard 150 x 50, 400 round: 8 buildings 40 wide, 10 apart (spacing 25%). The corners
    // lie 0 apart in a step of 50: the spaces may start anywhere from 0 to 10 before them. Unturned,
    // in the middle: 5 along the courtyard, 30 along the outline.
    const b = block("open", { count: 8, depth: 50, spacing: 25, cornerBuildings: false });
    const bs = blockBuildings(b);
    expect(round(bs[0].outline)).toEqual([[30, 0], [70, 0], [70, 25], [30, 25]]);
    expect(round(bs[1].outline)).toEqual([[80, 0], [120, 0], [120, 25], [80, 25]]);
    expect(round(bs[3].outline)).toEqual([[200, 30], [200, 70], [175, 70], [175, 30]]);
    // Turned by up to 5 either way, it moves; further, it may not.
    b.shift = [4 / 400, 0];
    expect(blockMoveAllowed(b, b)).toBe(true);
    expect(round(blockBuildings(b)[0].outline)[0]).toEqual([34, 0]);
    b.shift = [7 / 400, 0];
    expect(blockMoveAllowed(b, b)).toBe(false);
    // A whole step on, the same places again.
    b.shift = [50 / 400, 0];
    expect(blockMoveAllowed(b, b)).toBe(true);
  });

  it("open: without corners, spread over the sides and never turned where even spacing cannot be", () => {
    // 7 on a 150 x 50 courtyard, 5% spacing: in a step of 400 / 7 the corners lie too far apart
    // for any spacing to hold them all.
    const b = block("open", { count: 7, depth: 50, spacing: 5, cornerBuildings: false });
    const unturned = blockBuildings(b);
    expect(unturned).toHaveLength(7);
    for (let step = 0; step < 100; step++) {
      b.shift = [step / 100, 0];
      expect(blockMoveAllowed(b, b)).toBe(false);
      expect(blockBuildings(b)).toEqual(unturned);
    }
  });

  it("open: with no space between its buildings, as perimeter, corners or not", () => {
    for (const more of [{}, { cornerBuildings: false }, { randomness: 70 }, { depth: 100, count: 7 },
      { chamfered: true, shift: [0.1, 0] as [number, number] }]) {
      const values = { count: 6, depth: 50, spacing: 0, seed: 1, ...more };
      expect(blockBuildings(block("open", values))).toEqual(blockBuildings(block("perimeter", values)));
    }
  });

  it("sparse: one at each node, shrunk by the spacing, shifted and turned, inside the block", () => {
    const b = block("sparse", { rows: 2, columns: 4, spacing: 50 });
    const bs = blockBuildings(b);
    expect(bs).toHaveLength(8);
    expect(round(bs[0].outline)).toEqual([[12.5, 12.5], [37.5, 12.5], [37.5, 37.5], [12.5, 37.5]]);
    expect(blockAnchor(b)).toEqual([25, 25]);
    // Shifted half a cell right: the last column goes out, partly.
    b.shift = [0.5, 0];
    expect(blockBuildings(b)).toHaveLength(6);
    expect(blockAnchor(b)).toEqual([50, 25]);
    // Turned by 45°: shrunk to fit its cell.
    Object.assign(b, { shift: [0, 0], angle: 45, spacing: 0 });
    const turned = blockBuildings(b);
    expect(turned).toHaveLength(8);
    const [x1, y1, x2, y2] = boundingBox(turned[0].outline);
    expect(x2 - x1).toBeCloseTo(50);
    expect(y2 - y1).toBeCloseTo(50);
  });

  it("sparse: with randomness, shifted, the same buildings move together, stopping at the edge", () => {
    const at = (sx: number) => block("sparse",
      { randomness: 100, seed: 5, rows: 2, columns: 4, spacing: 40, shift: [sx, 0] });
    const boxes = (b: Block) => blockBuildings(b).map((bb) => boundingBox(bb.outline));
    const start = boxes(at(0));
    expect(start).toHaveLength(8);
    // Each moves by as much as the shift (a cell is 50), none goes and none comes, while all fit.
    let last = at(0);
    let sx = 0;
    while (blockMoveAllowed(last, at(sx + 0.01))) {
      sx += 0.01;
      last = at(sx);
      const moved = boxes(last);
      expect(moved).toHaveLength(8);
      moved.forEach(([x1, y1], i) => {
        expect(x1).toBeCloseTo(start[i][0] + sx * 50);
        expect(y1).toBeCloseTo(start[i][1]);
      });
    }
    // Stopped where one would go out of the block next.
    expect(sx).toBeLessThan(0.4);
    expect(blockBuildings(at(sx + 0.01)).length).toBeLessThan(8);
  });

  it("has its anchor across the middle of the top side, halfway through the depth", () => {
    expect(blockAnchor(block("perimeter", { depth: 50 }))).toEqual([100, 12.5]);
  });
});