import { describe, expect, it } from "vitest";
import { curvedControls, enclosingLoop, enclosureAt } from "../src/enclosure";
import { boundingBox, closedCurvePoints, type Point } from "../src/geometry";
import { CityMap } from "../src/model";
import { mapLayout } from "../src/render";

/** The loop's points, rounded and sorted: loops compared whatever point they start at. */
function corners(loop: Point[] | null): Point[] | null {
  return loop && loop.map(([x, y]): Point => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

describe("enclosingLoop", () => {
  const square = (a: number, b: number): Point[] => [[a, a], [b, a], [b, b], [a, b], [a, a]];

  it("finds the loop of crossing lines round the point, at their crossings only", () => {
    const lines: Point[][] = [
      [[0, 100], [50, 100], [400, 100]], [[0, 300], [400, 300]],
      [[100, 0], [100, 400]], [[300, 0], [300, 400]],
    ];
    expect(corners(enclosingLoop(lines, [200, 200]))).toEqual([[100, 100], [100, 300], [300, 100], [300, 300]]);
    // Outside the middle: not closed.
    expect(enclosingLoop(lines, [50, 200])).toBeNull();
    expect(enclosingLoop(lines.slice(1), [200, 200])).toBeNull();
  });

  it("leaves holes out, and joins ends lying close", () => {
    const holed = [square(0, 400), square(100, 300)];
    expect(corners(enclosingLoop(holed, [50, 200]))).toEqual(corners(square(0, 400).slice(1)));
    // Two open lines meeting, almost, at both ends.
    const halves: Point[][] = [[[0, 0], [400, 0], [400, 400]], [[400.001, 400], [0, 400], [0, 0.002]]];
    expect(corners(enclosingLoop(halves, [200, 200]))).toEqual(corners(square(0, 400).slice(1)));
  });
});

describe("curvedControls", () => {
  it("puts corners twice, keeping them sharp, and a curve's fine points once", () => {
    const square: Point[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    expect(curvedControls(square)).toEqual(square.flatMap((p) => [p, p]));
    // Its outline runs along the square's sides, through its corners.
    const outline = closedCurvePoints(curvedControls(square));
    expect(outline.every(([x, y]) => [x, y].some((v) => Math.abs(v) < 1e-9 || Math.abs(v - 100) < 1e-9)))
      .toBe(true);
    for (const p of square) expect(outline).toContainEqual(p);
    const circle = Array.from({ length: 64 }, (_, k): Point =>
      [100 * Math.cos((2 * Math.PI * k) / 64), 100 * Math.sin((2 * Math.PI * k) / 64)]);
    expect(curvedControls(circle)).toEqual(circle);
  });
});

describe("enclosureAt", () => {
  /** Streets 20 px wide in a # (at y 100 and 300, x 100 and 500), the middle a block. */
  function grid(): CityMap {
    const map = new CityMap();
    map.addStreet([[0, 100], [1200, 100]]);
    map.addStreet([[0, 300], [1200, 300]]);
    map.addStreet([[100, 0], [100, 800]]);
    map.addStreet([[500, 0], [500, 800]]);
    return map;
  }

  it("is closed in by the streets' edges, not their middle lines", () => {
    const map = grid();
    expect(corners(enclosureAt(map, [300, 200]))).toEqual([[110, 110], [110, 290], [490, 110], [490, 290]]);
    expect(enclosureAt(map, [300, 100])).toBeNull(); // on a street
    // Reaching the canvas edge only: not closed.
    expect(enclosureAt(map, [300, 600])).toBeNull();
    map.streets.splice(2, 1);
    expect(enclosureAt(map, [300, 200])).toBeNull();
  });

  it("is closed by a railway's tunnel sides, a waterway's shore and a park's border", () => {
    const map = grid();
    map.streets.splice(1, 1);
    map.addRailway([[0, 300], [1200, 300]]); // 10 px wide
    map.streets.splice(0, 1);
    map.asWaterway(map.addStreet([[0, 100], [1200, 100]]));
    expect(corners(enclosureAt(map, [300, 200]))).toEqual([[110, 110], [110, 295], [490, 110], [490, 295]]);
    map.addPark([[300, 0], [700, 0], [700, 800], [300, 800]]);
    expect(corners(enclosureAt(map, [200, 200]))).toEqual([[110, 110], [110, 295], [300, 110], [300, 295]]);
    // In the park: closed by its border too.
    expect(corners(enclosureAt(map, [400, 200]))).toEqual([[300, 110], [300, 295], [490, 110], [490, 295]]);
  });

  it("is never water, and leaves out a lake inside it", () => {
    const map = grid();
    map.addBasin("polygon", [[200, 150], [400, 150], [400, 250], [200, 250]]);
    expect(enclosureAt(map, [300, 200])).toBeNull();
    expect(corners(enclosureAt(map, [150, 200]))).toEqual([[110, 110], [110, 290], [490, 110], [490, 290]]);
  });

  it("is closed by a cloverleaf's ramps", () => {
    const map = new CityMap();
    const a = map.addStreet([[0, 500], [1000, 500]]);
    const b = map.addStreet([[500, 0], [500, 1000]]);
    a.meetings = [{ with: b.id, at: 0, upper: b.id, interchange: "cloverleaf" }];
    const { ramps } = mapLayout(map).interchanges[0].cloverleaf!;
    // The first loop, in the quarter right of b and below a: its inside, between it and both streets' sides.
    const [x1, y1, x2, y2] = boundingBox(ramps[0]);
    const inside: Point = [(x1 + x2) / 2, (y1 + y2) / 2];
    const block = enclosureAt(map, inside)!;
    expect(block).not.toBeNull();
    expect(block.every(([x, y]) => x >= 510 - 1e-6 && y >= 510 - 1e-6 && x < x2 && y < y2)).toBe(true);
    expect(block.some(([x]) => Math.abs(x - 510) < 1e-6)).toBe(true); // along b's side
    expect(enclosureAt(map, ramps[0][Math.floor(ramps[0].length / 2)])).toBeNull(); // on a ramp
    a.meetings = [];
    expect(enclosureAt(map, inside)).toBeNull(); // with none, reaching the canvas edge
  });
});
