/**
 * Label visibility in the editor: zoomed out, labels keep their size on
 * screen while the map shrinks, so they would pile up. Each label is given
 * the boxes its text covers and a priority; the more important are shown
 * first, and a label that would overlap one shown already is left out, as is
 * one longer than its street, or fitted into a street too narrow to read it
 * (MIN_LABEL_SIZE); a label shown from its object's menu always shows.
 * Only the view is decluttered, never the file.
 * No DOM; texts are measured on a canvas where the browser has one.
 */

import {
  type Box, boundingBox, boxesOverlap, convexIntersection, type CurvedLabelPlacement, pathLength,
  type Point, rotatePoint, subPath,
} from "./geometry";
import { FONT_FAMILY } from "./style";

/**
 * Smallest font size (screen px) a label fitted into a street, waterway or
 * fringe is shown in; a narrower one's label is left out.
 */
export const MIN_LABEL_SIZE = 8;

/** Average width of a letter of the label font, relative to the font size. */
export const LABEL_CHAR_WIDTH = 0.55;

/**
 * About how long the text is: each letter LABEL_CHAR_WIDTH of the font size,
 * plus the letter spacing. The same on every machine: what boxes kept in the
 * file are sized by (the title's frame, the scale bar's box).
 */
export function estimatedLength(name: string, fontSize: number, letterSpacing = 0): number {
  return name.length * (fontSize * LABEL_CHAR_WIDTH + letterSpacing);
}

/** Font size texts are measured in (see labelLength): their widths scale with it. */
const MEASURE_SIZE = 100;

/** Widths of texts measured at MEASURE_SIZE, by text. */
const measured = new Map<string, number>();

/** The browser's text measurer, in the label font at MEASURE_SIZE; null where there is none (tests). */
let measurer: OffscreenCanvasRenderingContext2D | null | undefined;

function measureText(text: string): number | null {
  if (measurer === undefined) {
    measurer = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
    if (measurer) measurer.font = `${MEASURE_SIZE}px ${FONT_FAMILY}`;
  }
  if (!measurer) return null;
  let width = measured.get(text);
  if (width === undefined) {
    width = measurer.measureText(text).width;
    measured.set(text, width);
  }
  return width;
}

/**
 * How long the text is in the label font, plus the letter spacing: measured
 * where the browser can, otherwise estimated (see estimatedLength).
 */
export function labelLength(name: string, fontSize: number, letterSpacing = 0): number {
  const width = measureText(name);
  return width === null ? estimatedLength(name, fontSize, letterSpacing)
    : (width * fontSize) / MEASURE_SIZE + name.length * letterSpacing;
}

/** The box a line of text of the length covers, centred at the point and turned by the angle (degrees). */
export function labelBox(center: Point, length: number, fontSize: number, angle = 0): Point[] {
  const [cx, cy] = center;
  const [w, h] = [length / 2, fontSize / 2];
  const corners: Point[] = [[cx - w, cy - h], [cx + w, cy - h], [cx + w, cy + h], [cx - w, cy + h]];
  return corners.map((p) => rotatePoint(p, center, (angle * Math.PI) / 180));
}

/**
 * The boxes a text of the length bent along a line covers, one per segment of
 * the stretch it runs along; null if the line is shorter than the text.
 */
export function pathLabelBoxes(lp: CurvedLabelPlacement, length: number): Point[][] | null {
  const total = pathLength(lp.path);
  if (total === 0 || length > total) return null;
  const half = length / 2 / total;
  const stretch = subPath(lp.path, Math.max(0, lp.pos - half), Math.min(1, lp.pos + half));
  const h = lp.fontSize / 2;
  const boxes: Point[][] = [];
  stretch.forEach((q, i) => {
    if (i === 0) return;
    const p = stretch[i - 1];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d === 0) return;
    const [nx, ny] = [(-(q[1] - p[1]) / d) * h, ((q[0] - p[0]) / d) * h];
    boxes.push([[p[0] + nx, p[1] + ny], [q[0] + nx, q[1] + ny], [q[0] - nx, q[1] - ny],
      [p[0] - nx, p[1] - ny]]);
  });
  return boxes;
}

/**
 * A label as decluttering sees it: the convex boxes its text covers (none: it
 * does not fit), how much it matters: by rank, then by weight; and whether it
 * is forced: shown from its object's menu (see model.LabelMode).
 */
export interface LabelArea {
  boxes: Point[][];
  rank: number;
  weight: number;
  forced?: boolean;
}

/**
 * Which labels to show so that none overlaps another: forced ones first, all
 * shown; then the more important first, each shown unless it overlaps one
 * shown already; of equal ones, the earlier. A label with no boxes is not
 * shown, unless forced.
 */
export function declutterLabels(labels: LabelArea[]): boolean[] {
  const order = labels.map((_, i) => i)
    .sort((i, j) => Number(!!labels[j].forced) - Number(!!labels[i].forced)
      || labels[j].rank - labels[i].rank || labels[j].weight - labels[i].weight || i - j);
  const shown = labels.map(() => false);
  const placed: { box: Box; piece: Point[] }[] = [];
  for (const i of order) {
    const pieces = labels[i].boxes.map((piece) => ({ box: boundingBox(piece), piece }));
    const hit = pieces.some((a) => placed.some((b) => boxesOverlap(a.box, b.box)
      && convexIntersection(a.piece, b.piece).length > 0));
    if (!labels[i].forced && (pieces.length === 0 || hit)) continue;
    shown[i] = true;
    placed.push(...pieces);
  }
  return shown;
}
