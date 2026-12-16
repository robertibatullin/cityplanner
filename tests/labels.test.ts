import { describe, expect, it, vi } from "vitest";
import { type Box, LABEL_PADDING, type Point, projectOnStreet } from "../src/geometry";
import {
  declutterLabels, estimatedLength, fittedFontSize, LABEL_CHAR_WIDTH, labelAngle, labelBox, labelLength, labelPlacement,
  MIN_LABEL_SIZE, pathLabelBoxes,
} from "../src/labels";
import { CityMap } from "../src/model";
import { renderMap } from "../src/render";
import { serializeMap } from "../src/svgio";
import { FONT, street } from "./helpers";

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
    // Centred 20 along it, 60 long: it would run past the line's start, its first letters not drawn.
    expect(pathLabelBoxes({ ...lp, pos: 0.1 }, 60)).toBeNull();
  });

  it("sizes a label down to fit its room on the line and in the box, if too long by at most 2 letters", () => {
    // 10 letters at font size 10: 55 long, 5.5 a letter.
    const name = "abcdefghij";
    const big: Box = [-1000, -1000, 1000, 1000];
    expect(fittedFontSize([[0, 0], [100, 0]], 0.5, name, 10, big)).toBe(10);
    expect(fittedFontSize([[0, 0], [50, 0]], 0.5, name, 10, big)).toBeCloseTo((10 * 50) / 55);
    expect(fittedFontSize([[0, 0], [40, 0]], 0.5, name, 10, big)).toBe(10); // 15 too long: left as it is
    // Its room is twice the nearer end's distance from its centre: 25 ahead, 95 back.
    const line: Point[] = [[0, 50], [200, 50]];
    expect(fittedFontSize(line, 0.5, name, 10, [0, 0, 150, 100])).toBe(10);
    expect(fittedFontSize(line, 0.5, name, 10, [0, 0, 130, 100])).toBeCloseTo((10 * 50) / 55);
    expect(fittedFontSize(line, 0.5, name, 10, [0, 0, 125, 100])).toBe(10);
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

  it("leaves out overlapping labels and street labels longer than their streets, in the file as at 100 %", () => {
    const m = new CityMap(900, 600);
    m.addStreet([[0, 100], [400, 100]], [], 20).name = "Long Avenue";
    m.addStreet([[200, 40], [200, 160]], [], 20).name = "Cross Lane"; // crosses the avenue's label
    m.addStreet([[500, 500], [520, 500]], [], 20).name = "Too short for its name";
    m.addPark([[600, 0], [800, 0], [800, 200], [600, 200]]).name = "Park";

    expect(labelTexts(renderMap(document, m, 1))).toEqual(["Park", "Long Avenue"]);
    expect(labelTexts(renderMap(document, m))).toEqual(labelTexts(renderMap(document, m, 1)));
    expect(new DOMParser().parseFromString(serializeMap(m), "image/svg+xml")
      .querySelectorAll("text.label")).toHaveLength(2);
  });

  it("fits a street's label into it, left out if too small to read on screen", () => {
    const m = new CityMap(900, 600);
    m.addStreet([[0, 100], [400, 100]], [], 9).name = "Lane";
    const fontSize = (svg: SVGSVGElement) =>
      Number(svg.querySelector("text.label")?.getAttribute("font-size"));

    expect(fontSize(renderMap(document, m, 2))).toBeCloseTo(9 / (1 + 2 * LABEL_PADDING), 2);
    expect(MIN_LABEL_SIZE).toBeGreaterThan(9 / (1 + 2 * LABEL_PADDING));
    expect(labelTexts(renderMap(document, m))).toEqual([]); // the file, at 100 %
    expect(labelTexts(renderMap(document, m, 1))).toEqual([]);
    expect(labelTexts(renderMap(document, m, 2))).toEqual(["Lane"]);
  });

  it("sizes down a street's label a letter too long for it, and leaves out one under the border", () => {
    const m = new CityMap(900, 600);
    const s = m.addStreet([[100, 300], [200, 300]], [], 20);
    const fontSize = labelPlacement(s, m.style.fontSize, 0.5).fontSize;
    const letter = labelLength("x", fontSize);
    // A name a letter longer than the street.
    s.name = "x".repeat(Math.floor(100 / letter) + 1);
    const label = () => renderMap(document, m, 1).querySelector("text.label");
    expect(Number(label()!.getAttribute("font-size"))).toBeLessThan(fontSize);
    // (the font size as written, rounded)
    expect(labelLength(s.name, Number(label()!.getAttribute("font-size")))).toBeLessThanOrEqual(100.01);
    // Under the border, drawn over labels, it is left out.
    s.name = "Lane";
    expect(label()).not.toBeNull();
    s.points = [[100, 12], [200, 12]]; // its text at most 12 high: inside the canvas, partly in a 10 wide border
    expect(label()).not.toBeNull();
    m.border = { width: 10 };
    expect(label()).toBeNull();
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
