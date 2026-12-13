import { describe, expect, it } from "vitest";
import { type Band, fringeBand, fringeBands, fringeCourse, fringeShores, shoreRuns } from "../src/shores";
import { CityMap, type Fringe, isWater, type ShoreEnd } from "../src/model";
import { expectPoints } from "./helpers";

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
