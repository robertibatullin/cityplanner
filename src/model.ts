/** Map data model. */

import type { Point } from "./geometry";
import { DEFAULT_STYLE, DISTRICT_COLORS, type MapStyle, toMeters, toPixels } from "./style";

export const DEFAULT_MAP_WIDTH = 1200;
export const DEFAULT_MAP_HEIGHT = 800;

/**
 * A railway is a street of its own type: unnamed, of fixed width, drawn
 * curved. A waterway is a street of type water, of any shape a street has.
 */
export const STREET_TYPES = ["auto", "pedestrian", "railway", "water"] as const;
export type StreetType = (typeof STREET_TYPES)[number];

/** Width of a railway's band: its junctions with streets, and the gap a railway bridge cuts. */
export const RAILWAY_WIDTH = 10;

/** Narrowest a street or quay is, m: a width set narrower is raised to it. */
export const MIN_STREET_METERS = 1;
/** A street narrower than this, m, is pedestrian: its Pedestrian toggle is frozen on. */
export const PEDESTRIAN_METERS = 3;

/** The narrowest width of a street or quay, map px, on the map's scale (see MIN_STREET_METERS). */
export function minStreetWidth(st: MapStyle): number {
  return toPixels(MIN_STREET_METERS, st);
}

/** A street of this width (map px) is too narrow for traffic (see PEDESTRIAN_METERS). */
export function mustBePedestrian(width: number, st: MapStyle): boolean {
  return toMeters(width, st) < PEDESTRIAN_METERS;
}

/** The narrowest street or quay that may be a boulevard, m. */
export const BOULEVARD_METERS = 20;

/** A street or quay of this width (map px) is wide enough to be a boulevard (see BOULEVARD_METERS). */
export function mayBeBoulevard(width: number, st: MapStyle): boolean {
  return toMeters(width, st) >= BOULEVARD_METERS;
}

export interface Street {
  id: number;
  name: string;
  type: StreetType;
  /**
   * Control points: the street runs from the first to the last; a ring has
   * the corners of its box instead, as a box shape (see SHAPE_KINDS).
   */
  points: Point[];
  /**
   * Indexes of the inner points that are curve controls: the street is pulled
   * toward them. It passes through the others, bending sharply there. Drawn
   * straight, a street has none; drawn curved, all of its inner points; merged
   * of others, some (see geometry.streetLine). A ring has none.
   */
  controls: number[];
  /** A ring street: a closed ellipse inscribed in the box of its points. */
  ring: boolean;
  /**
   * A closed line (Close in its menu, see geometry.closeLine): its last point
   * is its first, moved with it as one point; it cannot be merged.
   */
  closed?: boolean;
  /**
   * A boulevard: a green stripe a third of its width along its middle, broken
   * wherever another way crosses it or passes over it (see render). Only a
   * street or quay at least BOULEVARD_METERS wide is made one; narrowed
   * below that, it is one no more.
   */
  boulevard?: boolean;
  width: number;
  /**
   * Positions of the centres of its labels along the street, 0 = start, 1 =
   * end: one or more, all of its name, placed each on its own, apart from
   * one another (see Editor.labelsApart); a fringe's too. A ring's label is a pair (see
   * render.renderStreetLabels).
   */
  labels: number[];
  /** Its label hidden or shown from its menu (see LabelMode). */
  labelMode?: LabelMode;
  /** How it meets other ways at their junctions, where set (see Meeting). */
  meetings?: Meeting[];
}

export const INTERCHANGE_TYPES = ["roundabout", "cloverleaf"] as const;
export type InterchangeType = (typeof INTERCHANGE_TYPES)[number];

/**
 * How a pair of ways meets at one of their junctions, as set in the
 * junction's menu (Arrange layers): each junction of a pair its own, a pair
 * may meet more than once. Kept by the pair's keeper (see keeperOf), as the
 * other way's id and which of their junctions it is, counted along the
 * keeper from its start (see render.pairJunctions). A junction of a pair with
 * none meets as defaultUpper says.
 *
 * An interchange is at a junction of two ways only, both open to traffic
 * (see isTrafficWay): two streets, or a street and a quay (see
 * render.junctionInterchange). A roundabout is where they cross; a
 * cloverleaf, two streets crossing each other's whole width, where one
 * passes over the other by a bridge.
 */
export interface Meeting {
  /** The other way's id. */
  with: number;
  /** Which of the junctions of the pair: 0 = the first along the keeper. */
  at: number;
  /** The id of the way on top, passing over the other by a bridge (water: the other in a tunnel); null: a crossing. */
  upper: number | null;
  interchange?: InterchangeType;
  /** A cloverleaf's loop radius, map px (see geometry.cloverleafShape). */
  radius?: number;
}

/**
 * The way of a pair keeping how they meet (see Meeting): its street, along
 * which their junctions are counted; of two streets, or of none, the earlier
 * drawn (of the lower id).
 */
export function keeperOf(a: Way, b: Way): Way {
  const streetA = "controls" in a;
  if (streetA !== "controls" in b) return streetA ? a : b;
  return a.id < b.id ? a : b;
}

/** A way's meetings, of the pairs it keeps (see keeperOf): a street's, square's or fringe's; water keeps none. */
export function meetingsOf(w: Way): Meeting[] {
  return (w as { meetings?: Meeting[] }).meetings ?? [];
}

/** Keep the way's meetings: none, if empty. */
export function setMeetings(w: Way, meetings: Meeting[]): void {
  const keeper = w as { meetings?: Meeting[] };
  if (meetings.length > 0) keeper.meetings = meetings;
  else delete keeper.meetings;
}

/** A way of traffic: a street or quay open to it. */
export function isTrafficWay(w: Way): boolean {
  return "controls" in w ? w.type === "auto" : roadKind(w) === "fringe" && w.type === "quay" && !w.pedestrian;
}

/**
 * How an object's label is shown, set from its menu: hidden (Hide label), in
 * the editor and the file; or shown (Show label) in the editor whatever
 * decluttering would leave out (see labels.declutterLabels). Absent: shown
 * as decluttering decides.
 */
export type LabelMode = "hidden" | "shown";

/** The object's name is drawn as a label: it has one, and its label is not hidden. */
export function hasLabel(o: { name: string; labelMode?: LabelMode }): boolean {
  return o.name !== "" && o.labelMode !== "hidden";
}

export const LANDMARK_KINDS = [
  "Monument", "Church", "Mosque", "Synagogue", "Architectural monument", "Theatre", "Government", "Factory", "Science",
] as const;
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];

/**
 * Landmarks without an icon, only a label, centred on them: Area, the name of
 * a part of the city with no borders, looking as a smaller district label in
 * the color of the district it lies in; Label, the name of what the map does
 * not keep as an object (a bridge, a tunnel), looking as a landmark's label.
 */
export const ICONLESS_KINDS = ["Area", "Label"] as const;
export type IconlessKind = (typeof ICONLESS_KINDS)[number];

export function isIconless(kind: LandmarkKind | IconlessKind): kind is IconlessKind {
  return (ICONLESS_KINDS as readonly string[]).includes(kind);
}

/** Where a new landmark's label goes: this far below the landmark. */
export const LANDMARK_LABEL_OFFSET = 20;
/** Farthest a landmark's label can be moved from the landmark. */
export const LANDMARK_LABEL_RANGE = 50;

export interface Landmark {
  id: number;
  kind: LandmarkKind | IconlessKind;
  name: string;
  x: number;
  y: number;
  /** Label centre relative to the landmark. */
  labelDx: number;
  labelDy: number;
  /** Its label hidden or shown from its menu (see LabelMode). */
  labelMode?: LabelMode;
}

/** A park: a closed polygon. */
export interface Park {
  id: number;
  name: string;
  points: Point[];
  /** Label centre relative to the polygon centre. */
  labelDx: number;
  labelDy: number;
  /** Its label hidden or shown from its menu (see LabelMode). */
  labelMode?: LabelMode;
}

export interface District extends Park {
  /** Index in DISTRICT_COLORS. */
  color: number;
  /** Its fill's opacity, 0 to 1, set in Layout (Opacity…); absent: the map's (MapStyle.districtOpacity). */
  opacity?: number;
}

/**
 * Shapes of buildings and squares. A polygon is kept by its vertices; the
 * others by the corners of their bounding box, in the order top left, top
 * right, bottom right, bottom left before any rotation. A capsule is a box,
 * at least as wide as high, capped by semicircles at its left and right sides
 * before rotation; a D-shape, at least half as wide as high, has one cap, on
 * its right side. An octagon has its box's corners cut at 45°: as deep as
 * makes all its sides equal in a square box; in a longer box, its sides
 * along the longer box sides are longer, the others as in the square. A
 * cross is its box with a notch cut out at each corner, kept by two inner
 * corners after the box corners: those of the top left notch and of the
 * bottom right one, before rotation (see innerCorners). Its upright arm
 * lies between their x, its level arm between their y. An arc is a band
 * along part of the ellipse inscribed in its box, as its Arc gives it.
 */
export const SHAPE_KINDS = ["rectangle", "ellipse", "arc", "capsule", "dshape", "octagon", "cross", "polygon"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/**
 * An arc shape's band (see SHAPE_KINDS): `width`, map px, inward from the
 * ellipse inscribed in its box, so its inner edge is that ellipse with both
 * half sizes less by the width (none left: a sector, to the centre); it runs
 * clockwise from angle `start` to angle `end`, degrees clockwise on screen
 * from the box's top, before rotation (so it turns with the box), its ends
 * straight along rays from the box's centre.
 */
export interface Arc {
  width: number;
  start: number;
  end: number;
}

/** Angles of a new arc (see Arc): the upper half of its ellipse, an arch. */
export const ARC_START = 270;
export const ARC_END = 90;

/** A shape and its points, and of an arc its band (see Arc). */
export interface ShapeData {
  shape: AnyShape;
  points: Point[];
  arc?: Arc;
}

/**
 * Shapes of basins: those of buildings, and a curved polygon, kept by its
 * vertices: the control points of a closed chain of quadratic Beziers.
 */
export const BASIN_SHAPES = [...SHAPE_KINDS, "curved"] as const;
export type BasinShape = (typeof BASIN_SHAPES)[number];

/**
 * Shapes of buildings: those of squares, and box shapes with one or two inner
 * corners (see innerCorners), kept after the 4 box corners. Before rotation:
 * an L-shape is its box with the part right of and above its inner corner
 * cut out; a T-shape, its box with the parts below its inner corner and
 * outside its x on either side cut out (symmetrical: the inner corner sets
 * both); an H-shape, its box with a notch from the top down to its first
 * inner corner and one from the bottom up to its second, both between the
 * inner corners' x on either side: its side wings are alike, and both inner
 * corners lie at one x (a notch may be of no depth, as in |_|).
 */
export const BUILDING_SHAPES = [...SHAPE_KINDS, "lshape", "tshape", "hshape"] as const;
export type BuildingShape = (typeof BUILDING_SHAPES)[number];

/** Any shape of a building, square, basin or island. */
export type AnyShape = BasinShape | BuildingShape;

export const SHAPE_NAMES: Record<AnyShape, string> = {
  rectangle: "Rectangle", ellipse: "Ellipse", arc: "Arc", capsule: "Capsule", dshape: "D-shape",
  octagon: "Octagon", cross: "Cross", polygon: "Polygon", curved: "Curved polygon",
  lshape: "L-shape", tshape: "T-shape", hshape: "H-shape",
};

/** A shape kept by the corners of its box, not by its vertices. */
export function isBoxShape(shape: AnyShape): boolean {
  return shape !== "polygon" && shape !== "curved";
}

/** How many inner corners a box shape keeps after its box corners (see SHAPE_KINDS, BUILDING_SHAPES). */
export function innerCorners(shape: AnyShape): number {
  return shape === "hshape" || shape === "cross" ? 2 : shape === "lshape" || shape === "tshape" ? 1 : 0;
}

/** Narrowest a building's box, or an arm of its shape, is, m (see geometry.narrowestPart). */
export const MIN_BUILDING_METERS = 5;

/** The narrowest a building's box or arm is, map px, on the map's scale (see MIN_BUILDING_METERS). */
export function minBuildingWidth(st: MapStyle): number {
  return toPixels(MIN_BUILDING_METERS, st);
}

export interface Building extends Park {
  shape: BuildingShape;
  /** Of an arc, its band (see Arc). */
  arc?: Arc;
  /** Landmark icon in the centre of the building, if any. */
  icon: LandmarkKind | null;
}

/** Shapes of castles: a rectangle by its box corners, a polygon by its vertices. */
export const CASTLE_SHAPES = ["rectangle", "polygon"] as const;
export type CastleShape = (typeof CASTLE_SHAPES)[number];

/**
 * What stands at a castle's corners: nothing (plain corners); bastions, made
 * part of its polygon when it is drawn (see geometry.bastionOutline), so
 * reshaped by hand vertex by vertex; or round towers, drawn at its corners as
 * it changes (see geometry.castleParts).
 */
export const CASTLE_TOWERS = ["plain", "bastion", "round"] as const;
export type CastleTowers = (typeof CASTLE_TOWERS)[number];

/**
 * A castle: a walled polygon with plain corners, or a bastion or round tower
 * at each corner. A bastion castle is a polygon. Castles may not overlap one
 * another.
 */
export interface Castle extends Park {
  shape: CastleShape;
  towers: CastleTowers;
  /**
   * Round towers: 0 to 100, how far each tower stands out at its corner (0:
   * inside the corner, touching both walls, so the corner is rounded; 100:
   * outside it, touching the corner only; see geometry.castleParts).
   */
  protrusion: number;
}

/** Protrusion of a new castle's round towers (see Castle.protrusion). */
export const CASTLE_PROTRUSION = 25;

export type SquareType = "auto" | "pedestrian";

/**
 * A square meets streets and railways as a street does. It shares the id
 * numbering of streets, so meetings may refer to both.
 */
export interface Square extends Park {
  shape: ShapeKind;
  /** Of an arc, its band (see Arc). */
  arc?: Arc;
  type: SquareType;
  /** How it meets other ways at their junctions, where set and it keeps them (see Meeting). */
  meetings?: Meeting[];
  /**
   * Drawn with a lawn in the middle: the square's shape shrunk by the map's
   * street width on each side, if the square is large enough for it.
   */
  lawn: boolean;
}

/** A closed body of water. It shares the id numbering of streets, as a square does. */
export interface Basin extends Park {
  type: "basin";
  shape: BasinShape;
  /** Of an arc, its band (see Arc). */
  arc?: Arc;
}

/**
 * A seashore: the part of the canvas on one side of its shoreline. The
 * shoreline is a curve of control points, as a curved street's, from one
 * point of the canvas edge to another; the part is closed along the canvas
 * edge from the end of the shoreline back to its start. On a map of land
 * background it is a sea: water. On a map of sea background (see
 * CityMap.openSea) it is land, as an island, but bound to the canvas edge.
 * The open sea itself is a sea with no shoreline: all of the canvas.
 */
export interface Sea extends Park {
  type: "sea" | "land";
  /** The way along the canvas edge back to the start: clockwise on screen or not. */
  clockwise: boolean;
  /** Canvas corners passed on that way; kept up to date by geometry.fitSea. */
  corners: Point[];
}

/**
 * An island: land drawn over water, of a basin's shapes. Water and islands
 * lie in layers by id: an island covers the water drawn before it, with its
 * shorelines; water drawn after it lies on it, as on the mainland. Its
 * outline is a shoreline where it lies in water (see geometry.shoreRuns),
 * with quays and beaches along it as along water's. Streets on it are on land: they meet as on the
 * mainland, and one in a tunnel under the water comes up on it. Islands may
 * overlap one another and the mainland. It shares the id numbering of
 * streets, as fringes refer to shorelines by it. Its type is given by where
 * it was drawn: an island all in water, a peninsula partly on land (with no
 * shoreline there, as land meets land), a hill all on land, drawn shaded. It
 * keeps it when moved.
 */
export interface Island extends Park {
  type: IslandType;
  shape: BasinShape;
  /** Of an arc, its band (see Arc). */
  arc?: Arc;
}

export const ISLAND_TYPES = ["island", "peninsula", "hill"] as const;
export type IslandType = (typeof ISLAND_TYPES)[number];

function capitalize(word: string): string {
  return word[0].toUpperCase() + word.slice(1);
}

/**
 * The name is one given automatically to a new object of one of the kinds
 * (as "Bay #3" of the kind "Bay"), not one of the user's.
 */
export function isAutoName(name: string, kinds: string[]): boolean {
  return kinds.some((kind) => new RegExp(`^${kind} #\\d+$`).test(name));
}

/** The kinds of the automatic names of islands, by type: "Island", "Peninsula", "Hill". */
export const ISLAND_NAME_KINDS = ISLAND_TYPES.map(capitalize);

/** What has a shoreline: water, or an island or a seashore's land. */
export type Shore = Road | Island;

/** Land drawn over water: an island, or a seashore's land (see Sea). */
export function isIsland(s: Shore): boolean {
  return (ISLAND_TYPES as readonly string[]).includes(s.type) || s.type === "land";
}

export const FRINGE_TYPES = ["quay", "beach", "thicket"] as const;
export type FringeType = (typeof FRINGE_TYPES)[number];

/**
 * A point of a water's own shoreline: of shoreline `side` of water `water`
 * (see geometry.roadSides: a waterway has 2), at position `pos` along it:
 * 0 = start, 1 = end, by length. `water` may be an island too (see Shore).
 */
export interface ShoreEnd {
  water: number;
  side: number;
  pos: number;
}

/**
 * A shoreline fringe: a band along a stretch of a shoreline, a quay on its
 * land side, a beach on its water side, or a thicket (green, nameless) on its
 * land side, narrowing at its ends as a beach. Where water objects meet, their
 * shorelines merge into one (see geometry.shoreRuns); a fringe follows the
 * merged shoreline from one end to the other, wherever the waters move, but
 * only along the water shorelines it was drawn along: water added across it
 * later breaks it. Its outer border moves with its width; its inner border
 * is the shoreline. A quay meets streets, railways and squares as a street
 * does, whatever its water does; a beach or thicket meets none. Fringes share the id
 * numbering of streets.
 */
export interface Fringe {
  id: number;
  name: string;
  type: FringeType;
  /** Its ends: it runs from `from` to `to` with land on its right on screen. */
  from: ShoreEnd;
  to: ShoreEnd;
  /** The water shorelines it runs along, as [water id, side]. */
  via: [number, number][];
  width: number;
  /**
   * Positions of the centres of its labels along its label line (see
   * geometry.fringeLabelLine), 0 = start, 1 = end: as a street's labels.
   */
  labels: number[];
  /** Its label hidden or shown from its menu (see LabelMode). */
  labelMode?: LabelMode;
  /** How a quay meets other ways at their junctions, where set and it keeps them (see Meeting). */
  meetings?: Meeting[];
  /** A quay that is a boulevard, as a street (see Street.boulevard). */
  boulevard?: boolean;
  /**
   * A pedestrian quay, as a pedestrian street: so when narrower than
   * PEDESTRIAN_METERS (see mustBePedestrian); else open to traffic.
   */
  pedestrian?: boolean;
}

export const GRID_TYPES = ["rectangular", "radial", "irregular", "braided"] as const;
export type GridType = (typeof GRID_TYPES)[number];

/**
 * A street or waterway grid: streets laid out in a polygon and cropped by it
 * (see geometry.gridStreets). Its streets are real, nameless streets of the map,
 * listed in `streets`: rebuilt whenever the grid changes, keeping their ids
 * in order, and with them how they meet other ways. The grid itself is
 * nameless and not drawn.
 */
export interface Grid {
  id: number;
  type: GridType;
  /** Vertices of the polygon. */
  points: Point[];
  /** The origin the streets are laid out from, relative to the polygon's centre. */
  dx: number;
  dy: number;
  /** Direction of the horizontal streets, degrees clockwise on screen from the x axis. */
  angle: number;
  /**
   * Rectangular: numbers of horizontal and vertical streets; radial: of radii
   * and rings; irregular: block size and dead end fraction (in %); braided:
   * number of streets and of turns each makes.
   */
  counts: [number, number];
  /** Width of its streets; of a braided grid, the most a street is wide. */
  width: number;
  /**
   * 0 to 100: how far streets are shifted at random from even spacing, in %
   * of it; not of a braided grid, random anyway.
   */
  randomness: number;
  /** A braided grid: 0 to 100, how deep its streets' bends are, in % of a bend's length. */
  winding: number;
  /** Seed of the random shifts, so they stay the same. */
  seed: number;
  /** Its streets are pedestrian, or else open to traffic; not of a waterway grid. */
  pedestrian: boolean;
  /** A waterway grid: its streets are waterways. Fixed when drawn. */
  water: boolean;
  /** Ids of its streets. */
  streets: number[];
}

/**
 * A railway network: a station, a named rectangle drawn as a building by its
 * corners TL, TR, BR, BL, with railways attached to its left side, or to
 * both its left and right sides, the same number on each, evenly spaced
 * (see geometry.stationEnds). The railways are real railways of the map,
 * listed in `railways`: those of the left side from top to bottom, then
 * those of the right side. Each starts at its station side; they are
 * reshaped one by one, the station's sides and number of railways are fixed.
 */
export interface Station extends Park {
  sides: 1 | 2;
  railways: number[];
}

/**
 * Patterns of a city block's buildings: perimeter, packed along its outline
 * round a courtyard; open, along its outline with lanes between them;
 * sparse, at the nodes of a grid of rows and columns; suburban, one house
 * on each plot of a green block split along its central line.
 */
export const BLOCK_PATTERNS = ["perimeter", "open", "sparse", "suburban"] as const;
export type BlockPattern = (typeof BLOCK_PATTERNS)[number];

/**
 * A city block: a polygon by its vertices (no corner sharper than 45°
 * inside, no concave one wider than 225°: see blocks.blockAnglesFit; its
 * convex corners cut off, if chamfered) filled with buildings of a pattern
 * (see blocks.blockBuildings). The buildings are not objects of the map: the
 * block draws them, anew whenever it changes, and is selected, moved and
 * overlaps as one. Nameless when drawn.
 */
export interface Block extends Park {
  pattern: BlockPattern;
  /** The polygon's convex corners are cut off (see blocks.blockOutline). */
  chamfered: boolean;
  /** 0 to 100: how much the buildings' sizes and places vary at random. */
  randomness: number;
  /** Seed of the random variation, so it stays the same. */
  seed: number;
  /** Perimeter, open and suburban: number of buildings, corner buildings included. */
  count: number;
  /**
   * Perimeter and open: depth of the buildings from the outline, map px
   * (perimeter: no deeper than MAX_BLOCK_DEPTH_METERS; see blocks.blockBuildings).
   */
  depth: number;
  /**
   * Open: 0 to 100, the lanes, at the corners first, in % of the band's area;
   * sparse: 0 to 100, in % of a grid cell (100: the buildings shrink to points);
   * suburban: 0 to 100, how much smaller than its plot a house is, in % of
   * the plot's width and depth (100: the houses shrink to points).
   */
  spacing: number;
  /**
   * Suburban: 0 to 100, where a house stands in the depth of its plot, in %
   * of the plot's depth left free (0: its front on the street, 100: its
   * back on the plot's back edge).
   */
  offset: number;
  /** Sparse: numbers of rows and columns of the grid. */
  rows: number;
  columns: number;
  /**
   * Sparse: how far the buildings are shifted right and down (in the
   * block's frame: see blocks.blockFrame), as fractions of a grid cell.
   */
  shift: [number, number];
  /** Sparse: the buildings' turn around their centres, degrees clockwise on screen. */
  angle: number;
}

/** Most buildings, rows or columns of a city block. */
export const MAX_BLOCK_COUNT = 100;

/** Number of buildings and spacing of a new city block, per pattern. */
export const BLOCK_DEFAULTS: Record<BlockPattern, Pick<Block, "count" | "spacing">> = {
  perimeter: { count: 8, spacing: 0 },
  open: { count: 8, spacing: 50 },
  sparse: { count: 8, spacing: 40 },
  suburban: { count: 8, spacing: 50 },
};

/**
 * Deepest a perimeter block's buildings may be, meters: lit from the street
 * and the courtyard only, as Vienna's and Berlin's are (about 12 to 14 m).
 * Also a new block's depth.
 */
export const MAX_BLOCK_DEPTH_METERS = 14;

/** Narrowest lane between an open block's buildings that lights them from the side, meters. */
export const MIN_LANE_METERS = 3;

/** House offset of a new city block (see Block.offset). */
export const BLOCK_OFFSET = 20;

/** Numbers of rows and columns of a new sparse city block. */
export const BLOCK_GRID: [number, number] = [3, 4];

/** Numbers of streets of a new grid; for an irregular one, block size and dead end fraction. */
export const GRID_COUNTS: Record<GridType, [number, number]> = {
  rectangular: [1, 1], radial: [3, 1], irregular: [80, 20], braided: [3, 4],
};

/** Winding of a new braided grid (see Grid). */
export const GRID_WINDING = 50;

/**
 * Streets, railways, squares and water: what meets by crossings, bridges and
 * tunnels.
 */
export type Road = Street | Square | Basin | Sea;
/** Roads, and quays, which meet them too: what junctions are made of. */
export type Way = Road | Fringe;
export type RoadKind = "street" | "square" | "basin" | "sea" | "fringe";

export function roadKind(r: Way): RoadKind {
  if ("controls" in r) return "street";
  if ("via" in r) return "fringe";
  return r.type === "basin" || r.type === "sea" ? r.type : "square";
}

export function isSquare(r: Way): r is Square {
  return roadKind(r) === "square";
}

/** Waterways, basins and seas. */
export function isWater(r: Way): boolean {
  return r.type === "water" || r.type === "basin" || r.type === "sea";
}

/**
 * Water meets water by a crossing, and passes under a square: always, with no
 * choice of bridge or tunnel.
 */
export function fixedJunction(a: Way, b: Way): boolean {
  return (isWater(a) && (isWater(b) || isSquare(b))) || (isWater(b) && isSquare(a));
}

/** A frame along the canvas edges, inside them, over everything but the title. */
export interface Border {
  /** Map px. */
  width: number;
}

export const DEFAULT_BORDER: Border = { width: 10 };

export const TITLE_VERTICAL = ["top", "bottom"] as const;
export const TITLE_HORIZONTAL = ["left", "center", "right"] as const;

/**
 * The map's title, over everything: kept by its placement, not by a point.
 * It lies at the canvas edges it is placed by, inside the border, if any.
 */
export interface Title {
  text: string;
  /** A second line under the text, in a smaller font (see style.SUBTITLE_SCALE); empty: none. */
  subtitle: string;
  vertical: (typeof TITLE_VERTICAL)[number];
  horizontal: (typeof TITLE_HORIZONTAL)[number];
  /** Drawn in a framed box. */
  enclosed: boolean;
  /** Of its text, map px: zoomed with the map, unlike labels. */
  fontSize: number;
  color: string;
}

export const DEFAULT_TITLE: Title = {
  text: "Title", subtitle: "", vertical: "top", horizontal: "center", enclosed: true, fontSize: 36, color: "#222222",
};

/**
 * The map's scale bar: a bar of a length on the map, marked with it in
 * meters, kept by its placement as the title is. It may not take the
 * title's place (see sameSlot).
 */
export interface ScaleBar {
  /**
   * Meters, unlike all other sizes: it keeps its length in meters, so a new
   * scale (MapStyle.metersPerPixel) redraws it longer or shorter.
   */
  length: number;
  vertical: Title["vertical"];
  horizontal: Title["horizontal"];
}

export const DEFAULT_SCALE_BAR: ScaleBar = { length: 200, vertical: "bottom", horizontal: "left" };

/** The title and scale bar are placed at the same canvas edges, which only one of them may take. */
export function sameSlot(a: Pick<Title, "vertical" | "horizontal">, b: Pick<Title, "vertical" | "horizontal">): boolean {
  return a.vertical === b.vertical && a.horizontal === b.horizontal;
}

export interface MapObjects {
  street: Street;
  landmark: Landmark;
  park: Park;
  district: District;
  building: Building;
  castle: Castle;
  square: Square;
  basin: Basin;
  sea: Sea;
  island: Island;
  fringe: Fringe;
  grid: Grid;
  station: Station;
  block: Block;
}

export type ObjectKind = keyof MapObjects;

/** A map's lists of objects, by name: `${kind}s` (see CityMap.items). */
type Lists = { [K in ObjectKind as `${K}s`]: MapObjects[K][] };
export const OBJECT_KINDS: ObjectKind[] = [
  "street", "landmark", "park", "district", "building", "castle", "square", "basin", "sea", "island",
  "fringe", "grid", "station", "block",
];

/** Kinds sharing the id numbering of streets (see CityMap.nextStreetId). */
export const STREET_NUMBERED: ObjectKind[] = ["street", "square", "basin", "sea", "island", "fringe"];

export interface ObjectRef {
  kind: ObjectKind;
  id: number;
}

/** A page's own values for one object of the master: of its labels, and a district's opacity (see Page.labels). */
export interface LabelOverride {
  ref: ObjectRef;
  /** A district's opacity on the page (see District.opacity); absent: the master's. */
  opacity?: number;
  /** A street's or fringe's label positions on the page (see Street.labels); absent: the master's. */
  labels?: number[];
  /** An area's or landmark's label offset on the page (see Park.labelDx); absent: the master's. */
  labelDx?: number;
  labelDy?: number;
  /** Its label mode on the page (see LabelMode), null being automatic; absent: the master's. */
  labelMode?: LabelMode | null;
}

/** What View > Hide/show hides on a page (see Shown). */
export const HIDEABLE = ["border", "title", "scaleBar", "districts", "icons"] as const;
export type Hideable = (typeof HIDEABLE)[number];

/**
 * What is shown (true) and hidden on a page. Hidden, it stays in the file as
 * data, not shown (see render.renderMap): the border, title and scale bar;
 * districts with their labels; landmarks with an icon with their labels, and
 * buildings' icons (their labels stay).
 */
export type Shown = Record<Hideable, boolean>;

export const ALL_SHOWN: Shown = { border: true, title: true, scaleBar: true, districts: true, icons: true };

/** The width of the border as drawn, map px: 0 if there is none, or it is hidden. */
export function borderWidth(map: Pick<CityMap, "border" | "shown">): number {
  return map.shown.border ? map.border?.width ?? 0 : 0;
}

/**
 * An atlas page: a part of the master map's canvas, with its own border,
 * title and scale bar, and labels placed and shown or hidden on its own. It
 * is never edited as a map: its picture is derived from the master whenever
 * it is drawn, so it always agrees with it. Its scale, colors and font size
 * are the master's. No shape of the master is left out of a page: only its
 * labels may be hidden on it, and its districts and icons as a whole (see Shown).
 * The whole-canvas page is no Page: it is the map itself.
 */
export interface Page {
  id: number;
  name: string;
  /** Its part of the master's canvas, map px: left, top, right, bottom. */
  box: [number, number, number, number];
  border: Border | null;
  title: Title | null;
  scaleBar: ScaleBar | null;
  /** Its own values of objects (labels, districts' opacity), one entry per object at most. */
  labels: LabelOverride[];
  shown: Shown;
}

/**
 * Id of the street (or square, or water) on top at a junction of a and b
 * where nothing is set (see Meeting), or null for a crossing. Water meets
 * water by a crossing, and passes under a square: always. A street or
 * railway passes over water by a bridge; set otherwise, the water passes
 * over it, and it goes by a tunnel. A railway always meets by a bridge: a
 * street or square passes over a railway, and the later railway (higher id)
 * over the earlier one. Ways meeting at a junction with water (`wet`) cannot
 * cross there: two bridges cannot cross over water, nor two tunnels under
 * it; the later of them passes over the earlier one, as railways do.
 */
export function defaultUpper(a: Way, b: Way, wet = false): number | null {
  if (fixedJunction(a, b)) return fixedUpper(a, b);
  if (isWater(a)) return b.id;
  if (isWater(b)) return a.id;
  const railA = a.type === "railway";
  const railB = b.type === "railway";
  if ((railA && railB) || wet) return Math.max(a.id, b.id);
  if (railA) return b.id;
  if (railB) return a.id;
  return null;
}

/** The meeting set for the pair at their junction `at` (see Meeting), if any. */
export function findMeeting(a: Way, b: Way, at: number): Meeting | undefined {
  const keeper = keeperOf(a, b);
  const other = keeper === a ? b : a;
  return meetingsOf(keeper).find((m) => m.with === other.id && m.at === at);
}

/**
 * How a and b meet at their junction `at` (see Meeting): the id of the way
 * on top, or null for a crossing; as set there, else by default (see
 * defaultUpper; `wet`: the junction has water). A fixed pair always meets
 * as it must.
 */
export function upperAt(a: Way, b: Way, at: number, wet = false): number | null {
  if (fixedJunction(a, b)) return fixedUpper(a, b);
  const meeting = findMeeting(a, b, at);
  return meeting ? meeting.upper : defaultUpper(a, b, wet);
}

/**
 * Set how a and b meet at their junction `at`: the way on top (null: a
 * crossing), and an interchange, if any; a cloverleaf's radius is kept
 * while it stays one. Only what differs from the default is kept.
 */
export function setMeeting(
  a: Way, b: Way, at: number, upper: number | null, wet: boolean, interchange: InterchangeType | null = null,
): void {
  const keeper = keeperOf(a, b);
  const other = keeper === a ? b : a;
  const old = findMeeting(a, b, at);
  const kept = meetingsOf(keeper).filter((m) => m !== old);
  if (interchange || upper !== defaultUpper(a, b, wet)) {
    const radius = interchange === "cloverleaf" && old?.radius ? { radius: old.radius } : {};
    kept.push({ with: other.id, at, upper, ...(interchange ? { interchange } : {}), ...radius });
  }
  setMeetings(keeper, kept);
}

/** A pair of ways as one string, the same either way round: "3-7". */
export function pairKey(a: Way, b: Way): string {
  return a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
}

/** A way's name, as shown in menus: an unnamed railway's by its id; the open sea's "Open sea". */
export function wayName(r: Way): string {
  if (r.id === 0) return "Open sea";
  return r.name || `${r.type === "railway" ? "Railway" : "Way"} #${r.id}`;
}

/** How a fixed junction (see fixedJunction) meets: water by a crossing, a square on top. */
function fixedUpper(a: Way, b: Way): number | null {
  if (isWater(a) && isWater(b)) return null;
  return isWater(a) ? b.id : a.id;
}

// ---------- layers of a junction ----------

/**
 * Layers of the ways of a junction: their ids level by level, top to bottom.
 * Ways on one level meet by a crossing; a way on a higher level passes over a
 * lower one, by a bridge, or the lower one by a tunnel under water.
 */
export type Layers = number[][];

/** How a pair of ways meets: the id of the upper way, or null for a crossing. */
export type UpperOf = (a: Way, b: Way) => number | null;

/** How a and b meet in the layers. */
export function upperIn(layers: Layers, a: Way, b: Way): number | null {
  const la = layers.findIndex((level) => level.includes(a.id));
  const lb = layers.findIndex((level) => level.includes(b.id));
  if (la === lb) return null;
  return la < lb ? a.id : b.id;
}

/**
 * Level (0 = top) of each way, from how the pairs of ways meeting at the
 * junction meet; null if they contradict each other (a way above another and
 * level with it, or above itself through others).
 */
export function wayLevels(ways: Way[], pairs: [Way, Way][], upper: UpperOf):
  Map<number, number> | null {
  const parent = new Map(ways.map((w): [number, number] => [w.id, w.id]));
  const find = (id: number): number => (parent.get(id) === id ? id : find(parent.get(id)!));
  const rels = pairs.map(([a, b]) => ({ a, b, u: upper(a, b) }));
  for (const { a, b, u } of rels) {
    if (u === null) parent.set(find(a.id), find(b.id));
  }
  // Levels, as groups of ways crossing, and which lie right below which.
  const below = new Map<number, number[]>();
  const above = new Map<number, number>();
  for (const w of ways) {
    below.set(find(w.id), []);
    above.set(find(w.id), 0);
  }
  for (const { a, b, u } of rels) {
    if (u === null) continue;
    const top = find(u);
    const bottom = find(u === a.id ? b.id : a.id);
    if (top === bottom) return null;
    below.get(top)!.push(bottom);
    above.set(bottom, above.get(bottom)! + 1);
  }
  // Each level goes as deep as the longest chain of levels above it.
  const depth = new Map<number, number>();
  const ready = [...above].filter(([, n]) => n === 0).map(([c]) => c);
  ready.forEach((c) => depth.set(c, 0));
  let done = 0;
  while (ready.length > 0) {
    const c = ready.pop()!;
    done++;
    for (const d of below.get(c)!) {
      depth.set(d, Math.max(depth.get(d) ?? 0, depth.get(c)! + 1));
      above.set(d, above.get(d)! - 1);
      if (above.get(d) === 0) ready.push(d);
    }
  }
  if (done < above.size) return null;
  return new Map(ways.map((w) => [w.id, depth.get(find(w.id))!]));
}

/**
 * The pairs of ways meeting at a junction meet in a possible way: they fit in
 * layers; water meets water by a crossing and passes under a square; neither
 * a railway nor water meets another way by a crossing, nor does any way at a
 * junction with water: two bridges cannot cross over water; and at most one
 * way goes under water: there is one tunnel at most.
 */
export function validLayers(ways: Way[], pairs: [Way, Way][], upper: UpperOf): boolean {
  const withWater = ways.some(isWater);
  const rels = pairs.map(([a, b]) => ({ a, b, u: upper(a, b) }));
  for (const { a, b, u } of rels) {
    if (fixedJunction(a, b) && u !== fixedUpper(a, b)) return false;
    const levelOnly = a.type === "railway" || b.type === "railway" || isWater(a) !== isWater(b)
      || (withWater && !isWater(a));
    if (u === null && levelOnly) return false;
  }
  if (!wayLevels(ways, pairs, upper)) return false;
  // Ways under water: below a water directly, or below or level with such a way.
  const under = new Set<number>();
  const visit = (id: number) => {
    for (const { a, b, u } of rels) {
      if (a.id !== id && b.id !== id) continue;
      const other = a.id === id ? b : a;
      if ((u === id || u === null) && !isWater(other) && !under.has(other.id)) {
        under.add(other.id);
        visit(other.id);
      }
    }
  };
  for (const w of ways.filter(isWater)) visit(w.id);
  return under.size <= 1;
}

/** Every way of laying the ways in levels, top to bottom. */
function orderedPartitions(ids: number[]): Layers[] {
  if (ids.length === 0) return [[]];
  const out: Layers[] = [];
  for (let mask = 1; mask < 1 << ids.length; mask++) {
    const level = ids.filter((_, i) => (mask >> i) & 1);
    const rest = ids.filter((_, i) => !((mask >> i) & 1));
    for (const tail of orderedPartitions(rest)) out.push([level, ...tail]);
  }
  return out;
}

/**
 * The possible layers of a junction's ways (see validLayers), one per way
 * its pairs may meet: the fewest levels first. All on one level, a crossing,
 * is first if possible.
 */
export function possibleLayers(ways: Way[], pairs: [Way, Way][]): Layers[] {
  const seen = new Set<string>();
  const out: Layers[] = [];
  for (const layers of orderedPartitions(ways.map((w) => w.id))) {
    const upper: UpperOf = (a, b) => upperIn(layers, a, b);
    const key = pairs.map(([a, b]) => upper(a, b)).join();
    if (seen.has(key)) continue;
    seen.add(key);
    if (validLayers(ways, pairs, upper)) out.push(layers);
  }
  return out.sort((p, q) => p.length - q.length);
}

/** Indexes of the inner points: all curve controls, for a street drawn curved. */
export function innerIndexes(points: Point[]): number[] {
  return points.slice(1, -1).map((_, i) => i + 1);
}

function nextId(items: { id: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

export class CityMap {
  width: number;
  height: number;
  style: MapStyle = { ...DEFAULT_STYLE };
  streets: Street[] = [];
  landmarks: Landmark[] = [];
  parks: Park[] = [];
  districts: District[] = [];
  buildings: Building[] = [];
  castles: Castle[] = [];
  squares: Square[] = [];
  basins: Basin[] = [];
  seas: Sea[] = [];
  islands: Island[] = [];
  fringes: Fringe[] = [];
  grids: Grid[] = [];
  stations: Station[] = [];
  blocks: Block[] = [];
  /**
   * On a map of sea background, the water filling the canvas, under all
   * else: a sea of id 0 with no shoreline (see Sea), not an object of the
   * editor. Null on a map of land background. Set when the map is made.
   */
  openSea: Sea | null = null;
  /** The map's border, title and scale bar, one at most of each (see Border, Title and ScaleBar). */
  border: Border | null = null;
  title: Title | null = null;
  scaleBar: ScaleBar | null = null;
  /** Its atlas pages (see Page): copied by clone, so undo covers them. */
  pages: Page[] = [];
  /** What the whole-canvas page shows, set in Layout; each partial page has its own (see Page), Draw another (see Editor.isShown). */
  shown: Shown = { ...ALL_SHOWN };

  constructor(width = DEFAULT_MAP_WIDTH, height = DEFAULT_MAP_HEIGHT, seaBackground = false) {
    this.width = width;
    this.height = height;
    if (seaBackground) {
      this.openSea = {
        id: 0, name: "", type: "sea", points: [], clockwise: true,
        corners: [[0, 0], [width, 0], [width, height], [0, height]], labelDx: 0, labelDy: 0,
      };
    }
  }

  /** A deep copy, e.g. to undo changes to this one. */
  clone(): CityMap {
    // All its values are plain data: copied whole.
    return Object.assign(new CityMap(this.width, this.height), structuredClone({ ...this }));
  }

  /**
   * Drop from all pages what refers to objects no longer on the map, so that
   * an object given a deleted one's id does not take its place there.
   */
  prunePages(): void {
    const exists = (r: ObjectRef) => this.get(r.kind, r.id) !== undefined;
    for (const page of this.pages) page.labels = page.labels.filter((o) => exists(o.ref));
  }

  /**
   * Drop the pages' label positions of the street or fringe, as its own are
   * reset (it was split or merged): they no longer apply to its new course.
   */
  dropPageLabelPositions(ref: ObjectRef): void {
    for (const page of this.pages) {
      for (const o of page.labels) {
        if (o.ref.kind === ref.kind && o.ref.id === ref.id) delete o.labels;
      }
      page.labels = page.labels.filter((o) => Object.keys(o).length > 1); // more than its ref
    }
  }

  /** The objects of the kind: its list, `${kind}s` (streets, landmarks, ...). */
  items<K extends ObjectKind>(kind: K): MapObjects[K][] {
    return (this as unknown as Lists)[`${kind}s`] as MapObjects[K][];
  }

  /** Make the objects of the kind these. */
  setItems<K extends ObjectKind>(kind: K, items: MapObjects[K][]): void {
    (this as unknown as Record<keyof Lists, unknown>)[`${kind}s`] = items;
  }

  /** Remove the objects of the kind that pass the test. */
  private remove<K extends ObjectKind>(kind: K, test: (o: MapObjects[K]) => boolean): void {
    this.setItems(kind, this.items(kind).filter((o) => !test(o)));
  }

  get<K extends ObjectKind>(kind: K, id: number): MapObjects[K] | undefined {
    return this.items(kind).find((item) => item.id === id);
  }

  getStreet(id: number): Street | undefined {
    return this.get("street", id);
  }

  /** Streets, railways, waterways, squares, basins and seas, the open sea first. */
  roads(): Road[] {
    const open = this.openSea ? [this.openSea] : [];
    return [...open, ...this.streets, ...this.squares, ...this.basins, ...this.seas.filter(isWater)];
  }

  /** Islands and seashores' land: what lies over water as land. */
  lands(): Shore[] {
    return [...this.islands, ...this.seas.filter((s) => s.type === "land")];
  }

  /** The street, railway, waterway, square, basin or sea of the id. */
  getRoad(id: number): Road | undefined {
    return this.roads().find((r) => r.id === id);
  }

  /** The road or fringe of the id. */
  getWay(id: number): Way | undefined {
    return this.getRoad(id) ?? this.get("fringe", id);
  }

  /** Waterways, basins, seas, islands and seashores' land: what has shorelines. */
  shores(): Shore[] {
    return [...this.roads().filter(isWater), ...this.lands()];
  }

  /** Next id of a street, square, water, island or fringe: they share one numbering. */
  nextStreetId(): number {
    return nextId([...this.roads(), ...this.lands(), ...this.fringes]);
  }

  /**
   * A street through the points: at least 2; `controls` are the indexes of
   * the inner ones that are curve controls (see Street). Pedestrian if too
   * narrow for traffic (see mustBePedestrian).
   */
  addStreet(points: Point[], controls: number[] = [], width = this.style.streetWidth): Street {
    if (points.length < 2) throw new Error("A street needs at least 2 points");
    if (controls.some((i) => !Number.isInteger(i) || i < 1 || i > points.length - 2)) {
      throw new Error("Only inner points of a street can be curve controls");
    }
    if (points.slice(1).every(([x, y]) => x === points[0][0] && y === points[0][1])) {
      throw new Error("A street needs distinct points");
    }
    const id = this.nextStreetId();
    const street: Street = {
      id, name: `Street #${id}`, type: mustBePedestrian(width, this.style) ? "pedestrian" : "auto",
      points, controls, ring: false, width,
      labels: [0.5],
    };
    this.streets.push(street);
    return street;
  }

  /** A ring street of the box of the corners TL, TR, BR, BL (see Street). */
  addRing(corners: Point[]): Street {
    if (corners.length !== 4) throw new Error("A ring needs the 4 corners of its box");
    const ring = this.addStreet(corners);
    ring.ring = true;
    return ring;
  }

  addRailway(points: Point[]): Street {
    const railway = this.addStreet(points, innerIndexes(points), RAILWAY_WIDTH);
    railway.type = "railway";
    railway.name = "";
    return railway;
  }

  /** A waterway through the points, with the curve controls given: see addStreet and asWaterway. */
  addWaterway(points: Point[], controls: number[] = []): Street {
    return this.asWaterway(this.addStreet(points, controls));
  }

  /**
   * Make the new street a waterway, as wide as it is. Waterways not of a
   * grid are named and numbered apart from streets: "Waterway #1", ...
   */
  asWaterway(street: Street): Street {
    const number = this.streets.filter((s) => s.type === "water"
      && !this.grids.some((g) => g.streets.includes(s.id))).length + 1;
    street.type = "water";
    street.name = `Waterway #${number}`;
    return street;
  }

  /** Add a copy of the object with a new id; a street's, square's or fringe's copy meets others by default (no meetings). */
  addCopy<K extends ObjectKind>(kind: K, obj: MapObjects[K]): MapObjects[K] {
    const items = this.items(kind);
    const id = STREET_NUMBERED.includes(kind) ? this.nextStreetId() : nextId(items);
    const copy = { ...structuredClone(obj), id };
    if ("meetings" in copy) delete copy.meetings;
    items.push(copy);
    return copy;
  }

  /**
   * Landmarks are named and numbered per kind: "Church #1", "Church #2", ...
   * One with no icon has its label on it.
   */
  addLandmark(kind: LandmarkKind | IconlessKind, x: number, y: number): Landmark {
    const number = this.landmarks.filter((l) => l.kind === kind).length + 1;
    const landmark: Landmark = {
      id: nextId(this.landmarks), kind, name: `${kind} #${number}`,
      x, y, labelDx: 0, labelDy: isIconless(kind) ? 0 : LANDMARK_LABEL_OFFSET,
    };
    this.landmarks.push(landmark);
    return landmark;
  }

  addPark(points: Point[]): Park {
    const id = nextId(this.parks);
    const park: Park = { id, name: `Park #${id}`, points, labelDx: 0, labelDy: 0 };
    this.parks.push(park);
    return park;
  }

  /** A new district takes the color after the latest district's. */
  addDistrict(points: Point[]): District {
    const id = nextId(this.districts);
    const last = this.districts.at(-1);
    const color = last ? (last.color + 1) % DISTRICT_COLORS.length : 0;
    const district: District = {
      id, name: `District #${id}`, points, labelDx: 0, labelDy: 0, color,
    };
    this.districts.push(district);
    return district;
  }

  /** points: see SHAPE_KINDS and BUILDING_SHAPES; arc: of an arc (see Arc). */
  addBuilding(shape: BuildingShape, points: Point[], arc?: Arc): Building {
    const id = nextId(this.buildings);
    const building: Building = {
      id, name: `Building #${id}`, shape, points, ...(arc ? { arc } : {}), labelDx: 0, labelDy: 0, icon: null,
    };
    this.buildings.push(building);
    return building;
  }

  /** points: see SHAPE_KINDS; of a bastion castle, with its bastions. */
  addCastle(shape: CastleShape, towers: CastleTowers, points: Point[]): Castle {
    const id = nextId(this.castles);
    const castle: Castle = {
      id, name: `Castle #${id}`, shape, points, labelDx: 0, labelDy: 0, towers, protrusion: CASTLE_PROTRUSION,
    };
    this.castles.push(castle);
    return castle;
  }

  /** points: see SHAPE_KINDS; arc: of an arc (see Arc). Squares are numbered by name apart from streets. */
  addSquare(shape: ShapeKind, points: Point[], arc?: Arc): Square {
    const number = this.squares.length + 1;
    const square: Square = {
      id: this.nextStreetId(), name: `Square #${number}`, shape, points, ...(arc ? { arc } : {}),
      labelDx: 0, labelDy: 0, type: "auto", lawn: false,
    };
    this.squares.push(square);
    return square;
  }

  /**
   * points: see BASIN_SHAPES; arc: of an arc (see Arc). A bay is a basin
   * overlapping a waterway or sea (see geometry.isBay): only its name
   * differs (see basinName).
   */
  addBasin(shape: BasinShape, points: Point[], bay = false, arc?: Arc): Basin {
    const basin: Basin = {
      id: this.nextStreetId(), name: this.basinName(bay), type: "basin", shape, points, ...(arc ? { arc } : {}),
      labelDx: 0, labelDy: 0,
    };
    this.basins.push(basin);
    return basin;
  }

  /**
   * The name of a new basin, or bay: "Basin #1" or "Bay #1", numbered apart
   * from streets and from each other (basins of other names count as basins).
   */
  basinName(bay: boolean): string {
    const bays = this.basins.filter((b) => isAutoName(b.name, ["Bay"])).length;
    return bay ? `Bay #${bays + 1}` : `Basin #${this.basins.length - bays + 1}`;
  }

  /** points: see BASIN_SHAPES; arc: of an arc (see Arc). Named by type (see islandName). */
  addIsland(shape: BasinShape, points: Point[], type: IslandType = "island", arc?: Arc): Island {
    const island: Island = {
      id: this.nextStreetId(), name: this.islandName(type), type, shape,
      points, ...(arc ? { arc } : {}), labelDx: 0, labelDy: 0,
    };
    this.islands.push(island);
    return island;
  }

  /**
   * The name of a new island of the type, numbered per type, apart from
   * streets: "Island #1", "Peninsula #1", "Hill #1".
   */
  islandName(type: IslandType): string {
    return `${capitalize(type)} #${this.islands.filter((i) => i.type === type).length + 1}`;
  }

  /**
   * points: the shoreline, from and to points of the canvas edge; corners:
   * see Sea. A sea, or land on a map of sea background; numbered by name
   * per type apart from streets: "Sea #1", "Land #1".
   */
  addSea(points: Point[], clockwise: boolean, corners: Point[]): Sea {
    const type = this.openSea ? "land" : "sea";
    const number = this.seas.filter((s) => s.type === type).length + 1;
    const sea: Sea = {
      id: this.nextStreetId(), name: `${type === "land" ? "Land" : "Sea"} #${number}`, type, points,
      clockwise, corners,
      labelDx: 0, labelDy: 0,
    };
    this.seas.push(sea);
    return sea;
  }

  /**
   * A fringe of the course (see Fringe), as wide as a new street. Named and
   * numbered per type: "Quay #1", "Beach #1", ...; a thicket is nameless. A
   * quay too narrow for traffic is pedestrian (see mustBePedestrian).
   */
  addFringe(type: FringeType, course: Pick<Fringe, "from" | "to" | "via">): Fringe {
    const number = this.fringes.filter((f) => f.type === type).length + 1;
    const fringe: Fringe = {
      id: this.nextStreetId(),
      name: type === "thicket" ? "" : `${type === "quay" ? "Quay" : "Beach"} #${number}`,
      type, from: course.from, to: course.to, via: course.via,
      width: this.style.streetWidth, labels: [0.5],
      ...(type === "quay" && mustBePedestrian(this.style.streetWidth, this.style) ? { pedestrian: true } : {}),
    };
    this.fringes.push(fringe);
    return fringe;
  }

  /**
   * A street grid, or waterway grid if `water`, of the type and polygon, of
   * the default numbers of streets (see GRID_COUNTS) as wide as a new
   * street, with no streets yet: see Grid. Pedestrian if too narrow for traffic.
   */
  addGrid(type: GridType, points: Point[], water = false): Grid {
    const width = this.style.streetWidth;
    const grid: Grid = {
      id: nextId(this.grids), type, points, dx: 0, dy: 0, angle: 0, counts: [...GRID_COUNTS[type]],
      width, randomness: 0, winding: GRID_WINDING, seed: Math.floor(Math.random() * 2 ** 32),
      pedestrian: !water && mustBePedestrian(width, this.style), water, streets: [],
    };
    this.grids.push(grid);
    return grid;
  }

  /** Delete a grid, with its streets unless `separate`: then they stay, as streets of their own. */
  deleteGrid(id: number, separate = false): void {
    const grid = this.get("grid", id);
    if (!grid) return;
    this.grids = this.grids.filter((g) => g !== grid);
    if (!separate) grid.streets.forEach((s) => this.deleteStreet(s));
  }

  /**
   * A station of the box corners (see Station), with no railways yet:
   * numbered by name apart from buildings.
   */
  addStation(points: Point[], sides: 1 | 2): Station {
    const id = nextId(this.stations);
    const station: Station = {
      id, name: `Station #${id}`, points, labelDx: 0, labelDy: 0, sides, railways: [],
    };
    this.stations.push(station);
    return station;
  }

  /**
   * A nameless city block of the pattern, polygon and depth (map px; see
   * Block), of the pattern's default numbers (see BLOCK_DEFAULTS, BLOCK_GRID).
   */
  addBlock(pattern: BlockPattern, points: Point[], depth: number): Block {
    const block: Block = {
      id: nextId(this.blocks), name: "", points, labelDx: 0, labelDy: 0, pattern, chamfered: false,
      randomness: 0, seed: Math.floor(Math.random() * 2 ** 32), ...BLOCK_DEFAULTS[pattern], depth,
      rows: BLOCK_GRID[0], columns: BLOCK_GRID[1], shift: [0, 0], angle: 0,
      offset: BLOCK_OFFSET,
    };
    this.blocks.push(block);
    return block;
  }

  /** The station whose network the railway of the id is of, if any. */
  stationOf(id: number): Station | undefined {
    return this.stations.find((s) => s.railways.includes(id));
  }

  delete(ref: ObjectRef): void {
    const { kind, id } = ref;
    if (STREET_NUMBERED.includes(kind)) this.deleteStreet(id);
    else if (kind === "grid") this.deleteGrid(id);
    else {
      // A station goes with its railways.
      if (kind === "station") this.get("station", id)?.railways.forEach((r) => this.deleteStreet(r));
      this.remove(kind, (o) => o.id === id);
    }
  }

  /**
   * Remove the street, square, water, island or fringe, and how others meet
   * it (see dropMeetings). Removing water or an island removes the
   * fringes with an end on its shoreline; fringes running along it between
   * their ends lose that stretch.
   */
  deleteStreet(id: number): void {
    for (const kind of STREET_NUMBERED) this.remove(kind, (o) => o.id === id);
    this.remove("fringe", (f) => f.from.water === id || f.to.water === id);
    for (const f of this.fringes) f.via = f.via.filter(([w]) => w !== id);
    for (const g of this.grids) g.streets = g.streets.filter((s) => s !== id);
    this.dropMeetings([id]);
  }

  /** Remove the meetings of the ways of the ids (see Meeting): those they keep and those others keep with them. */
  dropMeetings(ids: number[]): void {
    for (const w of [...this.roads(), ...this.fringes]) {
      const all = meetingsOf(w);
      if (all.length === 0) continue;
      setMeetings(w, ids.includes(w.id) ? [] : all.filter((m) => !ids.includes(m.with)));
    }
  }
}
