import { describe, expect, it } from "vitest";
import {
  alignInnerCorners, arcMiddle, arcSweep, arcWidthLimit, areaCenter, bastionOutline, boundingBox, defaultArc, boxFromDiagonal, castleParts, castleWalls, closedCurvePoints, closeLine,
  convexPieces, curvePoints, edgeCorners, findJunctions, fitSea, joinLines, junctionAreas, LABEL_PADDING, lawnOutline,
  minWidth, narrowestPart, nearestEdgePoint, nearestOnPath, offsetPolyline, pathLength, type Point, pointInPolygon, pointOnPath, polygonCenter, polylineOutside,
  projectOnStreet, resizeBox, roadBox, roadPieces, roadSides, rotatePoint, seaOutline, segmentOutside, shapeBox,
  shapeFits, shapeOutline, splitLine, squareCorner, stationEnds, streetLine, streetOutline, streetPath, streetPieces,
  streetSides, withShapeCache, roundaboutShape, streetWay, cloverleafShape, loopRadius,
} from "../src/geometry";
import { curvedLabelPlacement } from "../src/labels";
import { fringeBand, fringeCourse, fringeShores, shoreRuns } from "../src/shores";
import { CityMap, type Sea, type Square, type Street } from "../src/model";
import { FONT, street, ring, curve, expectPoints } from "./helpers";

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
    // Overshooting: the first runs 10 past the second's line, x = 90; cut back to the corner
    // (90,0), not joined back to (90,10), and turned there by the arc that fits, of radius 10.
    expect(joinLines([line([0, 0], [100, 0]), line([90, 10], [90, 100])], 10, 30))
      .toEqual({ points: [[0, 0], [80, 0], [90, 0], [90, 10], [90, 100]], controls: [2] });
    // Overshooting further than the radius: a straight join, as a T's would be.
    expect(joinLines([line([0, 0], [150, 0]), line([90, 10], [90, 100])], 10, 30).points)
      .toEqual([[0, 0], [150, 0], [90, 10], [90, 100]]);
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

  it("closed: its end joined back to its start as joined lines are, the start repeated", () => {
    // A U open at the top: (0,0) down, across, up to (100,0); the gap closed straight
    // (the tangents, both upward, do not meet ahead).
    const u = closeLine({ points: [[0, 0], [0, 100], [100, 100], [100, 0]], controls: [] }, 10, 30);
    expect(u).toEqual({ points: [[0, 0], [0, 100], [100, 100], [100, 0], [0, 0]], controls: [] });
    // Ending up-left, its tangent meeting the start's, run back, at (-200,0): turned round by an arc.
    const hook = closeLine({ points: [[0, 0], [100, 0], [100, 100], [-50, 50]], controls: [] }, 10, 30);
    expect(hook.points[0]).toEqual([0, 0]);
    expect(hook.points.at(-1)).toEqual([0, 0]);
    expect(hook.controls.length).toBeGreaterThan(0);
    expect(hook.controls.every((i) => i > 3 && i < hook.points.length - 1)).toBe(true);
    // Smooth at the seam: it comes back to the start along the first segment's direction.
    const [p, q] = hook.points.slice(-2);
    expect(p[1]).toBeCloseTo(0);
    expect(p[0]).toBeLessThan(q[0]);
    // Ends nearer than minLength: the end is put at the start.
    expect(closeLine({ points: [[0, 0], [0, 100], [100, 100], [5, 0]], controls: [] }, 10, 30).points)
      .toEqual([[0, 0], [0, 100], [100, 100], [0, 0]]);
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
      const [x1, y1, x2, y2] = boundingBox(shapeOutline({ shape, points: box }));
      expect([x1, y1, x2, y2].map((v) => Math.round(v))).toEqual([0, 0, 100, 60]);
    }
  });

  it("draw a capsule at least as wide as high, toward the second corner", () => {
    expect(shapeBox("capsule", [100, 0], [60, 100], 0))
      .toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
    expect(shapeBox("ellipse", [100, 0], [60, 100], 0))
      .toEqual([[60, 0], [100, 0], [100, 100], [60, 100]]);
    expect(shapeBox("dshape", [100, 0], [60, 100], 0))
      .toEqual([[50, 0], [100, 0], [100, 100], [50, 100]]);
    expect(shapeBox("dshape", [0, 0], [60, 100], 0))
      .toEqual([[0, 0], [60, 0], [60, 100], [0, 100]]);
    expect(shapeFits("dshape", [[0, 0], [40, 0], [40, 100], [0, 100]])).toBe(false);
    expect(shapeFits("dshape", [[0, 0], [50, 0], [50, 100], [0, 100]])).toBe(true);
    expect(shapeFits("capsule", [[0, 0], [40, 0], [40, 100], [0, 100]])).toBe(false);
    expect(shapeFits("ellipse", [[0, 0], [40, 0], [40, 100], [0, 100]])).toBe(true);
  });

  it("round a capsule at its left and right sides, a D-shape at its right side only", () => {
    const capsule = shapeOutline({ shape: "capsule", points: box });
    expect(capsule.some(([x, y]) => x === 0 && y === 0)).toBe(false);
    expect(capsule.some(([x, y]) => Math.abs(x - 30) < 1e-9 && Math.abs(y) < 1e-9)).toBe(true);
    const d = shapeOutline({ shape: "dshape", points: box });
    expect(d).toContainEqual([0, 0]);
    expect(d).toContainEqual([0, 60]);
    expect(d.some(([x, y]) => Math.abs(x - 100) < 1e-9 && Math.abs(y - 30) < 1e-9)).toBe(true);
    expect(d.some(([x, y]) => x === 100 && y === 0)).toBe(false);
  });

  it("make an arc a band along its ellipse, from its start to its end angle, clockwise from the top", () => {
    const sq = boxFromDiagonal([0, 0], [100, 100]); // a circle of radius 50 round (50, 50)
    const arc = { width: 20, start: 270, end: 90 }; // the upper half
    const outline = shapeOutline({ shape: "arc", points: sq, arc });
    const radii = outline.map(([x, y]) => Math.hypot(x - 50, y - 50));
    expect(radii.every((r) => Math.abs(r - 50) < 1e-9 || Math.abs(r - 30) < 1e-9)).toBe(true);
    expect(outline.every(([, y]) => y <= 50 + 1e-9)).toBe(true);
    expectPoints([outline[0]], [[0, 50]]); // its outer edge begins on the left
    expect(outline.some(([x, y]) => Math.abs(x - 50) < 1e-9 && Math.abs(y) < 1e-9)).toBe(true); // through the top
    expect(arcSweep(arc)).toBe(180);
    expect(arcSweep({ ...arc, start: 90, end: 90 })).toBe(360);
    expect(arcSweep({ ...arc, start: 300, end: 30 })).toBe(90);
    // Its centre, label and icon at the middle of its band; its narrowest part its width.
    expectPoints([arcMiddle({ shape: "arc", points: sq, arc })], [[50, 10]]);
    expectPoints([areaCenter({ id: 1, name: "", points: sq, labelDx: 0, labelDy: 0, shape: "arc", arc } as never)], [[50, 10]]);
    expect(narrowestPart({ shape: "arc", points: sq, arc })).toBeCloseTo(20);
    // A short arc: its middle line's length, if less.
    expect(narrowestPart({ shape: "arc", points: sq, arc: { width: 20, start: 0, end: 5 } }))
      .toBeCloseTo(40 * 5 * Math.PI / 180, 1);
    // As wide as the smaller half size, or wider: a sector, to the centre.
    expect(arcWidthLimit(boxFromDiagonal([0, 0], [100, 60]))).toBe(30);
    const sector = shapeOutline({ shape: "arc", points: sq, arc: { width: 80, start: 0, end: 90 } });
    expect(sector).toContainEqual([50, 50]);
    // Its band 50 (as wide as it can be), its middle line a quarter circle of radius 25: shorter.
    expect(narrowestPart({ shape: "arc", points: sq, arc: { width: 80, start: 0, end: 90 } }))
      .toBeCloseTo(25 * Math.PI / 2, 0);
    // A new arc: half way to the centre, or a building's least width if more; the upper half.
    expect(defaultArc(sq, 0)).toEqual({ width: 25, start: 270, end: 90 });
    expect(defaultArc(boxFromDiagonal([0, 0], [20, 20]), 6)).toEqual({ width: 6, start: 270, end: 90 });
    // A square's lawn: an arc inset from its edges.
    const lawn = lawnOutline({ shape: "arc", points: sq, arc }, 5)!;
    const lawnRadii = lawn.map(([x, y]) => Math.hypot(x - 50, y - 50));
    expect(lawnRadii.every((r) => Math.abs(r - 45) < 1e-9 || Math.abs(r - 35) < 1e-9)).toBe(true);
    expect(lawn.every(([, y]) => y < 50 - 4)).toBe(true); // its ends turned in from the band's
    expect(lawnOutline({ shape: "arc", points: sq, arc }, 12)).toBeNull(); // wider than half the band
  });

  it("turn an arc with its box", () => {
    const sq = boxFromDiagonal([0, 0], [100, 100]);
    const turned = sq.map((p) => rotatePoint(p, [50, 50], Math.PI / 2)); // its top now on the right
    const outline = shapeOutline({ shape: "arc", points: turned, arc: { width: 20, start: 270, end: 90 } });
    expect(outline.every(([x]) => x >= 50 - 1e-9)).toBe(true);
  });

  it("turn with their box", () => {
    const turned = box.map((p) => rotatePoint(p, [50, 30], Math.PI / 2));
    const [x1, y1, x2, y2] = boundingBox(shapeOutline({ shape: "ellipse", points: turned }));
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
    expectPoints(shapeBox("lshape", [0, 0], [90, 90], 0).slice(4), [[30, 60]]);
    expectPoints(shapeBox("tshape", [0, 0], [90, 90], 0).slice(4), [[60, 30]]);
    expectPoints(shapeBox("hshape", [0, 0], [90, 90], 0).slice(4), [[60, 30], [60, 60]]);
    // Arms a third across, or the least width if more: 40 here.
    for (const shape of ["lshape", "tshape", "hshape", "cross"] as const) {
      const pts = shapeBox(shape, [0, 0], [90, 90], 40);
      expect(narrowestPart({ shape, points: pts })).toBeCloseTo(40);
      expect(shapeFits(shape, pts)).toBe(true);
    }
    expectPoints(shapeBox("lshape", [0, 0], [90, 90], 40).slice(4), [[40, 50]]);
    expectPoints(shapeOutline({ shape: "lshape", points: [...sq, [30, 60]] }),
      [[0, 0], [30, 0], [30, 60], [90, 60], [90, 90], [0, 90]]);
    // A T is symmetrical: its inner corner, on either side, sets both.
    const t = [[0, 0], [90, 0], [90, 30], [60, 30], [60, 90], [30, 90], [30, 30], [0, 30]];
    expectPoints(shapeOutline({ shape: "tshape", points: [...sq, [60, 30]] }), t as Point[]);
    expectPoints(shapeOutline({ shape: "tshape", points: [...sq, [30, 30]] }), t as Point[]);
    // An H's notches are as wide, by its first inner corner: its side wings alike.
    expectPoints(shapeOutline({ shape: "hshape", points: [...sq, [60, 30], [70, 60]] }), [
      [0, 0], [30, 0], [30, 30], [60, 30], [60, 0], [90, 0],
      [90, 90], [60, 90], [60, 60], [30, 60], [30, 90], [0, 90],
    ]);
    // Moving either inner corner moves the other across to its x.
    expectPoints(alignInnerCorners("hshape", [...sq, [60, 30], [70, 60]], 5).slice(4), [[70, 30], [70, 60]]);
    expectPoints(alignInnerCorners("hshape", [...sq, [60, 30], [70, 60]], 4).slice(4), [[60, 30], [60, 60]]);
    expect(alignInnerCorners("tshape", [...sq, [60, 30]], 4)).toEqual([...sq, [60, 30]]);
    // |_|: no bottom notch.
    expect(shapeOutline({ shape: "hshape", points: [...sq, [60, 60], [60, 90]] })).toHaveLength(10);
    // Inner corners must be inside the box; a T's or H's off its middle; an H's in order.
    expect(shapeFits("lshape", [...sq, [30, 60]])).toBe(true);
    expect(shapeFits("lshape", [...sq, [30, 95]])).toBe(false);
    expect(shapeFits("tshape", [...sq, [45, 30]])).toBe(false);
    expect(shapeFits("hshape", [...sq, [60, 60], [60, 90]])).toBe(true);
    expect(shapeFits("hshape", [...sq, [60, 60], [60, 50]])).toBe(false);
    expect(shapeFits("hshape", [...sq, [90, 30], [60, 60]])).toBe(false);
  });

  it("a cross: a notch at each corner, by its top left and bottom right inner corners", () => {
    const sq = boxFromDiagonal([0, 0], [90, 90]);
    expectPoints(shapeBox("cross", [0, 0], [90, 90], 0).slice(4), [[30, 30], [60, 60]]);
    // The arms need not be centred: upright between x 20 and 50, level between y 30 and 70.
    expectPoints(shapeOutline({ shape: "cross", points: [...sq, [20, 30], [50, 70]] }), [
      [20, 0], [50, 0], [50, 30], [90, 30], [90, 70], [50, 70],
      [50, 90], [20, 90], [20, 70], [0, 70], [0, 30], [20, 30],
    ]);
    expect(shapeFits("cross", [...sq, [20, 30], [50, 70]])).toBe(true);
    expect(shapeFits("cross", [...sq, [50, 30], [20, 70]])).toBe(false); // the first not left of the second
    expect(shapeFits("cross", [...sq, [20, 0], [50, 70]])).toBe(false); // on the box side: no notch
    expect(lawnOutline({ shape: "cross", points: [...sq, [20, 30], [50, 70]] }, 5)).toHaveLength(12);
  });

  it("narrowest part: the box's smaller side, or the narrowest arm", () => {
    const sq = boxFromDiagonal([0, 0], [90, 90]);
    expect(narrowestPart({ shape: "rectangle", points: boxFromDiagonal([0, 0], [90, 40]) })).toBeCloseTo(40);
    expect(narrowestPart({ shape: "lshape", points: [...sq, [30, 80]] })).toBeCloseTo(10); // the level leg
    expect(narrowestPart({ shape: "tshape", points: [...sq, [50, 30]] })).toBeCloseTo(10); // the stem, 40 to 50
    expect(narrowestPart({ shape: "hshape", points: [...sq, [80, 30], [80, 60]] })).toBeCloseTo(10); // the side wings
    expect(narrowestPart({ shape: "cross", points: [...sq, [20, 30], [50, 70]] })).toBeCloseTo(30); // the upright arm
    expect(narrowestPart({ shape: "polygon", points: [[0, 0], [100, 0], [100, 8]] })).toBeCloseTo(8 * 100 / Math.hypot(100, 8));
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
      id: 2, name: "Q", shape: "polygon", type: "auto", labelDx: 0, labelDy: 0,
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
    expect(shapeOutline({ shape: "curved", points: vertices })).toEqual(curve);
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

  it("never moves a sea's shoreline; its side is the shoreline, not the canvas edge", () => {
    const s = sea([[100, 0], [100, 50], [190, 100]], true);
    expect(s.points).toEqual([[100, 0], [100, 50], [190, 100]]);
    expect(roadSides(s)).toHaveLength(1);
  });

  it("closes a sea whose ends lie off the canvas round the box holding the canvas and its ends", () => {
    // Ends on the edges of a canvas 300 × 150, now cut to 200 × 100: neither moved. The box is
    // 300 × 120; it differs from the old canvas only off the new one.
    const s = sea([[250, 0], [150, 75], [300, 120]], false);
    expect(s.points).toEqual([[250, 0], [150, 75], [300, 120]]);
    expect(s.corners).toEqual([[300, 0]]);
    const other = sea([[250, 0], [150, 75], [300, 120]], true); // the other side: round the rest of the box
    expect(other.corners).toEqual([[0, 120], [0, 0]]);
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
  const isle = (m: CityMap) => shapeOutline({ shape: "rectangle", points: m.islands[0].points });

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
    expectPoints(lawnOutline({ shape: "rectangle", points: box }, 20)!, [[20, 20], [80, 20], [80, 40], [20, 40]]);
    expect(lawnOutline({ shape: "ellipse", points: box }, 30)).toBeNull();
  });

  it("of a polygon has its sides moved in, unless one turns over", () => {
    const l: Point[] = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]];
    expectPoints(lawnOutline({ shape: "polygon", points: l }, 10)!,
      [[10, 10], [90, 10], [90, 30], [30, 30], [30, 90], [10, 90]]);
    expectPoints(lawnOutline({ shape: "polygon", points: l.slice().reverse() }, 10)!,
      [[10, 90], [30, 90], [30, 30], [90, 30], [90, 10], [10, 10]]);
    expect(lawnOutline({ shape: "polygon", points: l }, 25)).toBeNull(); // the arms are 40 wide
  });
});

describe("octagon", () => {
  const sides = (outline: Point[]) => outline.map((p, i) => {
    const q = outline[(i + 1) % outline.length];
    return { length: Math.hypot(q[0] - p[0], q[1] - p[1]), angle: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI };
  });

  it("is regular in a square box", () => {
    const outline = shapeOutline({ shape: "octagon", points: boxFromDiagonal([0, 0], [100, 100]) });
    expect(outline).toHaveLength(8);
    for (const s of sides(outline)) expect(s.length).toBeCloseTo(100 / (1 + Math.SQRT2));
  });

  it("in a longer box keeps its corners cut at 45°, its long sides longer", () => {
    const outline = shapeOutline({ shape: "octagon", points: boxFromDiagonal([0, 0], [200, 100]) });
    const s = sides(outline);
    const short = 100 / (1 + Math.SQRT2); // as in a 100 x 100 box
    // From the top side clockwise: top, cut, right, cut, bottom, cut, left, cut.
    s.forEach(({ length, angle }, i) => {
      if (i % 2 === 1) expect(Math.abs(angle) % 90).toBeCloseTo(45);
      expect(length).toBeCloseTo(i === 0 || i === 4 ? 200 - 100 + short : short);
    });
  });
});

describe("interchanges", () => {
  const across = street(0, 200, 400, 200, 20, 1);
  const junction = (a: Street, b: Street) => findJunctions([a, b])[0];
  const distances = (points: Point[], c: Point) => points.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));

  it("puts a whole roundabout where two streets cross, its ring 1.25 widths out, half a width wide", () => {
    const down = street(200, 0, 200, 400, 20, 2);
    const shape = roundaboutShape(junction(across, down), streetWay(across), streetWay(down))!;
    distances(shape.outline, [200, 200]).forEach((d) => expect(d).toBeCloseTo(30)); // 1.5 widths
    distances(shape.lawn, [200, 200]).forEach((d) => expect(d).toBeCloseTo(20)); // 1 width
  });

  it("puts a half roundabout where a street ends at another, on its side; none at a corner", () => {
    const stem = street(200, 0, 200, 200, 20, 2); // ends on the other's centre line, from above
    const shape = roundaboutShape(junction(across, stem), streetWay(across), streetWay(stem))!;
    distances(shape.side, [200, 190]).forEach((d) => expect(d).toBeCloseTo(30)); // centred on the near side
    expect(Math.max(...shape.outline.map(([, y]) => y))).toBeCloseTo(190);
    expect(Math.min(...shape.outline.map(([, y]) => y))).toBeCloseTo(160);
    expect(Math.max(...shape.lawn.map(([, y]) => y))).toBeCloseTo(190);
    const corner = street(0, 200, 200, 200, 20, 1);
    expect(roundaboutShape(junction(corner, stem), streetWay(corner), streetWay(stem))).toBeNull();
  });

  it("brings a half roundabout's ends to the side of a curved street it ends at", () => {
    // A curve bending away from the stem: its near side drops off on either side of the stem.
    const curve: Street = { ...street(0, 260, 400, 260, 20, 1), points: [[0, 260], [200, 140], [400, 260]], controls: [1] };
    const stem = street(200, 0, 200, 200, 20, 2);
    const way = streetWay(curve);
    const shape = roundaboutShape(junction(curve, stem), way, streetWay(stem))!;
    const c: Point = [200, 190];
    const ends = [shape.side[0], shape.side[shape.side.length - 1]];
    for (const end of ends) {
      expect(Math.hypot(end[0] - c[0], end[1] - c[1])).toBeCloseTo(30);
      // On the near side line, below the tangent at the middle.
      const near = Math.min(...way.sides.map((s) => nearestOnPath(s, end).dist));
      expect(near).toBeLessThan(0.01);
      expect(end[1]).toBeGreaterThan(190.5);
    }
  });

  it("lays a cloverleaf's loops and outer ramps along the streets' sides, its loops resized by its handle", () => {
    const down = street(200, 0, 200, 400, 20, 2);
    const j = junction(across, down);
    const shape = cloverleafShape(j, across, down)!;
    expect(shape.ramps).toHaveLength(8);
    expect(shape.width).toBe(5); // a quarter of the wider street
    // The first quarter's loop, of the least radius, 2 widths: from where it joins the first street, in it,
    // its outer side just outside the street's side (y 210), branching off it.
    const [loop, outer] = shape.ramps;
    const side = 210 - 2.5 + 0.1; // the ramps' middle, where they join the streets
    expectPoints([loop[0]], [[side + 40, side]]);
    loop.forEach(([x, y]) => expect(Math.min(x, y)).toBeGreaterThan(side - 1e-6));
    // The outer ramp joins both streets alike, beyond the loop.
    expect(outer[0][1]).toBeCloseTo(side);
    expect(outer[outer.length - 1][0]).toBeCloseTo(side);
    expect(Math.min(...distances(outer, [side, side]))).toBeGreaterThan(40 * Math.SQRT2 + 40);
    expect(loopRadius(shape, shape.handle)).toBeCloseTo(40);
    expect(cloverleafShape(j, across, down, 120)!.handle[0]).toBeGreaterThan(shape.handle[0]);
    expect(cloverleafShape(j, across, down, 10)!.handle).toEqual(shape.handle); // no smaller than 2 widths
    // None at a sharp angle, nor where a street ends.
    const sharp = street(0, 130, 400, 270, 20, 2);
    expect(cloverleafShape(junction(across, sharp), across, sharp)).toBeNull();
    const stem = street(200, 0, 200, 200, 20, 2);
    expect(cloverleafShape(junction(across, stem), across, stem)).toBeNull();
  });

  it("bends a cloverleaf with a curved street: its loops and ramps join the curve's sides, its handle on its loop", () => {
    // A curve of radius 800 at its top, (200, 200): straight on, its sides would be 10 px off 130 px away.
    const curve: Street = { ...street(-200, 300, 600, 300, 20, 1), points: [[-200, 300], [200, 100], [600, 300]], controls: [1] };
    const down = street(200, 0, 200, 400, 20, 2);
    const shape = cloverleafShape(junction(curve, down), curve, down)!;
    const path = streetPath(curve);
    // Where they join the streets: as far off the centre lines as with straight streets.
    const straight = cloverleafShape(junction(across, street(200, 0, 200, 400, 20, 2)), across, street(200, 0, 200, 400, 20, 2))!;
    const off = Math.abs(straight.ramps[1][0][1] - 200);
    for (let k = 0; k < 4; k++) {
      const [loop, outer] = [shape.ramps[2 * k], shape.ramps[2 * k + 1]];
      for (const end of [loop[0], outer[0]]) expect(nearestOnPath(path, end).dist).toBeCloseTo(off, 0);
      for (const end of [loop[loop.length - 1], outer[outer.length - 1]]) expect(Math.abs(end[0] - 200)).toBeCloseTo(off, 0);
    }
    // The outer ramp runs along the curve where it joins it: its last step there is parallel to it.
    const [o0, o1] = shape.ramps[1];
    const near = nearestOnPath(path, o0).at;
    const [c0, c1] = [pointOnPath(path, (near - 1) / pathLength(path)), pointOnPath(path, (near + 1) / pathLength(path))];
    const angle = (p: Point, q: Point) => Math.atan2(q[1] - p[1], q[0] - p[0]);
    const turn = Math.abs(angle(o0, o1) - angle(c0, c1)) % Math.PI;
    expect(Math.min(turn, Math.PI - turn)).toBeLessThan(0.05);
    // Smooth: bent smoothly between the curve's vertices, the ramps turn little from point to point.
    const turns = (line: Point[]) => line.slice(2).map((r, i) => {
      const t = Math.abs(angle(line[i + 1], r) - angle(line[i], line[i + 1]));
      return Math.min(t, 2 * Math.PI - t);
    });
    // As little as with straight streets, where it is only the arcs' steps (bent by segments, 0.23 rad).
    expect(Math.max(...shape.ramps.flatMap(turns))).toBeLessThan(1.2 * Math.max(...straight.ramps.flatMap(turns)));
    // Its handle is on the first loop, and gives its radius.
    expect(Math.min(...shape.ramps[0].map((p) => Math.hypot(p[0] - shape.handle[0], p[1] - shape.handle[1])))).toBeLessThan(2);
    expect(loopRadius(shape, shape.handle)).toBeCloseTo(40);
  });
});
