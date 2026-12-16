/**
 * Labels: where a street's label lies, along it or bent along a line (see
 * labelPlacement, curvedLabelPlacement, pathLabelPlacement), and how long
 * its text is (see labelLength).
 *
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
  boundingBox, type Box, boxesOverlap, convexIntersection, LABEL_PADDING, nearestOnPath, pathDistances, pathLength,
  type Point, pointInPolygon, pointOnPath, rotatePoint, streetPath, subPath,
} from "./geometry";
import { type Street } from "./model";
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

/** How many places across, and down, a label is tried at (see labelSpot). */
const SPOT_STEPS = 40;

/**
 * Where a straight line of text of the length, centred in the polygon and
 * wholly inside the box, has the most room in the polygon: its centre; null
 * if there is no such place. Where the text fits in the polygon, it is clear
 * of its edges by half its height at least; where it does not, it sticks out
 * as little as it can. Tried at the points of a grid over their common part.
 */
export function labelSpot(polygon: Point[], [x1, y1, x2, y2]: Box, length: number, fontSize: number): Point | null {
  const outline = [...polygon, polygon[0]];
  const [bx1, by1, bx2, by2] = boundingBox(polygon);
  const [left, top, right, bottom] = [Math.max(x1, bx1), Math.max(y1, by1), Math.min(x2, bx2), Math.min(y2, by2)];
  if (left >= right || top >= bottom) return null;
  const h = fontSize / 2;
  /**
   * How far the point lies inside both (outside the polygon: less than 0), or null if it lies
   * less than h inside the box.
   */
  const room = (p: Point) => {
    const inBox = Math.min(p[0] - x1, x2 - p[0], p[1] - y1, y2 - p[1]);
    return inBox < h ? null : Math.min(inBox, nearestOnPath(outline, p).dist * (pointInPolygon(p, polygon) ? 1 : -1));
  };
  // The text is covered by circles of its half height round points of its middle line.
  const half = Math.max(0, length / 2 - h);
  const count = Math.ceil((2 * half) / (h / 2)) + 1;
  const offsets = Array.from({ length: count }, (_, i) => (count === 1 ? 0 : -half + (2 * half * i) / (count - 1)));
  // Of places with as much room, the one nearest the middle of the common part.
  const middle: Point = [(left + right) / 2, (top + bottom) / 2];
  let best: { at: Point; room: number; off: number } | null = null;
  for (let i = 0; i < SPOT_STEPS; i++) {
    for (let j = 0; j < SPOT_STEPS; j++) {
      const at: Point = [left + ((right - left) * (i + 0.5)) / SPOT_STEPS, top + ((bottom - top) * (j + 0.5)) / SPOT_STEPS];
      if (!pointInPolygon(at, polygon)) continue;
      let least = Infinity;
      for (const dx of offsets) {
        const r = room([at[0] + dx, at[1]]);
        least = r === null ? -Infinity : Math.min(least, r);
        if (best ? least < best.room - 1e-9 : least === -Infinity) break;
      }
      if (least === -Infinity) continue;
      const off = Math.hypot(at[0] - middle[0], at[1] - middle[1]);
      if (!best || least > best.room + 1e-9 || (least > best.room - 1e-9 && off < best.off)) {
        best = { at, room: least, off };
      }
    }
  }
  return best?.at ?? null;
}

/**
 * The boxes a text of the length bent along a line covers, one per segment of
 * the stretch it runs along; null if the text runs past an end of the line
 * (its letters there would not be drawn).
 */
export function pathLabelBoxes(lp: CurvedLabelPlacement, length: number): Point[][] | null {
  const total = pathLength(lp.path);
  const half = length / 2 / total;
  const e = 1e-9;
  if (total === 0 || lp.pos - half < -e || lp.pos + half > 1 + e) return null;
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

/** A label too long for its room by at most this many letters (of its average width) is sized down to fit. */
export const FIT_LETTERS = 2;

/**
 * The font size of a label of the name along a line, centred at `pos` on it:
 * as given if it has room there, on the line and inside the box (where
 * labels can be read: the canvas inside the border); smaller, to fit exactly,
 * if it is too long for that room by at most FIT_LETTERS letters; else as
 * given (so it does not fit, and is left out).
 */
export function fittedFontSize(path: Point[], pos: number, name: string, fontSize: number, box: Box): number {
  const length = labelLength(name, fontSize);
  if (length === 0 || pathLength(path) === 0) return fontSize;
  // The text's half height kept inside the box.
  const h = fontSize / 2;
  const inner: Box = [box[0] + h, box[1] + h, box[2] - h, box[3] - h];
  const room = 2 * Math.min(roomAhead(path, pos, inner), roomAhead(path.slice().reverse(), 1 - pos, inner));
  if (length <= room || length - room > (FIT_LETTERS * length) / name.length) return fontSize;
  return (fontSize * room * (1 - 1e-6)) / length;
}

/** How far the line runs on from its point at `pos` (0 = start, 1 = end) before it ends or leaves the box. */
function roomAhead(path: Point[], pos: number, [x1, y1, x2, y2]: Box): number {
  const inside = ([x, y]: Point) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  const along = pathDistances(path);
  const start = pos * along[along.length - 1];
  let p = pointOnPath(path, pos);
  if (!inside(p)) return 0;
  let done = start;
  for (let k = 1; k < path.length; k++) {
    if (along[k] <= start) continue;
    const q = path[k];
    if (!inside(q)) {
      // Where the segment leaves the box: the first of the sides it crosses.
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
      let t = 1;
      if (q[0] > x2) t = Math.min(t, (x2 - p[0]) / dx);
      if (q[0] < x1) t = Math.min(t, (x1 - p[0]) / dx);
      if (q[1] > y2) t = Math.min(t, (y2 - p[1]) / dy);
      if (q[1] < y1) t = Math.min(t, (y1 - p[1]) / dy);
      return done + t * Math.hypot(dx, dy) - start;
    }
    [p, done] = [q, along[k]];
  }
  return along[along.length - 1] - start;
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

// ---------- label placement ----------

/**
 * Direction of a straight street normalised to [-90, 90) so text is never
 * upside down. Vertical streets get -90: text reads bottom-to-top.
 */
export function labelAngle(s: Street): number {
  const [[x1, y1], [x2, y2]] = s.points;
  let angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  if (angle >= 90) angle -= 180;
  else if (angle < -90) angle += 180;
  return angle;
}

/**
 * Font size of a label inside a street, waterway or fringe of the width: the
 * map's, or smaller, to fit with LABEL_PADDING above and below.
 */
export function labelFontSize(width: number, fontSize: number): number {
  return Math.min(fontSize, width / (1 + 2 * LABEL_PADDING));
}

export interface LabelPlacement {
  /** Centre of the text. */
  x: number;
  y: number;
  angle: number;
  fontSize: number;
}

/**
 * Label at `pos` (one of s.labels) along a straight street, inside it, in
 * the font size that fits (labelFontSize).
 */
export function labelPlacement(s: Street, fontSize: number, pos: number): LabelPlacement {
  const [[x1, y1], [x2, y2]] = s.points;
  return {
    x: x1 + pos * (x2 - x1),
    y: y1 + pos * (y2 - y1),
    angle: labelAngle(s),
    fontSize: labelFontSize(s.width, fontSize),
  };
}

export interface CurvedLabelPlacement {
  /** Line the text runs along, left to right. */
  path: Point[];
  /** Position of the text centre along the path: 0 = start, 1 = end. */
  pos: number;
  fontSize: number;
}

/**
 * Label at `pos` (one of s.labels) along a curved street, bent along it,
 * inside it, in the font size that fits.
 */
export function curvedLabelPlacement(s: Street, fontSize: number, pos: number): CurvedLabelPlacement {
  if (!s.ring) return pathLabelPlacement(streetPath(s), { width: s.width, labelPos: pos }, fontSize);
  // A ring's label runs along the half of it centred on the label, so as not to be upside down.
  const path = streetPath(s);
  const [a, b] = [pos - 0.25, pos + 0.25];
  const half = a < 0 ? [...subPath(path, a + 1, 1), ...subPath(path, 0, b).slice(1)]
    : b > 1 ? [...subPath(path, a, 1), ...subPath(path, 0, b - 1).slice(1)]
      : subPath(path, a, b);
  return pathLabelPlacement(half, { width: s.width, labelPos: 0.5 }, fontSize);
}

/**
 * Label at b.labelPos along a band of b.width around the centre line `path`,
 * bent along it, inside the band, in the font size that fits. The text runs
 * the way the line goes at the label's centre that is not upside down:
 * rightwards, or up if the line is vertical there.
 */
export function pathLabelPlacement(
  path: Point[], b: { width: number; labelPos: number }, fontSize: number,
): CurvedLabelPlacement {
  let pos = b.labelPos;
  if (leftwardsAt(path, pos)) {
    path = path.slice().reverse();
    pos = 1 - pos;
  }
  return { path, pos, fontSize: labelFontSize(b.width, fontSize) };
}

/** The polyline goes leftwards at position t (0 = start, 1 = end, by length), or down if vertical. */
function leftwardsAt(path: Point[], t: number): boolean {
  const along = pathDistances(path);
  const s = t * along[along.length - 1];
  // The segment at t (of the two meeting there, the one after it; at the end, the last),
  // but none of no length.
  let i = -1;
  for (let k = 1; k < path.length; k++) {
    if (along[k] <= along[k - 1]) continue;
    i = k;
    if (along[k] > s) break;
  }
  if (i < 0) return false;
  const [dx, dy] = [path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]];
  return Math.abs(dx) > 1e-9 * Math.abs(dy) ? dx < 0 : dy > 0;
}
