import { describe, expect, it } from "vitest";
import { curvePoints, type Point, rotatePoint } from "../src/geometry";
import { gridAnchor, gridStreets } from "../src/grids";
import { CityMap, type Grid, type GridType, innerIndexes } from "../src/model";
import { expectPoints } from "./helpers";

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
