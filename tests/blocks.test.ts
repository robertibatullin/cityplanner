import { describe, expect, it } from "vitest";
import { convexIntersection, dist, type Point, pointInPolygon, polygonCenter, signedArea } from "../src/geometry";
import {
  blockAnchor, blockAnglesFit, type BlockBuilding, blockBuildings, blockFrame, blockMoveAllowed, blockOutline,
  blockShortfall, suburbanPlots,
} from "../src/blocks";
import { type Block, type BlockPattern, CityMap } from "../src/model";
import { DEFAULT_STYLE, type MapStyle } from "../src/style";

const st: MapStyle = { ...DEFAULT_STYLE, metersPerPixel: 1 };
const SQUARE: Point[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
const RECT: Point[] = [[0, 0], [200, 0], [200, 100], [0, 100]];
/** A block with a concave corner of 224° inside at the bottom. */
const NOTCHED: Point[] = [[0, 0], [200, 0], [200, 160], [100, 120], [0, 160]];

function block(pattern: BlockPattern, points: Point[], more: Partial<Block> = {}): Block {
  return Object.assign(new CityMap().addBlock(pattern, points, 14), { randomness: 0, ...more });
}
const area = (p: Point[]) => Math.abs(signedArea(p));
const areaOf = (bb: BlockBuilding) => area(bb.outline) - (bb.hole ? area(bb.hole) : 0);
const piecesArea = (bb: BlockBuilding) => bb.pieces.reduce((s, p) => s + area(p), 0);
/** No two buildings overlap: their convex pieces meet at their edges only. */
function apart(bs: BlockBuilding[]): boolean {
  return bs.every((a, i) => bs.slice(i + 1).every((b) =>
    a.pieces.every((p) => b.pieces.every((q) => area(convexIntersection(p, q)) < 1e-6))));
}
/** Distance from the point to the polygon's outline. */
function depthIn(p: Point, poly: Point[]): number {
  return Math.min(...poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }));
}

describe("city block outline", () => {
  it("fits with no corner sharper than 45° and no concave one wider than 225°", () => {
    expect(blockAnglesFit(RECT, st)).toBe(true);
    expect(blockAnglesFit(NOTCHED, st)).toBe(true);
    // 45° allowed, 30° not.
    expect(blockAnglesFit([[0, 100], [100, 0], [200, 0], [200, 100]], st)).toBe(true);
    expect(blockAnglesFit([[0, 100], [200, 0], [200, 100]], st)).toBe(false);
    // An L (270° inside its inner corner), a notch of 315°: not.
    expect(blockAnglesFit([[0, 0], [200, 0], [200, 200], [100, 200], [100, 100], [0, 100]], st)).toBe(false);
    expect(blockAnglesFit([[0, 0], [200, 0], [200, 200], [100, 100], [60, 200], [0, 200]], st)).toBe(false);
    // Either direction; a jag shorter than a building may be wide is merged first.
    expect(blockAnglesFit(NOTCHED.slice().reverse(), st)).toBe(true);
    expect(blockAnglesFit([[0, 0], [100, 0], [101, 2], [102, 0], [200, 0], [200, 100], [0, 100]], st)).toBe(true);
  });

  it("chamfered: its convex corners cut off by an eighth of the shorter side there", () => {
    expect(blockOutline({ points: RECT, chamfered: false, pattern: "perimeter" })).toEqual(RECT);
    const cut = blockOutline({ points: RECT, chamfered: true, pattern: "perimeter" });
    expect(cut).toEqual([[0, 12.5], [12.5, 0], [187.5, 0], [200, 12.5], [200, 87.5], [187.5, 100], [12.5, 100],
      [0, 87.5]]);
    // A concave corner is not cut; drawn anticlockwise, it runs clockwise.
    const notched = blockOutline({ points: NOTCHED.slice().reverse(), chamfered: true, pattern: "perimeter" });
    expect(notched).toHaveLength(9);
    expect(notched).toContainEqual([100, 120]);
    expect(signedArea(notched)).toBeGreaterThan(0);
  });
});

describe("perimeter block", () => {
  it("packs buildings of one area round the courtyard, corner ones bent round the corners", () => {
    const bs = blockBuildings(block("perimeter", SQUARE), st);
    expect(bs).toHaveLength(8);
    // The band 14 deep round a courtyard 72 square, in 8 equal shares.
    for (const bb of bs) expect(areaOf(bb)).toBeCloseTo((100 * 100 - 72 * 72) / 8, 6);
    expect(bs.map((bb) => bb.outline.length).sort()).toEqual([4, 4, 4, 4, 6, 6, 6, 6]);
    for (const bb of bs) expect(piecesArea(bb)).toBeCloseTo(areaOf(bb), 6);
    expect(apart(bs)).toBe(true);
    // A corner building reaches along the courtyard on both its arms.
    const corner = bs.find((bb) => bb.outline.length === 6)!;
    const inner = corner.outline.filter((p) => Math.abs(depthIn(p, SQUARE) - 14) < 1e-6);
    expect(inner.length).toBeGreaterThanOrEqual(3);
  });

  it("is no deeper than 14 m; one building is a ring round the courtyard", () => {
    const deep = blockBuildings(block("perimeter", SQUARE, { depth: 30 }), st);
    expect(deep).toEqual(blockBuildings(block("perimeter", SQUARE), st));
    const [ring] = blockBuildings(block("perimeter", SQUARE, { count: 1 }), st);
    expect(ring.outline).toEqual(SQUARE);
    expect(area(ring.hole!)).toBeCloseTo(72 * 72, 6);
    // On a scale where 14 m is 140 px, 60 px deep leaves no courtyard: the whole block.
    const fine = { ...st, metersPerPixel: 0.1 };
    const [whole] = blockBuildings(block("perimeter", SQUARE, { count: 1, depth: 60 }), fine);
    expect(whole.hole).toBeUndefined();
    expect(piecesArea(whole)).toBeCloseTo(100 * 100, 6);
  });

  it("with no courtyard, buildings from either side meet back to back", () => {
    const narrow: Point[] = [[0, 0], [200, 0], [200, 20], [0, 20]];
    const b = block("perimeter", narrow);
    const bs = blockBuildings(b, st);
    expect(bs.length).toBeGreaterThan(4);
    expect(bs.reduce((s, bb) => s + piecesArea(bb), 0)).toBeCloseTo(200 * 20, 6);
    expect(apart(bs)).toBe(true);
    expect(blockShortfall(b, st)).toBe(8 - bs.length);
  });

  it("chamfered, concave or random, its buildings fill the band inside the block, never overlapping", () => {
    for (const b of [block("perimeter", RECT, { chamfered: true }), block("perimeter", NOTCHED),
      block("perimeter", NOTCHED, { randomness: 100, count: 10 })]) {
      const outline = blockOutline(b);
      const bs = blockBuildings(b, st);
      expect(bs.length).toBe(b.count);
      expect(apart(bs)).toBe(true);
      for (const bb of bs) {
        expect(piecesArea(bb)).toBeCloseTo(areaOf(bb), 6);
        for (const p of bb.pieces) expect(pointInPolygon(polygonCenter(p), outline)).toBe(true);
        // 14 in from the sides: in from a concave corner of 224°, 14 / sin(112°).
        for (const p of bb.outline) expect(depthIn(p, outline)).toBeLessThan(14 / Math.sin((112 * Math.PI) / 180) + 1e-6);
      }
    }
  });

  it("randomness varies the buildings' widths and depths, the largest up to twice the smallest", () => {
    const bs = blockBuildings(block("perimeter", RECT, { randomness: 100, count: 10 }), st);
    expect(bs).toHaveLength(10);
    const areas = bs.map(areaOf);
    expect(Math.max(...areas) / Math.min(...areas)).toBeGreaterThan(1.1);
    expect(Math.max(...areas) / Math.min(...areas)).toBeLessThan(4.5);
    const deepest = bs.map((bb) => Math.max(...bb.outline.map((p) => depthIn(p, RECT))));
    expect(Math.min(...deepest)).toBeLessThan(13);
    expect(Math.min(...deepest)).toBeGreaterThanOrEqual(7 - 1e-6);
    expect(Math.max(...deepest)).toBeLessThanOrEqual(14 + 1e-6);
  });

  it("has fewer buildings if they would be narrower along the courtyard than a building may be", () => {
    // The courtyard 288 round: 20 buildings fit 5 px wide, fewer 20 px wide (5 m at 0.25 m per px).
    const b = block("perimeter", SQUARE, { count: 20 });
    expect(blockBuildings(b, st)).toHaveLength(20);
    expect(blockShortfall(b, st)).toBe(0);
    const fine = { ...st, metersPerPixel: 0.25 };
    const fitted = blockBuildings(b, fine);
    expect(fitted.length).toBeLessThan(15);
    expect(fitted.length).toBeGreaterThan(4);
    expect(blockShortfall(b, fine)).toBe(20 - fitted.length);
  });
});

describe("open block", () => {
  it("gives up its spacing to lanes between the buildings, their ends cut straight across", () => {
    const packed = blockBuildings(block("open", RECT, { spacing: 0 }), st);
    expect(packed).toEqual(blockBuildings(block("perimeter", RECT), st));
    const bs = blockBuildings(block("open", RECT, { spacing: 50 }), st);
    expect(bs).toHaveLength(8);
    expect(apart(bs)).toBe(true);
    const total = (list: BlockBuilding[]) => list.reduce((s, bb) => s + areaOf(bb), 0);
    expect(total(bs) / total(packed)).toBeGreaterThan(0.4);
    expect(total(bs) / total(packed)).toBeLessThan(0.75);
  });

  it("may be deeper than 14 m if all lanes are at least 3 m wide", () => {
    const big: Point[] = [[0, 0], [300, 0], [300, 300], [0, 300]];
    const deepest = (bs: BlockBuilding[]) => Math.max(...bs.flatMap((bb) => bb.outline.map((p) => depthIn(p, big))));
    expect(deepest(blockBuildings(block("open", big, { spacing: 50, depth: 30 }), st))).toBeCloseTo(30, 6);
    // Lanes of a few px... a 1 % spacing leaves lanes narrower than 3 m: capped.
    expect(deepest(blockBuildings(block("open", big, { spacing: 1, depth: 30 }), st))).toBeCloseTo(14, 6);
  });

  it("puts its lanes at the corners first, so that the buildings are rectangles", () => {
    const hexagon: Point[] = [[60, 22], [250, 28], [385, 107], [427, 302], [150, 323], [26, 197]];
    const rectangle = (bb: BlockBuilding) => bb.outline.length === 4 &&
      bb.outline.every((p, i) => {
        const [a, c] = [bb.outline[(i + 3) % 4], bb.outline[(i + 1) % 4]];
        return Math.abs((a[0] - p[0]) * (c[0] - p[0]) + (a[1] - p[1]) * (c[1] - p[1])) < 1e-6 * dist(a, p) * dist(c, p);
      });
    for (const count of [6, 9]) {
      const bs = blockBuildings(block("open", hexagon, { count, spacing: 30, depth: 30 }), st);
      expect(bs).toHaveLength(count);
      expect(apart(bs)).toBe(true);
      expect(bs.every(rectangle)).toBe(true);
    }
    // Fewer buildings than corners: the corners left over are bent round.
    const few = blockBuildings(block("open", hexagon, { count: 4, spacing: 30, depth: 30 }), st);
    expect(few).toHaveLength(4);
    expect(few.filter(rectangle)).toHaveLength(2);
  });
});

describe("suburban block", () => {
  it("is split into plots along its central line, each with a house inside it", () => {
    const b = block("suburban", RECT);
    const plots = suburbanPlots(b, st);
    expect(plots).toHaveLength(8);
    expect(plots.reduce((s, p) => s + area(p), 0)).toBeCloseTo(200 * 100, 6);
    const houses = blockBuildings(b, st);
    expect(houses.length).toBeGreaterThan(4);
    for (const h of houses) {
      expect(plots.some((p) => h.outline.every((q) => pointInPolygon(q, p) || depthIn(q, p) < 1e-6))).toBe(true);
    }
    // One plot is the whole block.
    expect(suburbanPlots(block("suburban", RECT, { count: 1 }), st)).toEqual([RECT]);
    // Spacing 100: no houses.
    expect(blockBuildings(block("suburban", RECT, { spacing: 100 }), st)).toEqual([]);
  });

  it("splits a concave block, and keeps random houses within their plots", () => {
    const b = block("suburban", NOTCHED, { randomness: 100, spacing: 20, offset: 50 });
    const plots = suburbanPlots(b, st);
    expect(plots.length).toBeGreaterThan(4);
    expect(plots.reduce((s, p) => s + area(p), 0)).toBeCloseTo(area(NOTCHED), 6);
    for (const h of blockBuildings(b, st)) {
      expect(plots.some((p) => h.outline.every((q) => pointInPolygon(q, p) || depthIn(q, p) < 1e-6))).toBe(true);
    }
  });

  it("takes a side of many vertices nearly in line as one: even plots, a house of one size on each", () => {
    // A block selected along a gently curving street: its long side dozens of vertices, a little jagged.
    const curved: Point[] = Array.from({ length: 46 }, (_, i): Point => {
      const t = i / 45;
      return [480 - 470 * t, 140 - 30 * t + 4 * Math.sin(Math.PI * t) + (i % 2) * 0.3];
    });
    const b = block("suburban", [[30, 10], [500, 40], ...curved], { count: 8 });
    const half: MapStyle = { ...st, metersPerPixel: 0.5 };
    const plots = suburbanPlots(b, half);
    expect(plots).toHaveLength(8);
    const plotAreas = plots.map(area);
    expect(Math.max(...plotAreas) / Math.min(...plotAreas)).toBeLessThan(1.1);
    const houses = blockBuildings(b, half);
    expect(houses).toHaveLength(8);
    const houseAreas = houses.map(areaOf);
    expect(Math.max(...houseAreas) / Math.min(...houseAreas)).toBeLessThan(1.25);
  });

  it("keeps its central line straight past a short side at a corner: even plots, a house on each", () => {
    // A long side turning steeper for its last stretch: its skeleton's path ends with a short turn into that corner.
    const points: Point[] = [[303.3, 553.5], [278.6, 545.6], [17.3, 491.4], [33.6, 426.2], [315.5, 492.3]];
    const b = block("suburban", points, { count: 16, spacing: 50, offset: 20 });
    const double: MapStyle = { ...st, metersPerPixel: 2 };
    const plots = suburbanPlots(b, double);
    expect(plots).toHaveLength(16);
    const plotAreas = plots.map(area);
    expect(Math.max(...plotAreas) / Math.min(...plotAreas)).toBeLessThan(1.05);
    expect(blockBuildings(b, double)).toHaveLength(16);
  });

  it("has a house on every plot of an irregular block, wide spacing and randomness notwithstanding", () => {
    const half: MapStyle = { ...st, metersPerPixel: 0.5 };
    const hexagon: Point[] = [[60, 22], [250, 28], [385, 107], [427, 302], [150, 323], [26, 197]];
    const quad: Point[] = [[20, 40], [400, 10], [430, 300], [60, 250]];
    for (const [points, count, randomness] of [[hexagon, 10, 60], [quad, 12, 60], [hexagon, 14, 100]] as const) {
      const b = block("suburban", points as Point[], { count, randomness, spacing: 50, seed: 7 });
      expect(blockBuildings(b, half)).toHaveLength(suburbanPlots(b, half).length);
    }
  });
});

describe("sparse block", () => {
  it("has one building at each node of its grid over its frame, shrunk by the spacing, inside the block", () => {
    const bs = blockBuildings(block("sparse", RECT, { rows: 2, columns: 4, spacing: 40 }), st);
    expect(bs).toHaveLength(8);
    // Cells 50 by 50, buildings 30 by 30, in the middle of each.
    expect(bs[0].outline).toEqual([[10, 10], [40, 10], [40, 40], [10, 40]]);
    // In a concave block, only those wholly inside it.
    const notched = blockBuildings(block("sparse", NOTCHED, { rows: 4, columns: 4, spacing: 20 }), st);
    expect(notched.length).toBeLessThan(16);
    for (const bb of notched) for (const p of bb.outline) expect(pointInPolygon(p, NOTCHED)).toBe(true);
  });

  it("lays its grid in the smallest rectangle round it, along its first side when as small", () => {
    expect(blockFrame({ points: RECT })).toEqual({ origin: [0, 0], u: [1, 0], v: [0, 1], w: 200, h: 100 });
    const a = Math.PI / 6;
    const turned = RECT.map(([x, y]): Point => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
    const frame = blockFrame({ points: turned });
    expect(frame.u[0]).toBeCloseTo(Math.cos(a));
    expect(frame.w).toBeCloseTo(200);
    expect(frame.h).toBeCloseTo(100);
  });

  it("has an anchor at its first node, moving all buildings together, stopping at the edge", () => {
    const b = block("sparse", RECT, { rows: 2, columns: 4, spacing: 40 });
    expect(blockAnchor(b)).toEqual([25, 25]);
    expect(blockAnchor({ ...b, shift: [0.1, 0] })).toEqual([30, 25]);
    // 10 px of room each way: a fifth of a cell is the most.
    expect(blockMoveAllowed(b, { ...b, shift: [0.2, 0] })).toBe(true);
    expect(blockMoveAllowed(b, { ...b, shift: [0.25, 0] })).toBe(false);
    // Others have no anchor.
    expect(blockMoveAllowed(block("perimeter", RECT), block("perimeter", RECT))).toBe(false);
  });
});
