/** Visual style of map objects, written into the SVG as presentation attributes. */

/** Colors and sizes kept per map, in its file: set in Map > Colors and Map > Map settings. */
export interface MapStyle {
  landColor: string;
  streetFill: string;
  pedestrianFill: string;
  streetStroke: string;
  railwayColor: string;
  labelColor: string;
  landmarkColor: string;
  parkFill: string;
  parkLabelColor: string;
  /** Buildings are outlined in streetStroke. */
  buildingFill: string;
  waterFill: string;
  /** Shorelines, tunnels under water, and water labels. */
  waterStroke: string;
  /**
   * Beaches are filled in beachFill and outlined toward the water in
   * beachStroke; their labels are in beachStroke too.
   */
  beachFill: string;
  beachStroke: string;
  /** Font size of street, landmark and park labels, px (shown in pt). District labels are larger. */
  fontSize: number;
  /** Width of new streets, map px (shown in m). */
  streetWidth: number;
  /** Opacity of district fills, 0 to 1: districts lie over the whole map but its labels. */
  districtOpacity: number;
  /**
   * The map's scale: meters per map px. Sizes are shown and asked in meters
   * (see toMeters); changing the scale changes no drawing, only those numbers.
   */
  metersPerPixel: number;
}

export const DEFAULT_STYLE: MapStyle = {
  landColor: "#ece8dc",
  streetFill: "#ffffff",
  pedestrianFill: "#f7eaa8",
  streetStroke: "#555555",
  railwayColor: "#8a8a8a",
  labelColor: "#222222",
  landmarkColor: "#5a3e2b",
  parkFill: "#c5e3ad",
  parkLabelColor: "#2e6b2e",
  buildingFill: "#d6ccb4",
  waterFill: "#b3d7f2",
  waterStroke: "#1f5a96",
  beachFill: "#fcec8c",
  beachStroke: "#e3ac1c",
  fontSize: 12,
  streetWidth: 20,
  districtOpacity: 0.1,
  metersPerPixel: 1,
};

/** Points per px: label font sizes are shown and asked in pt (1 pt = 4/3 px). */
export const PT_PER_PX = 0.75;

/** Map px in meters on the map's scale (see MapStyle.metersPerPixel), to 3 decimals, for showing. */
export function toMeters(px: number, st: MapStyle): number {
  return Math.round(px * st.metersPerPixel * 1000) / 1000;
}

/** Meters on the map's scale in map px. */
export function toPixels(meters: number, st: MapStyle): number {
  return meters / st.metersPerPixel;
}

/** Px in pt, to 2 decimals, for showing. */
export function toPoints(px: number): number {
  return Math.round(px * PT_PER_PX * 100) / 100;
}

export const STREET_STROKE_WIDTH = 1.5;
/** A railway is a thin line crossed by short strokes: ---|---|---. */
export const RAILWAY_LINE_WIDTH = 1.5;
export const RAILWAY_TIE_LENGTH = 7;
export const RAILWAY_TIE_WIDTH = 1.5;
export const RAILWAY_TIE_SPACING = 10;
export const DISTRICT_STROKE_WIDTH = 2;
/** Outlines of parks and of a suburban block's plots, in the park label color. */
export const PARK_STROKE_WIDTH = 0.75;
/** Castle walls: thick black lines. */
export const CASTLE_WALL_WIDTH = 3;
export const CASTLE_WALL_COLOR = "#000000";
/** Dashes of the sides of a street or railway in a tunnel under water. */
export const TUNNEL_DASHES = "5 3";
export const FONT_FAMILY = "Arial, sans-serif";
/** District label font size, relative to the map's font size. */
export const DISTRICT_FONT_SCALE = 1.5;
/** District label letter spacing, relative to its font size. */
export const DISTRICT_LETTER_SPACING = 0.25;
/** Area name (see model.ICONLESS_KINDS) font size, relative to the map's font size. */
export const AREA_FONT_SCALE = 1.25;
/** Area name letter spacing, relative to its font size. */
export const AREA_LETTER_SPACING = 0.12;
/** The map's border: a white band outlined in BORDER_COLOR, as is the title's frame. */
export const BORDER_FILL = "#ffffff";
export const BORDER_COLOR = "#000000";
export const BORDER_STROKE_WIDTH = 2;
export const TITLE_FRAME_WIDTH = 2;
/** Space between the title's box and the canvas edges (or border), in its font sizes. */
export const TITLE_MARGIN = 0.5;
/** Space round the title's text in its box, in its font sizes. */
export const TITLE_PADDING = 0.4;
/** Font size of the title's subtitle, in the title's font sizes. */
export const SUBTITLE_SCALE = 0.75;
/** Space between the title's text and its subtitle, in the title's font sizes. */
export const SUBTITLE_GAP = 0.2;
/** Font size of the scale bar's marks, map px (zoomed with the map, as the bar). */
export const SCALE_BAR_FONT_SIZE = 14;
/** Height of the scale bar, in its font sizes. */
export const SCALE_BAR_HEIGHT = 0.5;
/** Parts of the scale bar, black and white in turn. */
export const SCALE_BAR_PARTS = 4;
/** Color of an area name that lies in no district. */
export const AREA_LABEL_COLOR = "#000000";

/** Light fills of districts, each with a darker hue of it for the outline and label. */
export const DISTRICT_COLORS = [
  { name: "Yellow", fill: "#f6ecb8", dark: "#8a6d0c" },
  { name: "Pink", fill: "#f6d6dc", dark: "#a03447" },
  { name: "Blue", fill: "#d5e5f7", dark: "#2c5b94" },
  { name: "Lilac", fill: "#e3daf3", dark: "#5c4394" },
  { name: "Peach", fill: "#f9dfc8", dark: "#9c5425" },
  { name: "Teal", fill: "#d2efea", dark: "#24786d" },
  { name: "Coral", fill: "#f8d3c6", dark: "#a5402a" },
  { name: "Sky", fill: "#d2eef8", dark: "#1d6c8c" },
  { name: "Olive", fill: "#e7e9c3", dark: "#696d1a" },
  { name: "Grey", fill: "#e3e3e3", dark: "#555555" },
];
