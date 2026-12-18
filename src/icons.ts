/**
 * Icon shapes: SVG paths about 18 px high, centred on (0, 0), filled
 * even-odd. Landmark icons are drawn on the map; tool icons on the buttons of
 * the tool palette. No DOM.
 */

import { type LandmarkKind } from "./model";

/** A rectangle, as a path: corner (x, y), width w, height h. */
function box(x: number, y: number, w: number, h: number): string {
  return `M${x} ${y}h${w}v${h}h${-w}Z`;
}

/** A circle, as a path. */
function disc(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;
}

/** Landmark icons, drawn on landmarks and on buildings given one. */
export const LANDMARK_ICONS: Record<LandmarkKind, string> = {
  Monument: "M-2-9H2L3 5H5V8H-5V5H-3Z",
  // A Latin cross: its foot longer than its other arms.
  Church: "M-1.3-9H1.3V-5.5H5V-2.9H1.3V9H-1.3V-2.9H-5V-5.5H-1.3Z",
  // A crescent, open to the right: the circle of radius 8 less one of radius 7 shifted right by 3.
  Mosque: "M4-6.93A8 8 0 1 0 4 6.93A7 7 0 1 1 4-6.93Z",
  // A six-pointed star (the Star of David), points up and down.
  Synagogue: "M0-9L2.6-4.5H7.79L5.2 0L7.79 4.5H2.6L0 9L-2.6 4.5H-7.79L-5.2 0L-7.79-4.5H-2.6Z",
  // A portico: a pediment over columns.
  "Architectural monument": "M-7-3L0-8L7-3ZM-6-2H-4V5H-6ZM-1-2H1V5H-1ZM4-2H6V5H4ZM-7 6H7V8H-7Z",
  Theatre: "M-7 0A7 7 0 1 1 7 0A7 7 0 1 1-7 0Z"
    + "M-4-2A1.5 1.5 0 1 1-1-2A1.5 1.5 0 1 1-4-2Z"
    + "M1-2A1.5 1.5 0 1 1 4-2A1.5 1.5 0 1 1 1-2Z"
    + "M-4 2Q0 6 4 2Q0 4-4 2Z",
  // A government building (ministry, parliament, town hall...): a pediment, windows and a
  // door, a flag on the roof.
  Government: "M-7-1H7V8H-7ZM-5.5 1H-3.5V4H-5.5ZM3.5 1H5.5V4H3.5ZM-1.5 3H1.5V8H-1.5Z"
    + "M-8-1L0-5L8-1ZM-0.4-11H0.4V-5.2H-0.4ZM0.4-11H6L4.5-9.5L6-8H0.4Z",
  // A building with a sawtooth roof and windows, a chimney with puffs of smoke.
  Factory: "M-7 1H7V8H-7ZM-5 3H-3V5H-5ZM-1 3H1V5H-1Z"
    + "M-7 1L-7-3L-3 1ZM-3 1L-3-3L1 1ZM2.5-5H5V1H2.5Z"
    + "M2.6-7.5A1.2 1.2 0 1 1 5-7.5A1.2 1.2 0 1 1 2.6-7.5Z"
    + "M4.8-10.2A1.6 1.6 0 1 1 8-10.2A1.6 1.6 0 1 1 4.8-10.2Z",
  // Science or education (university, school, library...): an open book with lines of text.
  Science: "M-0.6-5Q-4-8-8-6V7Q-4 5-0.6 8ZM0.6-5Q4-8 8-6V7Q4 5 0.6 8Z"
    + "M-6.5-3.5H-2V-2.7H-6.5ZM-6.5-1H-2V-0.2H-6.5ZM-6.5 1.5H-2V2.3H-6.5ZM-6.5 4H-2V4.8H-6.5Z"
    + "M2-3.5H6.5V-2.7H2ZM2-1H6.5V-0.2H2ZM2 1.5H6.5V2.3H2ZM2 4H6.5V4.8H2Z",
};

/**
 * Icons of the tool palette's buttons: the modes, the Select tool and the
 * tool families of the Draw menu.
 */
export const TOOL_ICONS = {
  // Draw mode: a pencil, its tip apart.
  draw: "M-8 8L-6.5 2.5L3.5-7.5L7.5-3.5L-2.5 6.5Z" + "M-6.2 3.6L-3.6 6.2L-7.3 7.3Z",
  // Layout mode: a page in its border, its title at the top.
  layout: box(-7, -9, 14, 18) + box(-5, -7, 10, 14) + box(-3, -5.5, 6, 2),
  // A mouse pointer.
  select: "M-5-9L6 2H1L4 8L1.6 9L-1.4 3L-5 6.5Z",
  // A street with its centre line dashed.
  street: box(-9, -4, 18, 8) + box(-7.5, -0.6, 3, 1.2) + box(-1.5, -0.6, 3, 1.2) + box(4.5, -0.6, 3, 1.2),
  // Streets around four blocks.
  streetGrid: box(-9, -9, 18, 18) + box(-7, -7, 5.5, 5.5) + box(1.5, -7, 5.5, 5.5) + box(-7, 1.5, 5.5, 5.5)
    + box(1.5, 1.5, 5.5, 5.5),
  // A square with a monument in its middle and streets leading to it.
  square: box(-7, -7, 14, 14) + box(-5, -5, 10, 10) + disc(0, 0, 2) + box(-1.25, -9.5, 2.5, 2.5)
    + box(-1.25, 7, 2.5, 2.5) + box(-9.5, -1.25, 2.5, 2.5) + box(7, -1.25, 2.5, 2.5),
  // Two rails on sleepers.
  railway: box(-9, -3.5, 18, 1.2) + box(-9, 2.3, 18, 1.2)
    + [-7.5, -3, 1.5, 6].map((x) => box(x, -5.5, 1.4, 2) + box(x, -2.3, 1.4, 4.6) + box(x, 3.5, 1.4, 2)).join(""),
  // A winding river.
  waterway: "M-9-2Q-4.5-6 0-2T9-2V3Q4.5 7 0 3T-9 3Z",
  // Canals around four islands.
  waterwayGrid: box(-9, -9, 18, 18) + disc(-4, -4, 3) + disc(4, -4, 3) + disc(-4, 4, 3) + disc(4, 4, 3),
  // A pond with a ripple.
  basin: "M-9 0Q-9-7 0-7Q9-7 9 0Q9 7 0 7Q-9 7-9 0Z" + "M-4 0Q-2-1.5 0 0T4 0V1.2Q2 2.7 0 1.2T-4 1.2Z",
  // The sea below a wavy shore.
  seashore: "M-9 0Q-4.5-4 0 0T9 0V9H-9Z",
  // A quay along the water.
  fringe: box(-9, -3, 18, 3.5) + "M-9 2Q-4.5 4 0 2T9 2V9H-9Z",
  // Land in the water.
  island: box(-9, -8, 18, 16) + "M-5.5 0Q-5.5-5 0-5Q5.5-5 5.5 0Q5.5 5 0 5Q-5.5 5-5.5 0Z",
  // An L-shaped building.
  building: "M-7-8H1V0H7V8H-7Z",
  // Four buildings round a courtyard.
  block: box(-8, -8, 11, 4) + box(4, -8, 4, 11) + box(-3, 4, 11, 4) + box(-8, -3, 4, 11),
  // A district's outline.
  district: "M-9-6L2-9L9-2L6 8L-7 6Z" + "M-6.5-4.4L1.5-6.6L6.6-1.5L4.4 5.8L-5.1 4.4Z",
  // A tree.
  park: disc(0, -3, 6) + box(-1, 3, 2, 6),
  // The letter T.
  text: box(-7, -8, 14, 3) + box(-1.5, -5, 3, 13),
  // A map pin.
  landmark: "M0 9L-5 0A6 6 0 1 1 5 0Z" + disc(0, -3.3, 2.2),
};
