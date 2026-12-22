/** The drawing area: shows the map and handles mouse interaction with it. */

import { type MenuItem, showContextMenu } from "./contextMenu";
import { type FormCheck, type FormField } from "./dialogs";
import {
  alignInnerCorners, areaCenter, bastionOutline, boundingBox, type Box, boxesOverlap, castleParts, closedCurvePoints,
  closeLine, defaultArc,
  convexPieces, curvePoints, edgeCorners, edgeDistance, fitSea, joinLines, type Junction, junctionKey,
  minWidth, narrowestPart, nearestEdgePoint, nearestOnPath, pathLength, type Point, pointInPolygon, pointOnPath, polygonCenter,
  projectOnPath, resizeBox, roadOutline, roadSides, rotatePoint, seaOutline, shapeBox,
  shapeFits, shapeOutline, sharedAreas, signedArea, splitLine, squareCorner, stationEnds, symmetricShape,
  turnRadius, withShapeCache, loopRadius, MIN_LOOP_RADIUS, isWet, junctionMiddle,
} from "./geometry";
import {
  blockAnglesFit, blockBuildings, blockFrame, blockMoveAllowed, blockShortfall, MAX_BLOCK_ANGLE, MIN_BLOCK_ANGLE,
  suburbanPlots,
} from "./blocks";
import {
  controlPoints, fitGrid, fitStation, freeLabelPos, labelPosAt, labelsApart, mapPoints,
  MIN_STREET_LENGTH, movableRefs, pageMap, partFrame, type PointList, shiftObject, stationPoint, stationRailways, tooShort,
  withoutPoint, withPoint,
} from "./edits";
import { curvedControls, enclosureAt } from "./enclosure";
import { fringeCourse, isBay, nearestShoreEnd, onWater, shorePoint, type ShoreRun, shoreRuns } from "./shores";
import { gridFrame } from "./grids";
import { askStreetWidth, junctionMenu, objectMenu } from "./menus";
import {
  type AnyShape, type Arc, type Basin, type BasinShape, type Block, type BlockPattern, type ShapeData,
  type Border, type Building, type BuildingShape, type Castle,
  DEFAULT_BORDER, DEFAULT_SCALE_BAR, DEFAULT_TITLE, sameSlot, type ScaleBar, type Title, type CastleShape, type CastleTowers,
  CityMap, type District, fixedJunction, type Fringe,
  type FringeType, type IslandType, isAutoName, ISLAND_NAME_KINDS,
  type Grid, type GridType, innerIndexes, isBoxShape, type Island, isWater,
  LANDMARK_LABEL_OFFSET, LANDMARK_LABEL_RANGE, type LandmarkKind, type Layers,
  type MapObjects, OBJECT_KINDS, type ObjectKind, type ObjectRef, type Page,
  type Park, type Road, type Sea, type ShoreEnd,
  setMeeting, type ShapeKind, type Square, type SquareType, type Station, type Street,
  ALL_SHOWN, type Hideable, type Shown, type IconlessKind, isIconless, upperIn, type LabelMode, defaultUpper, findMeeting, type Way,
  MAX_BLOCK_DEPTH_METERS, MIN_BUILDING_METERS, MIN_STREET_METERS, minBuildingWidth, minStreetWidth,
  mayBeBoulevard, mustBePedestrian, type InterchangeType,
} from "./model";
import {
  interchangeKey, type JunctionInterchange, junctionInterchange, type MapLayout, mapLayout, pointsAttr, renderMap, svgEl,
} from "./render";
import { type MapStyle, toPixels } from "./style";

/**
 * street: a straight street; polyline: a street of straight segments; curve:
 * a curved street; ring: a ring street; waterway: a waterway of any of these
 * shapes (see WaterwayShape); fringe: a quay, beach or thicket; grid: a street or
 * waterway grid; station: a railway network; block: a city block; landmark:
 * a landmark, or a label with no icon (see ICONLESS_KINDS); distance, length,
 * area and population: measurements (see Measurement), which change nothing.
 */
export type Tool =
  | "select" | "street" | "polyline" | "curve" | "ring" | "railway" | "landmark" | "park"
  | "district"
  | "building" | "castle" | "square" | "waterway" | "basin" | "sea" | "island" | "fringe" | "grid"
  | "station" | "block" | "distance" | "length" | "area" | "population";

/** The measuring tools: offered in Layout as in Draw, since they change nothing. */
const MEASURE_TOOLS: Tool[] = ["distance", "length", "area", "population"];

/**
 * The editor's modes. Draw: the map's shapes and names, and the settings
 * of the whole map. Layout: the active page's labels (modes, positions,
 * added and removed), border, title and scale bar, and its box; nothing
 * drawn. See docs/PLAN-ATLAS.md.
 */
export type Mode = "draw" | "layout";

/** A page is no smaller than this either way, map px. */
export const MIN_PAGE_SIZE = 50;

export const SMALL_PAGE_MESSAGE = "The box is too small for a page.";

/** The label values an object may have (see Street.labels, Park.labelDx, LabelMode). */
type Labelled = { labelMode?: LabelMode; labels?: number[]; labelDx?: number; labelDy?: number };

/**
 * A measurement shown over the map, in the editor only, until Esc, the next
 * measurement or another tool: a ruler between 2 points (the distance tool),
 * a polyline (the length tool) or a polygon (the area and population tools),
 * with its caption's lines.
 */
export interface Measurement {
  points: Point[];
  closed: boolean;
  caption: string[];
}

/**
 * What the population tool asks: the fraction of the area that residential
 * buildings cover (0 to 1), their average number of storeys, and the
 * average living space per person, m².
 */
export interface PopulationInputs {
  coverage: number;
  storeys: number;
  space: number;
}

/**
 * The population living on an area (m²) and the population density, per km²
 * (see PopulationInputs): its floor space over the living space per person.
 */
export function population(area: number, { coverage, storeys, space }: PopulationInputs):
  { people: number; density: number } {
  return { people: Math.floor((area * coverage * storeys) / space), density: ((coverage * storeys) / space) * 1e6 };
}

/** A number for a caption: with thousands separators and at most `digits` decimals. */
function formatNumber(n: number, digits = 0): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

/** Font size of a measurement's caption, screen px. */
const MEASURE_FONT_SIZE = 13;

/** Shapes of waterways: the waterway tool draws as the street tool of the shape does. */
export type WaterwayShape = "street" | "polyline" | "curve" | "ring";

/** A point of a shoreline, as a shoreline end and on the map. */
interface ShorePoint {
  end: ShoreEnd;
  point: Point;
}

export const ISLAND_QUAY_MESSAGE =
  "This island is too small for a quay: it must be wider than 2 default street widths.";

export const OTHER_SHORE_MESSAGE =
  "The two ends do not belong to the same shoreline: a fringe runs along one shoreline only.";

/**
 * Buildings, railway stations and city blocks' buildings may not overlap one
 * another, nor castles castles, nor squares squares (see clashing).
 */
export const CLASH_MESSAGES = {
  building: "Buildings cannot overlap buildings or railway stations.",
  station: "Railway stations cannot overlap buildings or other stations.",
  castle: "Castles cannot overlap.",
  square: "Squares cannot overlap.",
  block: "City blocks' buildings cannot overlap other buildings or railway stations.",
} as const;
type Shaped = keyof typeof CLASH_MESSAGES;

/** Alignments of a canvas's content when it is resized (see Editor.setCanvasSize). */
export const CANVAS_HORIZONTAL = ["left", "center", "right"] as const;
export const CANVAS_VERTICAL = ["top", "center", "bottom"] as const;
export interface CanvasAlign {
  horizontal: (typeof CANVAS_HORIZONTAL)[number];
  vertical: (typeof CANVAS_VERTICAL)[number];
}

/** A canvas resize refused: a seashore's shoreline ends on the edge that would gain blank space. */
export const CANVAS_SEASHORE_MESSAGE = (edge: string) =>
  `A seashore's shoreline ends on the ${edge} edge: the canvas cannot gain blank space there. Choose another alignment.`;

/** A building drawn or changed narrower than a building may be (see minBuildingWidth), refused. */
export const NARROW_BUILDING_MESSAGE = `No building, nor an arm of one, is narrower than ${MIN_BUILDING_METERS} m.`;

export const LABEL_OVERLAP_MESSAGE = "There is no room for another label anywhere along it: labels cannot overlap.";

/** Deleting and inserting points (see Editor.deletePoint, insertPoint), refused. */
export const FEW_POINTS_MESSAGE = "A line keeps at least 2 points, a polygon 3: this point cannot be deleted.";
export const FIXED_POINT_MESSAGE =
  "A shoreline's ends, on the canvas edge, and a railway's end at its station cannot be deleted.";
export const CLOSE_POINTS_MESSAGE = "Two points of a line or polygon cannot be this close.";
export const POINT_SHAPE_MESSAGE = "The shape this would give is not allowed.";

/** A double click this close (screen px) to a polygon's outline puts a point in there (see Editor.insertPoint). */
const POINT_REACH = 8;

/** New water may not lie all on water, nor new land all on land (see Editor.wrongSurface). */
export const SURFACE_MESSAGES = {
  water: "Water cannot be drawn with all its points on water.",
  land: "Land cannot be drawn with all its points on land.",
} as const;

/** The title and scale bar may not take the same place (see model.sameSlot). */
export const SLOT_MESSAGES = {
  title: "The scale bar already takes this place: the title cannot be placed there.",
  scaleBar: "The title already takes this place: the scale bar cannot be placed there.",
} as const;

/**
 * The points of a seashore's shoreline tested for the surface it lies on
 * (see Editor.wrongSurface): its points but the ends, on the canvas edge;
 * for a straight shoreline, its middle.
 */
function seaInnerPoints(points: Point[]): Point[] {
  const [a, b] = [points[0], points[points.length - 1]];
  return points.length > 2 ? points.slice(1, -1) : [[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]];
}

function isShaped(kind: ObjectKind): kind is Shaped {
  return kind in CLASH_MESSAGES;
}

/**
 * Objects of these kinds may not overlap: of one kind, or buildings,
 * stations and blocks (their buildings) of any of these kinds.
 */
function clashing(a: Shaped, b: Shaped): boolean {
  const solid = (k: Shaped) => (k === "station" || k === "block" ? "building" : k);
  return solid(a) === solid(b);
}

/** A building, castle, square, station or block, as far as its overlapping others goes. */
type ShapedLike = Pick<Building | Square, "shape" | "points" | "arc">
  | Pick<Castle, "shape" | "points" | "towers" | "protrusion"> | Block;
/** A building, castle, square, station or block of the map or to be added, and its kind. */
interface ShapedItem {
  kind: Shaped;
  obj: ShapedLike;
}
/** The building, castle, square, station or block, as far as overlapping goes. */
function shapedItem<K extends Shaped>(kind: K, obj: MapObjects[K]): ShapedItem {
  return { kind, obj: "shape" in obj || "pattern" in obj ? obj : { shape: "rectangle", points: obj.points } };
}

/** A copy of an object, for the clipboard; of a railway station, with copies of its railways. */
interface Copied {
  kind: ObjectKind;
  obj: MapObjects[ObjectKind];
  railways: Street[];
}

/** Step of the search for a free place for pasted buildings, castles, squares or stations, map px. */
const PLACE_STEP = 5;

/**
 * The polygons of a building or square (its outline), of a castle with its
 * towers, or of a block's buildings (convex pieces of them, as the map's
 * style lays them out: see blockBuildings).
 */
function shapedParts(o: ShapedLike, st: MapStyle): Point[][] {
  if ("pattern" in o) return blockBuildings(o, st).flatMap((b) => b.pieces);
  return "towers" in o ? castleParts(o) : [shapeOutline(o)];
}

export type Selection =
  | ObjectRef
  /** An object's label; of a street or fringe, `index` picks one of its labels (see Street.labels), else all. */
  | { kind: "label"; of: ObjectKind; id: number; index?: number }
  /** A junction, by the ids of its ways, ascending. */
  | { kind: "junction"; ids: number[] }
  /** A cloverleaf, by its key (see render.interchangeKey): resized by its handle. */
  | { kind: "interchange"; key: string }
  /** Streets, railways, waterways and fringes picked by Ctrl+click, in that order. */
  | { kind: "multi"; refs: ObjectRef[] }
  /** Objects selected by Select all or a box, to be moved together; nothing else (see movableRefs). */
  | { kind: "group"; refs: ObjectRef[] }
  | null;

/** What can be merged with what: streets, railways, waterways, and fringes of one type. */
type Family = "street" | "railway" | "waterway" | FringeType;

/**
 * Shorter streets and polygon edges are taken for a double click or a shaky
 * click, and ignored.
/** A click this close (map px) to the first vertex of a park or district closes it. */
export const CLOSE_DISTANCE = 8;
/** A click this close (map px) to the canvas edge ends the shoreline of a sea being drawn. */
export const EDGE_SNAP = 15;
/** Radius of the control points of a selected object, map px. */
const HANDLE_RADIUS = 5;
/** Number of changes that can be undone. */
const UNDO_LIMIT = 200;
/** Mouse travel (screen px) that turns a press into a drag. */
const DRAG_THRESHOLD = 3;
/** A pasted copy is placed this far right and down of the object copied, map px. */
export const PASTE_OFFSET = 20;
/** Length of a new railway of a railway network, map px. */
const STATION_RAILWAY_LENGTH = 80;
/** Most railways on one side of a railway station. */
export const MAX_STATION_RAILWAYS = 10;
/** A point this close (screen px) to a node of the shown coordinate grid is moved onto it. */
const GRID_SNAP = 8;
/** Rotate in 15° steps (Edit > Preferences): the step, radians. */
const ROTATE_STEP = Math.PI / 12;
/** Most the view zooms in: times the normal size. */
export const MAX_ZOOM = 5;
/** Each zoom in or out step adds or takes this to the zoom: 10 % of the normal size. */
export const ZOOM_STEP = 0.1;
/**
 * Wheel travel of one zoom step, in px of WheelEvent.deltaY: a notch of a
 * mouse wheel (100 px in Chrome and Edge; 3 lines in Firefox, see wheelPixels).
 */
const WHEEL_STEP = 100;
/**
 * A zoom step scales the picture at once; it is drawn anew at the zoom once
 * no step has come for this long, ms (see setZoom).
 */
const ZOOM_REDRAW_DELAY = 150;
/** Shapes smaller than this on screen (px) are hidden, with their labels and icons. */
export const MIN_SHOWN_SIZE = 5;
/** Padding of the workspace around the canvas, screen px (see ui.css). */
const WORKSPACE_PADDING = 16;

/** Kinds of objects drawn as areas: hidden in the view once too small on screen (see viewMap). */
const AREA_KINDS = [
  "park", "district", "building", "castle", "square", "basin", "sea", "island", "station", "block",
] as const;

const OBJECT_SELECTOR = OBJECT_KINDS.map((kind) => `[data-${kind}]`).join(",");

function sameRef(a: ObjectRef, b: ObjectRef): boolean {
  return a.kind === b.kind && a.id === b.id;
}

/** Points this close (map px) are one: a vertex shared by districts. */
const SAME_POINT = 1e-6;

function samePoint(p: Point, q: Point): boolean {
  return Math.hypot(p[0] - q[0], p[1] - q[1]) < SAME_POINT;
}

/** p and q are vertices next to each other along the closed polygon. */
function ringAdjacent(ring: Point[], p: Point, q: Point): boolean {
  const n = ring.length;
  return ring.some((v, i) => samePoint(v, p)
    && (samePoint(ring[(i + 1) % n], q) || samePoint(ring[(i + n - 1) % n], q)));
}

/** WheelEvent.deltaY in px: lines (Firefox) and pages converted, a notch of 3 lines being WHEEL_STEP. */
function wheelPixels(e: WheelEvent): number {
  return e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_STEP / 3
    : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? WHEEL_STEP * 3 : 1);
}

/** Panning the view by dragging (see startPan): where the mouse was pressed, and the scroll then. */
interface Pan {
  x: number;
  y: number;
  left: number;
  top: number;
}

interface Drag {
  /** Window point where the mouse was pressed. */
  x: number;
  y: number;
  /** Map point of the latest drag step; null until the mouse has moved far enough. */
  last: Point | null;
  /** One step of the drag; returns false if the move was refused. */
  move: (from: Point, to: Point) => boolean;
  /** Runs if the mouse is released without dragging. */
  click?: () => void;
  /**
   * Runs when the mouse is released after dragging. A drag that has it only
   * selects (a box): it changes nothing, so it saves no undo state.
   */
  end?: () => void;
}

export class Editor {
  map = new CityMap();
  dirty = false;
  /** Points placed of the street, railway, park or district being drawn. */
  pending: Point[] = [];
  /** Kind of landmark the landmark tool places: of an icon, or none. */
  landmarkKind: LandmarkKind | IconlessKind = "Monument";
  /**
   * Shape the building, square, basin and island tools draw; a curved
   * polygon is chosen for basins and islands only, an L-, T- or H-shape for
   * buildings only.
   */
  shapeKind: AnyShape = "rectangle";
  /** What the castle tool puts at the corners. */
  castleTowers: CastleTowers = "bastion";
  /** Shape of waterway the waterway tool draws. */
  waterwayShape: WaterwayShape = "curve";
  /** Type of fringe the fringe tool draws. */
  fringeType: FringeType = "quay";
  /** Type of grid the grid tool draws. */
  gridType: GridType = "rectangular";
  /** The grid tool draws waterway grids, or else street grids. */
  gridWater = false;
  /** Pattern of city block the block tool draws. */
  blockPattern: BlockPattern = "perimeter";
  /** The block tool draws a rectangle by 2 corners, or else a polygon by its vertices. */
  blockRectangle = false;
  private currentSelection: Selection = null;
  /**
   * The box last dragged over empty canvas (map px, within the canvas), shown
   * until the selection or the map changes: the area Layout > New page from selection takes.
   */
  selectionBox: Box | null = null;
  /** What Draw shows (see isShown): a setting of the view, not saved. */
  private drawShown: Shown = { ...ALL_SHOWN };
  /** Scale of the view: screen px per map px. Shapes scale; labels and icons do not. */
  zoom = 1;
  /** View > Hide/show > Coordinate grid: shown over the map, in the editor only (in Draw). */
  coordinateGrid = false;
  /** Spacing of the coordinate grid, map px. */
  coordinateSpacing = 50;
  /**
   * Rotate in 15° steps (Edit > Preferences): a right-drag turns an object by whole steps
   * of ROTATE_STEP from where it was when the drag began.
   */
  rotateSteps = false;
  /** Called after every change of the map, the tool or the drawing state. */
  onChange: () => void = () => {};
  /**
   * Asks for the level of each way of a junction (1 = top); resolves to the
   * numbers, or null if cancelled. Set by the application.
   */
  askLevels: (ways: { name: string; level: number }[]) => Promise<number[] | null> =
    async () => null;
  /**
   * Asks the railways of a new railway network: from one side or both, and
   * how many on each side; resolves to them, or null if cancelled. Set by
   * the application.
   */
  askStation: () => Promise<{ sides: 1 | 2; count: number } | null> = async () => null;
  /** Asks the border's settings, starting from these; null if cancelled. Set by the application. */
  askBorder: (border: Border) => Promise<Border | null> = async () => null;
  /** Asks the title's settings, starting from these; null if cancelled. Set by the application. */
  askTitle: (title: Title) => Promise<Title | null> = async () => null;
  /** Asks the scale bar's settings, starting from these; null if cancelled. Set by the application. */
  askScaleBar: (scaleBar: ScaleBar) => Promise<ScaleBar | null> = async () => null;
  /** Asks what the population tool needs; null if cancelled. Set by the application. */
  askPopulation: () => Promise<PopulationInputs | null> = async () => null;
  /**
   * Asks one value, a number if `number`, starting from `value`: resolves to
   * the text entered, or null if cancelled. Set by the application.
   */
  ask: (label: string, value: string, number?: boolean) => Promise<string | null> = async () => null;
  /**
   * Asks the values of a form (see dialogs.showForm): resolves to them, or
   * null if cancelled. Set by the application.
   */
  askForm: (title: string, fields: FormField[], check?: FormCheck) => Promise<string[] | null> = async () => null;
  /**
   * Tells something, such as why something was refused, without stopping
   * the work (the application shows it as a notice). Set by the application.
   */
  tell: (message: string) => void = () => {};
  /** The measurement shown, if any. */
  measurement: Measurement | null = null;

  private readonly host: HTMLElement;
  private currentTool: Tool = "street";
  private currentMode: Mode = "draw";
  /** The id of the active page (see page); null: the whole-canvas page. */
  private pageId: number | null = null;
  /**
   * In Layout on a partial page: its picture as drawn (see edits.pageMap), at
   * the page's own canvas. Its objects' label values are what the page shows,
   * and are changed there, then kept as the page's (see keepLabels).
   */
  private pageCopy: CityMap | null = null;
  private svg!: SVGSVGElement;
  /** Dashed line through the points placed, to the mouse. */
  private preview: SVGPolylineElement | null = null;
  /** The curve so far, when drawing a curved street or railway. */
  private previewCurve: SVGPolylineElement | null = null;
  private drag: Drag | null = null;
  private pan: Pan | null = null;
  /** Space is held: the left button pans the view (see holdSpace). */
  private spaceHeld = false;
  /** Wheel travel not yet turned into whole zoom steps (see onWheel). */
  private wheelTravel = 0;
  /** The map has changed during the current drag since it was drawn (see changed). */
  private stale = false;
  /** The redraw at the zoom, pending after zoom steps (see setZoom). */
  private zoomRedraw: ReturnType<typeof setTimeout> | undefined;
  /**
   * The layout of the map as last drawn, and which shapes it was laid out
   * from (see drawView): kept while only the zoom changes.
   */
  private kept: { shapes: string; layout: MapLayout } | null = null;
  /** During a drag, the dragged objects drawn as they are now (see showDragged). */
  private dragPreview: SVGGElement | SVGSVGElement | null = null;
  /** The editor's marks over the map (see redrawMarks). */
  private marks: SVGGElement | null = null;
  /** Alt is held at the latest click or mouse move: no snapping to the coordinate grid. */
  private noGridSnap = false;
  /**
   * The control point under the mouse at its latest move, moved by the arrow
   * keys (see nudge). It stays when the point moves away from under the
   * resting mouse, so the keys go on moving it.
   */
  private hovered: { ref: ObjectRef; index: number } | null = null;
  /** Where the mouse was last over the drawing area, window px (see renameDrawn). */
  private mouseAt: Point = [0, 0];
  /** The junctions of the map as drawn. */
  junctions: Junction[] = [];
  /** The map as last laid out (see render.mapLayout): how its ways meet at its junctions, their interchanges. */
  private layout: MapLayout | null = null;
  /** The runs of the merged shorelines of the map as drawn (see shoreRuns). */
  private runs: ShoreRun[] = [];

  /** How a and b meet at the junction, of the map as drawn (see MapLayout.upper). */
  upperAt(j: Junction, a: Way, b: Way): number | null {
    return this.layout ? this.layout.upper(j, a, b) : defaultUpper(a, b, isWet(j));
  }
  /** A step of the current drag was refused because buildings or squares would overlap. */
  private clashed: Shaped | null = null;
  /** Copies of the objects copied last: one object, or a group. */
  private clipboard: Copied[] | null = null;
  /** Closes the open name editor, saving its text if commit is true. */
  private endNameEdit: ((commit: boolean) => void) | null = null;
  /** The map as it was before each change: older first. */
  private undoStack: CityMap[] = [];
  private redoStack: CityMap[] = [];
  /** Within asOneStep: open, the map not yet saved for undo; saved, it is. */
  private oneStep: "open" | "saved" | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
    host.dataset.tool = this.currentTool;
    host.dataset.mode = this.currentMode;
    host.addEventListener("click", (e) => this.onClick(e));
    host.addEventListener("dblclick", () => {
      if (!this.spaceHeld) this.finishDrawing(); // a double click to pan
    });
    host.addEventListener("mousedown", (e) => this.onMouseDown(e));
    host.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    host.addEventListener("mousemove", (e) => this.onMouseMove(e));
    host.addEventListener("mouseleave", () => { this.hovered = null; });
    host.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    document.addEventListener("mousemove", (e) => this.onDragMove(e));
    document.addEventListener("mouseup", () => this.onDragEnd());
    // Caught first, before the press is handled anywhere (see dropMissedDrag).
    document.addEventListener("mousedown", () => this.dropMissedDrag(), true);
    this.redraw();
  }

  get selection(): Selection {
    return this.currentSelection;
  }

  /** A new selection drops the selection box (see selectionBox). */
  set selection(selection: Selection) {
    this.currentSelection = selection;
    this.selectionBox = null;
  }

  get tool(): Tool {
    return this.currentTool;
  }

  /** A drawing tool is refused in Layout: there, only Select and the measuring tools. */
  set tool(tool: Tool) {
    if (this.currentMode === "layout" && tool !== "select" && !MEASURE_TOOLS.includes(tool)) return;
    this.currentTool = tool;
    this.host.dataset.tool = tool;
    this.pending = [];
    this.selection = null;
    this.measurement = null;
    this.redraw();
  }

  /**
   * Edit `map` from now on (File > New, Open), shown at the normal size from
   * its top left corner; in Layout, its whole-canvas page.
   */
  setMap(map: CityMap): void {
    this.endNameEdit?.(false);
    this.map = map;
    this.pageId = null;
    this.dirty = false;
    this.pending = [];
    this.selection = null;
    this.measurement = null;
    this.undoStack = [];
    this.redoStack = [];
    this.zoom = 1;
    this.redraw();
    this.host.scrollLeft = 0;
    this.host.scrollTop = 0;
  }

  // ---------- modes and pages ----------

  get mode(): Mode {
    return this.currentMode;
  }

  /**
   * Work in Draw or Layout (see Mode), with the Select tool, nothing
   * selected. The active page stays, for the next time in Layout.
   */
  setMode(mode: Mode): void {
    if (mode === this.currentMode) return;
    this.endNameEdit?.(true);
    this.currentMode = mode;
    this.host.dataset.mode = mode;
    this.tool = "select";
  }

  /** The active page: shown, and changed, in Layout; null for the whole-canvas page (the map's own). */
  get page(): Page | null {
    return this.map.pages.find((p) => p.id === this.pageId) ?? null;
  }

  /** The active partial page, in Layout; null in Draw, and on the whole-canvas page. */
  private get layoutPage(): Page | null {
    return this.currentMode === "layout" ? this.page : null;
  }

  /** The partial pages in the order of the Layout menu: by name, numbers by their value. */
  get pages(): Page[] {
    return this.map.pages.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /** Make the page of the id active, or (null) the whole-canvas page; nothing selected. */
  setPage(id: number | null): void {
    this.pageId = this.map.pages.some((p) => p.id === id) ? id : null;
    this.selection = null;
    this.redraw();
  }

  /** PgUp, PgDown: make the previous (-1) or next (1) page active, the whole-canvas page first. */
  stepPage(step: number): void {
    const order = [null, ...this.pages.map((p) => p.id)];
    const i = order.indexOf(this.page?.id ?? null);
    const next = order[Math.min(order.length - 1, Math.max(0, i + step))];
    if (next !== this.page?.id) this.setPage(next);
  }

  /** The active page's part of the canvas, map px: the whole canvas for the whole-canvas page. */
  get pageBox(): Box {
    return this.page?.box ?? [0, 0, this.map.width, this.map.height];
  }

  /**
   * Layout > New page from selection (Alt+S, or the selection box's menu), in
   * Layout: a page of the selection box (see selectionBox), rounded outwards
   * to whole px, with the map's border, title and scale bar, scaled to its
   * width (see edits.partFrame), showing what the whole-canvas page does,
   * and no label values of its own, named
   * "Page n" by its id; it is made active. One undo step. A box smaller than
   * MIN_PAGE_SIZE either way is refused, with a message.
   */
  newPage(): void {
    const box = this.selectionBox;
    if (this.currentMode !== "layout" || !box) return;
    const [x1, y1, x2, y2] = [Math.floor(box[0]), Math.floor(box[1]), Math.ceil(box[2]), Math.ceil(box[3])];
    if (x2 - x1 < MIN_PAGE_SIZE || y2 - y1 < MIN_PAGE_SIZE) {
      this.tell(SMALL_PAGE_MESSAGE);
      return;
    }
    this.saveUndo();
    const id = this.map.pages.reduce((max, p) => Math.max(max, p.id), 0) + 1;
    this.map.pages.push({
      id, name: `Page ${id}`, box: [x1, y1, x2, y2], ...partFrame(this.map, x2 - x1), labels: [],
      shown: { ...this.map.shown },
    });
    this.pageId = id;
    this.selection = null;
    this.changed();
  }

  /** Delete page (the page's right-click menu), in Layout: the active partial page goes; the whole-canvas page is active. One undo step. */
  deletePage(): void {
    const page = this.layoutPage;
    if (!page) return;
    this.saveUndo();
    this.map.pages = this.map.pages.filter((p) => p !== page);
    this.pageId = null;
    this.selection = null;
    this.changed();
  }

  /**
   * A click in Layout, not on a label: the smallest partial page containing
   * map point p is made active; outside every one, the whole-canvas page.
   */
  private activatePageAt([x, y]: Point): void {
    const area = (p: Page) => (p.box[2] - p.box[0]) * (p.box[3] - p.box[1]);
    const page = this.map.pages
      .filter(({ box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3])
      .reduce<Page | null>((best, p) => (best && area(best) <= area(p) ? best : p), null);
    if ((page?.id ?? null) !== (this.page?.id ?? null)) this.setPage(page?.id ?? null);
  }

  /**
   * Dragging a corner of the active partial page (`index`: top left, top
   * right, bottom right, bottom left) resizes it, the opposite corner fixed,
   * within the canvas, no smaller than MIN_PAGE_SIZE either way; with
   * `keepRatio` (Ctrl), keeping its proportions. Its label values stay. Only
   * the marks are drawn anew on the way; the page, once the drag ends.
   */
  private resizePage(index: number, keepRatio: boolean): Drag["move"] {
    const [x1, y1, x2, y2] = this.page!.box;
    const corners: Point[] = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
    const [ox, oy] = corners[(index + 2) % 4];
    // Directions from the fixed corner to the dragged one.
    const sx = index === 1 || index === 2 ? 1 : -1;
    const sy = index >= 2 ? 1 : -1;
    const [w0, h0] = [x2 - x1, y2 - y1];
    const maxW = sx > 0 ? this.map.width - ox : ox;
    const maxH = sy > 0 ? this.map.height - oy : oy;
    let want = corners[index]; // where the mouse has taken the corner
    return (from, to) => {
      const page = this.page;
      if (!page) return false;
      want = [want[0] + to[0] - from[0], want[1] + to[1] - from[1]];
      let w = Math.min(maxW, Math.max(MIN_PAGE_SIZE, sx * (want[0] - ox)));
      let h = Math.min(maxH, Math.max(MIN_PAGE_SIZE, sy * (want[1] - oy)));
      if (keepRatio) {
        const least = Math.max(MIN_PAGE_SIZE / w0, MIN_PAGE_SIZE / h0);
        const s = Math.min(maxW / w0, maxH / h0, Math.max(least, w / w0, h / h0));
        [w, h] = [w0 * s, h0 * s];
      }
      const [cx, cy] = [ox + sx * w, oy + sy * h];
      page.box = [Math.min(ox, cx), Math.min(oy, cy), Math.max(ox, cx), Math.max(oy, cy)];
      this.dirty = true;
      this.stale = true; // drawn anew when the drag ends
      this.redrawMarks();
      return true;
    };
  }

  /**
   * In Layout, the active page's corners, to resize it by, and the other
   * pages' outlines, dashed; the active partial page's outline, solid.
   */
  private addPageMarks(): void {
    if (this.currentMode !== "layout") return;
    const active = this.page;
    for (const p of this.map.pages) {
      const [x1, y1, x2, y2] = p.box;
      this.marks!.append(svgEl(document, "rect", {
        class: p === active ? "page-frame active" : "page-frame", x: x1, y: y1, width: x2 - x1, height: y2 - y1,
      }));
    }
    if (!active) return;
    const [x1, y1, x2, y2] = active.box;
    ([[x1, y1], [x2, y1], [x2, y2], [x1, y2]] as Point[]).forEach(([x, y], i) => this.marks!.append(
      svgEl(document, "circle", { class: "page-handle", "data-corner": i, cx: x, cy: y, r: HANDLE_RADIUS / this.zoom })));
  }

  /**
   * In Layout on a partial page: its picture (see edits.pageMap) drawn over
   * the master at its box, the canvas outside it dimmed. Its objects carry
   * the master's ids, so a click on one finds the master's object. The
   * master's labels are taken away: labels are the page's, and the master's
   * would show again outside it.
   */
  private addPagePicture(page: Page): void {
    const [x1, y1, x2, y2] = page.box;
    this.svg.querySelector(":scope > g.labels")?.remove();
    const copy = pageMap(this.map, page);
    this.pageCopy = copy;
    const picture = withShapeCache(() => renderMap(document, this.viewMap(undefined, copy), this.zoom, undefined, "page-"));
    picture.setAttribute("x", String(x1));
    picture.setAttribute("y", String(y1));
    picture.classList.add("page-picture");
    const { width, height } = this.map;
    this.svg.append(picture, svgEl(document, "path", {
      class: "page-dim", "fill-rule": "evenodd", d: `M0 0H${width}V${height}H0ZM${x1} ${y1}H${x2}V${y2}H${x1}Z`,
    }));
  }

  // ---------- labels per page ----------

  /**
   * Where the label values of objects are changed, in Layout: on the
   * whole-canvas page, the map itself; on a partial page, its picture (see
   * pageCopy), its points shifted by the page's corner from the map's.
   */
  private labelScope(): { map: CityMap; shift: Point; runs?: ShoreRun[] } {
    const page = this.layoutPage;
    if (!page || !this.pageCopy) return { map: this.map, shift: [0, 0], runs: this.runs };
    return { map: this.pageCopy, shift: [page.box[0], page.box[1]] };
  }

  /**
   * The object as its labels are on the active page: the map's, or on a
   * partial page in Layout, its picture's; undefined if not on it.
   */
  labelled(ref: ObjectRef): MapObjects[ObjectKind] | undefined {
    return this.labelScope().map.get(ref.kind, ref.id);
  }

  /**
   * On a partial page, keep the object's label values changed in its
   * picture (see labelScope) as the page's own: its positions along it, its
   * offset, its mode (automatic kept as null), or a district's opacity. On
   * the whole-canvas page they were changed in the map itself.
   */
  private keepLabels(ref: ObjectRef, what: "labels" | "offset" | "labelMode" | "opacity"): void {
    const page = this.layoutPage;
    const obj = this.pageCopy?.get(ref.kind, ref.id) as (Labelled & { opacity?: number }) | undefined;
    if (!page || !obj) return;
    let o = page.labels.find((l) => sameRef(l.ref, ref));
    if (!o) page.labels.push(o = { ref: { kind: ref.kind, id: ref.id } });
    if (what === "labels") o.labels = [...obj.labels!];
    else if (what === "offset") [o.labelDx, o.labelDy] = [obj.labelDx!, obj.labelDy!];
    else if (what === "opacity") o.opacity = obj.opacity;
    else o.labelMode = obj.labelMode ?? null;
    // An opacity of its own taken away: an entry left with its ref only goes.
    if (o.opacity === undefined) delete o.opacity;
    if (Object.keys(o).length === 1) page.labels = page.labels.filter((l) => l !== o);
  }

  /**
   * A district's Opacity… (its menu in Layout): its fill's opacity, 0 to 1,
   * on the active page (see labelScope), or (undefined) none of its own
   * there, so the map's district opacity (Map settings). One undo step.
   */
  setOpacity(ref: ObjectRef, opacity: number | undefined): void {
    const d = this.currentMode === "layout" && ref.kind === "district"
      ? this.labelled(ref) as District | undefined : undefined;
    if (!d || d.opacity === opacity) return;
    this.saveUndo();
    if (opacity === undefined) delete d.opacity;
    else d.opacity = opacity;
    this.keepLabels(ref, "opacity");
    this.changed();
  }

  /**
   * Draw the map anew, with the editor's marks over it (see redrawMarks):
   * after it changed, or the view did. In Layout on a partial page, the page
   * over it (see addPagePicture).
   */
  redraw(): void {
    this.kept = null;
    this.drawView();
  }

  /**
   * Draw the map anew as redraw does, but laid out as last drawn if the
   * map has not changed since and the same shapes are shown: enough when
   * only the zoom changed, which changes only which shapes are too small to
   * show (see viewMap).
   */
  private drawView(): void {
    clearTimeout(this.zoomRedraw);
    this.zoomRedraw = undefined;
    if (this.stale) this.kept = null; // changed during a drag, not drawn since
    this.stale = false;
    this.dragPreview = null;
    const view = this.viewMap();
    const shapes = [view.streets, ...AREA_KINDS.map((k) => view.items(k)), view.fringes]
      .map((list) => list.map((o) => o.id).join(",")).join(";");
    // Laid out and drawn with the shapes' outlines and pieces computed once (see withShapeCache).
    const layout = withShapeCache(() => {
      if (this.kept?.shapes !== shapes) this.kept = { shapes, layout: mapLayout(view) };
      this.svg = renderMap(document, view, this.zoom, this.kept.layout, "", this.currentMode === "layout");
      return this.kept.layout;
    });
    this.addJunctionAreas(layout);
    const page = this.layoutPage;
    this.pageCopy = null;
    if (page) this.addPagePicture(page);
    this.applyZoom();
    this.marks = null;
    this.host.replaceChildren(this.svg);
    this.redrawMarks();
  }

  /**
   * Draw anew only the editor's marks over the map as drawn: the selection,
   * handles, snap vertices, coordinate grid, selection box, measurement and
   * the preview of what is being drawn. Enough when only these changed: the
   * selection, the tool, the points placed.
   */
  private redrawMarks(): void {
    this.svg.querySelectorAll(".selected").forEach((el) => el.classList.remove("selected"));
    this.marks?.remove();
    this.marks = svgEl(document, "g", { class: "marks" });
    this.svg.append(this.marks);
    this.markSelection();
    this.addHandles();
    this.addSnapVertices();
    this.addCoordinateGrid();
    this.addPageMarks();
    this.addSelectionBox();
    this.addMeasurement();
    this.preview = null;
    this.previewCurve = null;
    if (this.pending.length > 0) {
      this.preview = svgEl(document, "polyline", { class: "preview" });
      this.marks.append(this.preview);
      if (this.drawsCurve || this.currentTool === "sea" || this.drawsCurvedPolygon) {
        this.previewCurve = svgEl(document, "polyline", { class: "preview curve" });
        this.marks.append(this.previewCurve);
      }
      this.showPreview(this.pending);
    }
    this.onChange();
  }

  // ---------- zoom ----------

  /** The zoom at which the whole canvas fits the workspace; 1 if the workspace has no size. */
  private get fitZoom(): number {
    const width = this.host.clientWidth - 2 * WORKSPACE_PADDING;
    const height = this.host.clientHeight - 2 * WORKSPACE_PADDING;
    if (width <= 0 || height <= 0) return 1;
    return Math.min(width / this.map.width, height / this.map.height);
  }

  /** View > Zoom > Full canvas: the whole canvas fills the workspace. */
  zoomFull(): void {
    this.setZoom(this.fitZoom);
  }

  /**
   * Zoom in or out by `steps` steps of ZOOM_STEP, keeping in place the map
   * point at the window point `at` (the mouse), or else the middle of the
   * view: in up to MAX_ZOOM, out down to the full canvas or the normal size,
   * whichever is smaller. The steps go through whole multiples of ZOOM_STEP:
   * from a zoom between two (the full canvas), the first step goes to the
   * next one in its direction. The picture is scaled at once and drawn anew
   * at the zoom once the steps stop (see setZoom).
   */
  zoomBy(steps: number, at?: Point): void {
    const level = this.zoom / ZOOM_STEP;
    const from = steps > 0 ? Math.floor(level + 1e-6) : Math.ceil(level - 1e-6);
    this.setZoom(Math.round(from + steps) * ZOOM_STEP, at);
  }

  /**
   * Zoom to `zoom`, within the limits, keeping the map point at the window
   * point `at`, or else the middle of the view, in place. The picture as
   * drawn is scaled at once, its labels and icons with it; it is drawn anew
   * at the zoom (see drawView) when no other step has come for
   * ZOOM_REDRAW_DELAY, so that fast steps (a wheel spun, a key held) cost
   * one drawing, not one each.
   */
  private setZoom(zoom: number, at?: Point): void {
    const z = Math.min(MAX_ZOOM, Math.max(Math.min(this.fitZoom, 1), zoom));
    if (Math.abs(z - this.zoom) < 1e-9) return;
    const host = this.host;
    // The point kept in place, in px from the workspace's top left corner, and on the map.
    const rect = host.getBoundingClientRect();
    const ax = at ? at[0] - rect.left - host.clientLeft : host.clientWidth / 2;
    const ay = at ? at[1] - rect.top - host.clientTop : host.clientHeight / 2;
    const mx = (host.scrollLeft + ax - WORKSPACE_PADDING) / this.zoom;
    const my = (host.scrollTop + ay - WORKSPACE_PADDING) / this.zoom;
    this.zoom = z;
    this.svg.setAttribute("width", String(this.map.width * z));
    this.svg.setAttribute("height", String(this.map.height * z));
    host.scrollLeft = mx * z + WORKSPACE_PADDING - ax;
    host.scrollTop = my * z + WORKSPACE_PADDING - ay;
    clearTimeout(this.zoomRedraw);
    this.zoomRedraw = setTimeout(() => this.drawView(), ZOOM_REDRAW_DELAY);
  }

  /**
   * The mouse wheel zooms around the mouse (see zoomBy), a step per notch,
   * a touchpad's small travels added up to whole steps. Shift+wheel is left to
   * the browser, which scrolls sideways.
   */
  private onWheel(e: WheelEvent): void {
    if (e.shiftKey) return;
    e.preventDefault(); // not scrolling, nor the browser's own zoom (Ctrl+wheel, a pinch)
    this.wheelTravel -= wheelPixels(e);
    const steps = Math.trunc(this.wheelTravel / WHEEL_STEP);
    if (steps === 0) return;
    this.wheelTravel -= steps * WHEEL_STEP;
    this.zoomBy(steps, [e.clientX, e.clientY]);
  }

  /**
   * Space is pressed (`held`) or released: while it is held, the left button
   * pans the view, whatever the tool (see startPan).
   */
  holdSpace(held: boolean): void {
    this.spaceHeld = held;
    this.host.classList.toggle("pan-ready", held);
  }

  /**
   * The middle button, or the left one while Space is held, drags the view:
   * any tool, a drawing in progress keeping its points.
   */
  private startPan(e: MouseEvent): void {
    e.preventDefault(); // not the browser's autoscroll (middle button), nor text selection
    this.pan = { x: e.clientX, y: e.clientY, left: this.host.scrollLeft, top: this.host.scrollTop };
    this.host.classList.add("panning");
  }

  /**
   * The map as the view shows it, at the zoom: its labels laid out in the
   * font size the screen shows, so they keep their size; its shapes shrunk
   * by zooming out below MIN_SHOWN_SIZE on screen left out, with their labels
   * and icons, so that they meet nothing either; and fringes along water left
   * out. A landmark's label keeps its distance from the icon on screen. Its
   * objects are the map's, not copies (but landmarks): it is only drawn, never changed.
   * Given `only`, it has only those objects, and the fringes along their water
   * (see showDragged): no open sea, border, title or scale bar. Of the
   * `source` given (a page's picture: see addPagePicture), as of the map;
   * the map's own has no border, title or scale bar under a partial page.
   * In Draw, it shows and hides what Draw does (see isShown).
   */
  private viewMap(only?: ObjectRef[], source = this.map): CityMap {
    const { zoom } = this;
    const map = source;
    const kept = (kind: ObjectKind) => (o: { id: number }) =>
      !only || only.some((r) => r.kind === kind && r.id === o.id);
    // Zooming out, a shape is hidden once it shrinks below MIN_SHOWN_SIZE; one that small
    // at normal size shows until then.
    const shown = (size: number) => size * zoom >= Math.min(MIN_SHOWN_SIZE, size);
    const areaShown = (a: Park | Sea | Building | Castle | Square | Basin | Island | Block) => {
      const outline = "corners" in a ? seaOutline(a)
        : "shape" in a ? shapeOutline(a) : a.points;
      const [x1, y1, x2, y2] = boundingBox(outline);
      return shown(Math.min(x2 - x1, y2 - y1));
    };
    const view = new CityMap(map.width, map.height);
    view.style = { ...map.style, fontSize: map.style.fontSize / zoom };
    view.shown = this.currentMode === "draw" ? this.drawShown : map.shown;
    view.streets = map.streets.filter(kept("street")).filter((s) => shown(s.width));
    view.landmarks = map.landmarks.filter(kept("landmark"))
      .map((l) => ({ ...l, labelDx: l.labelDx / zoom, labelDy: l.labelDy / zoom }));
    for (const kind of AREA_KINDS) view.setItems(kind, map.items(kind).filter(kept(kind)).filter(areaShown));
    const waters = new Set(view.shores().map((w) => w.id));
    view.fringes = map.fringes.filter((f) => shown(f.width)
      && [f.from.water, f.to.water, ...f.via.map(([w]) => w)].every((w) => waters.has(w)));
    view.grids = map.grids.filter(kept("grid"));
    if (!only && (source !== this.map || !this.layoutPage)) {
      view.openSea = map.openSea;
      view.border = map.border;
      view.title = map.title; // its font size zooms with the map
      view.scaleBar = map.scaleBar;
    }
    return view;
  }

  /**
   * The picture of a page (null: the whole-canvas page) as a map file of its
   * own, with no pages (see edits.pageMap), for File > Export…. At 100 %
   * (`visible` false) of the canvas size, drawn as the file is; at the
   * visible size, scaled by the zoom and drawn as the view shows it (see
   * viewMap): the same labels, shapes too small left out, icons kept at their
   * size on screen.
   */
  exportPicture(page: Page | null, visible: boolean): SVGSVGElement {
    const source = page ? pageMap(this.map, page) : this.map.clone();
    source.pages = [];
    if (!visible) return renderMap(document, source);
    const svg = renderMap(document, this.viewMap(undefined, source), this.zoom);
    svg.setAttribute("width", String(source.width * this.zoom));
    svg.setAttribute("height", String(source.height * this.zoom));
    this.scaleIcons(svg);
    return svg;
  }

  /**
   * Show the view at the zoom (see viewMap): shapes scale, icons keep their
   * size. Only the view changes, not the map or its file.
   */
  private applyZoom(): void {
    const z = this.zoom;
    const svg = this.svg;
    svg.setAttribute("width", String(this.map.width * z));
    svg.setAttribute("height", String(this.map.height * z));
    this.scaleIcons(svg);
  }

  /** Counter-scale the landmark icons in the element by the zoom: they keep their size on screen. */
  private scaleIcons(root: Element): void {
    const z = this.zoom;
    if (z === 1) return;
    for (const icon of root.querySelectorAll("g.landmark, path[data-building]")) {
      icon.setAttribute("transform", `${icon.getAttribute("transform")} scale(${1 / z})`);
    }
  }

  /** The tool, or for the waterway tool the street tool drawing as it does. */
  private get shapeTool(): Tool {
    return this.currentTool === "waterway" ? this.waterwayShape : this.currentTool;
  }

  /** The tool draws an open curve: a curved street or waterway, or a railway. */
  private get drawsCurve(): boolean {
    return this.shapeTool === "curve" || this.shapeTool === "railway";
  }

  /** The tool draws an open line of many points: a curve or a polyline. */
  private get drawsOpenLine(): boolean {
    return this.drawsCurve || this.shapeTool === "polyline";
  }

  /** The tool draws a straight line by 2 clicks: a straight street or waterway. */
  private get drawsLine(): boolean {
    return this.shapeTool === "street";
  }

  private get drawsShape(): boolean {
    const tool = this.currentTool;
    return tool === "building" || tool === "castle" || tool === "square" || tool === "basin"
      || tool === "island";
  }

  /**
   * The tool draws a box shape by 2 corners: a ring street or waterway, a
   * railway station, a rectangular city block, or a building, castle,
   * square, basin or island.
   */
  private get drawsBox(): boolean {
    return this.shapeTool === "ring" || this.currentTool === "station"
      || (this.currentTool === "block" && this.blockRectangle)
      || (this.drawsShape && isBoxShape(this.shapeKind));
  }

  /** Shape of what the tool draws: a ring is an ellipse, a railway station or city block a rectangle. */
  private get drawnShape(): AnyShape {
    const tool = this.shapeTool;
    return tool === "ring" ? "ellipse" : tool === "station" || tool === "block" ? "rectangle" : this.shapeKind;
  }

  /** The narrowest a part of the shape drawn may be (see shapeBox, defaultArc): a building's, map px; others' 0. */
  private get drawnLeast(): number {
    return this.currentTool === "building" ? minBuildingWidth(this.map.style) : 0;
  }

  /** The points of the box shape drawn from corner a toward b (see shapeBox): a building's arms no narrower than one may be. */
  private drawnBox(a: Point, b: Point): Point[] {
    return shapeBox(this.drawnShape, a, b, this.drawnLeast);
  }

  /** The shape drawn at these points: of an arc, with a new arc's band (see defaultArc). */
  private drawnData(shape: AnyShape, points: Point[]): ShapeData {
    return shape === "arc" ? { shape, points, arc: defaultArc(points, this.drawnLeast) } : { shape, points };
  }

  private get drawsCurvedPolygon(): boolean {
    return this.drawsShape && this.shapeKind === "curved";
  }

  /** The shoreline of the sea being drawn has reached the canvas edge: the side is next. */
  get seaShoreDone(): boolean {
    const last = this.pending.at(-1);
    return this.currentTool === "sea" && this.pending.length >= 2
      && edgeDistance(last!, this.map.width, this.map.height) < 1e-9;
  }

  private showPreview(points: Point[]): void {
    if (this.drawsBox && points.length === 2) {
      const outline = shapeOutline(this.drawnData(this.drawnShape, this.drawnBox(points[0], points[1])));
      this.preview?.setAttribute("points", pointsAttr([...outline, outline[0]]));
      return;
    }
    if (this.currentTool === "fringe" && points.length === 2) {
      // Along the shoreline, if the mouse is at the same one as the first end.
      const [start, end] = points.map((p) => this.shorePointAt(p));
      const course = start && end && this.fringeCourse(start.end, end.end, false);
      this.preview?.setAttribute("points", pointsAttr(course ? course.line : points));
      return;
    }
    if (this.seaShoreDone && points.length > this.pending.length) {
      const outline = seaOutline(this.seaOf(this.pending, points[points.length - 1]));
      this.preview?.setAttribute("points", pointsAttr([...outline, outline[0]]));
      this.previewCurve?.setAttribute("points", "");
      return;
    }
    this.preview?.setAttribute("points", pointsAttr(points));
    const curve = this.drawsCurvedPolygon && points.length >= 3
      ? closedCurvePoints(points) : curvePoints(points);
    this.previewCurve?.setAttribute("points", pointsAttr(
      this.drawsCurvedPolygon && points.length >= 3 ? [...curve, curve[0]] : curve));
  }

  /**
   * The sea of the shoreline (from and to points of the canvas edge) lying on
   * the side of it where point p is.
   */
  private seaOf(shore: Point[], p: Point): { points: Point[]; clockwise: boolean; corners: Point[] } {
    const { width, height } = this.map;
    const start = shore[0];
    const end = shore[shore.length - 1];
    const corners = edgeCorners(end, start, true, width, height);
    const clockwise = pointInPolygon(p, seaOutline({ points: shore, corners }));
    return {
      points: shore,
      clockwise,
      corners: clockwise ? corners : edgeCorners(end, start, false, width, height),
    };
  }

  /**
   * Editor-only shapes to click junctions by, one per area of a pair of its
   * ways; right over the ways, under buildings, stations, landmarks and
   * labels, so these stay clickable on a junction. A junction of only fixed
   * pairs (see fixedJunction) has no choice of layers: not clickable; nor
   * any in Layout, where junctions are not changed.
   */
  private addJunctionAreas(layout: MapLayout): void {
    this.layout = layout;
    this.junctions = layout.junctions;
    this.runs = layout.fringes.runs;
    if (this.currentMode === "layout") return;
    const areas = this.junctions
      .filter((j) => j.pairs.some(([a, b]) => !fixedJunction(a, b)))
      .flatMap((j) => j.areas.map((area) => svgEl(document, "polygon", {
        class: "junction", "data-ways": junctionKey(j), points: pointsAttr(area),
      })));
    this.svg.querySelector("g.buildings")!.before(...areas);
  }

  private markSelection(): void {
    const sel = this.selection;
    let el: Element | null = null;
    if (sel?.kind === "label") {
      // A ring's label is 2 alike: both are selected.
      const one = sel.index === undefined ? "" : `[data-label="${sel.index}"]`;
      this.svg.querySelectorAll(`text.label[data-${sel.of}="${sel.id}"]${one}`)
        .forEach((l) => l.classList.add("selected"));
    } else if (sel?.kind === "junction") {
      // A curve may meet a street more than once: all these junctions are one.
      this.svg.querySelectorAll(`.junction[data-ways="${sel.ids.join(" ")}"]`)
        .forEach((j) => j.classList.add("selected"));
    } else if (sel?.kind === "interchange") {
      this.svg.querySelectorAll(`polygon[data-interchange="${sel.key}"]`).forEach((p) => p.classList.add("selected"));
    } else if (sel?.kind === "multi" || sel?.kind === "group") {
      for (const ref of sel.refs) {
        this.svg.querySelector(this.markedSelector(ref))?.classList.add("selected");
      }
    } else if (sel) {
      el = this.svg.querySelector(this.markedSelector(sel));
    }
    el?.classList.add("selected");
  }

  /**
   * The shape marking the object selected: its main shape, first of its shapes (see render.ts);
   * a district's is its polygon. A landmark with no icon is only its label, so its label.
   */
  private markedSelector(ref: ObjectRef): string {
    if (this.isIconless(ref)) return `text.label[data-landmark="${ref.id}"]`;
    return `${ref.kind === "district" ? "polygon.district" : ""}[data-${ref.kind}="${ref.id}"]`;
  }

  /** Editor-only circles at the control points of a selected object other than a landmark; in Draw only. */
  private addHandles(): void {
    const sel = this.selection;
    if (sel?.kind === "interchange" && this.currentMode === "draw") {
      const shape = this.selectedCloverleaf()?.cloverleaf;
      if (shape) {
        this.marks!.append(svgEl(document, "circle", {
          class: "handle interchange-handle", cx: shape.handle[0], cy: shape.handle[1], r: HANDLE_RADIUS / this.zoom,
        }));
      }
      return;
    }
    if (this.currentMode === "layout" || !sel || sel.kind === "label" || sel.kind === "junction" || sel.kind === "multi"
      || sel.kind === "group" || sel.kind === "landmark" || sel.kind === "interchange") {
      return;
    }
    const points = this.controlPoints(sel);
    // A fringe has no centre: it moves with its shoreline. A grid or sparse block has an anchor before it.
    const center = sel.kind === "fringe" ? -1 : points.length - 1;
    const anchor = sel.kind === "grid" || (sel.kind === "block" && this.map.get("block", sel.id)!.pattern === "sparse")
      ? points.length - 2 : -1;
    points.forEach(([x, y], i) => this.marks!.append(svgEl(document, "circle", {
      class: i === center ? "handle center" : i === anchor ? "handle anchor" : "handle",
      "data-handle": String(i), cx: x, cy: y, r: HANDLE_RADIUS / this.zoom,
    })));
  }

  select(selection: Selection): void {
    this.selection = selection;
    this.redrawMarks();
  }

  /** Esc: stop drawing, clear the selection and the measurement; with none of them, back to the Select tool. */
  cancel(): void {
    if (this.pending.length === 0 && !this.selection && !this.measurement) {
      if (this.currentTool !== "select") this.tool = "select";
      return;
    }
    this.pending = [];
    this.selection = null;
    this.measurement = null;
    this.redrawMarks();
  }

  // ---------- measurements ----------

  /** Handle a click of the distance tool: the ruler's start, or its end, which shows it. */
  distanceClick(x: number, y: number): void {
    const start = this.pending[0];
    if (!start) {
      this.pending = [[x, y]];
    } else {
      const meters = Math.hypot(x - start[0], y - start[1]) * this.map.style.metersPerPixel;
      this.measurement = { points: [start, [x, y]], closed: false, caption: [`${formatNumber(meters, 1)} m`] };
      this.pending = [];
    }
    this.redrawMarks();
  }

  /**
   * Handle a click of the length tool: add a point to the polyline; from the
   * second on, its length is shown, in meters on the map's scale, and stays
   * when it is finished (Enter or double-click).
   */
  lengthClick(x: number, y: number): void {
    const last = this.pending.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < MIN_STREET_LENGTH) return;
    this.pending.push([x, y]);
    if (this.pending.length >= 2) {
      const meters = pathLength(this.pending) * this.map.style.metersPerPixel;
      this.measurement = { points: [...this.pending], closed: false, caption: [`${formatNumber(meters, 1)} m`] };
    }
    this.redrawMarks();
  }

  /**
   * Show the polygon's area, in m² on the map's scale; for the population
   * tool, after asking its inputs (see askPopulation), the population and
   * its density too. Nothing is shown if that is cancelled.
   */
  private async measureArea(points: Point[]): Promise<void> {
    const area = Math.abs(signedArea(points)) * this.map.style.metersPerPixel ** 2;
    const caption = [`${formatNumber(area)} m²`];
    if (this.currentTool === "population") {
      const inputs = await this.askPopulation();
      if (!inputs) return;
      const { people, density } = population(area, inputs);
      caption.push(`Population: ${formatNumber(people)}`, `Density: ${formatNumber(density)} per km²`);
    }
    this.measurement = { points, closed: true, caption };
    this.redrawMarks();
  }

  /** Editor-only: the measurement's dashed line or polygon and its caption, in the middle of it. */
  private addMeasurement(): void {
    const m = this.measurement;
    if (!m) return;
    const g = svgEl(document, "g", { class: "measure" });
    g.append(svgEl(document, m.closed ? "polygon" : "polyline", { points: pointsAttr(m.points) }));
    const [cx, cy] = m.closed ? polygonCenter(m.points) : pointOnPath(m.points, 0.5);
    const size = MEASURE_FONT_SIZE / this.zoom;
    const text = svgEl(document, "text", {
      x: cx, y: cy - (size * 1.2 * (m.caption.length - 1)) / 2, "font-size": size, "text-anchor": "middle",
      "dominant-baseline": "middle", "stroke-width": size / 4,
    });
    m.caption.forEach((line, i) => {
      const tspan = svgEl(document, "tspan", { x: cx, dy: i === 0 ? 0 : size * 1.2 });
      tspan.textContent = line;
      text.append(tspan);
    });
    g.append(text);
    this.marks!.append(g);
  }

  // ---------- drawing ----------

  /** Handle a click of the street tool, or waterway tool drawing straight, at map (x, y). */
  streetClick(x: number, y: number): void {
    if (this.pending.length === 0) {
      this.pending = [[x, y]];
      this.redrawMarks();
      return;
    }
    const [sx, sy] = this.pending[0];
    if (Math.hypot(x - sx, y - sy) < MIN_STREET_LENGTH) return;
    const points: Point[] = [[sx, sy], [x, y]];
    if (this.waterWrong(points)) return;
    this.saveUndo();
    const street = this.map.addStreet(points);
    this.drawn(street);
    this.pending = [];
    this.changed();
    this.renameDrawn({ kind: "street", id: street.id });
  }

  /** The waterway tool would draw a waterway all on water: alerts (see wrongSurface). */
  private waterWrong(points: Point[]): boolean {
    return this.currentTool === "waterway" && this.wrongSurface(points, true) !== null;
  }

  /** The street just drawn: made a waterway if the waterway tool drew it. */
  private drawn(street: Street): void {
    if (this.currentTool === "waterway") this.map.asWaterway(street);
  }

  /**
   * An object just drawn, its name given automatically ("Street #n"): its
   * name editor opens at once, since such a name is usually changed right
   * away (see editName): over its label, or with none on screen, where the
   * mouse was last. Nameless objects (see hasName) open none. Call it once
   * the map is drawn anew (after changed).
   */
  private renameDrawn(ref: ObjectRef): void {
    if (this.hasName(ref)) this.editName(ref, this.mouseAt);
  }

  /**
   * Handle a click of the sea tool. The first click starts the shoreline at
   * the nearest point of the canvas edge; the next add control points, until
   * one within EDGE_SNAP of the edge ends it there. Then a click on either
   * side of the shoreline makes that side the sea.
   */
  seaClick(x: number, y: number): void {
    const { width, height } = this.map;
    if (this.seaShoreDone) {
      const { points, clockwise, corners } = this.seaOf(this.pending, [x, y]);
      if (this.wrongSurface(seaInnerPoints(points), !this.map.openSea)) return;
      this.saveUndo();
      const sea = this.map.addSea(points, clockwise, corners);
      this.pending = [];
      this.changed();
      this.renameDrawn({ kind: "sea", id: sea.id });
      return;
    }
    if (this.pending.length === 0) {
      this.pending = [nearestEdgePoint([x, y], width, height)];
      this.redrawMarks();
      return;
    }
    const p: Point = edgeDistance([x, y], width, height) < EDGE_SNAP
      ? nearestEdgePoint([x, y], width, height) : [x, y];
    this.curveClick(...p);
  }

  /** Handle a click of the curve, polyline or railway tool, or such a waterway tool: add a control point. */
  curveClick(x: number, y: number): void {
    const last = this.pending.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < MIN_STREET_LENGTH) return;
    this.pending.push([x, y]);
    this.redrawMarks();
  }

  /**
   * The shoreline point nearest to p, within EDGE_SNAP of it, where the
   * shoreline shows: not where other water covers it. Null if none.
   */
  private shorePointAt([x, y]: Point): ShorePoint | null {
    let best: ShorePoint | null = null;
    let bestDist = EDGE_SNAP;
    for (const run of this.runs) {
      const point = pointOnPath(run.line, projectOnPath(run.line, x, y));
      const d = Math.hypot(point[0] - x, point[1] - y);
      if (d >= bestDist) continue;
      const line = roadSides(this.map.shores().find((w) => w.id === run.water)!)[run.side];
      const pos = projectOnPath(line, ...point);
      best = { end: { water: run.water, side: run.side, pos }, point };
      bestDist = d;
    }
    return best;
  }

  /**
   * The course of a fringe from shoreline end a to b (see
   * geometry.fringeCourse), at least MIN_STREET_LENGTH long.
   */
  private fringeCourse(a: ShoreEnd, b: ShoreEnd, keepOrder: boolean, via?: [number, number][]):
    ReturnType<typeof fringeCourse> {
    const course = fringeCourse(a, b, this.runs, this.map.shores(), keepOrder, via);
    return course && pathLength(course.line) >= MIN_STREET_LENGTH ? course : null;
  }

  /**
   * Handle a click of the fringe tool: the first click places one end of the
   * quay or beach at the nearest shoreline point, the second the other end,
   * on the same merged shoreline; around a closed one the fringe runs
   * clockwise on screen from the first end to the second. Clicks off a
   * shoreline are ignored; a second click on another shoreline is refused
   * with a message (the first end stays), one too near the first end
   * (MIN_STREET_LENGTH along the shoreline) ignored.
   */
  fringeClick(x: number, y: number): void {
    const hit = this.shorePointAt([x, y]);
    if (!hit) return;
    if (this.fringeType === "quay" && this.islandTooSmall([[hit.end.water, hit.end.side]])) {
      this.tell(ISLAND_QUAY_MESSAGE);
      return;
    }
    if (this.pending.length === 0) {
      this.pending = [hit.point];
      this.redrawMarks();
      return;
    }
    const start = this.shorePointAt(this.pending[0]);
    if (!start) return;
    if (!fringeCourse(start.end, hit.end, this.runs, this.map.shores(), false)) {
      this.tell(OTHER_SHORE_MESSAGE);
      return;
    }
    const course = this.fringeCourse(start.end, hit.end, false);
    if (!course) return;
    if (this.fringeType === "quay" && this.islandTooSmall(course.via)) {
      this.tell(ISLAND_QUAY_MESSAGE);
      return;
    }
    this.saveUndo();
    const fringe = this.map.addFringe(this.fringeType, course);
    this.pending = [];
    this.changed();
    this.renameDrawn({ kind: "fringe", id: fringe.id });
  }

  /**
   * One of the shorelines ([id, side]) is of an island too small for a quay:
   * no wider than 2 default street widths (see geometry.minWidth).
   */
  private islandTooSmall(shores: [number, number][]): boolean {
    return shores.some(([id]) => {
      const island = this.map.get("island", id);
      return island !== undefined
        && minWidth(roadOutline(island)) <= 2 * this.map.style.streetWidth;
    });
  }

  /**
   * Place a landmark of the current kind at (x, y); its name editor opens
   * (see renameDrawn): over its label, or with none on screen, at window
   * point `at` if given.
   */
  placeLandmark(x: number, y: number, at?: Point): void {
    this.saveUndo();
    const l = this.map.addLandmark(this.landmarkKind, x, y);
    this.changed();
    if (at) this.mouseAt = at;
    this.renameDrawn({ kind: "landmark", id: l.id });
  }

  /**
   * Handle a click of the ring, railway network or city block tool, the
   * waterway tool drawing a ring, or the building, square or basin tool
   * drawing a box shape: the first click places a corner, the second the
   * opposite corner.
   */
  boxClick(x: number, y: number): void {
    if (this.pending.length === 0) {
      this.pending = [[x, y]];
      this.redrawMarks();
      return;
    }
    const [sx, sy] = this.pending[0];
    if (Math.abs(x - sx) < MIN_STREET_LENGTH || Math.abs(y - sy) < MIN_STREET_LENGTH) return;
    const corners = this.drawnBox([sx, sy], [x, y]);
    if (this.currentTool === "station") {
      void this.addStation(corners);
      return;
    }
    if (this.currentTool === "block") {
      this.addBlock(corners);
      return;
    }
    if (this.shapeTool !== "ring") {
      this.addShape(corners);
      return;
    }
    if (this.waterWrong(corners)) return;
    this.saveUndo();
    const ring = this.map.addRing(corners);
    this.drawn(ring);
    this.pending = [];
    this.changed();
    this.renameDrawn({ kind: "street", id: ring.id });
  }

  /**
   * Add a building, castle, square, basin or island of the current shape;
   * one overlapping another of its kind is refused, except a basin or island:
   * they may overlap. A castle with bastions is made a polygon with its
   * bastions (see geometry.bastionOutline). A building narrower anywhere than
   * a building may be (see minBuildingWidth) is not added, with a message.
   */
  private addShape(points: Point[]): void {
    const tool = this.currentTool;
    // Only basins and islands are offered a curved polygon, only buildings an
    // L-, T- or H-shape, only castles their towers.
    const shape = this.shapeKind as BuildingShape;
    const { arc } = this.drawnData(shape, points);
    // A building narrower anywhere than a building may be is not drawn: the click is ignored, with a message.
    if (tool === "building" && narrowestPart({ shape, points, arc }) < minBuildingWidth(this.map.style) - 1e-9) {
      this.tell(NARROW_BUILDING_MESSAGE);
      return;
    }
    const bastions = this.castleTowers === "bastion";
    const castle = {
      shape: bastions ? "polygon" : shape as CastleShape,
      points: bastions ? bastionOutline(points) : points,
      towers: this.castleTowers,
    };
    if (tool === "building" || tool === "castle" || tool === "square") {
      if (this.clashTest()([{ kind: tool, obj: tool === "castle" ? castle : { shape, points, arc } }])) {
        this.tell(CLASH_MESSAGES[tool]);
        return;
      }
    }
    if (tool === "basin" && this.wrongSurface(points, true)) return;
    this.saveUndo();
    const basinShape = this.shapeKind as BasinShape;
    const added: ObjectRef = tool === "building" ? { kind: "building", id: this.map.addBuilding(shape, points, arc).id }
      : tool === "castle" ? { kind: "castle", id: this.map.addCastle(castle.shape, castle.towers, castle.points).id }
      : tool === "square" ? { kind: "square", id: this.map.addSquare(shape as ShapeKind, points, arc).id }
      : tool === "island" ? {
        kind: "island", id: this.map.addIsland(basinShape, points, this.islandType(points), arc).id,
      }
      : {
        kind: "basin",
        id: this.map.addBasin(basinShape, points,
          isBay(shapeOutline({ shape: basinShape, points, arc }), this.map.shores()), arc).id,
      };
    this.pending = [];
    this.changed();
    this.renameDrawn(added);
  }

  /**
   * What the island tool makes of a shape of these points, lying over these
   * shores (all, by default: drawn now, it lies over all): an island if all
   * lie on water, a hill if all on land (islands' included), a peninsula if
   * some on either.
   */
  private islandType(points: Point[], shores = this.map.shores()): IslandType {
    const wet = points.filter((p) => onWater(p, shores)).length;
    return wet === points.length ? "island" : wet === 0 ? "hill" : "peninsula";
  }

  /**
   * Water (water true) may not have all its points on water, nor land (a
   * seashore's land) all on land, islands' included, of the shores it lies
   * over (see islandType); lying partly on either is allowed. If it would,
   * returns the message; with `alert`, shows it too.
   */
  private wrongSurface(points: Point[], water: boolean, shores = this.map.shores(), alert = true): string | null {
    if (!points.every((p) => onWater(p, shores) === water)) return null;
    const message = SURFACE_MESSAGES[water ? "water" : "land"];
    if (alert) this.tell(message);
    return message;
  }

  /**
   * The water and islands among `refs`, where they lie now, take what drawing
   * them there would give them. Water lies on all other water and land
   * there, whatever their order (water meets water alike); land, an island
   * or a seashore's, keeps its layer: it lies over the shores of lower ids
   * only (see shoreLayers). A basin, waterway, sea or seashore's land on the
   * wrong surface (see wrongSurface) is refused, all of them then left
   * unchanged, and the message returned; otherwise an island takes its type
   * (see islandType) and a basin is a bay or not (see geometry.isBay),
   * renamed to match if its name is still automatic.
   */
  private settleSurfaces(refs: ObjectRef[]): string | null {
    const map = this.map;
    const others = (id: number) => map.shores().filter((s) => s.id !== id);
    const under = (id: number) => map.shores().filter((s) => s.id < id);
    for (const ref of refs) {
      let wrong: string | null = null;
      if (ref.kind === "basin") {
        wrong = this.wrongSurface(map.get("basin", ref.id)!.points, true, others(ref.id), false);
      } else if (ref.kind === "sea") {
        const s = map.get("sea", ref.id)!;
        const water = s.type === "sea";
        wrong = this.wrongSurface(seaInnerPoints(s.points), water, water ? others(s.id) : under(s.id), false);
      } else if (ref.kind === "street") {
        const s = map.get("street", ref.id)!;
        // Waterways of grids are not tested when drawn either.
        const ofGrid = map.grids.some((g) => g.streets.includes(s.id));
        if (s.type === "water" && !ofGrid) wrong = this.wrongSurface(s.points, true, others(s.id), false);
      }
      if (wrong) return wrong;
    }
    for (const ref of refs) {
      if (ref.kind === "island") {
        const i = map.get("island", ref.id)!;
        const type = this.islandType(i.points, under(i.id));
        if (type === i.type) continue;
        if (isAutoName(i.name, ISLAND_NAME_KINDS)) i.name = map.islandName(type);
        i.type = type;
      } else if (ref.kind === "basin") {
        const b = map.get("basin", ref.id)!;
        const bay = isBay(shapeOutline(b), others(b.id));
        if (isAutoName(b.name, [bay ? "Basin" : "Bay"])) b.name = map.basinName(bay);
      }
    }
    return null;
  }

  /** The building, castle, square or station of the map, as far as overlapping goes. */
  private shapedRef(ref: ObjectRef & { kind: Shaped }): ShapedItem {
    return shapedItem(ref.kind, this.map.get(ref.kind, ref.id)!);
  }

  /**
   * A test of buildings, castles, squares and stations: the kind of the first
   * that would overlap one of the map it may not overlap (see clashing), but
   * those of `except`; null if none does. Prepared once, for many tests.
   */
  private clashTest(except: ObjectRef[] = []): (items: ShapedItem[]) => Shaped | null {
    const measure = ({ kind, obj }: ShapedItem) => {
      const parts = shapedParts(obj, this.map.style);
      return { kind, box: boundingBox(parts.flat()), pieces: parts.flatMap(convexPieces) };
    };
    const others = (Object.keys(CLASH_MESSAGES) as Shaped[]).flatMap((kind) => this.map.items(kind)
      .filter((o) => !except.some((r) => r.kind === kind && r.id === o.id))
      .map((o) => measure(this.shapedRef({ kind, id: o.id }))));
    return (items) => {
      for (const item of items) {
        const { kind, box, pieces } = measure(item);
        if (others.some((o) => clashing(kind, o.kind) && boxesOverlap(o.box, box)
          && sharedAreas(pieces, o.pieces).length > 0)) return kind;
      }
      return null;
    };
  }

  /**
   * The move nearest to `want` that puts the buildings, castles, squares and
   * stations where none overlaps one of the map it may not: searched on
   * rings around `want`, PLACE_STEP apart.
   */
  private freeMove(items: ShapedItem[], want: Point): Point {
    const clash = this.clashTest();
    const limit = Math.hypot(this.map.width, this.map.height);
    for (let r = 0; r <= limit; r += PLACE_STEP) {
      const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / PLACE_STEP);
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n;
        const move: Point = [want[0] + r * Math.cos(a), want[1] + r * Math.sin(a)];
        const moved = items.map(({ kind, obj }): ShapedItem => ({
          kind, obj: { ...obj, points: obj.points.map(([x, y]): Point => [x + move[0], y + move[1]]) },
        }));
        if (!clash(moved)) return move;
      }
    }
    return want;
  }

  /** Handle a click of the park, district, grid or polygon city block tool: add a vertex, or close the polygon. */
  polygonClick(x: number, y: number): void {
    const pts = this.pending;
    if (pts.length >= 3 && Math.hypot(x - pts[0][0], y - pts[0][1]) < CLOSE_DISTANCE) {
      this.finishDrawing();
      return;
    }
    if (this.currentTool === "district") this.districtClick(x, y);
    else this.curveClick(x, y);
  }

  /**
   * The tool draws a polygon by its vertices, so it may take a block's
   * outline instead (see blockClick): a park, district, street or waterway
   * grid, a polygon city block, a polygon or curved polygon building,
   * castle, square, basin or island, or the area or population measured.
   */
  private get selectsBlocks(): boolean {
    const tool = this.currentTool;
    return tool === "park" || tool === "district" || tool === "grid" || tool === "area" || tool === "population"
      || (tool === "block" && !this.blockRectangle)
      || (this.drawsShape && (this.shapeKind === "polygon" || this.shapeKind === "curved"));
  }

  /**
   * Alt+click of a polygon tool with no vertex placed (see selectsBlocks):
   * block selection. What the tool draws or measures is made at once of the
   * outline of the block clicked in (see enclosure.enclosureAt), as if its
   * vertices had been clicked; a curved polygon's controls follow it, its
   * corners kept sharp (see enclosure.curvedControls). With a message if
   * there is no block there. A district may not take a block reaching into
   * another.
   */
  private blockClick(p: Point): void {
    const block = enclosureAt(this.map, p, this.layout ?? undefined);
    if (!block) {
      this.tell("No block here: Alt+click inside an area closed all round by streets, cloverleaf ramps, quays, railways, "
        + "shorelines or park borders.");
      return;
    }
    if (this.currentTool === "district"
      && this.map.districts.some((d) => block.some((v) => pointInPolygon(v, d.points)))) {
      this.tell("A district cannot lie on another.");
      return;
    }
    this.pending = this.drawsCurvedPolygon ? curvedControls(block) : block;
    this.finishDrawing();
    if (this.pending.length === 0) return;
    // Refused, as a drawing of these vertices would be.
    this.pending = [];
    this.redrawMarks();
  }

  // ---------- districts sharing borders ----------

  /**
   * Vertices of existing districts that a new district can share: those on
   * an edge bordering no other district, so with land of no district beside
   * them.
   */
  districtSnapVertices(): Point[] {
    const out: Point[] = [];
    for (const d of this.map.districts) {
      const n = d.points.length;
      d.points.forEach((p, i) => {
        const outer = [(i + n - 1) % n, (i + 1) % n].some((j) => !this.sharedEdge(d, p, d.points[j]));
        if (outer && !out.some((q) => samePoint(p, q))) out.push(p);
      });
    }
    return out;
  }

  /**
   * A vertex shared by districts is one: after district d's vertices moved
   * from `old` to where they are now, those of other districts (but those
   * of ids `except`, moved themselves) at the same places move with them.
   */
  private moveSharedVertices(d: District, old: Point[], except: number[] = []): void {
    for (const e of this.map.districts) {
      if (e === d || except.includes(e.id)) continue;
      e.points = e.points.map((p): Point => {
        const i = old.findIndex((q) => samePoint(p, q));
        return i >= 0 ? [d.points[i][0], d.points[i][1]] : p;
      });
    }
  }

  /** Another district than d has an edge from p to q. */
  private sharedEdge(d: District, p: Point, q: Point): boolean {
    return this.map.districts.some((e) => e !== d && ringAdjacent(e.points, p, q));
  }

  /**
   * Handle a click of the district tool, not closing the polygon. Within
   * CLOSE_DISTANCE of a vertex the new district can share (see
   * districtSnapVertices), the vertex is taken exactly; otherwise the click
   * must be off all districts. Shared vertices of one district are taken
   * only in their order: see districtStepAllowed.
   */
  private districtClick(x: number, y: number): void {
    let best: Point | null = null;
    for (const v of this.districtSnapVertices()) {
      const d = Math.hypot(v[0] - x, v[1] - y);
      if (d < CLOSE_DISTANCE && (!best || d < Math.hypot(best[0] - x, best[1] - y))) best = v;
    }
    if (best) {
      if (this.pending.some((p) => samePoint(p, best!))) return;
      const last = this.pending.at(-1);
      if (last && !this.districtStepAllowed(last, best)) return;
      this.pending.push([best[0], best[1]]);
      this.redrawMarks();
      return;
    }
    if (this.map.districts.some((d) => pointInPolygon([x, y], d.points))) return;
    this.curveClick(x, y);
  }

  /**
   * The new district's edge may run from vertex p to q: unless both are
   * vertices of an existing district, where they must be next to each other
   * along it, on an edge it shares with no other district. So of a district
   * of vertices A B C D, A B C or D C B A can be shared, but not A C D.
   */
  private districtStepAllowed(p: Point, q: Point): boolean {
    const both = this.map.districts.filter((d) => d.points.some((v) => samePoint(v, p))
      && d.points.some((v) => samePoint(v, q)));
    return both.length === 0
      || both.some((d) => ringAdjacent(d.points, p, q) && !this.sharedEdge(d, p, q));
  }

  /** While a district is drawn: marks on the vertices it can share. */
  private addSnapVertices(): void {
    if (this.currentTool !== "district") return;
    for (const [x, y] of this.districtSnapVertices()) {
      this.marks!.append(svgEl(document, "circle", {
        class: "snap", cx: x, cy: y, r: HANDLE_RADIUS / this.zoom,
      }));
    }
  }

  /**
   * Shown (View > Hide/show; see model.Shown): in Layout, on the active page
   * (the whole-canvas page's kept by the map); in Draw, there only.
   */
  isShown(what: Hideable): boolean {
    return this.shown[what];
  }

  private get shown(): Shown {
    return this.currentMode === "draw" ? this.drawShown : (this.layoutPage ?? this.map).shown;
  }

  /**
   * View > Hide/show: shown or hidden, in Layout on the active page only, on
   * screen and in the file alike, one undo step; in Draw, on screen in Draw
   * only, as the coordinate grid is: the map is not changed. A district or
   * landmark it hides is no longer selected.
   */
  setShown(what: Hideable, shown: boolean): void {
    if (this.shown[what] === shown) return;
    const layout = this.currentMode === "layout";
    if (layout) this.saveUndo();
    this.shown[what] = shown;
    const sel = this.selection;
    const hidden = (kind: string, id: number) => !shown && (what === "districts" ? kind === "district"
      : what === "icons" && kind === "landmark" && !isIconless(this.map.landmarks.find((l) => l.id === id)?.kind ?? "Area"));
    if (sel && "id" in sel && hidden(sel.kind === "label" ? sel.of : sel.kind, sel.id)) this.selection = null;
    if (layout) this.changed();
    else this.redraw();
  }

  // ---------- coordinate grid ----------

  /** Show or hide the coordinate grid, and set its spacing (map px, above 0). */
  setCoordinateGrid(shown: boolean, spacing = this.coordinateSpacing): void {
    this.coordinateGrid = shown;
    this.coordinateSpacing = spacing;
    this.redrawMarks();
  }

  /**
   * View > Hide/show > Coordinate grid: thin grey lines every coordinateSpacing map px,
   * over the whole map, in the editor only; in Draw only.
   */
  private addCoordinateGrid(): void {
    const step = this.coordinateSpacing;
    if (!this.coordinateGrid || !(step > 0) || this.currentMode === "layout") return;
    const { width, height } = this.map;
    const lines: string[] = [];
    for (let x = step; x < width; x += step) lines.push(`M${x} 0V${height}`);
    for (let y = step; y < height; y += step) lines.push(`M0 ${y}H${width}`);
    this.marks!.append(svgEl(document, "path", { class: "coordinate-grid", d: lines.join("") }));
  }

  /**
   * The node of the shown coordinate grid nearest to p (canvas edges
   * included), if within GRID_SNAP screen px of it; otherwise p. Alt held
   * turns this off; in Layout, where it is not drawn, it is off.
   */
  gridSnap(p: Point): Point {
    const step = this.coordinateSpacing;
    if (!this.coordinateGrid || !(step > 0) || this.noGridSnap || this.currentMode === "layout") return p;
    const node = (v: number, max: number) => Math.min(Math.max(Math.round(v / step) * step, 0), max);
    const q: Point = [node(p[0], this.map.width), node(p[1], this.map.height)];
    return Math.hypot(q[0] - p[0], q[1] - p[1]) * this.zoom <= GRID_SNAP ? q : p;
  }

  /**
   * Where a click of the current tool at p places a point: snapped to the
   * coordinate grid, unless another snapping takes it: a fringe's ends
   * (shoreline points), a sea's shoreline ends (canvas edge), a district's
   * shared vertices, and closing a polygon at its first vertex.
   */
  private drawingPoint(p: Point): Point {
    const tool = this.currentTool;
    const near = (q: Point, d: number) => Math.hypot(q[0] - p[0], q[1] - p[1]) < d;
    const first = this.pending[0];
    if (tool === "fringe") return p;
    if (tool === "sea" && (this.pending.length === 0 || this.seaShoreDone
      || edgeDistance(p, this.map.width, this.map.height) < EDGE_SNAP)) return p;
    if (tool === "district" && this.districtSnapVertices().some((v) => near(v, CLOSE_DISTANCE))) return p;
    if (!this.drawsOpenLine && !this.drawsBox && !this.drawsLine && this.pending.length >= 3
      && first && near(first, CLOSE_DISTANCE)) return p;
    return this.gridSnap(p);
  }

  /**
   * Control point `index` of the object snaps to the coordinate grid when
   * dragged, a centre too (the object moves so that its centre lands on a
   * node): not a fringe's ends, nor a sea's shoreline ends.
   */
  private snapsToGrid(ref: ObjectRef, index: number): boolean {
    const n = this.controlPoints(ref).length;
    if (ref.kind === "fringe") return false;
    return ref.kind !== "sea" || (index > 0 && index < n - 2);
  }

  /**
   * A drag step of control point `index` that lands it on the coordinate
   * grid where near a node: the point goes where the mouse travel since the
   * drag began takes it, snapped.
   */
  private snappedMove(ref: ObjectRef, index: number): Drag["move"] {
    if (!this.snapsToGrid(ref, index)) {
      return (from, to) => this.moveControlPoint(ref, index, from, to);
    }
    let want = this.controlPoints(ref)[index];
    return (from, to) => {
      const next: Point = [want[0] + to[0] - from[0], want[1] + to[1] - from[1]];
      const at = this.controlPoints(ref)[index];
      if (!this.moveControlPoint(ref, index, at, this.gridSnap(next))) return false;
      want = next;
      return true;
    };
  }

  /**
   * Ctrl+drag of an end or the centre of a street, railway or waterway: a
   * drag step that keeps it in line, moving the point only along the line's
   * direction there: an end along its segment, the centre along the line
   * from the first point to the last. Not snapped to the coordinate grid.
   * Null for other points and objects, and for a closed line, which has no ends.
   */
  private moveAlong(ref: ObjectRef, index: number): Drag["move"] | null {
    if (ref.kind !== "street") return null;
    const s = this.map.get("street", ref.id)!;
    const n = s.points.length;
    if (s.ring || s.closed || (index > 0 && index < n - 1 && index !== n)) return null;
    const [a, b] = index === 0 ? [s.points[1], s.points[0]]
      : index === n - 1 ? [s.points[n - 2], s.points[n - 1]] : [s.points[0], s.points[n - 1]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    return (from, to) => {
      const k = (to[0] - from[0]) * ux + (to[1] - from[1]) * uy;
      return this.moveControlPoint(ref, index, from, [from[0] + k * ux, from[1] + k * uy]);
    };
  }

  /**
   * Ctrl+drag of a box corner (see boxOf): a drag step that keeps the box
   * square, its opposite corner fixed (see geometry.squareCorner), so an
   * ellipse stays a circle; of any corner of a cross, box or inner, or an
   * inner corner of an L-, T- or H-shape, one that keeps it symmetrical: a
   * cross's box square, its arms centred and equally wide; an L-, T- or
   * H-shape's arms equally wide, an H-shape's notches equally deep (see
   * geometry.symmetricShape). Not snapped to the coordinate grid. Null for
   * other points and objects.
   */
  private moveSquare(ref: ObjectRef, index: number): Drag["move"] | null {
    const box = this.boxOf(ref);
    if (!box || index >= box.length) return null;
    const shaped = this.map.get(ref.kind, ref.id)!;
    const shape = "shape" in shaped ? shaped.shape : null;
    // Only a cross and L-, T- and H-shapes have inner corners (see innerCorners).
    const symmetric = shape === "cross" || index >= 4;
    let want = box[index]; // where the mouse has taken the point
    return (from, to) => {
      const next: Point = [want[0] + to[0] - from[0], want[1] + to[1] - from[1]];
      const points = this.boxOf(ref)!;
      const even = symmetric ? symmetricShape(shape!, points, index, next, MIN_STREET_LENGTH) : null;
      const moved = symmetric
        ? even !== null && this.setAreaPoints(ref, even)
        : this.moveControlPoint(ref, index, points[index], squareCorner(points, index, next));
      if (!moved) return false;
      want = next;
      return true;
    };
  }

  /**
   * Ctrl+drag of a vertex or control point of a free-form polygon (a park, a
   * district, a city block, or a polygon or curved polygon building, castle,
   * square, basin or island): a drag step that resizes it around its centre,
   * keeping its shape. The dragged point follows the mouse along the line
   * from the centre, and comes no nearer the centre than MIN_STREET_LENGTH.
   * Not snapped to the coordinate grid. Null for other points and objects.
   */
  private moveScaled(ref: ObjectRef, index: number): Drag["move"] | null {
    if (ref.kind !== "park" && ref.kind !== "district" && ref.kind !== "building" && ref.kind !== "block"
      && ref.kind !== "castle" && ref.kind !== "square" && ref.kind !== "basin" && ref.kind !== "island") {
      return null;
    }
    const area = this.map.get(ref.kind, ref.id)!;
    if (("shape" in area && isBoxShape(area.shape)) || index >= area.points.length) return null;
    const start = area.points; // its points when the drag began
    const [cx, cy] = areaCenter(area);
    const [ux, uy] = [start[index][0] - cx, start[index][1] - cy];
    const length = Math.hypot(ux, uy);
    if (length < 1) return null; // no direction this near the centre
    let want = start[index]; // where the mouse has taken the point
    return (from, to) => {
      const next: Point = [want[0] + to[0] - from[0], want[1] + to[1] - from[1]];
      const scale = ((next[0] - cx) * ux + (next[1] - cy) * uy) / (length * length);
      if (scale * length < MIN_STREET_LENGTH) return false;
      const points = start.map(([x, y]): Point => [cx + (x - cx) * scale, cy + (y - cy) * scale]);
      if (!this.setAreaPoints(ref, points)) return false;
      want = next;
      return true;
    };
  }

  /**
   * The points of a shape drawn by its box, its 4 corners first: a ring, a
   * railway station, a box-shaped building, castle, square, basin or
   * island. Null for others.
   */
  private boxOf(ref: ObjectRef): Point[] | null {
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      return s.ring ? s.points : null;
    }
    if (ref.kind === "station") return this.map.get(ref.kind, ref.id)!.points;
    if (ref.kind === "building" || ref.kind === "castle" || ref.kind === "square"
      || ref.kind === "basin" || ref.kind === "island") {
      const shaped = this.map.get(ref.kind, ref.id)!;
      return isBoxShape(shaped.shape) ? shaped.points : null;
    }
    return null;
  }

  /**
   * An arrow key pressed: move the control point under the mouse, of the
   * selected object, a step in the direction (dx, dy, each -1, 0 or 1): one
   * cell of the coordinate grid if it is shown, else 1 map px; so steps back
   * return it where it was. A
   * held key's repeats belong to the undo step of its first press. Returns
   * false if no control point is under the mouse.
   */
  nudge(dx: number, dy: number, repeat: boolean): boolean {
    const hovered = this.hovered;
    const sel = this.selection;
    if (this.currentMode !== "draw" || this.currentTool !== "select" || !hovered || !sel || !("id" in sel) || sel.kind === "label"
      || !sameRef(sel, hovered.ref)) {
      return false;
    }
    const { ref, index } = hovered;
    const at = this.controlPoints(ref)[index];
    if (!at) return false;
    const step = this.coordinateGrid && this.coordinateSpacing > 0 ? this.coordinateSpacing : 1;
    if (!repeat) this.saveUndo();
    // A repeat's step is undone by itself, if water or an island is refused where it ends.
    const settled = ref.kind === "basin" || ref.kind === "sea" || ref.kind === "island" || ref.kind === "street";
    const before = repeat && settled ? this.map.clone() : null;
    this.clashed = null;
    if (!this.moveControlPoint(ref, index, at, [at[0] + dx * step, at[1] + dy * step])) {
      if (!repeat) this.undoStack.pop();
      if (this.clashed && !repeat) this.tell(CLASH_MESSAGES[this.clashed]);
      this.clashed = null;
      return true;
    }
    const refused = this.settleSurfaces([ref]);
    if (refused) {
      this.map = before ?? this.undoStack.pop()!;
      this.changed();
      if (!repeat) this.tell(refused);
    } else if (ref.kind === "basin" || ref.kind === "island") {
      this.changed(); // a new name or type
    }
    return true;
  }

  /**
   * Enter or double-click: make a curved or polyline street or waterway, or
   * a railway, of the control points placed (at least 2), or a park,
   * district, street or waterway grid, city block, or polygon or curved
   * polygon building, square or basin of the vertices (at least 3).
   */
  finishDrawing(): void {
    const tool = this.currentTool;
    const pts = this.pending;
    if (tool === "block" && !this.blockRectangle) {
      if (pts.length >= 3) this.addBlock(pts);
      return;
    }
    let added: ObjectRef | null = null;
    if (this.drawsOpenLine) {
      if (pts.length < 2) return;
      if (this.waterWrong(pts)) return;
      this.saveUndo();
      if (tool === "railway") this.map.addRailway(pts);
      else {
        const street = this.map.addStreet(pts, this.drawsCurve ? innerIndexes(pts) : []);
        this.drawn(street);
        added = { kind: "street", id: street.id };
      }
    } else if (this.drawsShape && !this.drawsBox) {
      if (pts.length >= 3) this.addShape(pts);
      return;
    } else if (tool === "park" || tool === "district" || tool === "grid") {
      if (pts.length < 3) return;
      if (tool === "district" && !this.districtStepAllowed(pts[pts.length - 1], pts[0])) return;
      this.saveUndo();
      if (tool === "park") added = { kind: "park", id: this.map.addPark(pts).id };
      else if (tool === "district") added = { kind: "district", id: this.map.addDistrict(pts).id };
      else fitGrid(this.map, this.map.addGrid(this.gridType, pts, this.gridWater));
    } else if (tool === "area" || tool === "population") {
      if (pts.length < 3) return;
      this.pending = [];
      this.redrawMarks();
      void this.measureArea(pts);
      return;
    } else if (tool === "length") {
      // The length shown stays, as the polyline's.
      this.pending = [];
      this.redrawMarks();
      return;
    } else {
      return;
    }
    this.pending = [];
    this.changed();
    if (added) this.renameDrawn(added);
  }

  toMapPoint(clientX: number, clientY: number): Point | null {
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return [p.x, p.y];
  }

  private onClick(e: MouseEvent): void {
    // With Space held, the left button pans (see startPan).
    if (e.button !== 0 || this.currentTool === "select" || this.spaceHeld || this.finishedBy(e)) return;
    this.mouseAt = [e.clientX, e.clientY];
    this.noGridSnap = e.altKey;
    const raw = this.toMapPoint(e.clientX, e.clientY);
    if (!raw) return;
    const p = this.drawingPoint(raw);
    // A new measurement, or anything drawn, clears the one shown.
    if (this.pending.length === 0 && this.measurement) this.measurement = null;
    if (e.altKey && this.pending.length === 0 && this.selectsBlocks) this.blockClick(raw);
    else if (this.currentTool === "distance") this.distanceClick(...p);
    else if (this.currentTool === "length") this.lengthClick(...p);
    else if (this.drawsLine) this.streetClick(...p);
    else if (this.currentTool === "landmark") this.placeLandmark(...p, [e.clientX, e.clientY]);
    else if (this.currentTool === "sea") this.seaClick(...p);
    else if (this.currentTool === "fringe") this.fringeClick(...p);
    else if (this.drawsOpenLine) this.curveClick(...p);
    else if (this.drawsBox) this.boxClick(...p);
    else this.polygonClick(...p);
  }

  /**
   * A drawing tool's press or click is the second of a double click whose
   * first click finished the drawing (closing a polygon on its first vertex,
   * a box's second corner, a landmark placed): it does nothing, so the name
   * editor the drawing opened (see renameDrawn) stays open and no new drawing
   * starts.
   */
  private finishedBy(e: MouseEvent): boolean {
    return e.button === 0 && e.detail >= 2 && this.pending.length === 0;
  }

  private onMouseMove(e: MouseEvent): void {
    this.hovered = this.handleAt(e.target) ?? null;
    this.mouseAt = [e.clientX, e.clientY];
    if (!this.preview) return;
    this.noGridSnap = e.altKey;
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (p) this.showPreview([...this.pending, this.drawingPoint(p)]);
  }

  // ---------- selecting ----------

  /**
   * The object drawn by the given element (any of its shapes or its label), if
   * any; a street of a grid stands for its grid, a railway of a railway
   * network for its station.
   */
  objectAt(target: EventTarget | null): ObjectRef | undefined {
    const ref = this.partAt(target);
    return ref && this.ownerOf(ref);
  }

  /** The object selected for this one: a street of a grid is its grid's, a network railway its station's. */
  private ownerOf(ref: ObjectRef): ObjectRef {
    if (ref.kind !== "street") return ref;
    const grid = this.map.grids.find((g) => g.streets.includes(ref.id));
    const station = this.map.stationOf(ref.id);
    return grid ? { kind: "grid", id: grid.id } : station ? { kind: "station", id: station.id } : ref;
  }

  /**
   * The object Ctrl+click picks by the element: as objectAt, but a railway
   * of a railway network itself, to be merged.
   */
  private pickAt(target: EventTarget | null): ObjectRef | undefined {
    const ref = this.partAt(target);
    return ref?.kind === "street" && this.map.stationOf(ref.id) ? ref : this.objectAt(target);
  }

  /** The object of the element itself, a street of a grid or railway network too. */
  private partAt(target: EventTarget | null): ObjectRef | undefined {
    const el = target instanceof Element ? target.closest(OBJECT_SELECTOR) : null;
    if (!el) return undefined;
    for (const kind of OBJECT_KINDS) {
      const id = Number(el.getAttribute(`data-${kind}`) ?? NaN);
      if (!Number.isNaN(id)) return { kind, id };
    }
    return undefined;
  }

  /** The junction drawn by the element, or of the interchange it is a part of (see interchangePartAt), if any. */
  junctionAt(target: EventTarget | null): Junction | undefined {
    const part = this.interchangePartAt(target);
    if (part) return part.junction;
    const el = target instanceof Element ? target.closest(".junction") : null;
    if (!el) return undefined;
    const key = el.getAttribute("data-ways");
    return this.junctions.find((j) => junctionKey(j) === key);
  }

  /** The interchange drawn, of which the element is a part, if any. */
  private interchangePartAt(target: EventTarget | null): JunctionInterchange | undefined {
    const el = target instanceof Element ? target.closest("[data-interchange]") : null;
    const key = el?.getAttribute("data-interchange");
    return key ? this.layout?.interchanges.find((i) => interchangeKey(i) === key) : undefined;
  }

  /**
   * Of a junction that may have an interchange (see render.junctionInterchange),
   * the interchanges it may have and the one kept for it, `drawn` if it is (see
   * render.mapLayout); null for any other junction.
   */
  interchangeAt(j: Junction): (JunctionInterchange & { drawn: boolean }) | null {
    const exchange = this.layout ? junctionInterchange(j, this.layout) : null;
    if (!exchange) return null;
    const key = interchangeKey(exchange);
    return { ...exchange, drawn: this.layout!.interchanges.some((i) => interchangeKey(i) === key) };
  }

  /** The cloverleaf selected, as drawn. */
  private selectedCloverleaf(): JunctionInterchange | undefined {
    const sel = this.selection;
    if (sel?.kind !== "interchange") return undefined;
    return this.layout?.interchanges.find((i) => interchangeKey(i) === sel.key && i.meeting?.interchange === "cloverleaf");
  }

  /**
   * A drag of the selected cloverleaf's handle: its loops as large as reach
   * the mouse, MIN_LOOP_RADIUS widths of the wider street at least (see
   * geometry.cloverleafShape); drawn anew at each step.
   */
  private resizeCloverleaf(to: Point): boolean {
    const placed = this.selectedCloverleaf();
    if (!placed) return false;
    const least = MIN_LOOP_RADIUS * Math.max(placed.street.width, (placed.other as Street).width);
    placed.meeting!.radius = Math.max(least, loopRadius(placed.cloverleaf!, to));
    this.dirty = true;
    this.redraw();
    return true;
  }

  /** The control point clicked, of the selected object, if any. */
  private handleAt(target: EventTarget | null): { ref: ObjectRef; index: number } | undefined {
    const handle = target instanceof Element ? target.closest("circle.handle") : null;
    const sel = this.selection;
    if (!handle || !sel || sel.kind === "label" || sel.kind === "junction" || sel.kind === "multi"
      || sel.kind === "group" || sel.kind === "interchange") {
      return undefined;
    }
    return { ref: sel, index: Number(handle.getAttribute("data-handle")) };
  }

  /**
   * Select mode: the left button selects, drags a control point to move it,
   * drags a name to move it, drags an object of a group to move the group,
   * drags over empty canvas to select a group by a box; the right button drags
   * a control point to rotate. Ctrl+drag of a way's end or centre keeps it in
   * line (see moveAlong), of a box corner keeps the box square (see moveSquare),
   * of a free-form polygon's point resizes it around its centre (see moveScaled).
   * A label is selected with its object, not dragged: labels are placed in
   * Layout (see layoutMouseDown).
   * With any tool, the middle button, or the left one while Space is held, pans (see startPan).
   */
  private onMouseDown(e: MouseEvent): void {
    if (this.onScrollbar(e)) return;
    if (e.button === 1 || (e.button === 0 && this.spaceHeld)) {
      this.startPan(e);
      return;
    }
    if (this.currentTool !== "select") {
      if (this.finishedBy(e)) e.preventDefault(); // the name editor just opened keeps focus
      return;
    }
    if (this.currentMode === "layout") {
      this.layoutMouseDown(e);
      return;
    }
    const handle = this.handleAt(e.target);
    if (e.button === 2) {
      if (handle) {
        this.startDrag(e, this.steppedRotation(handle.ref, handle.index));
      }
      return;
    }
    if (e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest("circle.interchange-handle")) {
      this.startDrag(e, (_, to) => this.resizeCloverleaf(to));
      return;
    }
    // A cloverleaf is selected by its ramps; a roundabout's parts select its junction (see junctionAt).
    const part = this.interchangePartAt(target);
    if (part?.meeting?.interchange === "cloverleaf") {
      this.select({ kind: "interchange", key: interchangeKey(part) });
      return;
    }
    // A double click on a label renames its object.
    const named = e.detail >= 2 && !e.ctrlKey && !handle && target?.closest("text.label")
      ? this.objectAt(target) : undefined;
    if (named && this.hasName(named)) {
      e.preventDefault(); // the name editor keeps focus
      this.editName(named, [e.clientX, e.clientY]);
      return;
    }
    // A selected district is pressed within POINT_REACH of its outline, whatever lies there: its
    // border line alone, thin and dashed, is too narrow a target (see onOutline).
    const sel0 = this.selection;
    const pressed = this.toMapPoint(e.clientX, e.clientY);
    const district = sel0?.kind === "district" && !handle && !target?.closest("text.label") && pressed
      && this.onOutline(sel0, pressed) ? sel0 : undefined;
    // A double click on the selected object's line or outline puts a point in there (see insertPoint).
    const twice = e.detail >= 2 && !e.ctrlKey && !handle ? district ?? this.objectAt(target) : undefined;
    const at = twice && sel0 && "id" in sel0 && sel0.kind !== "label" && sameRef(sel0, twice)
      ? this.toMapPoint(e.clientX, e.clientY) : null;
    // A railway network's: into the railway double-clicked, not its station.
    const into = twice?.kind === "station" ? this.partAt(target) : twice;
    if (into && into.kind !== "station" && at && this.onOutline(into, at) && this.insertPoint(into, at)) {
      e.preventDefault();
      return;
    }
    if (handle) {
      const along = e.ctrlKey
        ? this.moveAlong(handle.ref, handle.index) ?? this.moveSquare(handle.ref, handle.index)
          ?? this.moveScaled(handle.ref, handle.index)
        : null;
      this.startDrag(e, along ?? this.snappedMove(handle.ref, handle.index));
      return;
    }
    const junction = district ? undefined : this.junctionAt(target);
    const obj = district ?? this.objectAt(target);
    const pick = this.pickAt(target);
    const label = target?.closest("text.label");
    const sel = this.selection;
    if (obj && sel?.kind === "group" && sel.refs.some((r) => sameRef(r, obj))) {
      this.startDrag(e, (from, to) => this.moveGroup(sel.refs, from, to), () => this.select(obj));
    } else if (e.ctrlKey && pick && this.family(pick)) {
      e.preventDefault();
      this.toggleInSelection(pick);
    } else if (obj && label && this.isIconless(obj)) {
      // A landmark with no icon is only its label: dragged, it moves whole, as by its icon.
      this.startDrag(e, this.snappedMove(obj, 0), () => this.select(obj));
    } else if (obj && label) {
      // A click on a label selects its object (a district is clicked by its label only).
      this.select(obj);
    } else if (junction) {
      this.select({ kind: "junction", ids: junction.ways.map((w) => w.id) });
    } else if (obj) {
      this.select(obj);
      if (obj.kind === "landmark") this.startDrag(e, this.snappedMove(obj, 0));
    } else {
      this.select(null);
      this.startBoxSelection(e);
    }
  }

  /**
   * The press is on one of the workspace's scrollbars, which lie between its
   * inner size and its full one: it scrolls, and is no press on the canvas
   * (in Layout, it would make the whole-canvas page active).
   */
  private onScrollbar(e: MouseEvent): boolean {
    const host = this.host;
    if (e.target !== host) return false;
    const rect = host.getBoundingClientRect();
    const x = e.clientX - rect.left - host.clientLeft;
    const y = e.clientY - rect.top - host.clientTop;
    return (x >= host.clientWidth && x < host.offsetWidth) || (y >= host.clientHeight && y < host.offsetHeight);
  }

  /**
   * Select mode in Layout: the left button drags a label of the active page
   * to move it (a click selects its object; a label with no icon, which is
   * its landmark, is only selected), drags a corner of the active partial
   * page to resize it (Ctrl: keeping its proportions; see resizePage), and
   * elsewhere drags a box over the canvas (see selectionBox) or, by a click,
   * makes the page under the mouse active (see activatePageAt).
   */
  private layoutMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    const corner = target?.closest("circle.page-handle");
    if (corner) {
      this.select(null);
      this.startDrag(e, this.resizePage(Number(corner.getAttribute("data-corner")), e.ctrlKey));
      return;
    }
    const label = target?.closest("text.label");
    const obj = label ? this.objectAt(target) : undefined;
    if (label && obj && !this.isIconless(obj)) {
      const index = Number(label.getAttribute("data-label") ?? 0); // of a street's labels
      this.startDrag(e, (_, to) => {
        this.moveLabel(obj, ...to, index);
        return true;
      }, () => this.select(obj));
    } else if (obj) {
      this.select(obj);
    } else {
      const at = this.toMapPoint(e.clientX, e.clientY);
      this.select(null);
      this.startBoxSelection(e, () => {
        if (at) this.activatePageAt(at);
      });
    }
  }

  private startDrag(e: MouseEvent, move: Drag["move"], click?: () => void, end?: () => void): void {
    e.preventDefault(); // no text selection or focus change while dragging
    this.endNameEdit?.(true); // the open name editor keeps focus, so close it here
    this.drag = { x: e.clientX, y: e.clientY, last: null, move, click, end };
    this.clashed = null;
  }

  /**
   * A drag over empty canvas draws a box; the objects inside it are selected
   * as a group (see selectInBox). Released without dragging, `click` runs.
   */
  private startBoxSelection(e: MouseEvent, click?: () => void): void {
    const box = svgEl(document, "rect", { class: "box-selection" });
    let corners: [Point, Point] | null = null;
    this.startDrag(e, (from, to) => {
      corners = [corners?.[0] ?? from, to];
      const [x1, y1, x2, y2] = boundingBox(corners);
      for (const [key, value] of Object.entries({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 })) {
        box.setAttribute(key, String(value));
      }
      if (!box.isConnected) this.svg.append(box);
      return true;
    }, click, () => {
      box.remove();
      if (corners) this.selectInBox(...corners);
    });
  }

  /**
   * A press while a drag or pan is still on: the release that should have
   * ended it was missed (released outside the window, the window losing
   * focus meanwhile). It ends now, as released where it was, but a drag that
   * had not moved is no click: its click (in Layout, making the page under
   * the old press active) would otherwise run at this press's release, far
   * from where it was pressed.
   */
  private dropMissedDrag(): void {
    if (this.drag) this.drag.click = undefined;
    if (this.drag || this.pan) this.onDragEnd();
  }

  private onDragMove(e: MouseEvent): void {
    const pan = this.pan;
    if (pan) {
      this.host.scrollLeft = pan.left - (e.clientX - pan.x);
      this.host.scrollTop = pan.top - (e.clientY - pan.y);
      return;
    }
    const drag = this.drag;
    if (!drag) return;
    this.noGridSnap = e.altKey;
    if (!drag.last) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD) return;
      drag.last = this.toMapPoint(drag.x, drag.y);
      if (!drag.last) return;
      if (!drag.end) this.saveUndo(); // the whole drag is one undo step
    }
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (p && drag.move(drag.last, p)) drag.last = p;
  }

  /**
   * The drag ends. Where it took the dragged objects, none may overlap one it
   * may not (see clashing; not tested on the way, see clashes), and water and
   * islands take what drawing them there would give them (see
   * settleSurfaces): if one overlaps, or water is refused, all goes back to
   * where the drag began, with a message.
   */
  private onDragEnd(): void {
    if (this.pan) {
      this.pan = null;
      this.host.classList.remove("panning");
      return;
    }
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    let refused: string | null = null;
    // In Layout, no shape moves: nothing to test.
    if (drag.last && !drag.end && this.currentMode === "draw") {
      const dragged = this.draggedRefs();
      const refs = dragged.filter((r): r is ObjectRef & { kind: Shaped } => isShaped(r.kind));
      const clash = this.clashTest(refs)(refs.map((r) => this.shapedRef(r)));
      refused = clash ? CLASH_MESSAGES[clash] : this.settleSurfaces(dragged);
      if (refused) {
        this.map = this.undoStack.pop()!; // as saved when the drag began
        this.stale = true;
      }
    }
    if (this.stale) this.redraw(); // the drag's changes, drawn once it ends
    if (!drag.last) drag.click?.();
    else drag.end?.();
    if (refused) this.tell(refused);
  }

  // ---------- editing ----------

  /** Points an object is dragged by (see edits.controlPoints). */
  controlPoints(ref: ObjectRef): Point[] {
    return controlPoints(this.map, ref);
  }

  /**
   * Move control point `index` of the object by the mouse travel from-to.
   * One step of a drag: the drag saves the undo state once, at its start.
   * A box corner resizes the box, the opposite corner fixed; a building's
   * inner corners keep their places in it (see geometry.resizeBox). The ends of a sea's
   * shoreline slide along the canvas edge, the ends of a fringe along its
   * shoreline, to the point nearest the mouse. Returns false if refused: a
   * street's control point may not come too close to the next one, a box
   * side may not get shorter than MIN_STREET_LENGTH nor a capsule or D-shape
   * too narrow (see shapeFits), a building, castle or square may not overlap
   * another of its kind, a fringe may not get shorter than MIN_STREET_LENGTH, and a
   * sea, bound to the canvas edge, does not move whole. A grid's anchor moves
   * its streets, not its polygon. A railway network moves whole by its
   * centre; a station's corner resizes the station, its railways' attached
   * ends following its sides (see fitStation).
   */
  moveControlPoint(ref: ObjectRef, index: number, from: Point, to: Point): boolean {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const whole = index === this.controlPoints(ref).length - 1;
    if (ref.kind === "grid") {
      const g = this.map.get("grid", ref.id)!;
      if (index === g.points.length) {
        g.dx += dx;
        g.dy += dy;
      } else {
        g.points = g.points.map(([x, y], i): Point =>
          whole || i === index ? [x + dx, y + dy] : [x, y]);
      }
      fitGrid(this.map, g);
    } else if (ref.kind === "fringe") {
      const f = this.map.get("fringe", ref.id)!;
      const hit = this.shorePointAt(to);
      if (!hit) return false;
      const { water, side } = hit.end;
      // It runs on along the shorelines it ran along, and that of the end moved.
      const via: [number, number][] = [...f.via, [water, side]];
      const [a, b] = index === 0 ? [hit.end, f.to] : [f.from, hit.end];
      const course = this.fringeCourse(a, b, true, via);
      if (course) {
        Object.assign(f, { from: course.from, to: course.to, via: course.via });
      } else if (f.via.some(([w, s]) => w === water && s === side)) {
        // Broken by water added across it: it stays broken.
        if (index === 0) f.from = hit.end;
        else f.to = hit.end;
      } else {
        return false;
      }
    } else if (ref.kind === "sea") {
      if (whole) return false;
      const sea = this.map.get("sea", ref.id)!;
      const { width, height } = this.map;
      // A shoreline end moved stays on the canvas edge.
      const end = index === 0 || index === sea.points.length - 1;
      sea.points = sea.points.map(([x, y], i): Point => (i !== index ? [x, y]
        : end ? nearestEdgePoint([x + dx, y + dy], width, height) : [x + dx, y + dy]));
      fitSea(sea, width, height);
    } else if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      if (s.ring && !whole) {
        const corners = resizeBox(s.points, index, [dx, dy], MIN_STREET_LENGTH);
        if (!corners) return false;
        s.points = corners;
        this.changed();
        return true;
      }
      // A closed line's start is its last point too: they move as one.
      const last = s.points.length - 1;
      const moved = (i: number) => whole || i === index || (s.closed === true && index === 0 && i === last);
      const points = s.points.map(([x, y], i): Point => (moved(i) ? [x + dx, y + dy] : [x, y]));
      if (!whole && (tooShort(points, index) || (s.closed && index === 0 && tooShort(points, last)))) return false;
      s.points = points;
    } else if (ref.kind === "station") {
      const s = this.map.get("station", ref.id)!;
      if (whole) {
        if (!this.mayMove(ref, s.points.map(([x, y]): Point => [x + dx, y + dy]))) return false;
        shiftObject(this.map, ref, dx, dy);
      } else if (index < 4) {
        const corners = resizeBox(s.points, index, [dx, dy], MIN_STREET_LENGTH);
        if (!corners || !this.mayMove(ref, corners) || !fitStation(this.map, s, corners)) return false;
      } else {
        const [r, k] = stationPoint(this.map, s, index);
        const points = r.points.map(([x, y], i): Point => (i === k ? [x + dx, y + dy] : [x, y]));
        if (tooShort(points, k)) return false;
        r.points = points;
      }
    } else if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      l.x += dx;
      l.y += dy;
    } else if (ref.kind === "block" && !whole && index === this.map.get("block", ref.id)!.points.length) {
      // The anchor: a sparse block's buildings shift by it, in its own directions.
      const b = this.map.get("block", ref.id)!;
      if (b.pattern !== "sparse") return false;
      const { u, v, w, h } = blockFrame(b);
      const shift: [number, number] = [b.shift[0] + ((dx * u[0] + dy * u[1]) * b.columns) / w,
        b.shift[1] + ((dx * v[0] + dy * v[1]) * b.rows) / h];
      if (!blockMoveAllowed(b, { ...b, shift })) return false; // they stop at the block's edge
      if (this.clashes([ref], [{ kind: "block", obj: { ...b, shift } }])) return false;
      b.shift = shift;
    } else {
      const area = this.map.get(ref.kind, ref.id)!;
      const corner = "shape" in area && isBoxShape(area.shape) && index < 4;
      const moved = corner
        ? resizeBox(area.points, index, [dx, dy], MIN_STREET_LENGTH)
        : area.points.map(([x, y], i): Point =>
          whole || i === index ? [x + dx, y + dy] : [x, y]);
      const points = moved && "shape" in area && !whole
        ? alignInnerCorners(area.shape, moved, index) : moved;
      return points !== null && this.setAreaPoints(ref, points);
    }
    this.changed();
    return true;
  }

  /**
   * Give a park, district, building, castle, square, basin or island these
   * points, unless refused (see mayMove). A district's shared vertices move
   * in the districts sharing them.
   */
  private setAreaPoints(ref: ObjectRef, points: Point[]): boolean {
    if (!this.mayMove(ref, points)) return false;
    const area = this.map.get(ref.kind, ref.id) as Park;
    const old = area.points;
    area.points = points;
    if (ref.kind === "district") this.moveSharedVertices(area as District, old);
    this.changed();
    return true;
  }

  /**
   * The building changed so (its points, an arc's band) is not narrower
   * anywhere than a building may be (see minBuildingWidth); or narrower than
   * it was before, so that one made narrow (on another scale) may still be
   * moved and widened.
   */
  private wideEnough(b: Building, changed: ShapeData): boolean {
    const least = Math.min(minBuildingWidth(this.map.style), narrowestPart(b));
    return narrowestPart(changed) >= least - 1e-9;
  }

  /**
   * Unless the object is a building narrower than a building may be (see
   * wideEnough), or a building, castle, square, basin or island that
   * would not fit its shape, or a building, castle, square, railway station
   * or city block that would overlap one it may not (see clashing), at these
   * points.
   */
  private mayMove(ref: ObjectRef, points: Point[]): boolean {
    if (ref.kind === "basin" || ref.kind === "island") {
      return shapeFits(this.map.get(ref.kind, ref.id)!.shape, points);
    }
    if (ref.kind === "block" && !blockAnglesFit(points, this.map.style)) return false;
    if (!isShaped(ref.kind)) return true;
    const { kind, obj } = this.shapedRef({ kind: ref.kind, id: ref.id });
    if ("shape" in obj && !shapeFits(obj.shape, points)) return false;
    if (ref.kind === "building") {
      const b = this.map.get("building", ref.id)!;
      if (!this.wideEnough(b, { ...b, points })) return false;
    }
    return !this.clashes([ref], [{ kind, obj: { ...obj, points } }]);
  }

  /**
   * The items would overlap ones of the map they may not (see clashing), but
   * those of `except`: their kind noted in `clashed`. Not tested during a
   * drag, which may pass over others on its way: only where it ends is (see
   * onDragEnd), and so each drag step stays quick.
   */
  private clashes(except: ObjectRef[], items: ShapedItem[]): boolean {
    if (this.drag) return false;
    const clash = this.clashTest(except)(items);
    if (clash) this.clashed = clash;
    return clash !== null;
  }

  /**
   * Rotate the object around its centre (its last control point) by the
   * angle the mouse travel from-to turns control point `index` by. A moved
   * area label turns with it. One step of a drag. Returns false if refused:
   * the centre does not rotate, nor does a landmark, a sea or a fringe, and
   * a building, castle or square may not overlap another of its kind. A building's
   * landmark icon stays upright. A grid's anchor rotates its streets around
   * their origin, not its polygon.
   */
  rotateControlPoint(ref: ObjectRef, index: number, from: Point, to: Point): boolean {
    const angle = this.turnAngle(ref, index, from, to);
    return angle !== null && this.turnBy(ref, index, angle);
  }

  /**
   * A right-drag of control point `index`: rotates the object as
   * rotateControlPoint, or with Rotate in 15° steps (Edit > Preferences) by steps: a
   * straight street or a shape drawn by its box comes to compass directions,
   * whole steps from upright (see compassAngle); another turns by whole
   * steps of the angle turned since the drag began.
   */
  private steppedRotation(ref: ObjectRef, index: number): Drag["move"] {
    const start = this.compassAngle(ref) ?? 0; // its direction when the drag began
    let dragged = 0; // the angle the mouse has turned by
    let turned = 0; // the angle the object has turned by
    return (from, to) => {
      const angle = this.turnAngle(ref, index, from, to);
      if (angle === null) return false;
      if (!this.rotateSteps) return this.turnBy(ref, index, angle);
      const next = Math.round((start + dragged + angle) / ROTATE_STEP) * ROTATE_STEP - start;
      if (next !== turned && !this.turnBy(ref, index, next - turned)) return false;
      dragged += angle;
      turned = next;
      return true;
    };
  }

  /**
   * The direction of a straight street (start to end) or of a shape drawn by
   * its box (a ring, a railway station, a box-shaped building, castle,
   * square, basin or island: its top side, left to right before turning), or
   * of a rectangular street grid's streets (its angle; turned by its polygon
   * or its anchor), radians clockwise on screen from the right. Null for
   * others, which have no direction to align: curves, polylines, polygons,
   * radial and irregular grids (their streets' directions vary). A braided
   * grid's streets wind along its direction, so it aligns as a rectangular one.
   */
  private compassAngle(ref: ObjectRef): number | null {
    if (ref.kind === "grid") {
      const g = this.map.get("grid", ref.id)!;
      return g.type === "rectangular" || g.type === "braided" ? (g.angle * Math.PI) / 180 : null;
    }
    const street = ref.kind === "street" ? this.map.get("street", ref.id)! : null;
    const box = street?.points.length === 2 ? street.points : this.boxOf(ref);
    if (!box) return null;
    const [[x1, y1], [x2, y2]] = box;
    return Math.atan2(y2 - y1, x2 - x1);
  }

  /**
   * The centre control point `index` turns the object around: its last
   * control point, or a grid's streets' origin for its anchor. Null if the
   * object does not turn by it (see rotateControlPoint).
   */
  private turnCenter(ref: ObjectRef, index: number): Point | null {
    const points = this.controlPoints(ref);
    if (ref.kind === "landmark" || ref.kind === "sea" || ref.kind === "fringe"
      || index === points.length - 1) return null;
    const grid = ref.kind === "grid" ? this.map.get("grid", ref.id)! : null;
    return grid !== null && index === grid.points.length ? gridFrame(grid).origin : points[points.length - 1];
  }

  /**
   * The angle the mouse travel from-to turns control point `index` by around
   * the object's centre, radians in (-π, π]. Null if the object does not
   * turn by the point, or the mouse is too near the centre to tell.
   */
  private turnAngle(ref: ObjectRef, index: number, from: Point, to: Point): number | null {
    const center = this.turnCenter(ref, index);
    if (!center) return null;
    const [cx, cy] = center;
    if (Math.hypot(from[0] - cx, from[1] - cy) < 1 || Math.hypot(to[0] - cx, to[1] - cy) < 1) {
      return null; // no direction this near the centre
    }
    const angle = Math.atan2(to[1] - cy, to[0] - cx) - Math.atan2(from[1] - cy, from[0] - cx);
    return angle > Math.PI ? angle - 2 * Math.PI : angle <= -Math.PI ? angle + 2 * Math.PI : angle;
  }

  /** Rotate the object by the angle, as rotateControlPoint by control point `index`. */
  private turnBy(ref: ObjectRef, index: number, angle: number): boolean {
    const grid = ref.kind === "grid" ? this.map.get("grid", ref.id)! : null;
    const byAnchor = grid !== null && index === grid.points.length;
    const center = this.turnCenter(ref, index);
    // turnCenter refuses these kinds too: checked here for their types.
    if (!center || ref.kind === "landmark" || ref.kind === "sea" || ref.kind === "fringe") return false;
    const turn = (p: Point) => rotatePoint(p, center, angle);
    if (ref.kind === "grid") {
      const g = grid!;
      // Turned whole, its streets' origin turns with its polygon.
      if (!byAnchor) {
        g.points = g.points.map(turn);
        [g.dx, g.dy] = rotatePoint([g.dx, g.dy], [0, 0], angle);
      }
      g.angle += (angle * 180) / Math.PI;
      fitGrid(this.map, g);
    } else if (ref.kind === "block" && index === this.map.get("block", ref.id)!.points.length) {
      // A sparse block's anchor turns each building round its centre.
      const b = this.map.get("block", ref.id)!;
      const values: Partial<Block> = { angle: b.angle + (angle * 180) / Math.PI };
      // Directions where the buildings would go out of the block are skipped.
      if (!blockMoveAllowed(b, { ...b, ...values })) return false;
      if (this.clashes([ref], [{ kind: "block", obj: { ...b, ...values } }])) return false;
      Object.assign(b, values);
    } else {
      // A street, a station with its railways, an area: a moved area label turns with it.
      const obj = this.map.get(ref.kind, ref.id)!;
      const old = obj.points;
      if (!this.mayMove(ref, old.map(turn))) return false;
      mapPoints(this.map, ref, turn);
      if (ref.kind === "district") this.moveSharedVertices(obj as District, old);
      if ("labelDx" in obj) [obj.labelDx, obj.labelDy] = rotatePoint([obj.labelDx, obj.labelDy], [0, 0], angle);
    }
    this.changed();
    return true;
  }

  /**
   * Move the object's label to map point (x, y), in Layout, on the active
   * page (see labelScope): a street's or fringe's label `index`
   * to the nearest point of it (either half of a ring's label: they are
   * alike, the other follows on the opposite side), not onto another of its
   * labels (see labelsApart), a landmark label no farther than
   * LANDMARK_LABEL_RANGE from it on screen at normal size (the label keeps
   * its distance on screen at any zoom). One step of a drag: the drag saves
   * the undo state once, at its start.
   */
  moveLabel(ref: ObjectRef, x: number, y: number, index = 0): void {
    if (this.currentMode !== "layout" || ref.kind === "grid") return; // a grid is nameless
    const { map, shift: [sx, sy], runs } = this.labelScope();
    const p: Point = [x - sx, y - sy];
    if (!map.get(ref.kind, ref.id)) return;
    if (ref.kind === "street" || ref.kind === "fringe") {
      const way = map.get(ref.kind, ref.id)!;
      const labels = way.labels.slice();
      labels[index] = labelPosAt(map, way, p, runs);
      if (labelsApart(map, way, labels, runs)) way.labels = labels;
      this.keepLabels(ref, "labels");
      this.selection = { kind: "label", of: ref.kind, id: ref.id, index };
      this.changed();
      return;
    } else if (ref.kind === "landmark") {
      const l = map.get("landmark", ref.id)!;
      const [dx, dy] = [(p[0] - l.x) * this.zoom, (p[1] - l.y) * this.zoom];
      const scale = Math.min(1, LANDMARK_LABEL_RANGE / (Math.hypot(dx, dy) || 1));
      l.labelDx = dx * scale;
      l.labelDy = dy * scale;
    } else {
      const area = map.get(ref.kind, ref.id)!;
      const [cx, cy] = areaCenter(area);
      area.labelDx = p[0] - cx;
      area.labelDy = p[1] - cy;
    }
    this.keepLabels(ref, "offset");
    this.selection = { kind: "label", of: ref.kind, id: ref.id };
    this.changed();
  }

  /**
   * Select the object's label and open a text box to edit the name (see
   * hasName): over its label on screen nearest window point `at` (of a
   * street's labels, or a ring's 2, the one double-clicked), or at `at` if it
   * has none on screen (nameless, hidden or left out). An empty name makes
   * the object nameless; a landmark with no icon, which is only its label,
   * is deleted. In Draw only.
   */
  editName(ref: ObjectRef, at: Point = [0, 0]): void {
    if (this.currentMode !== "draw") return;
    this.endNameEdit?.(true);
    const obj = this.map.get(ref.kind, ref.id);
    if (!obj || !("name" in obj) || !this.hasName(ref)) return;
    this.select({ kind: "label", of: ref.kind, id: ref.id });
    const centres = Array.from(this.svg.querySelectorAll(`text.label[data-${ref.kind}="${ref.id}"]`), (label): Point => {
      const rect = label.getBoundingClientRect();
      return [rect.left + rect.width / 2, rect.top + rect.height / 2];
    });
    const distance = (p: Point) => Math.hypot(p[0] - at[0], p[1] - at[1]);
    const [x, y] = centres.reduce<Point | null>((best, p) => (best && distance(best) <= distance(p) ? best : p), null)
      ?? at;
    const input = document.createElement("input");
    input.className = "name-editor";
    input.value = obj.name;
    input.size = Math.max(obj.name.length + 2, 12);
    input.style.left = `${x}px`;
    input.style.top = `${y}px`;

    const end = (commit: boolean) => {
      if (this.endNameEdit !== end) return;
      this.endNameEdit = null;
      input.remove();
      const name = input.value.trim();
      if (!commit || name === obj.name) return;
      if (!name && this.isIconless(ref)) {
        this.select(ref);
        this.deleteSelected();
      } else {
        this.setName(obj, name);
      }
    };
    this.endNameEdit = end;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") end(true);
      else if (e.key === "Escape") end(false);
    });
    input.addEventListener("blur", () => end(true));
    document.body.append(input);
    input.focus();
    input.select();
  }

  /**
   * The right-click menus: of a junction, an object, or several picked by
   * Ctrl+click, in Draw; in Layout, an object's (its Label submenu only: see
   * menus.objectMenu) and those of the active page's border, title and scale bar.
   */
  private onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    if (this.handleAt(e.target)) return; // the right button rotates by a control point
    this.pending = [];
    if (this.currentMode === "layout") {
      this.layoutMenu(e);
      return;
    }
    const junction = this.junctionAt(e.target);
    const obj = this.objectAt(e.target);
    const pick = this.pickAt(e.target);
    const sel = this.selection;
    // A group can only be moved: it has no menu.
    if (obj && sel?.kind === "group" && sel.refs.some((r) => sameRef(r, obj))) return;
    if (pick && sel?.kind === "multi" && sel.refs.some((r) => sameRef(r, pick))) {
      showContextMenu(e.clientX, e.clientY, this.multiMenu(sel.refs, [e.clientX, e.clientY]));
    } else if (junction) {
      this.select({ kind: "junction", ids: junction.ways.map((w) => w.id) });
      // The redraw made new junction objects: take the selected one's.
      const j = this.junctions.find((o) => junctionKey(o) === junctionKey(junction))!;
      showContextMenu(e.clientX, e.clientY, junctionMenu(this, j));
    } else if (obj) {
      this.select(obj);
      showContextMenu(e.clientX, e.clientY, objectMenu(this, obj, [e.clientX, e.clientY]));
    } else {
      this.select(null);
    }
  }

  /**
   * The right-click menus in Layout (see onContextMenu). In the selection
   * box: New page from selection. On the active page's border, title or
   * scale bar: their own menus. On a label: its label items only (see
   * menus.objectMenu). Elsewhere in the active page: the label items of
   * the object there, if any (one whose label is hidden has none to click), then the
   * page's Border…, Title… and Scale bar…, adding or changing them, and
   * Delete page (a partial page).
   */
  private layoutMenu(e: MouseEvent): void {
    const at = this.toMapPoint(e.clientX, e.clientY);
    const inside = (box: Box) => at !== null && at[0] >= box[0] && at[0] <= box[2] && at[1] >= box[1] && at[1] <= box[3];
    if (this.selectionBox && inside(this.selectionBox)) {
      showContextMenu(e.clientX, e.clientY, [
        { label: "New page from selection", shortcut: "Alt+S", action: () => this.newPage() },
      ]);
      return;
    }
    const frame = e.target instanceof Element
      ? e.target.closest("[data-border], [data-title], [data-scale-bar]") : null;
    const obj = frame ? undefined : this.objectAt(e.target);
    this.select(obj ?? null);
    if (!frame) {
      const onLabel = e.target instanceof Element ? e.target.closest("text.label") : null;
      const label = onLabel?.getAttribute("data-label");
      const items = obj ? objectMenu(this, obj, [e.clientX, e.clientY], label ? Number(label) : undefined) : [];
      // A label has its own menu only; elsewhere, the page's items follow.
      if (!(obj && onLabel) && inside(this.pageBox)) {
        items.push(
          { label: "Border…", action: () => void this.editBorder() },
          { label: "Title…", action: () => void this.editTitle() },
          { label: "Scale bar…", action: () => void this.editScaleBar() },
          ...(this.page ? [{ label: "Delete page", action: () => this.deletePage() }] : []),
        );
      }
      if (items.length > 0) showContextMenu(e.clientX, e.clientY, items);
    } else if (frame.hasAttribute("data-border")) {
      showContextMenu(e.clientX, e.clientY, [
        { label: "Border width…", action: () => void this.editBorder() },
        { label: "Delete border", action: () => this.setFrame("border", null) },
      ]);
    } else if (frame?.hasAttribute("data-title")) {
      showContextMenu(e.clientX, e.clientY, [
        { label: "Title settings…", action: () => void this.editTitle() },
        { label: "Delete title", action: () => this.setFrame("title", null) },
      ]);
    } else if (frame) {
      showContextMenu(e.clientX, e.clientY, [
        { label: "Scale bar settings…", action: () => void this.editScaleBar() },
        { label: "Delete scale bar", action: () => this.setFrame("scaleBar", null) },
      ]);
    }
  }

  /**
   * The border, title and scale bar changed: in Layout, of the active page,
   * a partial page's own or (the whole-canvas page) the map's; null in Draw,
   * where they are not changed.
   */
  private get frame(): Pick<Page, "border" | "title" | "scaleBar"> | null {
    return this.currentMode === "layout" ? this.page ?? this.map : null;
  }

  /**
   * Map > Border, or its menu, in Layout: ask the active page's border width
   * (see askBorder, frame), starting from its border's or the default, and
   * set it; the page gets a border if it had none.
   */
  async editBorder(): Promise<void> {
    if (!this.frame) return;
    const border = await this.askBorder(this.frame.border ?? { ...DEFAULT_BORDER });
    if (border) this.setFrame("border", border);
  }

  /**
   * Map > Title, or its menu, in Layout: ask the active page's title settings
   * (see askTitle, frame), starting from its title's or the default, and set
   * them; the page gets a title if it had none. Emptying its text deletes
   * it. Placed where the scale bar is, it is refused, with a message.
   */
  async editTitle(): Promise<void> {
    if (!this.frame) return;
    const title = await this.askTitle(this.frame.title ?? { ...DEFAULT_TITLE });
    const scaleBar = this.frame?.scaleBar;
    if (!title) return;
    if (!title.text.trim()) this.setFrame("title", null);
    else if (scaleBar && sameSlot(title, scaleBar)) this.tell(SLOT_MESSAGES.title);
    else this.setFrame("title", title);
  }

  /**
   * Map > Scale bar, or its menu, in Layout: ask the active page's scale bar
   * settings (see askScaleBar, frame), starting from its scale bar's or the
   * default, and set them; the page gets a scale bar if it had none. Placed
   * where the title is, it is refused, with a message.
   */
  async editScaleBar(): Promise<void> {
    if (!this.frame) return;
    const scaleBar = await this.askScaleBar(this.frame.scaleBar ?? { ...DEFAULT_SCALE_BAR });
    const title = this.frame?.title;
    if (!scaleBar) return;
    if (title && sameSlot(scaleBar, title)) this.tell(SLOT_MESSAGES.scaleBar);
    else this.setFrame("scaleBar", scaleBar);
  }

  /** Give the active page (see frame) this border, title or scale bar, or none: one undo step. */
  private setFrame<K extends "border" | "title" | "scaleBar">(kind: K, value: Page[K]): void {
    if (!this.frame) return;
    this.saveUndo();
    this.frame![kind] = value;
    this.changed();
  }

  /**
   * In Layout, on the active page (see labelScope): hide the object's labels,
   * or show them whatever decluttering would leave out, or (undefined) show
   * them as decluttering decides: one undo step.
   */
  setLabelMode(ref: ObjectRef, mode: LabelMode | undefined): void {
    const obj = this.currentMode === "layout" ? this.labelled(ref) as Labelled | undefined : undefined;
    if (!obj || obj.labelMode === mode) return;
    this.saveUndo();
    if (mode) obj.labelMode = mode;
    else delete obj.labelMode;
    this.keepLabels(ref, "labelMode");
    if (this.selection?.kind === "label") this.selection = { kind: this.selection.of, id: this.selection.id };
    this.changed();
  }

  /**
   * In Layout, on the active page (see labelScope): another label of the
   * street's or fringe's name, at the point of it nearest map point p, or,
   * if it would overlap one of its labels there, as near to it as it
   * overlaps none (see freeLabelPos); refused, with a message, if there is
   * no room for it anywhere along it.
   */
  addLabel(of: Street | Fringe, p: Point): void {
    const ref: ObjectRef = { kind: this.wayKind(of), id: of.id };
    const { map, shift: [sx, sy], runs } = this.labelScope();
    const way = this.currentMode === "layout" ? map.get(ref.kind, ref.id) as Street | Fringe | undefined : undefined;
    if (!way) return;
    const pos = freeLabelPos(map, way, labelPosAt(map, way, [p[0] - sx, p[1] - sy], runs), runs);
    if (pos === undefined) {
      this.tell(LABEL_OVERLAP_MESSAGE);
      return;
    }
    const labels = [...way.labels, pos];
    this.saveUndo();
    way.labels = labels;
    this.keepLabels(ref, "labels");
    this.selection = { kind: "label", of: ref.kind, id: way.id, index: labels.length - 1 };
    this.changed();
  }

  /** In Layout, on the active page: remove label `index` of the street or fringe, unless it is its only one. */
  removeLabel(of: Street | Fringe, index: number): void {
    const ref: ObjectRef = { kind: this.wayKind(of), id: of.id };
    const way = this.currentMode === "layout" ? this.labelled(ref) as Street | Fringe | undefined : undefined;
    if (!way || way.labels.length < 2) return;
    this.saveUndo();
    way.labels = way.labels.filter((_, i) => i !== index);
    this.keepLabels(ref, "labels");
    this.selection = ref;
    this.changed();
  }

  /**
   * The object has a name to edit (see editName): not a grid, a city block, a
   * railway or a thicket, which are nameless.
   */
  hasName(ref: ObjectRef): boolean {
    const obj = this.map.get(ref.kind, ref.id);
    return !!obj && "name" in obj && ref.kind !== "block"
      && !("type" in obj && (obj.type === "railway" || obj.type === "thicket"));
  }

  /** The object is a landmark with no icon: only its label (see ICONLESS_KINDS). */
  isIconless(ref: ObjectRef): boolean {
    return ref.kind === "landmark" && isIconless(this.map.get("landmark", ref.id)!.kind);
  }

  private wayKind(way: Street | Fringe): "street" | "fringe" {
    return "controls" in way ? "street" : "fringe";
  }

  /** Make all the grid's streets pedestrian, or open to traffic. */
  setGridPedestrian(g: Grid, pedestrian: boolean): void {
    this.setGrid(g, { pedestrian });
  }

  /** Change the grid's values and lay its streets out anew (see edits.fitGrid): one undo step. */
  setGrid(g: Grid, values: Partial<Grid>): void {
    if (JSON.stringify({ ...g, ...values }) === JSON.stringify(g)) return;
    this.saveUndo();
    Object.assign(g, values);
    fitGrid(this.map, g);
    this.changed();
  }

  /** Remove the grid, leaving its streets as streets of their own. */
  separateGrid(g: Grid): void {
    this.saveUndo();
    this.map.deleteGrid(g.id, true);
    this.selection = null;
    this.changed();
  }

  // ---------- castles ----------

  /** Change the castle's values; refused, with a message, if it would then overlap another. */
  setCastle(c: Castle, values: Partial<Castle>): void {
    this.setShaped("castle", c, values);
  }

  /**
   * Change the values of a castle or city block; refused, with a message, if
   * it (its buildings) would then overlap another it may not (see clashing).
   * True if changed.
   */
  private setShaped<K extends "castle" | "block">(kind: K, obj: MapObjects[K], values: Partial<MapObjects[K]>): boolean {
    const changed = { ...obj, ...values };
    if (JSON.stringify(changed) === JSON.stringify(obj)) return false;
    if (this.clashTest([{ kind, id: obj.id }])([{ kind, obj: changed }])) {
      this.tell(CLASH_MESSAGES[kind]);
      return false;
    }
    this.saveUndo();
    Object.assign(obj, values);
    this.changed();
    return true;
  }

  // ---------- city blocks ----------

  /** Tell how many buildings the block has fewer than asked as none may be too narrow (see blockShortfall), if more than `before`. */
  private tellNarrow(b: Block, before = 0): void {
    const n = blockShortfall(b, this.map.style);
    if (n <= before) return;
    this.tell(b.pattern === "sparse"
      ? `${n === 1 ? "A building" : `${n} buildings`} of the block narrower than ${MIN_BUILDING_METERS} m `
        + `${n === 1 ? "is" : "are"} left out.`
      : `${n === 1 ? "One building" : `${n} buildings`} fewer than asked fit in the block: `
        + `none is narrower than ${MIN_BUILDING_METERS} m.`);
  }

  /**
   * Add a city block of the polygon (or a rectangle's corners), of the
   * current pattern, as deep as a perimeter block may be (see
   * MAX_BLOCK_DEPTH_METERS); refused, with a message, if a corner is too
   * sharp or too wide (see blockAnglesFit) or its buildings would overlap
   * others. Told if fewer buildings fit than asked (see blockShortfall).
   */
  private addBlock(points: Point[]): void {
    if (!blockAnglesFit(points, this.map.style)) {
      this.tell(`A city block's corners are from ${MIN_BLOCK_ANGLE}° to ${MAX_BLOCK_ANGLE}° inside.`);
      return;
    }
    const depth = toPixels(MAX_BLOCK_DEPTH_METERS, this.map.style);
    const block = { ...new CityMap().addBlock(this.blockPattern, points, depth), id: 0 };
    if (this.clashTest()([{ kind: "block", obj: block }])) {
      this.tell(CLASH_MESSAGES.block);
      return;
    }
    this.saveUndo();
    const added = this.map.addBlock(this.blockPattern, points, depth);
    added.seed = block.seed;
    this.pending = [];
    this.changed();
    this.tellNarrow(added);
  }

  /**
   * Change the block's values; refused, with a message, if its buildings would then overlap others.
   * Told if fewer of them then fit than asked (see blockShortfall).
   */
  setBlock(b: Block, values: Partial<Block>): void {
    const before = blockShortfall(b, this.map.style);
    if (this.setShaped("block", b, values)) this.tellNarrow(b, before);
  }

  /**
   * Remove the block, leaving its buildings as polygon buildings of their own
   * (a ring cut open where it starts), and select them as a group. A
   * suburban block's plots are left as nameless parks under them.
   */
  separateBlock(b: Block): void {
    this.saveUndo();
    const ground = (b.pattern === "suburban" ? suburbanPlots(b, this.map.style) : []).map((plot): ObjectRef => {
      const park = this.map.addPark(plot);
      park.name = "";
      return { kind: "park", id: park.id };
    });
    const refs = blockBuildings(b, this.map.style).map((bb): ObjectRef => {
      const points = bb.hole ? [...bb.outline, bb.outline[0], bb.hole[0], ...bb.hole.slice(1).reverse(), bb.hole[0]]
        : bb.outline;
      const building = this.map.addBuilding("polygon", points);
      building.name = "";
      return { kind: "building", id: building.id };
    });
    this.map.delete({ kind: "block", id: b.id });
    refs.push(...ground);
    this.selection = refs.length > 0 ? { kind: "group", refs } : null;
    this.changed();
  }

  // ---------- railway networks ----------

  /**
   * Add a railway station of the box corners, after asking for its railways
   * (see askStation): each straight, STATION_RAILWAY_LENGTH long, going out
   * across its side, with one curve control midway. A station overlapping a
   * building or another station is refused.
   */
  async addStation(corners: Point[]): Promise<void> {
    if (this.clashTest()([{ kind: "station", obj: { shape: "rectangle", points: corners } }])) {
      this.tell(CLASH_MESSAGES.station);
      return;
    }
    this.pending = [];
    this.redrawMarks();
    const answer = await this.askStation();
    if (!answer) return;
    const { sides, count } = answer;
    if (!Number.isInteger(count) || count < 1 || count > MAX_STATION_RAILWAYS) {
      this.tell(`The number of railways must be a whole number from 1 to ${MAX_STATION_RAILWAYS}.`);
      return;
    }
    this.saveUndo();
    const station = this.map.addStation(corners, sides);
    for (const { at, out } of stationEnds(corners, sides, count)) {
      const along = (d: number): Point => [at[0] + d * out[0], at[1] + d * out[1]];
      const railway = this.map.addRailway(
        [at, along(STATION_RAILWAY_LENGTH / 2), along(STATION_RAILWAY_LENGTH)]);
      station.railways.push(railway.id);
    }
    this.changed();
    this.renameDrawn({ kind: "station", id: station.id });
  }

  // ---------- groups ----------

  private selectGroup(refs: ObjectRef[]): void {
    this.select(refs.length > 0 ? { kind: "group", refs } : null);
  }

  /** Ctrl+A: select all objects as a group (see movableRefs), in select mode; in Draw only. */
  selectAll(): void {
    if (this.currentMode !== "draw") return;
    if (this.currentTool !== "select") this.tool = "select";
    this.selectGroup(movableRefs(this.map, () => true));
  }

  /**
   * Select as a group the objects wholly inside the box of corners a and b
   * (in Layout, none: they do not move there); the box, cut to the canvas,
   * stays shown (see selectionBox), even with nothing in it.
   */
  selectInBox(a: Point, b: Point): void {
    const [x1, y1, x2, y2] = boundingBox([a, b]);
    const refs = this.currentMode === "layout" ? []
      : movableRefs(this.map, ([x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2);
    this.selection = refs.length > 0 ? { kind: "group", refs } : null;
    const box: Box = [Math.max(0, x1), Math.max(0, y1), Math.min(this.map.width, x2), Math.min(this.map.height, y2)];
    this.selectionBox = box[2] > box[0] && box[3] > box[1] ? box : null;
    this.redrawMarks();
  }

  /** The selection box, if any, drawn over the map (see selectionBox). */
  private addSelectionBox(): void {
    if (!this.selectionBox) return;
    const [x1, y1, x2, y2] = this.selectionBox;
    this.marks!.append(svgEl(document, "rect", { class: "box-selection", x: x1, y: y1, width: x2 - x1, height: y2 - y1 }));
  }

  /**
   * Move the objects of a group together by the mouse travel from-to. One
   * step of a drag. Refused if a building, castle, square or station would
   * overlap one left in place that it may not (see clashing).
   */
  moveGroup(refs: ObjectRef[], from: Point, to: Point): boolean {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const moved = refs.filter((r): r is ObjectRef & { kind: Shaped } => isShaped(r.kind))
      .map((r): ShapedItem => {
        const { kind, obj } = this.shapedRef(r);
        return { kind, obj: { ...obj, points: obj.points.map(([x, y]): Point => [x + dx, y + dy]) } };
      });
    if (this.clashes(refs, moved)) return false;
    const movedDistricts = refs.filter((r) => r.kind === "district").map((r) => r.id);
    for (const ref of refs) {
      const old = this.map.get(ref.kind, ref.id)!;
      const oldPoints = "points" in old ? old.points : [];
      shiftObject(this.map, ref, dx, dy);
      if (ref.kind === "district") {
        this.moveSharedVertices(old as District, oldPoints, movedDistricts);
      }
    }
    this.changed();
    return true;
  }

  // ---------- multiple selection and merging ----------

  /** What the object can be merged with, if it can be picked by Ctrl+click: not a ring nor a closed line. */
  private family(ref: ObjectRef): Family | null {
    if (ref.kind === "fringe") return this.map.get("fringe", ref.id)!.type;
    if (ref.kind !== "street") return null;
    const s = this.map.getStreet(ref.id)!;
    if (s.ring || s.closed) return null;
    return s.type === "railway" ? "railway" : isWater(s) ? "waterway" : "street";
  }

  /**
   * Ctrl+click: add the object to the selection, or take it out if it is in.
   * A street, railway, waterway or fringe selected alone is taken in first.
   */
  private toggleInSelection(ref: ObjectRef): void {
    const sel = this.selection;
    const refs = sel?.kind === "multi" ? sel.refs.slice()
      : sel && sel.kind !== "label" && sel.kind !== "junction" && sel.kind !== "group" && sel.kind !== "interchange"
        && this.family(sel) ? [sel] : [];
    const i = refs.findIndex((r) => sameRef(r, ref));
    if (i >= 0) refs.splice(i, 1);
    else refs.push(ref);
    // A railway of a railway network is never selected alone: it stays picked, to be merged.
    const single = refs.length === 1 && sameRef(this.ownerOf(refs[0]), refs[0]);
    this.select(refs.length === 0 ? null : single ? refs[0] : { kind: "multi", refs });
  }

  /** The menu of several objects selected; `at`: the window point it opens at. */
  private multiMenu(refs: ObjectRef[], at: Point): MenuItem[] {
    const objs = refs.map((r) => this.map.get(r.kind as "street" | "fringe", r.id)!);
    return [
      { label: "Set width…", action: () => askStreetWidth(this, objs) },
      { label: "Merge", action: () => this.merge(refs, at) },
    ];
  }

  /**
   * Why the objects cannot be merged, or null if they can: they must be of
   * one family, of equal width, and fringes along one shoreline. Of railways
   * of railway networks, one at most, and its end at its station stays an
   * end of the merged railway.
   */
  mergeRefusal(refs: ObjectRef[]): string | null {
    const family = this.family(refs[0]);
    if (refs.length < 2 || refs.some((r) => this.family(r) !== family)) {
      return "Only streets, railways, waterways, quays, beaches or thickets of one kind can be merged.";
    }
    const widths = refs.map((r) => this.map.get(r.kind as "street" | "fringe", r.id)!.width);
    if (widths.some((w) => w !== widths[0])) return "Only ways of equal width can be merged.";
    if (refs[0].kind === "fringe" && !this.mergedCourse(refs)) {
      const plural = { quay: "quays", beach: "beaches", thicket: "thickets" }[family as FringeType];
      return `Only ${plural} of the same shoreline can be merged.`;
    }
    const networked = refs.filter((r) => r.kind === "street" && this.map.stationOf(r.id));
    if (networked.length > 1) {
      return "A railway of a railway network can be merged only with railways of no network.";
    }
    if (networked.length === 1) {
      const attached = this.map.getStreet(networked[0].id)!.points[0];
      // Joined first, so as not to be shifted off its station (see merge).
      const railways = [networked[0], ...refs.filter((r) => r !== networked[0])]
        .map((r) => this.map.getStreet(r.id)!);
      const { points } = joinLines(railways, MIN_STREET_LENGTH, turnRadius(railways[0]));
      if (!samePoint(points[0], attached) && !samePoint(points.at(-1)!, attached)) {
        return "A railway of a railway network stays attached to its station: "
          + "merge other railways to its free end.";
      }
    }
    return null;
  }

  /**
   * Merge the objects into the first one picked (see mergeRefusal), then offer
   * their names for it, in a menu at window point `at`. Streets, railways and
   * waterways are joined end to end (see geometry.joinLines), ends that
   * nearly meet by shifting a line, never turning it; fringes run on
   * along their shoreline from end to end, over the gaps between them. At
   * each junction, the merged way meets others as its part did there, its
   * interchanges kept (see meetingsAt). Merged with a railway of a railway
   * network, a railway takes its place in the network, starting at the station.
   */
  merge(refs: ObjectRef[], at: Point = [0, 0]): void {
    const refusal = this.mergeRefusal(refs);
    if (refusal) {
      this.tell(refusal);
      return;
    }
    const ways = refs.map((r) => this.map.getWay(r.id)!);
    const [kept, ...others] = ways;
    const course = "via" in kept ? this.mergedCourse(refs)! : null;
    const station = ways.map((w) => this.map.stationOf(w.id)).find((s) => s !== undefined);
    const networked = station && ways.find((w) => station.railways.includes(w.id)) as Street;
    const attached = networked?.points[0];
    const shores = this.fringesAlong(ways.filter(isWater).map((w) => w.id));
    const meetings = this.meetingsAt(ways.map((w) => w.id));
    this.saveUndo();
    if (course) Object.assign(kept, { from: course.from, to: course.to, via: course.via });
    else {
      // A network's railway is joined first: the others are shifted to it, not it to them.
      const lines = networked ? [networked, ...ways.filter((w) => w !== networked)] : ways;
      Object.assign(kept, joinLines(lines as Street[], MIN_STREET_LENGTH, turnRadius(kept as Street)));
    }
    shores.moveTo([kept as Street]);
    if (station && attached) {
      station.railways[station.railways.indexOf(networked.id)] = kept.id;
      const s = kept as Street;
      if (!samePoint(s.points[0], attached)) {
        const n = s.points.length;
        s.points.reverse();
        s.controls = s.controls.map((i) => n - 1 - i).reverse();
      }
    }
    (kept as Street | Fringe).labels = [0.5];
    this.map.dropPageLabelPositions({ kind: refs[0].kind, id: kept.id });
    others.forEach((o) => this.map.deleteStreet(o.id));
    shores.relay();
    const gone = new Set(others.map((o) => o.id));
    meetings.put((id) => (gone.has(id) ? [kept.id] : [id]));
    this.selection = this.ownerOf({ kind: refs[0].kind, id: kept.id });
    this.changed();
    const names = [...new Set(ways.map((w) => w.name).filter((n) => n !== ""))];
    if (names.length > 0) showContextMenu(...at, this.mergedNameItems(kept, names));
  }

  /**
   * Split the street, railway or waterway into its pieces (see
   * geometry.splitLine), each a way of its own, of its name, type and width;
   * the first keeps its id. At each junction, a piece meets others as the
   * way did there, its interchanges kept (see meetingsAt). Quays and beaches
   * along a waterway stay in place, on the pieces.
   */
  split(s: Street): void {
    const pieces = splitLine(s);
    if (pieces.length < 2) return;
    const shores = this.fringesAlong(isWater(s) ? [s.id] : []);
    const meetings = this.meetingsAt([s.id]);
    this.saveUndo();
    const parts = [s, ...pieces.slice(1).map(() => this.map.addCopy("street", s))];
    parts.forEach((p, i) => {
      Object.assign(p, pieces[i], { labels: [0.5] });
      delete p.closed; // the pieces of a closed line are open
    });
    this.map.dropPageLabelPositions({ kind: "street", id: s.id });
    const ids = parts.map((p) => p.id);
    shores.moveTo(parts);
    shores.relay();
    meetings.put((id) => (id === s.id ? ids : [id]));
    this.selection = { kind: "street", id: s.id };
    this.changed();
  }

  /**
   * Close the polyline or curve, street, waterway or railway of no network:
   * its end joined back to its start, as if merged with itself (see
   * geometry.closeLine). Quays and beaches along a waterway stay in place.
   */
  close(s: Street): void {
    const shores = this.fringesAlong(isWater(s) ? [s.id] : []);
    this.saveUndo();
    Object.assign(s, closeLine(s, MIN_STREET_LENGTH, turnRadius(s)), { closed: true });
    shores.moveTo([s]);
    shores.relay();
    this.changed();
  }

  /**
   * Open the closed line: it no longer returns to its start, its last
   * segment, from where it was joined back, taken away.
   */
  open(s: Street): void {
    const shores = this.fringesAlong(isWater(s) ? [s.id] : []);
    this.saveUndo();
    s.points = s.points.slice(0, -1);
    s.controls = s.controls.filter((i) => i < s.points.length - 1);
    delete s.closed;
    shores.moveTo([s]);
    shores.relay();
    this.changed();
  }

  /**
   * Keeping the quays and beaches along the waterways of these ids (ends on
   * them, or running along them) in place while those are merged into one,
   * or one is split into several: their ends and shorelines are noted now as
   * points of the map. Then `moveTo` puts them on the new waterways, at the
   * nearest points of their shorelines (a shoreline run along becomes all
   * those it lies on), before the old ones are deleted; once they are,
   * `relay` lays out their courses anew. One that finds no course keeps its
   * ends.
   */
  private fringesAlong(ids: number[]): { moveTo: (ws: Street[]) => void; relay: () => void } {
    const old = new Set(ids);
    const shores = this.map.shores();
    const side = (w: number, s: number) => roadSides(shores.find((o) => o.id === w)!)[s];
    const noted = this.map.fringes
      .filter((f) => [f.from.water, f.to.water, ...f.via.map(([w]) => w)].some((w) => old.has(w)))
      .map((f) => ({
        f,
        from: shorePoint(f.from, shores),
        to: shorePoint(f.to, shores),
        // The points of each shoreline it runs along.
        via: f.via.map(([w, s]) => (old.has(w) ? side(w, s) : null)),
      }));
    return {
      moveTo: (ws) => {
        // The shoreline end of the new waterways nearest p.
        const nearest = (p: Point): ShoreEnd => ws.map((w) => nearestShoreEnd(w, p))
          .map((end) => {
            const [x, y] = shorePoint(end, ws);
            return { end, d: Math.hypot(x - p[0], y - p[1]) };
          })
          .reduce((a, b) => (b.d < a.d ? b : a)).end;
        for (const { f, from, to, via } of noted) {
          if (old.has(f.from.water)) f.from = nearest(from);
          if (old.has(f.to.water)) f.to = nearest(to);
          const keys = new Set<string>();
          f.via = f.via.flatMap(([o, s], i): [number, number][] =>
            (via[i] ? via[i]!.map((p) => nearest(p)).map((e) => [e.water, e.side]) : [[o, s]]))
            .filter(([o, s]) => !keys.has(`${o} ${s}`) && Boolean(keys.add(`${o} ${s}`)));
        }
      },
      relay: () => {
        const all = this.map.shores();
        const runs = shoreRuns(all);
        for (const { f } of noted) {
          const course = fringeCourse(f.from, f.to, runs, all, true, f.via);
          if (course) Object.assign(f, { from: course.from, to: course.to, via: course.via });
        }
      },
    };
  }

  /**
   * The course of fringes merged: from the start of one to the end of
   * another, along the shorelines of all of them, passing all their ends;
   * the shortest such. Null if there is none.
   */
  private mergedCourse(refs: ObjectRef[]): ReturnType<Editor["fringeCourse"]> {
    const fringes = refs.map((r) => this.map.get("fringe", r.id)!);
    const via = fringes.flatMap((f) => f.via);
    const shores = this.map.shores();
    const ends = fringes.flatMap((f) => [f.from, f.to]).map((e) => shorePoint(e, shores));
    let best: ReturnType<Editor["fringeCourse"]> = null;
    for (const a of fringes) {
      for (const b of fringes) {
        const course = a !== b ? this.fringeCourse(a.from, b.to, true, via) : null;
        if (!course) continue;
        const line = course.line;
        const passes = ends.every((p) => {
          const [x, y] = pointOnPath(line, projectOnPath(line, ...p));
          return Math.hypot(x - p[0], y - p[1]) < 1e-3;
        });
        if (passes && (!best || pathLength(line) < pathLength(best.line))) best = course;
      }
    }
    return best;
  }

  /** The menu naming a merged way: the names of its parts, or another typed. */
  private mergedNameItems(way: { name: string }, names: string[]): MenuItem[] {
    const name = (n: string) => {
      way.name = n; // part of the merge's undo step
      this.changed();
    };
    return [
      ...names.map((n): MenuItem => ({ label: n, checked: n === way.name, action: () => name(n) })),
      {
        label: "Other…",
        action: () => {
          void this.ask("Name", way.name).then((answer) => {
            if (answer !== null) name(answer.trim());
          });
        },
      },
    ];
  }

  /**
   * Lay the junction's ways in the layers: set how each pair of them meets
   * there, other junctions of the same ways keeping theirs (see Meeting). A
   * junction that may have an interchange (see interchangeAt) gets the one of
   * the type, or none. One undo step.
   */
  setLayers(j: Junction, layers: Layers, interchange: InterchangeType | null = null): void {
    const exchange = interchange ? this.interchangeAt(j) : null;
    const at = j.pairs.map(([a, b]) => this.layout!.at(j, a, b));
    this.saveUndo();
    j.pairs.forEach(([a, b], i) => {
      if (fixedJunction(a, b)) return;
      setMeeting(a, b, at[i], upperIn(layers, a, b), isWet(j), exchange ? interchange : null);
    });
    this.changed();
  }

  /**
   * How the ways of the ids meet others at their junctions, as drawn now, to
   * be set again after they change (see merge, split), as each junction's
   * number may (see Meeting.at): `put` finds each junction again by its
   * middle, of the ways the ids become (`rename`; a split way's pieces at a
   * junction each), and sets how they meet
   * there, its interchange and a cloverleaf's size too. The ways' meetings
   * are dropped first: those of junctions not found again are lost.
   */
  private meetingsAt(ids: number[]): { put: (rename: (id: number) => number[]) => void } {
    const before = mapLayout(this.map);
    const kept = before.junctions.flatMap((j) => j.pairs
      .filter(([a, b]) => !fixedJunction(a, b) && (ids.includes(a.id) || ids.includes(b.id)))
      .map(([a, b]) => {
        const at = before.at(j, a, b);
        const meeting = findMeeting(a, b, at);
        return { middle: junctionMiddle(j), a: a.id, b: b.id, upper: before.upper(j, a, b), meeting };
      }));
    return {
      put: (rename) => {
        this.map.dropMeetings(ids);
        const after = mapLayout(this.map);
        for (const { middle, a, b, upper, meeting } of kept) {
          const [as, bs] = [rename(a), rename(b)];
          // Each pair of the ways it became meeting where it was: a split way's pieces may both meet there.
          for (const j of after.junctions) {
            const [x1, y1, x2, y2] = boundingBox(j.areas.flat());
            if (middle[0] < x1 - 1 || middle[0] > x2 + 1 || middle[1] < y1 - 1 || middle[1] > y2 + 1) continue;
            for (const pair of j.pairs) {
              const [x, y] = as.includes(pair[0].id) ? pair : [pair[1], pair[0]];
              if (!as.includes(x.id) || !bs.includes(y.id)) continue;
              const at = after.at(j, x, y);
              setMeeting(x, y, at, upper === a ? x.id : upper === b ? y.id : null, isWet(j), meeting?.interchange ?? null);
              const set = findMeeting(x, y, at);
              if (set && meeting?.radius) set.radius = meeting.radius;
            }
          }
        }
      },
    };
  }

  /** Name the object; a name emptied takes its label's mode away, so a new name shows as any. */
  setName(obj: { name: string; labelMode?: LabelMode }, name: string): void {
    this.saveUndo();
    obj.name = name;
    if (!name) delete obj.labelMode;
    this.changed();
  }

  /**
   * Set the width of a street, railway, waterway, fringe, or the streets of a
   * grid; or of several of them at once: one undo step. A street, quay or
   * street grid set narrower than a street or quay may be is made that wide
   * (see minStreetWidth), with a message; railways, waterways, beaches and
   * thickets take the width as it is. A street, quay or street grid too narrow
   * for traffic becomes pedestrian (see mustBePedestrian), and stays so when widened.
   * A boulevard made too narrow for one (see mayBeBoulevard) is one no more.
   */
  setStreetWidth(street: { width: number } | { width: number }[], width: number): void {
    const least = minStreetWidth(this.map.style);
    let raised = false;
    this.saveUndo();
    for (const s of [street].flat()) {
      const grid = this.map.grids.find((g) => g === s);
      const limited = grid ? !grid.water : "type" in s && (s.type === "auto" || s.type === "pedestrian" || s.type === "quay");
      raised ||= limited && width < least;
      s.width = limited ? Math.max(width, least) : width;
      const narrow = mustBePedestrian(s.width, this.map.style);
      if (grid) {
        if (narrow && !grid.water) grid.pedestrian = true;
        fitGrid(this.map, grid);
      } else if ("type" in s && s.type === "auto" && narrow) {
        s.type = "pedestrian";
      } else if ("type" in s && s.type === "quay" && narrow) {
        (s as Fringe).pedestrian = true;
      }
      if ("boulevard" in s && !mayBeBoulevard(s.width, this.map.style)) delete s.boulevard;
    }
    this.changed();
    if (raised) this.tell(`No street or quay is narrower than ${MIN_STREET_METERS} m: the width is raised to it.`);
  }

  /** Make a street, square or quay auto or pedestrian. */
  setStreetType(way: Road | Fringe, type: SquareType): void {
    const quay = way.type === "quay" ? way as Fringe : null;
    if ((quay ? (quay.pedestrian ? "pedestrian" : "auto") : way.type) === type) return;
    this.saveUndo();
    if (!quay) (way as Road).type = type;
    else if (type === "pedestrian") quay.pedestrian = true;
    else delete quay.pedestrian;
    this.changed();
  }

  /**
   * Put a landmark icon of the kind in the building's centre, or none. A
   * label still in the centre moves below the icon.
   */
  setBuildingIcon(building: Building, icon: LandmarkKind | null): void {
    if (building.icon === icon) return;
    this.saveUndo();
    building.icon = icon;
    if (icon && building.labelDx === 0 && building.labelDy === 0) {
      building.labelDy = LANDMARK_LABEL_OFFSET;
    }
    this.changed();
  }

  /** Make a street or quay a boulevard, or not; only one wide enough becomes one (see mayBeBoulevard). */
  setBoulevard(way: Street | Fringe, boulevard: boolean): void {
    if (!!way.boulevard === boulevard || (boulevard && !mayBeBoulevard(way.width, this.map.style))) return;
    this.saveUndo();
    if (boulevard) way.boulevard = true;
    else delete way.boulevard;
    this.changed();
  }

  /**
   * Give the arc-shaped building, square, basin or island this band (see
   * Arc). Refused, with a message, if a building would get narrower than a
   * building may be (see wideEnough), or a building or square would overlap
   * one it may not (see clashing). A basin is then a bay or not, as drawing
   * it so would make it (see settleSurfaces).
   */
  setArc(ref: ObjectRef & { kind: "building" | "square" | "basin" | "island" }, arc: Arc): void {
    const obj = this.map.get(ref.kind, ref.id)!;
    if (obj.shape !== "arc" || JSON.stringify(obj.arc) === JSON.stringify(arc)) return;
    const changed = { ...obj, arc };
    if (ref.kind === "building" && !this.wideEnough(obj as Building, changed)) {
      this.tell(NARROW_BUILDING_MESSAGE);
      return;
    }
    if ((ref.kind === "building" || ref.kind === "square")
      && this.clashTest([ref])([{ kind: ref.kind, obj: changed as Building | Square }])) {
      this.tell(CLASH_MESSAGES[ref.kind]);
      return;
    }
    this.saveUndo();
    obj.arc = arc;
    this.settleSurfaces([ref]);
    this.changed();
  }

  /** Draw the square with a lawn in its middle, or without. */
  setLawn(square: Square, lawn: boolean): void {
    if (square.lawn === lawn) return;
    this.saveUndo();
    square.lawn = lawn;
    this.changed();
  }

  setDistrictColor(district: District, color: number): void {
    this.saveUndo();
    district.color = color;
    this.changed();
  }

  setStyle(style: MapStyle): void {
    if (JSON.stringify(style) === JSON.stringify(this.map.style)) return;
    this.saveUndo();
    this.map.style = { ...style };
    this.changed();
  }

  /**
   * Resize the canvas to width × height (map px), its content aligned so (see
   * CanvasAlign): left, its left edge kept where it is, so that the canvas
   * gains or loses its space on the right; centred, half on either side;
   * right, all on the left; and so vertically. The content, pages' boxes
   * included, is shifted so; nothing is deleted: what the canvas no longer
   * holds lies off it, shapes unchanged: a seashore's shoreline end cut off
   * stays where it is, the sea closed round it (see fitSea). The border
   * follows the new edges, the title and scale bar keep their places by
   * them. Refused, with a message, if a seashore's shoreline end would lie
   * inside the canvas, off its edge (see canvasRefusal).
   */
  setCanvasSize(width: number, height: number, align: CanvasAlign = { horizontal: "left", vertical: "top" }): void {
    if (width === this.map.width && height === this.map.height) return;
    const refusal = this.canvasRefusal(width, height, align);
    if (refusal) {
      this.tell(refusal);
      return;
    }
    this.saveUndo();
    const map = this.map;
    const [dx, dy] = this.canvasShift(width, height, align);
    if (dx !== 0 || dy !== 0) {
      for (const ref of movableRefs(map, () => true)) shiftObject(map, ref, dx, dy);
      for (const sea of map.seas) shiftObject(map, { kind: "sea", id: sea.id }, dx, dy);
      for (const page of map.pages) {
        const [x1, y1, x2, y2] = page.box;
        page.box = [x1 + dx, y1 + dy, x2 + dx, y2 + dy];
      }
    }
    map.width = width;
    map.height = height;
    for (const sea of map.seas) fitSea(sea, width, height);
    if (map.openSea) fitSea(map.openSea, width, height);
    this.changed();
  }

  /** How far the content moves when the canvas is resized to width × height, aligned so (see setCanvasSize). */
  private canvasShift(width: number, height: number, align: CanvasAlign): Point {
    const share = (a: string) => (a === "center" ? 0.5 : a === "right" || a === "bottom" ? 1 : 0);
    return [(width - this.map.width) * share(align.horizontal), (height - this.map.height) * share(align.vertical)];
  }

  /**
   * Why the canvas may not be resized to width × height, its content aligned
   * so (see setCanvasSize), or null if it may: a seashore's shoreline end
   * would lie inside the canvas, off its edge, the edge nearest it gaining
   * blank space the shoreline would not reach. An end on the new edge, or
   * off the canvas (cropped from the view), is allowed.
   */
  canvasRefusal(width: number, height: number, align: CanvasAlign): string | null {
    const [dx, dy] = this.canvasShift(width, height, align);
    const eps = 1e-6;
    for (const sea of this.map.seas) {
      for (const [px, py] of sea.points.length > 0 ? [sea.points[0], sea.points[sea.points.length - 1]] : []) {
        const [x, y] = [px + dx, py + dy];
        const gaps: [string, number][] = [["left", x], ["right", width - x], ["top", y], ["bottom", height - y]];
        if (gaps.every(([, gap]) => gap > eps)) {
          return CANVAS_SEASHORE_MESSAGE(gaps.reduce((a, b) => (b[1] < a[1] ? b : a))[0]);
        }
      }
    }
    return null;
  }

  /**
   * The object's points that Delete deletes and a double click inserts (see
   * deletePoint, insertPoint), or null if it has none to change so: those of
   * a street, waterway or railway, not a ring (`ring` for a closed one, its
   * first point repeated last; `least`, the fewest points it keeps, that
   * repeat not counted), of a seashore's shoreline (a curve, all its inner
   * points controls), and the vertices of a park, district, street or
   * waterway grid, city block, or a polygon or curved polygon building,
   * castle, square, basin or island. `fixed`: the points that cannot be
   * deleted: a shoreline's ends, on the canvas edge, and a network railway's
   * end attached to its station.
   */
  private pointList(ref: ObjectRef): { list: PointList; ring: boolean; least: number; fixed: number[] } | null {
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id);
      if (!s || s.ring) return null;
      return s.closed
        ? { list: { points: s.points.slice(0, -1), controls: s.controls }, ring: true, least: 3, fixed: [] }
        : {
          list: { points: s.points, controls: s.controls }, ring: false, least: 2,
          fixed: this.map.stationOf(s.id) ? [0] : [],
        };
    }
    if (ref.kind === "sea") {
      const sea = this.map.get("sea", ref.id);
      if (!sea || sea.points.length < 2) return null;
      const last = sea.points.length - 1;
      return { list: { points: sea.points, controls: innerIndexes(sea.points) }, ring: false, least: 2, fixed: [0, last] };
    }
    const k = ref.kind;
    const polygonal = k === "park" || k === "district" || k === "grid" || k === "block" || k === "building"
      || k === "castle" || k === "square" || k === "basin" || k === "island";
    const area = polygonal ? this.map.get(k, ref.id) : undefined;
    if (!area || !("points" in area) || ("shape" in area && isBoxShape(area.shape as AnyShape))) return null;
    return { list: { points: area.points, controls: [] }, ring: true, least: 3, fixed: [] };
  }

  /**
   * The object and index of its point (see pointList) that handle `index`
   * of the selected object stands for, or null if none: a railway
   * network's railway points (see edits.stationPoint), not its station's
   * corners or centre; a centre, anchor or box corner stands for none.
   */
  private handlePoint(ref: ObjectRef, index: number): { ref: ObjectRef; index: number } | null {
    if (ref.kind === "station") {
      const s = this.map.get("station", ref.id);
      if (!s || index < 4 || index >= this.controlPoints(ref).length - 1) return null;
      const [r, k] = stationPoint(this.map, s, index);
      return { ref: { kind: "street", id: r.id }, index: k };
    }
    const form = this.pointList(ref);
    return form && index < form.list.points.length ? { ref, index } : null;
  }

  /**
   * Give the object the points (see pointList): a closed street's first
   * repeated last, never a control; a grid's streets laid out anew; a
   * district's shared vertices left to the caller. Unless refused (see
   * mayMove), with a message. One undo step.
   */
  private setPointList(ref: ObjectRef, { points, controls }: PointList): boolean {
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      this.saveUndo();
      s.points = s.closed ? [...points, points[0]] : points;
      s.controls = s.closed ? controls.filter((c) => c !== 0) : controls;
    } else {
      this.clashed = null;
      if (!this.mayMove(ref, points)) {
        this.tell(this.clashed ? CLASH_MESSAGES[this.clashed] : POINT_SHAPE_MESSAGE);
        return false;
      }
      this.saveUndo();
      const area = this.map.get(ref.kind, ref.id) as Park;
      area.points = points;
      if (ref.kind === "grid") fitGrid(this.map, this.map.get("grid", ref.id)!);
      if (ref.kind === "sea") fitSea(this.map.get("sea", ref.id)!, this.map.width, this.map.height);
    }
    // Water and islands take what drawing them so would give (see settleSurfaces).
    const refused = this.settleSurfaces([ref]);
    if (refused) this.map = this.undoStack.pop()!;
    this.changed();
    if (refused) this.tell(refused);
    return !refused;
  }

  /**
   * Delete with the mouse over a handle of a point of the selected object
   * (see pointList): that point goes. A curve reshapes, the points next to
   * it keeping their roles; an end of a line takes its end segment with it.
   * Refused, with a message, for a shoreline's end or a network railway's
   * end at its station (see pointList), if a line would keep fewer than 2
   * points, a polygon fewer than 3, two points of a line would come closer
   * than MIN_STREET_LENGTH, or the shape would be refused as a drag of its
   * points is (see mayMove). A vertex districts share goes from all of them.
   * One undo step.
   */
  deletePoint(ref: ObjectRef, index: number): void {
    const form = this.pointList(ref);
    if (!form || index >= form.list.points.length) return;
    const { list, ring, least, fixed } = form;
    if (fixed.includes(index)) {
      this.tell(FIXED_POINT_MESSAGE);
      return;
    }
    if (list.points.length <= least) {
      this.tell(FEW_POINTS_MESSAGE);
      return;
    }
    const left = withoutPoint(list, index, ring);
    if (!ring && index > 0 && index < list.points.length - 1 && tooShort(left.points, index - 1)) {
      this.tell(CLOSE_POINTS_MESSAGE);
      return;
    }
    if (ref.kind !== "district") {
      this.setPointList(ref, left);
      return;
    }
    const at = list.points[index];
    const sharing = this.map.districts.filter((d) => d.points.some((p) => samePoint(p, at)));
    if (sharing.some((d) => d.points.length <= least)) {
      this.tell(FEW_POINTS_MESSAGE);
      return;
    }
    this.saveUndo();
    for (const d of sharing) d.points = d.points.filter((p) => !samePoint(p, at));
    this.changed();
  }

  /**
   * A double click on the selected object's line or outline (see pointList),
   * at map point p: a point is put in there, on the segment between the two
   * points next to it nearest p (see edits.withPoint): a control between
   * curve controls, a corner on a straight segment. Refused, with a
   * message, as close as MIN_STREET_LENGTH to either, or where the shape
   * would be refused (see mayMove). On an edge districts share, the point
   * goes into all of them. Returns false if the object has no such points.
   */
  insertPoint(ref: ObjectRef, p: Point): boolean {
    const form = this.pointList(ref);
    if (!form) return false;
    const { list, ring } = form;
    const added = withPoint(list, p, ring);
    if (!added) {
      this.tell(CLOSE_POINTS_MESSAGE);
      return true;
    }
    if (ref.kind !== "district") {
      this.setPointList(ref, added);
      return true;
    }
    const { points, index } = added;
    const [a, b, at] = [points[index - 1], points[(index + 1) % points.length], points[index]];
    this.saveUndo();
    const d = this.map.get("district", ref.id)!;
    for (const e of this.map.districts) {
      if (e === d) {
        e.points = points;
        continue;
      }
      const n = e.points.length;
      const i = e.points.findIndex((v, k) => (samePoint(v, a) && samePoint(e.points[(k + 1) % n], b))
        || (samePoint(v, b) && samePoint(e.points[(k + 1) % n], a)));
      if (i >= 0) e.points = [...e.points.slice(0, i + 1), at, ...e.points.slice(i + 1)];
    }
    this.changed();
    return true;
  }

  /**
   * The map point p is on the selected object's line, or within POINT_REACH
   * screen px of its outline (see insertPoint): its outline as drawn, a
   * curved polygon's curve, a seashore's shoreline (not the canvas edge).
   */
  private onOutline(ref: ObjectRef, p: Point): boolean {
    if (ref.kind === "street") return true; // clicked on its band
    const area = this.map.get(ref.kind, ref.id);
    if (!area || !("points" in area)) return false;
    const ring = "shape" in area ? shapeOutline(area) : area.points;
    const outline = ref.kind === "sea" ? curvePoints(area.points) : [...ring, ring[0]];
    return nearestOnPath(outline, p).dist <= POINT_REACH / this.zoom;
  }

  /**
   * Delete the selected object, or objects, or group, in Draw. Names and junctions
   * belong to streets: not deletable. A railway of a railway network goes
   * only with the whole network. With the mouse over the handle of one of
   * the selected object's points, that point only (see deletePoint).
   */
  deleteSelected(): void {
    const hovered = this.hovered;
    const sel = this.selection;
    const point = this.currentMode === "draw" && this.currentTool === "select" && hovered && sel && "id" in sel
      && sel.kind !== "label" && sameRef(sel, hovered.ref) ? this.handlePoint(hovered.ref, hovered.index) : null;
    if (point) {
      this.deletePoint(point.ref, point.index);
      return;
    }
    if (this.currentMode !== "draw" || !sel || sel.kind === "label" || sel.kind === "junction"
      || sel.kind === "interchange") {
      return;
    }
    const refs = (sel.kind === "multi" || sel.kind === "group" ? sel.refs : [sel])
      .filter((r) => r.kind !== "street" || !this.map.stationOf(r.id));
    if (refs.length === 0) return;
    this.saveUndo();
    for (const ref of refs) this.map.delete(ref);
    this.selection = null;
    this.changed();
  }

  // ---------- copy and paste ----------

  /** The objects Copy takes: the group selected, the object selected, or the object of the label selected. */
  private copiedRefs(): ObjectRef[] {
    const sel = this.selection;
    if (!sel || sel.kind === "junction" || sel.kind === "multi" || sel.kind === "interchange") return [];
    if (sel.kind === "group") return sel.refs;
    return [sel.kind === "label" ? { kind: sel.of, id: sel.id } : sel];
  }

  /**
   * A sea, bound to the canvas edge, is not copied, nor a fringe, bound to
   * its shoreline: a group holds neither. Nothing is copied in Layout.
   */
  get canCopy(): boolean {
    const refs = this.copiedRefs();
    return this.currentMode === "draw" && this.currentTool === "select" && refs.length > 0
      && refs.every((r) => r.kind !== "sea" && r.kind !== "fringe");
  }

  /** Nothing is pasted in Layout. */
  get canPaste(): boolean {
    return this.currentMode === "draw" && this.currentTool === "select" && this.clipboard !== null;
  }

  /** A copy of the object of the map; of a railway station, with copies of its railways. */
  private copied(ref: ObjectRef): Copied {
    const obj = this.map.get(ref.kind, ref.id)!;
    const railways = ref.kind === "station" ? stationRailways(this.map, obj as Station) : [];
    return { kind: ref.kind, obj: structuredClone(obj), railways: structuredClone(railways) };
  }

  /** Ctrl+C in select mode: remember copies of the selected object or group. */
  copy(): void {
    if (!this.canCopy) return;
    this.clipboard = this.copiedRefs().map((ref) => this.copied(ref));
  }

  /**
   * Ctrl+V in select mode: add copies of the objects copied, labels and
   * names unchanged, PASTE_OFFSET right and down of them, and select them:
   * one object, or a group. The next paste goes PASTE_OFFSET further.
   * Copies of buildings, castles, squares and stations go, all together, to
   * the place nearest to that where none overlaps one it may not (see
   * clashing). A station's copy has copies of its railways. Copies of water
   * and islands are as if drawn where they land (see settleSurfaces): water
   * landing on the wrong surface refuses the paste, with a message.
   */
  paste(): void {
    const clip = this.clipboard;
    if (!this.canPaste || !clip) return;
    const solids = clip.filter((c): c is Copied & { kind: Shaped } => isShaped(c.kind))
      .map((c) => shapedItem(c.kind, c.obj as MapObjects[Shaped]));
    const move = this.freeMove(solids, [PASTE_OFFSET, PASTE_OFFSET]);
    this.saveUndo();
    const refs = clip.map((c): ObjectRef => {
      const copy = this.map.addCopy(c.kind, c.obj);
      // A grid copy gets streets of its own when moved into place.
      if (c.kind === "grid") (copy as Grid).streets = [];
      if (c.kind === "station") {
        (copy as Station).railways = c.railways.map((r) => this.map.addCopy("street", r).id);
      }
      return { kind: c.kind, id: copy.id };
    });
    for (const ref of refs) shiftObject(this.map, ref, ...move);
    // Water and islands pasted are as if drawn where they land (see settleSurfaces).
    const refused = this.settleSurfaces(refs);
    if (refused) {
      this.map = this.undoStack.pop()!;
      this.tell(refused);
      return;
    }
    this.selection = refs.length === 1 ? refs[0] : { kind: "group", refs };
    this.clipboard = refs.map((ref) => this.copied(ref));
    this.changed();
  }

  // ---------- undo ----------

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    this.restore(this.undoStack, this.redoStack);
  }

  redo(): void {
    this.restore(this.redoStack, this.undoStack);
  }

  /**
   * Make the changes `change` makes one undo step, however many each makes
   * (see saveUndo): the values of a Properties form.
   */
  asOneStep(change: () => void): void {
    this.oneStep = "open";
    try {
      change();
    } finally {
      this.oneStep = null;
    }
  }

  /** Remember the map as it is now; call before changing it. Within asOneStep, only the first time. */
  private saveUndo(): void {
    if (this.oneStep === "saved") return;
    if (this.oneStep === "open") this.oneStep = "saved";
    this.undoStack.push(this.map.clone());
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Go back to the latest state of `from`, keeping the current one in `to`. */
  private restore(from: CityMap[], to: CityMap[]): void {
    const map = from.pop();
    if (!map) return;
    this.endNameEdit?.(false);
    to.push(this.map);
    this.map = map;
    this.pending = [];
    this.selection = null;
    this.changed();
  }

  /**
   * The map has changed: redraw it; or during a drag, draw anew only the
   * objects dragged, as they are now, and move their handles, leaving the
   * redraw of the whole map for its end (see onDragEnd).
   */
  private changed(): void {
    this.dirty = true;
    this.map.prunePages();
    this.selectionBox = null; // it marks a part of the canvas, not the objects moved
    if (this.drag?.last) {
      this.stale = true;
      this.showDragged();
      this.moveHandles();
    } else {
      this.redraw();
    }
  }

  /**
   * The objects a drag of the selection changes: the selected object, its
   * label's or the group's; a grid's streets and a station's railways with it.
   */
  private draggedRefs(): ObjectRef[] {
    const sel = this.selection;
    const refs: ObjectRef[] = !sel ? []
      : sel.kind === "group" ? sel.refs
      : sel.kind === "label" ? [{ kind: sel.of, id: sel.id }]
      : "id" in sel ? [sel] : [];
    return refs.flatMap((r): ObjectRef[] => {
      const streets = r.kind === "grid" ? this.map.get("grid", r.id)?.streets
        : r.kind === "station" ? this.map.get("station", r.id)?.railways : undefined;
      return [r, ...(streets ?? []).map((id): ObjectRef => ({ kind: "street", id }))];
    });
  }

  /**
   * A drag step: the dragged objects (see draggedRefs) drawn as they are now,
   * with the fringes along their water, over the map as drawn when the drag
   * began, where their shapes and labels are hidden. They are drawn alone:
   * how they meet others shows once the drag ends. On a partial page in
   * Layout, as the page draws them (see pageCopy), cut to its box.
   */
  private showDragged(): void {
    const refs = this.draggedRefs();
    if (refs.length === 0) return;
    const page = this.layoutPage;
    // Its ids (label paths, masks, clips) apart from the map's, as drawn when the drag began.
    const picture = renderMap(document, this.viewMap(refs, page ? this.pageCopy! : this.map), this.zoom,
      undefined, "drag-", this.currentMode === "layout");
    const preview = page
      ? svgEl(document, "svg", {
        class: "drag-preview", x: page.box[0], y: page.box[1], width: picture.getAttribute("width")!,
        height: picture.getAttribute("height")!, viewBox: picture.getAttribute("viewBox")!,
      })
      : svgEl(document, "g", { class: "drag-preview" });
    preview.append(...Array.from(picture.children).filter((el) => !el.matches("rect.land")));
    this.scaleIcons(preview);
    for (const ref of refs) preview.querySelector(this.markedSelector(ref))?.classList.add("selected");
    if (this.dragPreview) {
      this.dragPreview.replaceWith(preview);
    } else {
      // Hidden once: the drag changes the same objects all along.
      const hidden = OBJECT_KINDS.flatMap((kind) => Array.from(preview.querySelectorAll(`[data-${kind}]`),
        (el) => `[data-${kind}="${el.getAttribute(`data-${kind}`)}"]`));
      if (hidden.length > 0) {
        this.svg.querySelectorAll([...new Set(hidden)].join(",")).forEach((el) => el.setAttribute("display", "none"));
      }
      // Under the handles and other editor marks (see redrawMarks).
      if (this.marks) this.marks.before(preview);
      else this.svg.append(preview);
    }
    this.dragPreview = preview;
  }

  /** Put the handles drawn where the selected object's control points now are. */
  private moveHandles(): void {
    const sel = this.selection;
    if (!sel || !("id" in sel) || sel.kind === "label") return;
    const points = this.controlPoints(sel);
    this.svg.querySelectorAll("circle.handle").forEach((handle) => {
      const p = points[Number(handle.getAttribute("data-handle"))];
      if (!p) return;
      handle.setAttribute("cx", String(p[0]));
      handle.setAttribute("cy", String(p[1]));
    });
  }
}
