import { describe, expect, it, vi } from "vitest";
import { LABEL_PADDING, type Point } from "../src/geometry";
import {
  declutterLabels, estimatedLength, LABEL_CHAR_WIDTH, labelBox, labelLength, MIN_LABEL_SIZE, pathLabelBoxes,
} from "../src/labels";
import { CityMap } from "../src/model";
import { renderMap } from "../src/render";

const square = (x: number, y: number, size = 10): Point[] =>
  [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];

describe("label boxes", () => {
  it("estimates a text's length from its letters and letter spacing, with no canvas to measure it", () => {
    expect(labelLength("abcd", 10)).toBeCloseTo(4 * 10 * LABEL_CHAR_WIDTH);
    expect(labelLength("abcd", 10, 2)).toBeCloseTo(4 * (10 * LABEL_CHAR_WIDTH + 2));
    expect(estimatedLength("abcd", 10)).toBeCloseTo(4 * 10 * LABEL_CHAR_WIDTH);
  });

  it("measures a text's length on a canvas where there is one, in proportion to the font size", async () => {
    // A canvas whose letters are 0.3 of the font size wide, "W" 0.9.
    const context = {
      font: "",
      measureText(text: string) {
        const size = Number(/^(\d+)px/.exec(this.font)![1]);
        return { width: [...text].reduce((sum, c) => sum + (c === "W" ? 0.9 : 0.3) * size, 0) };
      },
    };
    vi.stubGlobal("OffscreenCanvas", class { getContext() { return context; } });
    vi.resetModules();
    try {
      const labels = await import("../src/labels");
      expect(labels.labelLength("abcd", 10)).toBeCloseTo(12);
      expect(labels.labelLength("WW", 20, 1)).toBeCloseTo(38);
      expect(labels.estimatedLength("WW", 20)).toBeCloseTo(2 * 20 * LABEL_CHAR_WIDTH); // not measured
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("turns a box around its centre", () => {
    const box = labelBox([50, 50], 40, 10, 90);
    const xs = box.map(([x]) => x);
    const ys = box.map(([, y]) => y);
    expect(Math.min(...xs)).toBeCloseTo(45);
    expect(Math.max(...xs)).toBeCloseTo(55);
    expect(Math.min(...ys)).toBeCloseTo(30);
    expect(Math.max(...ys)).toBeCloseTo(70);
  });

  it("covers the stretch of a line the text runs along, or nothing if the line is too short", () => {
    const lp = { path: [[0, 0], [100, 0], [100, 100]] as Point[], pos: 0.25, fontSize: 10 };
    // Centred at 50 along the path, 40 long: 30..70, all on the first segment.
    const boxes = pathLabelBoxes(lp, 40)!;
    expect(boxes).toHaveLength(1);
    const xs = boxes[0].map(([x]) => x);
    const ys = boxes[0].map(([, y]) => y);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([30, 70]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([-5, 5]);
    // Centred at 100 along it: across the bend, a box per segment.
    expect(pathLabelBoxes({ ...lp, pos: 0.5 }, 40)).toHaveLength(2);
    expect(pathLabelBoxes(lp, 250)).toBeNull();
  });
});

describe("declutterLabels", () => {
  it("shows labels that do not overlap", () => {
    expect(declutterLabels([
      { boxes: [square(0, 0)], rank: 0, weight: 0 },
      { boxes: [square(20, 0)], rank: 0, weight: 0 },
    ])).toEqual([true, true]);
  });

  it("of overlapping labels shows the higher rank, then the heavier, then the earlier", () => {
    expect(declutterLabels([
      { boxes: [square(0, 0)], rank: 0, weight: 9 },
      { boxes: [square(5, 5)], rank: 1, weight: 0 },
    ])).toEqual([false, true]);
    expect(declutterLabels([
      { boxes: [square(0, 0)], rank: 1, weight: 1 },
      { boxes: [square(5, 5)], rank: 1, weight: 2 },
    ])).toEqual([false, true]);
    expect(declutterLabels([
      { boxes: [square(0, 0)], rank: 1, weight: 1 },
      { boxes: [square(5, 5)], rank: 1, weight: 1 },
    ])).toEqual([true, false]);
  });

  it("tests turned boxes by their shapes, not their bounding boxes", () => {
    // Two thin diagonal strips whose bounding boxes overlap but which do not.
    const a: Point[] = [[0, 10], [10, 0], [12, 2], [2, 12]];
    const b: Point[] = [[10, 20], [20, 10], [22, 12], [12, 22]];
    expect(declutterLabels([
      { boxes: [a], rank: 0, weight: 0 }, { boxes: [b], rank: 0, weight: 0 },
    ])).toEqual([true, true]);
  });

  it("hides a label with no boxes and lets a hidden one hide nothing", () => {
    expect(declutterLabels([
      { boxes: [], rank: 5, weight: 0 },
      { boxes: [square(0, 0)], rank: 2, weight: 0 },
      { boxes: [square(5, 5)], rank: 1, weight: 0 },
      { boxes: [square(12, 12)], rank: 0, weight: 0 },
    ])).toEqual([false, true, false, true]);
  });
});

describe("decluttered rendering", () => {
  const labelTexts = (svg: SVGSVGElement) =>
    Array.from(svg.querySelectorAll("text.label"), (t) => t.textContent);

  it("leaves out overlapping labels and street labels longer than their streets, in the view only", () => {
    const m = new CityMap(900, 600);
    m.addStreet([[0, 100], [400, 100]], [], 20).name = "Long Avenue";
    m.addStreet([[200, 40], [200, 160]], [], 20).name = "Cross Lane"; // crosses the avenue's label
    m.addStreet([[500, 500], [520, 500]], [], 20).name = "Too short for its name";
    m.addPark([[600, 0], [800, 0], [800, 200], [600, 200]]).name = "Park";

    expect(labelTexts(renderMap(document, m))).toHaveLength(4);
    expect(labelTexts(renderMap(document, m, 1))).toEqual(["Park", "Long Avenue"]);
  });

  it("fits a street's label into it, left out if too small to read on screen", () => {
    const m = new CityMap(900, 600);
    m.addStreet([[0, 100], [400, 100]], [], 9).name = "Lane";
    const fontSize = (svg: SVGSVGElement) =>
      Number(svg.querySelector("text.label")?.getAttribute("font-size"));

    expect(fontSize(renderMap(document, m))).toBeCloseTo(9 / (1 + 2 * LABEL_PADDING), 2);
    expect(MIN_LABEL_SIZE).toBeGreaterThan(9 / (1 + 2 * LABEL_PADDING));
    expect(labelTexts(renderMap(document, m, 1))).toEqual([]);
    expect(labelTexts(renderMap(document, m, 2))).toEqual(["Lane"]);
  });
});
