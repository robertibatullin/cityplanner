import { describe, expect, it } from "vitest";
import { boundingBox, convexIntersection, type Point, signedArea } from "../src/geometry";
import { blockAnchor, blockBuildings, blockMoveAllowed, blockOutline, suburbanPlots } from "../src/blocks";
import { type Block, type BlockPattern, CityMap } from "../src/model";

/** The block's buildings, none left out as too narrow. */
const laidOut = (b: Block) => blockBuildings(b, 0);

describe("city block", () => {
  const block =(pattern: BlockPattern, more: Partial<Block> = {}): Block => {
    const b = new CityMap().addBlock(pattern, [[0, 0], [200, 0], [200, 100], [0, 100]]);
    return Object.assign(b, { randomness: 0, ...more });
  };
  const area = (bb: { outline: Point[]; hole?: Point[] }) =>
    Math.abs(signedArea(bb.outline)) - (bb.hole ? Math.abs(signedArea(bb.hole)) : 0);
  const piecesArea = (bb: { pieces: Point[][] }) => bb.pieces.reduce((s, p) => s + Math.abs(signedArea(p)), 0);
  const round = (points: Point[]) => points.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]);

  it("leaves out buildings narrower than the least width, the others where they were", () => {
    // Perimeter, 6 buildings 25 deep: fronts of about 50 to 75 along the courtyard.
    const b = block("perimeter", { count: 6, depth: 50 });
    expect(blockBuildings(b, 25)).toHaveLength(6);
    expect(blockBuildings(b, 26)).toEqual([]); // less deep
    // Sparse: 4 columns, cells 50 wide, buildings 30 by 15 (spacing 40).
    const sparse = block("sparse", { rows: 4, columns: 4, spacing: 40 });
    expect(blockBuildings(sparse, 15)).toEqual(laidOut(sparse));
    expect(blockBuildings(sparse, 16)).toEqual([]);
    // Suburban, 9 plots 50 deep: 5 on the top row, 40 wide, 4 on the bottom one, 50 wide; houses
    // half that: 20 and 25 wide, 25 deep. The top row's are left out.
    const suburban = block("suburban", { count: 9, spacing: 50 });
    const kept = blockBuildings(suburban, 22);
    expect(kept).toEqual(laidOut(suburban).slice(5));
  });

  it("suburban: a house on each plot, of its proportions, set back by the offset", () => {
    // 5 houses: 3 plots on the top row, 2 on the bottom one, each 50 deep. Spacing 50: houses half
    // the plot's width and depth, in the middle of its width.
    const bs = laidOut(block("suburban", { count: 5, spacing: 50, offset: 0 }));
    expect(bs).toHaveLength(5);
    const third = 200 / 3;
    expect(round(bs[0].outline)).toEqual(round([[third / 4, 0], [third * 0.75, 0], [third * 0.75, 25], [third / 4, 25]]));
    // The bottom row's front is the bottom side.
    expect(round(bs[3].outline)).toEqual([[25, 75], [75, 75], [75, 100], [25, 100]]);
    // Offset 100: the back on the plot's back edge, the middle line.
    const back = laidOut(block("suburban", { count: 5, spacing: 50, offset: 100 }));
    expect(round(back[0].outline)[2][1]).toBe(50);
    expect(round(back[3].outline)[0][1]).toBe(50);
    // Spacing 0 fills the plots; one house is the whole block.
    expect(laidOut(block("suburban", { count: 4, spacing: 0 })).reduce((s, b) => s + area(b), 0))
      .toBeCloseTo(200 * 100);
    expect(round(laidOut(block("suburban", { count: 1, spacing: 0 }))[0].outline))
      .toEqual([[0, 0], [200, 0], [200, 100], [0, 100]]);
    // Spacing 100: no houses.
    expect(laidOut(block("suburban", { spacing: 100 }))).toEqual([]);
    expect(suburbanPlots(block("suburban", { count: 5 }))).toHaveLength(5);
  });

  it("suburban: randomness keeps each house within its plot", () => {
    const b = block("suburban", { count: 9, spacing: 20, offset: 50, randomness: 100 });
    const plots = suburbanPlots(b);
    laidOut(b).forEach((bb, i) => {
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
    const bs = laidOut(block("perimeter", { count: 6, depth: 50 }));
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
    const full = laidOut(block("perimeter", { depth: 100 }));
    expect(full.reduce((s, b) => s + area(b), 0)).toBeCloseTo(200 * 100);
    const [ring] = laidOut(block("perimeter", { count: 1, depth: 50 }));
    expect(ring.hole).toHaveLength(4);
    expect(area(ring)).toBeCloseTo(200 * 100 - 150 * 50);
    expect(piecesArea(ring)).toBeCloseTo(area(ring));
    // Shifted by a fraction of the courtyard's outline, 400 long.
    const shifted = laidOut(block("perimeter", { count: 6, depth: 50, shift: [10 / 400, 0] }));
    expect(round(shifted[0].outline)).toEqual([[72.5, 0], [147.5, 0], [147.5, 25], [72.5, 25]]);
  });

  it("perimeter: corner buildings are always L-shaped, reaching along the courtyard", () => {
    // A square of 8, 50 deep: cuts straight across the courtyard's 100 long sides, 25 and 75 along.
    const square = (shift: number) => Object.assign(block("perimeter", { count: 8, depth: 50 }),
      { points: [[0, 0], [200, 0], [200, 200], [0, 200]], shift: [shift, 0] });
    const bs = laidOut(square(0));
    expect(round(bs[1].outline)).toEqual([[125, 0], [200, 0], [200, 75], [150, 75], [150, 50], [125, 50]]);
    // Shifted so that cuts would reach the courtyard's corners: they stop half the depth short.
    for (const shift of [25 / 400, 0.1, 0.2, 0.3]) {
      const corners = laidOut(square(shift)).filter((bb) => bb.outline.length > 4);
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
      const bs = laidOut(block(pattern, { depth: 100, count, ...more }));
      expect(bs).toHaveLength(count);
      for (const bb of bs) expect(isRectangle(bb.outline)).toBe(true);
    }
    // 200 x 100, 7: 4 along the top, 3 along the bottom, 50 deep each, to the middle line.
    const bs = laidOut(block("perimeter", { depth: 100, count: 7 }));
    expect(round(bs[0].outline)).toEqual([[0, 0], [50, 0], [50, 50], [0, 50]]);
    expect(bs[4].outline[2][0] - bs[4].outline[0][0]).toBeCloseTo(200 / 3);
    expect(round(laidOut(block("perimeter", { depth: 100, count: 1 }))[0].outline))
      .toEqual([[0, 0], [200, 0], [200, 100], [0, 100]]);
    // Chamfered: the cuts clip the end buildings only.
    const chamfered = laidOut(block("perimeter", { depth: 100, count: 6, chamfered: true }));
    expect(chamfered.map((bb) => bb.outline.length)).toEqual([5, 4, 5, 5, 4, 5]);
  });

  it("perimeter: chamfered fills an octagon, its buildings bent round the cuts", () => {
    const b = block("perimeter", { count: 6, depth: 100, chamfered: true });
    const octagon = blockOutline(b);
    // Each cut takes an eighth of the smaller side at either end.
    expect(round(octagon.slice(0, 3))).toEqual([[12.5, 0], [187.5, 0], [200, 12.5]]);
    const total = laidOut(b).reduce((s, bb) => s + area(bb), 0);
    expect(total).toBeCloseTo(Math.abs(signedArea(octagon)));
    // So deep that the courtyard has no cut corners left: its outline does not cross itself.
    for (const depth of [30, 60, 80, 95]) {
      const bs = laidOut(block("perimeter", { count: 6, depth, chamfered: true }));
      expect(bs).toHaveLength(6);
      for (const bb of bs) expect(piecesArea(bb)).toBeCloseTo(area(bb));
    }
  });

  it("perimeter: randomness varies widths and depths, the buildings still not overlapping", () => {
    const b = block("perimeter", { count: 10, depth: 60, randomness: 100 });
    const bs = laidOut(b);
    const widths = bs.map((bb) => boundingBox(bb.outline)).map(([x1, , x2]) => x2 - x1);
    expect(new Set(widths.map((x) => Math.round(x))).size).toBeGreaterThan(2);
    // Their outer sides still make up the whole outline.
    for (const bb of bs) expect(piecesArea(bb)).toBeCloseTo(area(bb));
  });

  it("open: spaced out, with or without the corners", () => {
    const withCorners = laidOut(block("open", { count: 6, depth: 50, spacing: 100 }));
    // A 75 wide slot holds a building half as wide in its middle.
    expect(round(withCorners[0].outline)).toEqual([[81.25, 0], [118.75, 0], [118.75, 25], [81.25, 25]]);
    const without = laidOut(block("open", { count: 6, depth: 50, spacing: 50, cornerBuildings: false }));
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
        const bs = laidOut(block("open", {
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
        const bs = laidOut(b);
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
    const bs = laidOut(b);
    expect(round(bs[0].outline)).toEqual([[30, 0], [70, 0], [70, 25], [30, 25]]);
    expect(round(bs[1].outline)).toEqual([[80, 0], [120, 0], [120, 25], [80, 25]]);
    expect(round(bs[3].outline)).toEqual([[200, 30], [200, 70], [175, 70], [175, 30]]);
    // Turned by up to 5 either way, it moves; further, it may not.
    b.shift = [4 / 400, 0];
    expect(blockMoveAllowed(b, b)).toBe(true);
    expect(round(laidOut(b)[0].outline)[0]).toEqual([34, 0]);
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
    const unturned = laidOut(b);
    expect(unturned).toHaveLength(7);
    for (let step = 0; step < 100; step++) {
      b.shift = [step / 100, 0];
      expect(blockMoveAllowed(b, b)).toBe(false);
      expect(laidOut(b)).toEqual(unturned);
    }
  });

  it("open: with no space between its buildings, as perimeter, corners or not", () => {
    for (const more of [{}, { cornerBuildings: false }, { randomness: 70 }, { depth: 100, count: 7 },
      { chamfered: true, shift: [0.1, 0] as [number, number] }]) {
      const values = { count: 6, depth: 50, spacing: 0, seed: 1, ...more };
      expect(laidOut(block("open", values))).toEqual(laidOut(block("perimeter", values)));
    }
  });

  it("sparse: one at each node, shrunk by the spacing, shifted and turned, inside the block", () => {
    const b = block("sparse", { rows: 2, columns: 4, spacing: 50 });
    const bs = laidOut(b);
    expect(bs).toHaveLength(8);
    expect(round(bs[0].outline)).toEqual([[12.5, 12.5], [37.5, 12.5], [37.5, 37.5], [12.5, 37.5]]);
    expect(blockAnchor(b)).toEqual([25, 25]);
    // Shifted half a cell right: the last column goes out, partly.
    b.shift = [0.5, 0];
    expect(laidOut(b)).toHaveLength(6);
    expect(blockAnchor(b)).toEqual([50, 25]);
    // Turned by 45°: shrunk to fit its cell.
    Object.assign(b, { shift: [0, 0], angle: 45, spacing: 0 });
    const turned = laidOut(b);
    expect(turned).toHaveLength(8);
    const [x1, y1, x2, y2] = boundingBox(turned[0].outline);
    expect(x2 - x1).toBeCloseTo(50);
    expect(y2 - y1).toBeCloseTo(50);
  });

  it("sparse: with randomness, shifted, the same buildings move together, stopping at the edge", () => {
    const at = (sx: number) => block("sparse",
      { randomness: 100, seed: 5, rows: 2, columns: 4, spacing: 40, shift: [sx, 0] });
    const boxes = (b: Block) => laidOut(b).map((bb) => boundingBox(bb.outline));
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
    expect(laidOut(at(sx + 0.01)).length).toBeLessThan(8);
  });

  it("has its anchor across the middle of the top side, halfway through the depth", () => {
    expect(blockAnchor(block("perimeter", { depth: 50 }))).toEqual([100, 12.5]);
  });
});
