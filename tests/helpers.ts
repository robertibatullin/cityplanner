/** Helpers shared by the tests: streets of given shapes, and point comparison. */

import { expect } from "vitest";
import { boxFromDiagonal, type Point } from "../src/geometry";
import { innerIndexes, type Street } from "../src/model";

/** A label font size, px. */
export const FONT = 12;

export function street(x1: number, y1: number, x2: number, y2: number, width = 20, id = 1): Street {
  return {
    id, name: "S", type: "auto", points: [[x1, y1], [x2, y2]], controls: [], ring: false, width,
    labels: [0.5], over: [],
  };
}

/** A ring in the box (x1, y1)-(x2, y2). */
export function ring(x1: number, y1: number, x2: number, y2: number, width = 10): Street {
  return {
    ...street(0, 0, 1, 0, width), points: boxFromDiagonal([x1, y1], [x2, y2]), ring: true,
  };
}

/** A curved street through the points, all inner ones curve controls. */
export function curve(points: Point[], width = 20, id = 1): Street {
  return { ...street(0, 0, 1, 0, width, id), points, controls: innerIndexes(points) };
}

export function expectPoints(actual: Point[], expected: Point[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach(([x, y], i) => {
    expect(x).toBeCloseTo(expected[i][0]);
    expect(y).toBeCloseTo(expected[i][1]);
  });
}
