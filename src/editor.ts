/** The drawing area: shows the map and handles mouse interaction with it. */

import { type MenuItem, showContextMenu } from "./contextMenu";
import {
  alignInnerCorners, areaCenter, bastionOutline, blockAnchor, blockBuildings, blockFrame, blockMoveAllowed, suburbanPlots,
  boundingBox, boxesOverlap, castleParts, closedCurvePoints, convexPieces, curvePoints,
  edgeCorners, edgeDistance, fitSea, fringeCourse, fringeLabelLine, fringeShores,
  gridAnchor, gridFrame, gridStreets, isBay,
  type Junction, junctionKey, minWidth, nearestEdgePoint, pathLength, type Point, pointInPolygon,
  polygonCenter,
  pointOnPath, polylineOutside, projectOnPath, projectOnStreet, resizeBox, roadOutline, roadPieces, roadSides,
  blockOutline, type Box,
  rotatePoint, seaOutline, signedArea, squareCorner, stationEnds, nearestShoreEnd, shoreRuns,
  lawnOutline, shapeBox, shapeFits, shapeOutline, sharedAreas, type ShoreRun, shorePoint,
  streetCenter, joinLines, splitLine, turnRadius, labelFontSize, streetPath, withShapeCache,
} from "./geometry";
import { labelLength } from "./labels";
import {
  type AnyShape, type Basin, type BasinShape, type Block, type BlockPattern, MAX_BLOCK_COUNT,
  type Border, type Building, type BuildingShape, type Castle,
  DEFAULT_BORDER, DEFAULT_SCALE_BAR, DEFAULT_TITLE, sameSlot, type ScaleBar, type Title, type CastleShape, type CastleTowers,
  CityMap, type District, fixedJunction, type Fringe,
  type FringeType, type IslandType, isAutoName, ISLAND_NAME_KINDS,
  type Grid, type GridType, innerIndexes, isBoxShape, type Island, isIsland, isWater,
  LANDMARK_KINDS, LANDMARK_LABEL_OFFSET, LANDMARK_LABEL_RANGE, type LandmarkKind, type Layers,
  type MapObjects, OBJECT_KINDS, type ObjectKind, type ObjectRef, pairKey, possibleLayers,
  type Park, type Road, type Sea, type Shore, type ShoreEnd,
  setUpperStreet, type ShapeKind, type Square, type SquareType, type Station, type Street,
  type IconlessKind, isIconless, upperIn, type LabelMode,
  type UpperOf, upperStreet, validLayers, wayLevels, wayName,
} from "./model";
import { type MapLayout, mapLayout, pointsAttr, renderMap, svgEl } from "./render";
import { DISTRICT_COLORS, type MapStyle, toMeters, toPixels } from "./style";

/**
 * street: a straight street; polyline: a street of straight segments; curve:
 * a curved street; ring: a ring street; waterway: a waterway of any of these
 * shapes (see WaterwayShape); fringe: a quay, beach or thicket; grid: a street or
 * waterway grid; station: a railway network; block: a city block; landmark:
 * a landmark, or a label with no icon (see ICONLESS_KINDS); distance, area
 * and population: measurements (see Measurement), which change nothing.
 */
export type Tool =
  | "select" | "street" | "polyline" | "curve" | "ring" | "railway" | "landmark" | "park"
  | "district"
  | "building" | "castle" | "square" | "waterway" | "basin" | "sea" | "island" | "fringe" | "grid"
  | "station" | "block" | "distance" | "area" | "population";

/**
 * A measurement shown over the map, in the editor only, until Esc, the next
 * measurement or another tool: a ruler between 2 points (the distance tool)
 * or a polygon (the area and population tools), with its caption's lines.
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

/** The whole-number values of a city block set from its menu. */
type BlockNumber = "count" | "rows" | "columns" | "depth" | "spacing" | "offset" | "randomness";

/** Shapes of waterways: the waterway tool draws as the street tool of the shape does. */
export type WaterwayShape = "street" | "polyline" | "curve" | "ring";

/** A point of a shoreline, as a shoreline end and on the map. */
interface ShorePoint {
  end: ShoreEnd;
  point: Point;
}

export const ISLAND_QUAY_MESSAGE =
  "This island is too small for a quay: it must be wider than 2 default street widths.";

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

export const LABEL_OVERLAP_MESSAGE = "There is no room for another label anywhere along it: labels cannot overlap.";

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
type ShapedLike = Pick<Building | Square, "shape" | "points">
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
 * towers, or of a block's buildings (convex pieces of them).
 */
function shapedParts(o: ShapedLike): Point[][] {
  if ("pattern" in o) return blockBuildings(o).flatMap((b) => b.pieces);
  return "towers" in o ? castleParts(o) : [shapeOutline(o.shape, o.points)];
}

export type Selection =
  | ObjectRef
  /** An object's label; of a street or fringe, `index` picks one of its labels (see Street.labels), else all. */
  | { kind: "label"; of: ObjectKind; id: number; index?: number }
  /** A junction, by the ids of its ways, ascending. */
  | { kind: "junction"; ids: number[] }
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
 */
export const MIN_STREET_LENGTH = 10;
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
/** A junction's possible layers are listed in a submenu if no more than this many... */
const MAX_LAYER_ITEMS = 12;
/** ...and the junction has no more than this many ways; otherwise chosen in a dialog. */
const MAX_LISTED_WAYS = 5;
/** Most streets of a grid in one direction, radii or rings. */
const MAX_GRID_STREETS = 50;
/** Largest block size of an irregular grid. */
const MAX_GRID_BLOCK = 2000;
/** Length of a new railway of a railway network, map px. */
const STATION_RAILWAY_LENGTH = 80;
/** Most railways on one side of a railway station. */
export const MAX_STATION_RAILWAYS = 10;
/** A point this close (screen px) to a node of the shown coordinate grid is moved onto it. */
const GRID_SNAP = 8;
/** Rotate in 15° steps (Edit > Settings): the step, radians. */
const ROTATE_STEP = Math.PI / 12;
/** Most the view zooms in: times the normal size. */
export const MAX_ZOOM = 10;
/** Each zoom in or out step scales the view by this. */
export const ZOOM_STEP = 1.25;
/** Shapes smaller than this on screen (px) are hidden, with their labels and icons. */
export const MIN_SHOWN_SIZE = 5;
/** Padding of the workspace around the canvas, screen px (see ui.css). */
const WORKSPACE_PADDING = 16;

const OBJECT_SELECTOR = OBJECT_KINDS.map((kind) => `[data-${kind}]`).join(",");

function sameRef(a: ObjectRef, b: ObjectRef): boolean {
  return a.kind === b.kind && a.id === b.id;
}

/** Points this close (map px) are one: a vertex shared by districts. */
const SAME_POINT = 1e-6;

function samePoint(p: Point, q: Point): boolean {
  return Math.hypot(p[0] - q[0], p[1] - q[1]) < SAME_POINT;
}

/**
 * Point `index` of the line comes closer than MIN_STREET_LENGTH to a point
 * next to it. Other points may lie closer: a piece of a split curve may
 * have them so (see geometry.splitLine).
 */
function tooShort(points: Point[], index: number): boolean {
  const [x, y] = points[index];
  return [points[index - 1], points[index + 1]].some((q) =>
    q !== undefined && Math.hypot(x - q[0], y - q[1]) < MIN_STREET_LENGTH);
}

/** p and q are vertices next to each other along the closed polygon. */
function ringAdjacent(ring: Point[], p: Point, q: Point): boolean {
  const n = ring.length;
  return ring.some((v, i) => samePoint(v, p)
    && (samePoint(ring[(i + 1) % n], q) || samePoint(ring[(i + n - 1) % n], q)));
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
  private currentSelection: Selection = null;
  /**
   * The box last dragged over empty canvas (map px, within the canvas), shown
   * until the selection or the map changes: the area File > New from selection takes.
   */
  selectionBox: Box | null = null;
  /** Scale of the view: screen px per map px. Shapes scale; labels and icons do not. */
  zoom = 1;
  /** View > Hide/show > Coordinate grid: shown over the map, in the editor only. */
  coordinateGrid = false;
  /**
   * View > Hide/show > Icons: while off, landmarks with an icon are left out of the view,
   * with their labels, and buildings show no icon (their labels stay). Still saved.
   */
  icons = true;
  /** Spacing of the coordinate grid, map px. */
  coordinateSpacing = 50;
  /**
   * Rotate in 15° steps (Edit > Settings): a right-drag turns an object by whole steps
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
  /** Shows a message: why something was refused. Set by the application. */
  tell: (message: string) => void = () => {};
  /** The measurement shown, if any. */
  measurement: Measurement | null = null;

  private readonly host: HTMLElement;
  private currentTool: Tool = "street";
  private svg!: SVGSVGElement;
  /** Dashed line through the points placed, to the mouse. */
  private preview: SVGPolylineElement | null = null;
  /** The curve so far, when drawing a curved street or railway. */
  private previewCurve: SVGPolylineElement | null = null;
  private drag: Drag | null = null;
  /** The map has changed during the current drag since it was drawn (see changed). */
  private stale = false;
  /** During a drag, the dragged objects drawn as they are now (see showDragged). */
  private dragPreview: SVGGElement | null = null;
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
  /** The junctions of the map as drawn. */
  private junctions: Junction[] = [];
  /** The runs of the merged shorelines of the map as drawn (see shoreRuns). */
  private runs: ShoreRun[] = [];
  /** Pairs of ways meeting in water there (see wetPairs). */
  private wet = new Set<string>();
  /** How a pair of ways meets on the map as drawn (see upperStreet). */
  private readonly upper: UpperOf = (a, b) => upperStreet(a, b, this.wet.has(pairKey(a, b)));
  /** A step of the current drag was refused because buildings or squares would overlap. */
  private clashed: Shaped | null = null;
  /** Copies of the objects copied last: one object, or a group. */
  private clipboard: Copied[] | null = null;
  /** Closes the open name editor, saving its text if commit is true. */
  private endNameEdit: ((commit: boolean) => void) | null = null;
  /** The map as it was before each change: older first. */
  private undoStack: CityMap[] = [];
  private redoStack: CityMap[] = [];

  constructor(host: HTMLElement) {
    this.host = host;
    host.dataset.tool = this.currentTool;
    host.addEventListener("click", (e) => this.onClick(e));
    host.addEventListener("dblclick", () => this.finishDrawing());
    host.addEventListener("mousedown", (e) => this.onMouseDown(e));
    host.addEventListener("mousemove", (e) => this.onMouseMove(e));
    host.addEventListener("mouseleave", () => { this.hovered = null; });
    host.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    document.addEventListener("mousemove", (e) => this.onDragMove(e));
    document.addEventListener("mouseup", () => this.onDragEnd());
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

  set tool(tool: Tool) {
    this.currentTool = tool;
    this.host.dataset.tool = tool;
    this.pending = [];
    this.selection = null;
    this.measurement = null;
    this.redraw();
  }

  setMap(map: CityMap): void {
    this.endNameEdit?.(false);
    this.map = map;
    this.dirty = false;
    this.pending = [];
    this.selection = null;
    this.measurement = null;
    this.undoStack = [];
    this.redoStack = [];
    this.redraw();
  }

  /** Draw the map anew, with the editor's marks over it (see redrawMarks): after it changed, or the view did. */
  redraw(): void {
    this.stale = false;
    this.dragPreview = null;
    const view = this.viewMap();
    // Laid out and drawn with the shapes' outlines and pieces computed once (see withShapeCache).
    const layout = withShapeCache(() => {
      const l = mapLayout(view);
      this.svg = renderMap(document, view, this.zoom, l);
      return l;
    });
    this.addDistrictAreas(view);
    this.addJunctionAreas(layout);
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
   * Zoom in or out by `steps` steps of ZOOM_STEP, keeping the middle of the
   * view in place: in up to MAX_ZOOM, out down to the full canvas or the
   * normal size, whichever is smaller.
   */
  zoomBy(steps: number): void {
    this.setZoom(this.zoom * ZOOM_STEP ** steps);
  }

  private setZoom(zoom: number): void {
    const z = Math.min(MAX_ZOOM, Math.max(Math.min(this.fitZoom, 1), zoom));
    if (Math.abs(z - this.zoom) < 1e-9) return;
    const host = this.host;
    const middle = (scroll: number, size: number) =>
      (scroll + size / 2 - WORKSPACE_PADDING) / this.zoom;
    const [mx, my] = [middle(host.scrollLeft, host.clientWidth), middle(host.scrollTop, host.clientHeight)];
    this.zoom = z;
    this.redraw();
    host.scrollLeft = mx * z + WORKSPACE_PADDING - host.clientWidth / 2;
    host.scrollTop = my * z + WORKSPACE_PADDING - host.clientHeight / 2;
  }

  /**
   * The map as the view shows it, at the zoom: its labels laid out in the
   * font size the screen shows, so they keep their size; its shapes shrunk
   * by zooming out below MIN_SHOWN_SIZE on screen left out, with their labels
   * and icons, so that they meet nothing either; and fringes along water left
   * out. A landmark's label keeps its distance from the icon on screen. Its
   * objects are the map's, not copies (but landmarks): it is only drawn, never changed.
   * Given `only`, it has only those objects, and the fringes along their water
   * (see showDragged): no open sea, border, title or scale bar.
   */
  private viewMap(only?: ObjectRef[]): CityMap {
    const { map, zoom } = this;
    const kept = (kind: ObjectKind) => (o: { id: number }) =>
      !only || only.some((r) => r.kind === kind && r.id === o.id);
    // Zooming out, a shape is hidden once it shrinks below MIN_SHOWN_SIZE; one that small
    // at normal size shows until then.
    const shown = (size: number) => size * zoom >= Math.min(MIN_SHOWN_SIZE, size);
    const areaShown = (a: Park | Sea | Building | Castle | Square | Basin | Island | Block) => {
      const outline = "corners" in a ? seaOutline(a)
        : "shape" in a ? shapeOutline(a.shape, a.points) : a.points;
      const [x1, y1, x2, y2] = boundingBox(outline);
      return shown(Math.min(x2 - x1, y2 - y1));
    };
    const view = new CityMap(map.width, map.height);
    view.style = { ...map.style, fontSize: map.style.fontSize / zoom };
    view.streets = map.streets.filter(kept("street")).filter((s) => shown(s.width));
    view.landmarks = map.landmarks.filter(kept("landmark")).filter((l) => this.icons || isIconless(l.kind))
      .map((l) => ({ ...l, labelDx: l.labelDx / zoom, labelDy: l.labelDy / zoom }));
    view.parks = map.parks.filter(kept("park")).filter(areaShown);
    view.districts = map.districts.filter(kept("district")).filter(areaShown);
    view.buildings = map.buildings.filter(kept("building")).filter(areaShown)
      .map((b) => this.icons || !b.icon ? b : { ...b, icon: null });
    view.castles = map.castles.filter(kept("castle")).filter(areaShown);
    view.squares = map.squares.filter(kept("square")).filter(areaShown);
    view.basins = map.basins.filter(kept("basin")).filter(areaShown);
    view.seas = map.seas.filter(kept("sea")).filter(areaShown);
    view.islands = map.islands.filter(kept("island")).filter(areaShown);
    const waters = new Set(view.shores().map((w) => w.id));
    view.fringes = map.fringes.filter((f) => shown(f.width)
      && [f.from.water, f.to.water, ...f.via.map(([w]) => w)].every((w) => waters.has(w)));
    view.grids = map.grids.filter(kept("grid"));
    view.stations = map.stations.filter(kept("station")).filter(areaShown);
    view.blocks = map.blocks.filter(kept("block")).filter(areaShown);
    if (!only) {
      view.openSea = map.openSea;
      view.border = map.border;
      view.title = map.title; // its font size zooms with the map
      view.scaleBar = map.scaleBar;
    }
    return view;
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
   * railway station, or a building, castle, square, basin or island.
   */
  private get drawsBox(): boolean {
    return this.shapeTool === "ring" || this.currentTool === "station" || this.currentTool === "block"
      || (this.drawsShape && isBoxShape(this.shapeKind));
  }

  /** Shape of what the tool draws: a ring is an ellipse, a railway station or city block a rectangle. */
  private get drawnShape(): AnyShape {
    const tool = this.shapeTool;
    return tool === "ring" ? "ellipse" : tool === "station" || tool === "block" ? "rectangle" : this.shapeKind;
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
      const shape = this.drawnShape;
      const outline = shapeOutline(shape, shapeBox(shape, points[0], points[1]));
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
   * Editor-only shapes to click districts by, right over the land: districts
   * are drawn over the map (see-through), but a click inside one selects it
   * only where no other object lies.
   */
  private addDistrictAreas(view: CityMap): void {
    const g = svgEl(document, "g", { class: "district-areas" });
    g.append(...view.districts.map((d) => svgEl(document, "polygon", {
      "data-district": String(d.id), points: pointsAttr(d.points), fill: "transparent",
    })));
    this.svg.querySelector("rect.land")!.after(g);
  }

  /**
   * Editor-only shapes to click junctions by, one per area of a pair of its
   * ways; right over the ways, under buildings, stations, landmarks and
   * labels, so these stay clickable on a junction. A junction of only fixed
   * pairs (see fixedJunction) has no choice of layers: not clickable.
   */
  private addJunctionAreas(layout: MapLayout): void {
    this.junctions = layout.junctions;
    this.runs = layout.fringes.runs;
    this.wet = layout.wet;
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
    } else if (sel?.kind === "multi" || sel?.kind === "group") {
      for (const ref of sel.refs) {
        this.svg.querySelector(this.mainShapeSelector(ref))?.classList.add("selected");
      }
    } else if (sel) {
      el = this.svg.querySelector(this.mainShapeSelector(sel));
    }
    el?.classList.add("selected");
  }

  /**
   * The object's main shape comes first of its shapes (see render.ts); a
   * district's comes after its click area (see addDistrictAreas).
   */
  private mainShapeSelector(ref: ObjectRef): string {
    return `${ref.kind === "district" ? "polygon.district" : ""}[data-${ref.kind}="${ref.id}"]`;
  }

  /** Editor-only circles at the control points of a selected object other than a landmark. */
  private addHandles(): void {
    const sel = this.selection;
    if (!sel || sel.kind === "label" || sel.kind === "junction" || sel.kind === "multi"
      || sel.kind === "group" || sel.kind === "landmark") {
      return;
    }
    const points = this.controlPoints(sel);
    // A fringe has no centre: it moves with its shoreline. A grid or block has an anchor before it.
    const center = sel.kind === "fringe" ? -1 : points.length - 1;
    const anchor = sel.kind === "grid" || (sel.kind === "block" && points.length === 6) ? points.length - 2 : -1;
    points.forEach(([x, y], i) => this.marks!.append(svgEl(document, "circle", {
      class: i === center ? "handle center" : i === anchor ? "handle anchor" : "handle",
      "data-handle": String(i), cx: x, cy: y, r: HANDLE_RADIUS / this.zoom,
    })));
  }

  select(selection: Selection): void {
    this.selection = selection;
    this.redrawMarks();
  }

  /** Esc: stop drawing, clear the selection and the measurement. */
  cancel(): void {
    if (this.pending.length === 0 && !this.selection && !this.measurement) return;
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
    const [cx, cy] = m.closed ? polygonCenter(m.points)
      : [(m.points[0][0] + m.points[1][0]) / 2, (m.points[0][1] + m.points[1][1]) / 2];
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
    this.drawn(this.map.addStreet(points));
    this.pending = [];
    this.changed();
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
      this.map.addSea(points, clockwise, corners);
      this.pending = [];
      this.changed();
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
   * shoreline, and a second click on another shoreline, are ignored.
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
    const course = start && this.fringeCourse(start.end, hit.end, false);
    if (!course) return;
    if (this.fringeType === "quay" && this.islandTooSmall(course.via)) {
      this.tell(ISLAND_QUAY_MESSAGE);
      return;
    }
    this.saveUndo();
    this.map.addFringe(this.fringeType, course);
    this.pending = [];
    this.changed();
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
   * Place a landmark of the current kind at (x, y). One with no icon opens
   * the name editor, to type its label: at window point `at` if given.
   */
  placeLandmark(x: number, y: number, at?: Point): void {
    this.saveUndo();
    const l = this.map.addLandmark(this.landmarkKind, x, y);
    this.changed();
    if (isIconless(l.kind)) this.editName({ kind: "landmark", id: l.id }, at);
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
    const corners = shapeBox(this.drawnShape, [sx, sy], [x, y]);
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
    this.drawn(this.map.addRing(corners));
    this.pending = [];
    this.changed();
  }

  /**
   * Add a building, castle, square, basin or island of the current shape;
   * one overlapping another of its kind is refused, except a basin or island:
   * they may overlap. A castle with bastions is made a polygon with its
   * bastions (see geometry.bastionOutline).
   */
  private addShape(points: Point[]): void {
    const tool = this.currentTool;
    // Only basins and islands are offered a curved polygon, only buildings an
    // L-, T- or H-shape, only castles their towers.
    const shape = this.shapeKind as BuildingShape;
    const bastions = this.castleTowers === "bastion";
    const castle = {
      shape: bastions ? "polygon" : shape as CastleShape,
      points: bastions ? bastionOutline(points) : points,
      towers: this.castleTowers,
    };
    if (tool === "building" || tool === "castle" || tool === "square") {
      if (this.clashTest()([{ kind: tool, obj: tool === "castle" ? castle : { shape, points } }])) {
        this.tell(CLASH_MESSAGES[tool]);
        return;
      }
    }
    if (tool === "basin" && this.wrongSurface(points, true)) return;
    this.saveUndo();
    const basinShape = this.shapeKind as BasinShape;
    if (tool === "building") this.map.addBuilding(shape, points);
    else if (tool === "castle") this.map.addCastle(castle.shape, castle.towers, castle.points);
    else if (tool === "square") this.map.addSquare(shape as ShapeKind, points);
    else if (tool === "island") this.map.addIsland(basinShape, points, this.islandType(points));
    else {
      const bay = isBay(shapeOutline(basinShape, points), this.map.shores());
      this.map.addBasin(basinShape, points, bay);
    }
    this.pending = [];
    this.changed();
  }

  /**
   * What the island tool makes of a shape of these points, lying over these
   * shores (all, by default: drawn now, it lies over all): an island if all
   * lie on water, a hill if all on land (islands' included), a peninsula if
   * some on either.
   */
  private islandType(points: Point[], shores = this.map.shores()): IslandType {
    const wet = points.filter((p) => this.wetAt(p, shores)).length;
    return wet === points.length ? "island" : wet === 0 ? "hill" : "peninsula";
  }

  /**
   * Water (water true) may not have all its points on water, nor land (a
   * seashore's land) all on land, islands' included, of the shores it lies
   * over (see islandType); lying partly on either is allowed. If it would,
   * returns the message; with `alert`, shows it too.
   */
  private wrongSurface(points: Point[], water: boolean, shores = this.map.shores(), alert = true): string | null {
    if (!points.every((p) => this.wetAt(p, shores) === water)) return null;
    const message = SURFACE_MESSAGES[water ? "water" : "land"];
    if (alert) this.tell(message);
    return message;
  }

  /**
   * The point lies on water: the topmost water or land there of these
   * shores (by id, see shoreLayers) is water. Where none is, on the
   * background: the open sea is the bottom water.
   */
  private wetAt(p: Point, shores = this.map.shores()): boolean {
    let top: Shore | null = null;
    for (const s of shores) {
      if ((!top || s.id > top.id) && pointInPolygon(p, roadOutline(s))) top = s;
    }
    return top !== null && !isIsland(top);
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
        const bay = isBay(shapeOutline(b.shape, b.points), others(b.id));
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
      const parts = shapedParts(obj);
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

  /** Handle a click of the park, district or grid tool: add a vertex, or close the polygon. */
  polygonClick(x: number, y: number): void {
    const pts = this.pending;
    if (pts.length >= 3 && Math.hypot(x - pts[0][0], y - pts[0][1]) < CLOSE_DISTANCE) {
      this.finishDrawing();
      return;
    }
    if (this.currentTool === "district") this.districtClick(x, y);
    else this.curveClick(x, y);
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

  /** View > Hide/show > Icons (see icons). A landmark it hides is no longer selected. */
  setIcons(shown: boolean): void {
    this.icons = shown;
    const sel = this.selection;
    const hidden = (kind: string, id: number) => !shown && kind === "landmark"
      && !isIconless(this.map.landmarks.find((l) => l.id === id)?.kind ?? "Area");
    if (sel && "id" in sel && hidden(sel.kind === "label" ? sel.of : sel.kind, sel.id)) this.selection = null;
    this.redraw();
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
   * over the whole map, in the editor only.
   */
  private addCoordinateGrid(): void {
    const step = this.coordinateSpacing;
    if (!this.coordinateGrid || !(step > 0)) return;
    const { width, height } = this.map;
    const lines: string[] = [];
    for (let x = step; x < width; x += step) lines.push(`M${x} 0V${height}`);
    for (let y = step; y < height; y += step) lines.push(`M0 ${y}H${width}`);
    this.marks!.append(svgEl(document, "path", { class: "coordinate-grid", d: lines.join("") }));
  }

  /**
   * The node of the shown coordinate grid nearest to p (canvas edges
   * included), if within GRID_SNAP screen px of it; otherwise p. Alt held
   * turns this off.
   */
  gridSnap(p: Point): Point {
    const step = this.coordinateSpacing;
    if (!this.coordinateGrid || !(step > 0) || this.noGridSnap) return p;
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
   * Null for other points and objects.
   */
  private moveAlong(ref: ObjectRef, index: number): Drag["move"] | null {
    if (ref.kind !== "street") return null;
    const s = this.map.get("street", ref.id)!;
    const n = s.points.length;
    if (s.ring || (index > 0 && index < n - 1 && index !== n)) return null;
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
   * ellipse stays a circle. Not snapped to the coordinate grid. Null for
   * other points and objects.
   */
  private moveSquare(ref: ObjectRef, index: number): Drag["move"] | null {
    const box = this.boxOf(ref);
    if (!box || index >= 4) return null;
    let want = box[index]; // where the mouse has taken the corner
    return (from, to) => {
      const next: Point = [want[0] + to[0] - from[0], want[1] + to[1] - from[1]];
      const corners = this.boxOf(ref)!;
      if (!this.moveControlPoint(ref, index, corners[index], squareCorner(corners, index, next))) {
        return false;
      }
      want = next;
      return true;
    };
  }

  /**
   * Ctrl+drag of a vertex or control point of a free-form polygon (a park, a
   * district, or a polygon or curved polygon building, castle, square, basin
   * or island): a drag step that resizes it around its centre, keeping its
   * shape. The dragged point follows the mouse along the line from the
   * centre, and comes no nearer the centre than MIN_STREET_LENGTH. Not
   * snapped to the coordinate grid. Null for other points and objects.
   */
  private moveScaled(ref: ObjectRef, index: number): Drag["move"] | null {
    if (ref.kind !== "park" && ref.kind !== "district" && ref.kind !== "building"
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
   * railway station, a city block, a box-shaped building, castle, square,
   * basin or island. Null for others.
   */
  private boxOf(ref: ObjectRef): Point[] | null {
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      return s.ring ? s.points : null;
    }
    if (ref.kind === "station" || ref.kind === "block") return this.map.get(ref.kind, ref.id)!.points;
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
    if (this.currentTool !== "select" || !hovered || !sel || !("id" in sel) || sel.kind === "label"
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
   * district, street or waterway grid, or polygon or curved polygon
   * building, square or basin of the vertices (at least 3).
   */
  finishDrawing(): void {
    const tool = this.currentTool;
    const pts = this.pending;
    if (this.drawsOpenLine) {
      if (pts.length < 2) return;
      if (this.waterWrong(pts)) return;
      this.saveUndo();
      if (tool === "railway") this.map.addRailway(pts);
      else this.drawn(this.map.addStreet(pts, this.drawsCurve ? innerIndexes(pts) : []));
    } else if (this.drawsShape && !this.drawsBox) {
      if (pts.length >= 3) this.addShape(pts);
      return;
    } else if (tool === "park" || tool === "district" || tool === "grid") {
      if (pts.length < 3) return;
      if (tool === "district" && !this.districtStepAllowed(pts[pts.length - 1], pts[0])) return;
      this.saveUndo();
      if (tool === "park") this.map.addPark(pts);
      else if (tool === "district") this.map.addDistrict(pts);
      else this.fitGrid(this.map.addGrid(this.gridType, pts, this.gridWater));
    } else if (tool === "area" || tool === "population") {
      if (pts.length < 3) return;
      this.pending = [];
      this.redrawMarks();
      void this.measureArea(pts);
      return;
    } else {
      return;
    }
    this.pending = [];
    this.changed();
  }

  private toMapPoint(clientX: number, clientY: number): Point | null {
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return [p.x, p.y];
  }

  private onClick(e: MouseEvent): void {
    if (e.button !== 0 || this.currentTool === "select") return;
    this.noGridSnap = e.altKey;
    const raw = this.toMapPoint(e.clientX, e.clientY);
    if (!raw) return;
    const p = this.drawingPoint(raw);
    // A new measurement, or anything drawn, clears the one shown.
    if (this.pending.length === 0 && this.measurement) this.measurement = null;
    if (this.currentTool === "distance") this.distanceClick(...p);
    else if (this.drawsLine) this.streetClick(...p);
    else if (this.currentTool === "landmark") this.placeLandmark(...p, [e.clientX, e.clientY]);
    else if (this.currentTool === "sea") this.seaClick(...p);
    else if (this.currentTool === "fringe") this.fringeClick(...p);
    else if (this.drawsOpenLine) this.curveClick(...p);
    else if (this.drawsBox) this.boxClick(...p);
    else this.polygonClick(...p);
  }

  private onMouseMove(e: MouseEvent): void {
    this.hovered = this.handleAt(e.target) ?? null;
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

  /** The junction drawn by the element, if any. */
  junctionAt(target: EventTarget | null): Junction | undefined {
    const el = target instanceof Element ? target.closest(".junction") : null;
    if (!el) return undefined;
    const key = el.getAttribute("data-ways");
    return this.junctions.find((j) => junctionKey(j) === key);
  }

  /** The control point clicked, of the selected object, if any. */
  private handleAt(target: EventTarget | null): { ref: ObjectRef; index: number } | undefined {
    const handle = target instanceof Element ? target.closest("circle.handle") : null;
    const sel = this.selection;
    if (!handle || !sel || sel.kind === "label" || sel.kind === "junction" || sel.kind === "multi"
      || sel.kind === "group") {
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
   */
  private onMouseDown(e: MouseEvent): void {
    if (this.currentTool !== "select") return;
    const handle = this.handleAt(e.target);
    if (e.button === 2) {
      if (handle) {
        this.startDrag(e, this.steppedRotation(handle.ref, handle.index));
      }
      return;
    }
    if (e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (handle) {
      const along = e.ctrlKey
        ? this.moveAlong(handle.ref, handle.index) ?? this.moveSquare(handle.ref, handle.index)
          ?? this.moveScaled(handle.ref, handle.index)
        : null;
      this.startDrag(e, along ?? this.snappedMove(handle.ref, handle.index));
      return;
    }
    const junction = this.junctionAt(target);
    const obj = this.objectAt(target);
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
      this.startDrag(e, this.snappedMove(obj, 0), () => this.editName(obj));
    } else if (obj && label) {
      // Of a ring's 2 labels, the one clicked is edited.
      const rect = label.getBoundingClientRect();
      const at: Point = [rect.left + rect.width / 2, rect.top + rect.height / 2];
      const index = Number(label.getAttribute("data-label") ?? 0); // of a street's labels
      this.startDrag(e, (_, to) => {
        this.moveLabel(obj, ...to, index);
        return true;
      }, () => this.editName(obj, at));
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

  private startDrag(e: MouseEvent, move: Drag["move"], click?: () => void, end?: () => void): void {
    e.preventDefault(); // no text selection or focus change while dragging
    this.endNameEdit?.(true); // the open name editor keeps focus, so close it here
    this.drag = { x: e.clientX, y: e.clientY, last: null, move, click, end };
    this.clashed = null;
  }

  /** A drag over empty canvas draws a box; the objects inside it are selected as a group. */
  private startBoxSelection(e: MouseEvent): void {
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
    }, undefined, () => {
      box.remove();
      if (corners) this.selectInBox(...corners);
    });
  }

  private onDragMove(e: MouseEvent): void {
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
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    let refused: string | null = null;
    if (drag.last && !drag.end) {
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

  /**
   * Points an object is dragged by. A street has its control points (ends of
   * a straight one, box corners of a ring) and centre, a park or district its
   * vertices and centre, a
   * building, castle, square or basin its vertices or box corners and centre, a sea
   * its shoreline's control points and centre, a landmark its position. The
   * last point moves the whole object; the others reshape it, or rotate it
   * around the last one. A fringe has only its ends, on its shoreline. A
   * street grid has its vertices, its anchor (see geometry.gridAnchor) and
   * centre; a city block its box corners, anchor (see geometry.blockAnchor;
   * a suburban block has none) and centre. A railway network has its station's corners, the points of its
   * railways but their ends attached to the station, and the station's centre.
   */
  controlPoints(ref: ObjectRef): Point[] {
    if (ref.kind === "station") {
      const s = this.map.get("station", ref.id)!;
      return [...s.points, ...this.stationRailways(s).flatMap((r) => r.points.slice(1)),
        areaCenter(s)];
    }
    if (ref.kind === "grid") {
      const g = this.map.get("grid", ref.id)!;
      return [...g.points, gridAnchor(g), polygonCenter(g.points)];
    }
    if (ref.kind === "block") {
      const b = this.map.get("block", ref.id)!;
      return [...b.points, ...(b.pattern === "suburban" ? [] : [blockAnchor(b)]), areaCenter(b)];
    }
    if (ref.kind === "fringe") {
      const f = this.map.get("fringe", ref.id)!;
      const shores = this.map.shores();
      return [shorePoint(f.from, shores), shorePoint(f.to, shores)];
    }
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      return [...s.points, streetCenter(s)];
    }
    if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      return [[l.x, l.y]];
    }
    const area = this.map.get(ref.kind, ref.id)!;
    return [...area.points, areaCenter(area)];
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
      this.fitGrid(g);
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
      sea.points = sea.points.map(([x, y], i): Point => (i === index ? [x + dx, y + dy] : [x, y]));
      fitSea(sea, this.map.width, this.map.height);
    } else if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      if (s.ring && !whole) {
        const corners = resizeBox(s.points, index, [dx, dy], MIN_STREET_LENGTH);
        if (!corners) return false;
        s.points = corners;
        this.changed();
        return true;
      }
      const points = s.points.map(([x, y], i): Point =>
        whole || i === index ? [x + dx, y + dy] : [x, y]);
      if (!whole && tooShort(points, index)) return false;
      s.points = points;
    } else if (ref.kind === "station") {
      const s = this.map.get("station", ref.id)!;
      if (whole) {
        if (!this.mayMove(ref, s.points.map(([x, y]): Point => [x + dx, y + dy]))) return false;
        this.moveStation(s, ([x, y]) => [x + dx, y + dy]);
      } else if (index < 4) {
        const corners = resizeBox(s.points, index, [dx, dy], MIN_STREET_LENGTH);
        if (!corners || !this.mayMove(ref, corners) || !this.fitStation(s, corners)) return false;
      } else {
        const [r, k] = this.stationPoint(s, index);
        const points = r.points.map(([x, y], i): Point => (i === k ? [x + dx, y + dy] : [x, y]));
        if (tooShort(points, k)) return false;
        r.points = points;
      }
    } else if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      l.x += dx;
      l.y += dy;
    } else if (ref.kind === "block" && index === 4 && !whole) {
      // The anchor: a sparse block's buildings shift by it, in its own directions; others' stay.
      const b = this.map.get("block", ref.id)!;
      if (b.pattern !== "sparse") return false;
      const { u, v, w, h } = blockFrame(b);
      const shift: [number, number] = [b.shift[0] + ((dx * u[0] + dy * u[1]) * b.columns) / w,
        b.shift[1] + ((dx * v[0] + dy * v[1]) * b.rows) / h];
      if (!blockMoveAllowed(b, { ...b, shift })) return false; // they stop at the block's edge
      if (this.clashes([ref], [{ kind: "block", obj: { ...b, shift } }])) return false;
      b.shift = shift;
    } else if (ref.kind === "block" && !whole) {
      const b = this.map.get("block", ref.id)!;
      const corners = resizeBox(b.points, index, [dx, dy], MIN_STREET_LENGTH);
      return corners !== null && this.setAreaPoints(ref, corners);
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
   * Unless the object is a building, castle, square, basin or island that
   * would not fit its shape, or a building, castle, square, railway station
   * or city block that would overlap one it may not (see clashing), at these
   * points.
   */
  private mayMove(ref: ObjectRef, points: Point[]): boolean {
    if (ref.kind === "basin" || ref.kind === "island") {
      return shapeFits(this.map.get(ref.kind, ref.id)!.shape, points);
    }
    if (!isShaped(ref.kind)) return true;
    const { kind, obj } = this.shapedRef({ kind: ref.kind, id: ref.id });
    if ("shape" in obj && !shapeFits(obj.shape, points)) return false;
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
   * rotateControlPoint, or with Rotate in 15° steps (Edit > Settings) by steps: a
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
      this.fitGrid(g);
    } else if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      s.points = s.points.map(turn);
    } else if (ref.kind === "block" && index === 4) {
      // The anchor turns the buildings: along the outline, or each round its centre.
      const b = this.map.get("block", ref.id)!;
      const values: Partial<Block> = b.pattern === "sparse" ? { angle: b.angle + (angle * 180) / Math.PI }
        : { shift: [b.shift[0] + angle / (2 * Math.PI), b.shift[1]] };
      // Directions where the buildings would not keep off the courtyard's corners, or would go out
      // of the block, are skipped.
      if (!blockMoveAllowed(b, { ...b, ...values })) return false;
      if (this.clashes([ref], [{ kind: "block", obj: { ...b, ...values } }])) return false;
      Object.assign(b, values);
    } else if (ref.kind === "station") {
      const s = this.map.get("station", ref.id)!;
      if (!this.mayMove(ref, s.points.map(turn))) return false;
      this.moveStation(s, turn);
      [s.labelDx, s.labelDy] = rotatePoint([s.labelDx, s.labelDy], [0, 0], angle);
    } else {
      const area = this.map.get(ref.kind, ref.id)!;
      const turned = area.points.map(turn);
      if (!this.mayMove(ref, turned)) return false;
      const old = area.points;
      area.points = turned;
      if (ref.kind === "district") this.moveSharedVertices(area as District, old);
      [area.labelDx, area.labelDy] = rotatePoint([area.labelDx, area.labelDy], [0, 0], angle);
    }
    this.changed();
    return true;
  }

  /**
   * Move the object's label to (x, y): a street's or fringe's label `index`
   * to the nearest point of it (either half of a ring's label: they are
   * alike, the other follows on the opposite side), not onto another of its
   * labels (see labelsApart), a landmark label no farther than
   * LANDMARK_LABEL_RANGE from it on screen at normal size (the label keeps
   * its distance on screen at any zoom). One step of a drag: the drag saves
   * the undo state once, at its start.
   */
  moveLabel(ref: ObjectRef, x: number, y: number, index = 0): void {
    if (ref.kind === "grid") return; // nameless
    if (ref.kind === "street" || ref.kind === "fringe") {
      const way = this.map.get(ref.kind, ref.id)!;
      const labels = way.labels.slice();
      labels[index] = this.labelPosAt(way, [x, y]);
      if (this.labelsApart(way, labels)) way.labels = labels;
      this.selection = { kind: "label", of: ref.kind, id: ref.id, index };
      this.changed();
      return;
    } else if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      const [dx, dy] = [(x - l.x) * this.zoom, (y - l.y) * this.zoom];
      const scale = Math.min(1, LANDMARK_LABEL_RANGE / (Math.hypot(dx, dy) || 1));
      l.labelDx = dx * scale;
      l.labelDy = dy * scale;
    } else {
      const area = this.map.get(ref.kind, ref.id)!;
      const [cx, cy] = areaCenter(area);
      area.labelDx = x - cx;
      area.labelDy = y - cy;
    }
    this.selection = { kind: "label", of: ref.kind, id: ref.id };
    this.changed();
  }

  /**
   * Select the object's label and open a text box to edit the name: at window
   * point `at` if given (the label clicked, or where a nameless object, with
   * no label, was right-clicked), otherwise over its label. An empty name
   * makes the object nameless; a landmark with no icon, which is only its
   * label, is deleted.
   */
  editName(ref: ObjectRef, at?: Point): void {
    this.endNameEdit?.(true);
    const obj = this.map.get(ref.kind, ref.id);
    if (!obj || !("name" in obj)) return; // a grid is nameless
    this.select({ kind: "label", of: ref.kind, id: ref.id });
    const label = this.svg.querySelector(`text.label[data-${ref.kind}="${ref.id}"]`);
    let [x, y] = at ?? [0, 0];
    if (!at && label) {
      const rect = label.getBoundingClientRect();
      [x, y] = [rect.left + rect.width / 2, rect.top + rect.height / 2];
    }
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

  private onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    if (this.handleAt(e.target)) return; // the right button rotates by a control point
    this.pending = [];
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
      showContextMenu(e.clientX, e.clientY, this.junctionMenu(j));
    } else if (obj) {
      this.select(obj);
      const label = e.target instanceof Element ? e.target.closest("text.label[data-label]") : null;
      showContextMenu(e.clientX, e.clientY, this.objectMenu(obj, [e.clientX, e.clientY],
        label ? Number(label.getAttribute("data-label")) : undefined));
    } else {
      this.select(null);
      const frame = e.target instanceof Element
        ? e.target.closest("[data-border], [data-title], [data-scale-bar]") : null;
      if (frame?.hasAttribute("data-border")) {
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
  }

  /**
   * Draw > Border, or its menu: ask the border's width (see askBorder),
   * starting from the border's or the default, and set it; the map gets a
   * border if it had none.
   */
  async editBorder(): Promise<void> {
    const border = await this.askBorder(this.map.border ?? { ...DEFAULT_BORDER });
    if (border) this.setFrame("border", border);
  }

  /**
   * Draw > Title, or its menu: ask the title's settings (see askTitle),
   * starting from the title's or the default, and set them; the map gets a
   * title if it had none. Emptying its text deletes it. Placed where the
   * scale bar is, it is refused, with a message.
   */
  async editTitle(): Promise<void> {
    const title = await this.askTitle(this.map.title ?? { ...DEFAULT_TITLE });
    if (!title) return;
    if (!title.text.trim()) this.setFrame("title", null);
    else if (this.map.scaleBar && sameSlot(title, this.map.scaleBar)) this.tell(SLOT_MESSAGES.title);
    else this.setFrame("title", title);
  }

  /**
   * Draw > Scale bar, or its menu: ask the scale bar's settings (see
   * askScaleBar), starting from the scale bar's or the default, and set
   * them; the map gets a scale bar if it had none. Placed where the title
   * is, it is refused, with a message.
   */
  async editScaleBar(): Promise<void> {
    const scaleBar = await this.askScaleBar(this.map.scaleBar ?? { ...DEFAULT_SCALE_BAR });
    if (!scaleBar) return;
    if (this.map.title && sameSlot(scaleBar, this.map.title)) this.tell(SLOT_MESSAGES.scaleBar);
    else this.setFrame("scaleBar", scaleBar);
  }

  /** Give the map this border, title or scale bar, or none: one undo step. */
  private setFrame<K extends "border" | "title" | "scaleBar">(kind: K, value: CityMap[K]): void {
    this.saveUndo();
    this.map[kind] = value;
    this.changed();
  }

  /**
   * The object's menu; a nameless object other than a railway or thicket, which have no
   * name, offers "Add label" first, opening the name editor at window point
   * `at`. A named street, waterway, quay or beach offers "Add label" too:
   * another label of its name, at the point of it nearest `at`, or the
   * nearest place with room for it (see addLabel); and,
   * right-clicked on one of its labels (`label`, its index), if it has more,
   * "Remove label". A named object, other than a landmark with no icon, which is only its
   * label, offers "Show label" if any of its labels is not shown, hidden or left out by
   * decluttering (see LabelMode), and "Hide label" if any is; hidden, only "Show label".
   */
  private objectMenu(ref: ObjectRef, at: Point, label?: number): MenuItem[] {
    const obj = this.map.get(ref.kind, ref.id)!;
    if (ref.kind === "grid") return this.gridMenu(obj as Grid);
    if (ref.kind === "block") return this.blockMenu(obj as Block);
    const items = this.objectItems(ref);
    if (!("name" in obj) || ("type" in obj && (obj.type === "railway" || obj.type === "thicket"))) {
      return items;
    }
    if (!obj.name) return [{ label: "Add label", action: () => this.editName(ref, at) }, ...items];
    if (this.isIconless(ref)) return items;
    const show: MenuItem = { label: "Show label", action: () => this.setLabelMode(obj, "shown") };
    if (obj.labelMode === "hidden") return [show, ...items];
    const labels: MenuItem[] = [];
    // Its labels on screen, by index (a ring's label is 2 texts of one index).
    const onScreen = new Set(Array.from(this.svg.querySelectorAll(`text.label[data-${ref.kind}="${ref.id}"]`),
      (text) => text.getAttribute("data-label") ?? "0"));
    const count = ref.kind === "street" || ref.kind === "fringe" ? (obj as Street | Fringe).labels.length : 1;
    if (ref.kind === "street" || ref.kind === "fringe") {
      const way = obj as Street | Fringe;
      labels.push({
        label: "Add label",
        action: () => {
          const p = this.toMapPoint(...at);
          if (p) this.addLabel(way, p);
        },
      });
      if (label !== undefined && way.labels.length > 1) {
        labels.push({ label: "Remove label", action: () => this.removeLabel(way, label) });
      }
    }
    if (onScreen.size < count) labels.push(show);
    if (onScreen.size > 0) labels.push({ label: "Hide label", action: () => this.setLabelMode(obj, "hidden") });
    return [...labels, ...items];
  }

  /** Hide the object's labels, or show them whatever decluttering would leave out: one undo step. */
  setLabelMode(obj: { labelMode?: LabelMode }, mode: LabelMode): void {
    this.saveUndo();
    obj.labelMode = mode;
    if (this.selection?.kind === "label") this.selection = { kind: this.selection.of, id: this.selection.id };
    this.changed();
  }

  /**
   * Another label of the street's or fringe's name, at the point of it
   * nearest p, or, if it would overlap one of its labels there, as near to
   * it as it overlaps none (see freeLabelPos); refused, with a message, if
   * there is no room for it anywhere along it.
   */
  addLabel(way: Street | Fringe, p: Point): void {
    const pos = this.freeLabelPos(way, this.labelPosAt(way, p));
    if (pos === undefined) {
      this.tell(LABEL_OVERLAP_MESSAGE);
      return;
    }
    const labels = [...way.labels, pos];
    this.saveUndo();
    way.labels = labels;
    this.selection = { kind: "label", of: this.wayKind(way), id: way.id, index: labels.length - 1 };
    this.changed();
  }

  /** Remove label `index` of the street or fringe, unless it is its only one. */
  removeLabel(way: Street | Fringe, index: number): void {
    if (way.labels.length < 2) return;
    this.saveUndo();
    way.labels = way.labels.filter((_, i) => i !== index);
    this.selection = { kind: this.wayKind(way), id: way.id };
    this.changed();
  }

  /** The object is a landmark with no icon: only its label (see ICONLESS_KINDS). */
  private isIconless(ref: ObjectRef): boolean {
    return ref.kind === "landmark" && isIconless(this.map.get("landmark", ref.id)!.kind);
  }

  private wayKind(way: Street | Fringe): "street" | "fringe" {
    return "controls" in way ? "street" : "fringe";
  }

  /** The line a fringe's labels lie along (see geometry.fringeLabelLine). */
  private fringeLabelPath(f: Fringe): Point[] {
    const shores = this.map.shores();
    return fringeLabelLine(f, fringeShores(f, this.runs, shores), shores);
  }

  /** The position (see Street.labels) of the point of the street or fringe nearest p. */
  private labelPosAt(way: Street | Fringe, [x, y]: Point): number {
    return "controls" in way ? projectOnStreet(way, x, y) : projectOnPath(this.fringeLabelPath(way), x, y);
  }

  /**
   * No two of the street's or fringe's labels at these positions overlap:
   * their centres lie at least a label's length apart along it (the halves
   * of a ring's label, half the ring apart, are one label). A nameless
   * one's do not.
   */
  private labelsApart(way: Street | Fringe, labels: number[]): boolean {
    const ring = "controls" in way && way.ring;
    const size = this.labelSize(way);
    const at = labels.flatMap((p, k) => (ring ? [p, (p + 0.5) % 1] : [p]).map((q) => ({ q, k })));
    return at.every((a, i) => at.slice(i + 1).every((b) => {
      const d = Math.abs(a.q - b.q);
      return a.k === b.k || (ring ? Math.min(d, 1 - d) : d) >= size - 1e-9;
    }));
  }

  /** How long a label of the street or fringe is, as a fraction of its length (see Street.labels). */
  private labelSize(way: Street | Fringe): number {
    const line = "controls" in way ? streetPath(way) : this.fringeLabelPath(way);
    return labelLength(way.name, labelFontSize(way.width, this.map.style.fontSize)) / (pathLength(line) || 1);
  }

  /**
   * The position nearest `pos` for another label of the street or fringe
   * where it overlaps none of its labels (see labelsApart) and, unless the
   * way is a ring, runs past neither of its ends: `pos` itself, or a letter
   * beyond the end of another label; undefined if there is none.
   */
  private freeLabelPos(way: Street | Fringe, pos: number): number | undefined {
    const ring = "controls" in way && way.ring;
    const size = this.labelSize(way);
    const half = Math.min(size / 2, 0.5);
    const place = (q: number) => (ring ? ((q % 1) + 1) % 1 : Math.min(1 - half, Math.max(half, q)));
    const apart = (q: number) => {
      const d = Math.abs(q - pos);
      return ring ? Math.min(d, 1 - d) : d;
    };
    // The nearest free place is the point clicked or next to another label: a letter apart, so
    // that on a curve they do not overlap on its inner side.
    const step = size * (1 + 1 / Math.max(1, way.name.length));
    const taken = way.labels.flatMap((q) => (ring ? [q, q + 0.5] : [q]));
    return [pos, ...taken.flatMap((q) => [q - step, q + step])].map(place)
      .filter((q) => this.labelsApart(way, [...way.labels, q]))
      .sort((a, b) => apart(a) - apart(b))[0];
  }

  /**
   * A street or waterway grid's menu: its numbers of streets (an irregular
   * grid: its block size and dead end fraction; a braided grid: number of
   * streets and of turns), the width of its streets (a braided grid's
   * widest), whether they are pedestrian (not for a waterway grid), their
   * randomness (a braided grid: its winding instead); Separate, which leaves
   * its streets as streets of their own.
   */
  private gridMenu(g: Grid): MenuItem[] {
    const ask = (label: string, value: number, max: number, set: (n: number) => void): MenuItem => ({
      label: `${label}…`, action: () => this.askGridNumber(g, label, value, max, set),
    });
    const count = (label: string, i: 0 | 1, max = MAX_GRID_STREETS): MenuItem =>
      ask(label, g.counts[i], max, (n) => {
        g.counts[i] = n;
      });
    const ways = g.water ? "waterways" : "streets";
    const braided = g.type === "braided";
    // An irregular grid's block size is asked in whole meters, kept in whole map px.
    const st = this.map.style;
    const blockSize = ask("Block size (m)", Math.round(toMeters(g.counts[0], st)),
      Math.round(toMeters(MAX_GRID_BLOCK, st)), (n) => {
        g.counts[0] = Math.round(toPixels(n, st));
      });
    const counts = g.type === "rectangular"
      ? [count(`Number of horizontal ${ways}`, 0), count(`Number of vertical ${ways}`, 1)]
      : g.type === "radial"
        ? [count("Number of radii", 0), count("Number of rings", 1)]
        : braided ? [count(`Number of ${ways}`, 0), count("Number of turns", 1)]
          : [blockSize, count("Dead end fraction", 1, 100)];
    const pedestrian: MenuItem[] = g.water ? [] : [{
      label: "Pedestrian", checked: g.pedestrian,
      action: () => this.setGridPedestrian(g, !g.pedestrian),
    }];
    const width = `${braided ? "Max " : ""}${g.water ? "waterway" : "street"} width…`;
    return [
      ...counts,
      { label: width[0].toUpperCase() + width.slice(1), action: () => this.askStreetWidth(g) },
      ...pedestrian,
      braided
        ? ask("Winding", g.winding, 100, (n) => {
          g.winding = n;
        })
        : ask("Randomness", g.randomness, 100, (n) => {
          g.randomness = n;
        }),
      { label: "Separate", action: () => this.separateGrid(g) },
      { label: "Delete grid", action: () => this.deleteSelected() },
    ];
  }

  /**
   * Ask a number from min to max, a whole one if `whole`, starting from
   * `value`: null if cancelled, or refused with a message.
   */
  private async askNumber(label: string, value: number, min: number, max: number, whole = false):
    Promise<number | null> {
    const answer = await this.ask(`${label} (${min} to ${max})`, String(value), true);
    if (answer === null) return null;
    const n = Number(answer);
    if (!Number.isFinite(n) || (whole && !Number.isInteger(n)) || n < min || n > max) {
      this.tell(`${label} must be a ${whole ? "whole " : ""}number from ${min} to ${max}.`);
      return null;
    }
    return n;
  }

  /** Ask a whole number from 0 to max for the grid, set it and rebuild the grid's streets. */
  private async askGridNumber(
    g: Grid, label: string, value: number, max: number, set: (n: number) => void,
  ): Promise<void> {
    const n = await this.askNumber(label, value, 0, max, true);
    if (n === null || n === value) return;
    this.saveUndo();
    set(n);
    this.fitGrid(g);
    this.changed();
  }

  /**
   * Rebuild the grid's streets (see geometry.gridStreets): its streets so far
   * take the new places in order, keeping their ids and how they meet other
   * ways; new ones are added, those left over deleted.
   */
  private fitGrid(g: Grid): void {
    const places = gridStreets(g, MIN_STREET_LENGTH);
    const old = g.streets.map((id) => this.map.getStreet(id))
      .filter((s): s is Street => s !== undefined);
    old.slice(places.length).forEach((s) => this.map.deleteStreet(s.id));
    g.streets = places.map((place, i) => {
      const s = old[i] ?? this.map.addStreet(place.points, place.controls);
      Object.assign(s, place, {
        name: "", type: g.water ? "water" : g.pedestrian ? "pedestrian" : "auto",
      });
      return s.id;
    });
  }

  /** Make all the grid's streets pedestrian, or open to traffic. */
  setGridPedestrian(g: Grid, pedestrian: boolean): void {
    if (g.pedestrian === pedestrian) return;
    this.saveUndo();
    g.pedestrian = pedestrian;
    this.fitGrid(g);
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

  /** Ask a castle's tower protrusion (see Castle.protrusion), 0 to 100, and set it (see setCastle). */
  private async askProtrusion(c: Castle): Promise<void> {
    const n = await this.askNumber("Tower protrusion, % of tower width", c.protrusion, 0, 100);
    if (n !== null) this.setCastle(c, { protrusion: n });
  }

  /** Change the castle's values; refused, with a message, if it would then overlap another. */
  setCastle(c: Castle, values: Partial<Castle>): void {
    this.setShaped("castle", c, values);
  }

  /**
   * Change the values of a castle or city block; refused, with a message, if
   * it (its buildings) would then overlap another it may not (see clashing).
   */
  private setShaped<K extends "castle" | "block">(kind: K, obj: MapObjects[K], values: Partial<MapObjects[K]>): void {
    const changed = { ...obj, ...values };
    if (JSON.stringify(changed) === JSON.stringify(obj)) return;
    if (this.clashTest([{ kind, id: obj.id }])([{ kind, obj: changed }])) {
      this.tell(CLASH_MESSAGES[kind]);
      return;
    }
    this.saveUndo();
    Object.assign(obj, values);
    this.changed();
  }

  // ---------- city blocks ----------

  /** Add a city block of the box corners, of the current pattern; refused if its buildings would overlap others. */
  private addBlock(corners: Point[]): void {
    const block = { ...new CityMap().addBlock(this.blockPattern, corners), id: 0 };
    if (this.clashTest()([{ kind: "block", obj: block }])) {
      this.tell(CLASH_MESSAGES.block);
      return;
    }
    this.saveUndo();
    this.map.addBlock(this.blockPattern, corners).seed = block.seed;
    this.pending = [];
    this.changed();
  }

  /**
   * A city block's menu: Chamfered, Randomness, then by pattern: perimeter,
   * the number and depth of its buildings; open, these, their spacing and
   * Corners; sparse, its numbers of rows and columns and the spacing;
   * suburban, not chamfered, the number of houses, spacing and House offset.
   * Then Separate, which leaves its buildings as buildings of their own.
   */
  private blockMenu(b: Block): MenuItem[] {
    const ask = (label: string, key: BlockNumber, min: number, max: number): MenuItem => ({
      label: `${label}…`, action: () => this.askBlockNumber(b, label, key, min, max),
    });
    const toggle = (label: string, key: "chamfered" | "cornerBuildings"): MenuItem => ({
      label, checked: b[key], action: () => this.setBlock(b, { [key]: !b[key] }),
    });
    const count = ask("Number of buildings", "count", 1, MAX_BLOCK_COUNT);
    const depth = ask("Depth", "depth", 0, 100);
    const spacing = ask("Spacing", "spacing", 0, 100);
    const pattern = b.pattern === "perimeter" ? [count, depth]
      : b.pattern === "open" ? [count, depth, spacing, toggle("Corners", "cornerBuildings")]
        : b.pattern === "suburban" ? [count, spacing, ask("House offset", "offset", 0, 100)]
          : [ask("Number of rows", "rows", 1, MAX_BLOCK_COUNT),
            ask("Number of columns", "columns", 1, MAX_BLOCK_COUNT), spacing];
    return [
      ...(b.pattern === "suburban" ? [] : [toggle("Chamfered", "chamfered")]),
      ask("Randomness", "randomness", 0, 100),
      ...pattern,
      { label: "Separate", action: () => this.separateBlock(b) },
      { label: "Delete city block", action: () => this.deleteSelected() },
    ];
  }

  /** Ask a whole number from min to max for the block and set it (see setBlock). */
  private async askBlockNumber(b: Block, label: string, key: BlockNumber, min: number, max: number):
    Promise<void> {
    const n = await this.askNumber(label, b[key], min, max, true);
    if (n !== null) this.setBlock(b, { [key]: n });
  }

  /** Change the block's values; refused, with a message, if its buildings would then overlap others. */
  setBlock(b: Block, values: Partial<Block>): void {
    this.setShaped("block", b, values);
  }

  /**
   * Remove the block, leaving its buildings as polygon buildings of their own
   * (a ring cut open where it starts), and select them as a group. A
   * suburban block's plots are left as nameless parks under them.
   */
  separateBlock(b: Block): void {
    this.saveUndo();
    const ground = (b.pattern === "suburban" ? suburbanPlots(b) : []).map((plot): ObjectRef => {
      const park = this.map.addPark(plot);
      park.name = "";
      return { kind: "park", id: park.id };
    });
    const refs = blockBuildings(b).map((bb): ObjectRef => {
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
  }

  /** The station's railways, in order (see Station). */
  private stationRailways(s: Station): Street[] {
    return s.railways.map((id) => this.map.getStreet(id)!);
  }

  /**
   * The railway and index of its point that is control point `index` of the
   * station (see controlPoints): after its 4 corners, the points of its
   * railways but their attached ends.
   */
  private stationPoint(s: Station, index: number): [Street, number] {
    let k = index - 4;
    for (const r of this.stationRailways(s)) {
      if (k < r.points.length - 1) return [r, k + 1];
      k -= r.points.length - 1;
    }
    throw new Error(`No control point ${index} of station ${s.id}`);
  }

  /**
   * Give the station these corners, its railways' attached ends following
   * its sides, the rest of them staying. Refused, changing nothing, if an
   * attached end would come closer than MIN_STREET_LENGTH to the next point.
   */
  private fitStation(s: Station, corners: Point[]): boolean {
    const railways = this.stationRailways(s);
    const ends = stationEnds(corners, s.sides, railways.length / s.sides);
    if (railways.some((r, i) => tooShort([ends[i].at, r.points[1]], 0))) return false;
    s.points = corners;
    railways.forEach((r, i) => {
      r.points = [ends[i].at, ...r.points.slice(1)];
    });
    return true;
  }

  /** Move or turn the whole railway network: its station and its railways. */
  private moveStation(s: Station, f: (p: Point) => Point): void {
    s.points = s.points.map(f);
    for (const r of this.stationRailways(s)) r.points = r.points.map(f);
  }

  // ---------- groups ----------

  /**
   * The objects a group may hold: all but seas, bound to the canvas edge, and
   * quays and beaches, which move with their water; a grid's streets are its
   * grid's, a railway network's railways its station's. Those whose control
   * points all pass the test.
   */
  private movableRefs(test: (p: Point) => boolean): ObjectRef[] {
    const owned = new Set([...this.map.grids.flatMap((g) => g.streets),
      ...this.map.stations.flatMap((s) => s.railways)]);
    return OBJECT_KINDS.filter((kind) => kind !== "sea" && kind !== "fringe")
      .flatMap((kind) => this.map.items(kind)
        .filter((o) => kind !== "street" || !owned.has(o.id))
        .map((o): ObjectRef => ({ kind, id: o.id })))
      .filter((ref) => this.controlPoints(ref).every(test));
  }

  private selectGroup(refs: ObjectRef[]): void {
    this.select(refs.length > 0 ? { kind: "group", refs } : null);
  }

  /** Ctrl+A: select all objects as a group (see movableRefs), in select mode. */
  selectAll(): void {
    if (this.currentTool !== "select") this.tool = "select";
    this.selectGroup(this.movableRefs(() => true));
  }

  /**
   * Select as a group the objects wholly inside the box of corners a and b;
   * the box, cut to the canvas, stays shown (see selectionBox), even with nothing in it.
   */
  selectInBox(a: Point, b: Point): void {
    const [x1, y1, x2, y2] = boundingBox([a, b]);
    const refs = this.movableRefs(([x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2);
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
      this.shiftObject(ref, dx, dy);
      if (ref.kind === "district") {
        this.moveSharedVertices(old as District, oldPoints, movedDistricts);
      }
    }
    this.changed();
    return true;
  }

  /**
   * Move the object by (dx, dy), as it is: a grid's streets laid out anew,
   * a station's railways with it; not the vertices other districts share.
   */
  private shiftObject(ref: ObjectRef, dx: number, dy: number): void {
    const shift = (points: Point[]) => points.map(([x, y]): Point => [x + dx, y + dy]);
    const obj = this.map.get(ref.kind, ref.id)!;
    if ("x" in obj) {
      obj.x += dx;
      obj.y += dy;
    } else if ("points" in obj) {
      obj.points = shift(obj.points);
    }
    if (ref.kind === "grid") this.fitGrid(obj as Grid);
    if (ref.kind === "station") {
      for (const r of this.stationRailways(obj as Station)) r.points = shift(r.points);
    }
  }

  // ---------- multiple selection and merging ----------

  /** What the object can be merged with, if it can be picked by Ctrl+click: not a ring. */
  private family(ref: ObjectRef): Family | null {
    if (ref.kind === "fringe") return this.map.get("fringe", ref.id)!.type;
    if (ref.kind !== "street") return null;
    const s = this.map.getStreet(ref.id)!;
    if (s.ring) return null;
    return s.type === "railway" ? "railway" : isWater(s) ? "waterway" : "street";
  }

  /**
   * Ctrl+click: add the object to the selection, or take it out if it is in.
   * A street, railway, waterway or fringe selected alone is taken in first.
   */
  private toggleInSelection(ref: ObjectRef): void {
    const sel = this.selection;
    const refs = sel?.kind === "multi" ? sel.refs.slice()
      : sel && sel.kind !== "label" && sel.kind !== "junction" && sel.kind !== "group"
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
      { label: "Set width…", action: () => this.askStreetWidth(objs) },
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
   * along their shoreline from end to end, over the gaps between them. The
   * merged way passes over all those its parts passed over, and under all
   * those that passed over its parts. Merged with a railway of a railway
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
    const gone = new Set(others.map((o) => o.id));
    for (const w of [...this.map.roads(), ...this.map.fringes]) {
      if (w === kept || !w.over.some((id) => gone.has(id))) continue;
      w.over = [...new Set([...w.over.filter((id) => !gone.has(id)), kept.id])];
    }
    kept.over = [...new Set([...kept.over, ...others.flatMap((o) => o.over)])]
      .filter((id) => id !== kept.id && !gone.has(id) && !this.map.getWay(id)?.over.includes(kept.id));
    others.forEach((o) => this.map.deleteStreet(o.id));
    shores.relay();
    this.selection = this.ownerOf({ kind: refs[0].kind, id: kept.id });
    this.changed();
    const names = [...new Set(ways.map((w) => w.name).filter((n) => n !== ""))];
    if (names.length > 0) showContextMenu(...at, this.mergedNameItems(kept, names));
  }

  /**
   * Split the street, railway or waterway into its pieces (see
   * geometry.splitLine), each a way of its own, of its name, type and width;
   * the first keeps its id. Each piece passes over all it passed over, and
   * under all that passed over it. Quays and beaches along a waterway stay
   * in place, on the pieces.
   */
  split(s: Street): void {
    const pieces = splitLine(s);
    if (pieces.length < 2) return;
    const shores = this.fringesAlong(isWater(s) ? [s.id] : []);
    this.saveUndo();
    const parts = [s, ...pieces.slice(1).map(() => this.map.addCopy("street", s))];
    parts.forEach((p, i) => Object.assign(p, pieces[i], { labels: [0.5], over: s.over.slice() }));
    const ids = parts.map((p) => p.id);
    for (const w of [...this.map.roads(), ...this.map.fringes]) {
      if (w.over.includes(s.id)) w.over = [...new Set([...w.over, ...ids])];
    }
    shores.moveTo(parts);
    shores.relay();
    this.selection = { kind: "street", id: s.id };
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

  private objectItems(ref: ObjectRef): MenuItem[] {
    const street = ref.kind === "street" ? this.map.get("street", ref.id)! : null;
    const fringe = ref.kind === "fringe" ? this.map.get("fringe", ref.id)! : null;
    const special = street && (street.type === "railway" || isWater(street));
    const what = special ? (street.type === "railway" ? "railway" : "waterway") : fringe ? fringe.type
      : ref.kind === "island" ? this.map.get("island", ref.id)!.type : ref.kind === "station" ? "railway network" : this.isIconless(ref) ? "label" : ref.kind;
    const del: MenuItem = { label: `Delete ${what}`, action: () => this.deleteSelected() };
    const split: MenuItem[] = street && !street.ring && splitLine(street).length > 1
      ? [{ label: "Split", action: () => this.split(street) }] : [];
    if (street?.type === "railway") return [...split, del];
    const banded = fringe ?? (street && isWater(street) ? street : null);
    if (banded) {
      return [{ label: "Set width…", action: () => this.askStreetWidth(banded) }, ...split, del];
    }
    const road = street ?? (ref.kind === "square" ? this.map.get("square", ref.id)! : null);
    if (road) {
      // One toggle: a street or square is open to traffic unless pedestrian.
      const pedestrian = road.type === "pedestrian";
      const types: MenuItem[] = [{
        label: "Pedestrian", checked: pedestrian,
        action: () => this.setStreetType(road, pedestrian ? "auto" : "pedestrian"),
      }];
      if (street) {
        return [{ label: "Set width…", action: () => this.askStreetWidth(street) }, ...types, ...split, del];
      }
      const q = road as Square;
      const fits = lawnOutline(q.shape, q.points, this.map.style.streetWidth) !== null;
      return [
        ...types,
        {
          label: "Lawn", checked: q.lawn, disabled: !q.lawn && !fits,
          action: () => this.setLawn(q, !q.lawn),
        },
        del,
      ];
    }
    if (ref.kind === "building") {
      const b = this.map.get("building", ref.id)!;
      const icon = (label: string, kind: LandmarkKind | null): MenuItem => ({
        label, checked: b.icon === kind, action: () => this.setBuildingIcon(b, kind),
      });
      const icons = LANDMARK_KINDS.map((kind) => icon(kind, kind));
      return [
        b.icon
          ? { label: "Landmark icon", submenu: [icon("None", null), ...icons] }
          : { label: "Add landmark icon", submenu: icons },
        del,
      ];
    }
    if (ref.kind === "castle" && this.map.get("castle", ref.id)!.towers === "round") {
      const c = this.map.get("castle", ref.id)!;
      return [{ label: "Tower protrusion…", action: () => this.askProtrusion(c) }, del];
    }
    if (ref.kind === "district") {
      const d = this.map.get("district", ref.id)!;
      const colors = DISTRICT_COLORS.map((c, i): MenuItem => ({
        label: c.name, checked: d.color === i, action: () => this.setDistrictColor(d, i),
      }));
      return [{ label: "Color", submenu: colors }, del];
    }
    return [del];
  }

  /**
   * "Arrange layers": a submenu of the possible layers of the junction's ways
   * (see validLayers), top to bottom, "Crossing" first, greyed out where not
   * possible; layers that would contradict another junction of the same pair
   * of ways are greyed out too. With more than MAX_LAYER_ITEMS of them, or
   * more than MAX_LISTED_WAYS ways, a dialog instead.
   */
  private junctionMenu(j: Junction): MenuItem[] {
    if (j.ways.length > MAX_LISTED_WAYS) {
      return [{ label: "Arrange layers…", action: () => void this.askLayers(j) }];
    }
    const current = j.pairs.map(([a, b]) => this.upper(a, b)).join();
    const all = possibleLayers(j.ways, j.pairs);
    const item = (label: string, layers: Layers): MenuItem => ({
      label,
      checked: j.pairs.map(([a, b]) => upperIn(layers, a, b)).join() === current,
      disabled: this.layersConflict(j, layers),
      action: () => this.setLayers(j, layers),
    });
    const crossing = all.find((layers) => layers.length === 1);
    const items: MenuItem[] = [
      crossing
        ? item("Crossing", crossing)
        : { label: "Crossing", disabled: true },
      ...all.filter((layers) => layers !== crossing)
        .map((layers) => item(this.layersLabel(layers), layers)),
    ];
    if (items.length > MAX_LAYER_ITEMS) {
      return [{ label: "Arrange layers…", action: () => void this.askLayers(j) }];
    }
    return [{ label: "Arrange layers", submenu: items }];
  }

  /** The layers top to bottom: "Up Street / Down Street + High Street / Mid River". */
  private layersLabel(layers: Layers): string {
    return layers.map((level) => level.map((id) => wayName(this.map.getWay(id)!)).join(" + "))
      .join(" / ");
  }

  /**
   * The layers would make another junction of the same pair of ways
   * impossible: a pair meets in one way wherever it meets.
   */
  private layersConflict(j: Junction, layers: Layers): boolean {
    const set = new Map<string, number | null>();
    for (const [a, b] of j.pairs) {
      const upper = upperIn(layers, a, b);
      if (upper !== this.upper(a, b)) set.set(pairKey(a, b), upper);
    }
    if (set.size === 0) return false;
    const upper: UpperOf = (a, b) => {
      const key = pairKey(a, b);
      return set.has(key) ? set.get(key)! : this.upper(a, b);
    };
    return this.junctions.some((o) => o !== j
      && o.pairs.some(([a, b]) => set.has(pairKey(a, b)))
      && !validLayers(o.ways, o.pairs, upper));
  }

  /**
   * The dialog of a junction's layers: a level number per way, 1 on top,
   * ways of the same number crossing. Impossible layers are refused.
   */
  private async askLayers(j: Junction): Promise<void> {
    const levels = wayLevels(j.ways, j.pairs, this.upper);
    const rows = j.ways.map((w, i) => ({ name: wayName(w), level: (levels?.get(w.id) ?? i) + 1 }));
    const answer = await this.askLevels(rows);
    if (!answer) return;
    const numbers = [...new Set(answer)].sort((p, q) => p - q);
    const layers = numbers.map((n) => j.ways.filter((_, i) => answer[i] === n).map((w) => w.id));
    if (!validLayers(j.ways, j.pairs, (a, b) => upperIn(layers, a, b))) {
      this.tell("These layers are not possible: a railway or water cannot cross another way "
        + "on its level, water stays below squares, and only one way can go under water.");
    } else if (this.layersConflict(j, layers)) {
      this.tell("These layers contradict another junction of the same ways.");
    } else {
      this.setLayers(j, layers);
    }
  }

  /** Lay the junction's ways in the layers: set how each pair of them meets. */
  setLayers(j: Junction, layers: Layers): void {
    this.saveUndo();
    for (const [a, b] of j.pairs) {
      if (!fixedJunction(a, b)) setUpperStreet(a, b, upperIn(layers, a, b));
    }
    this.changed();
  }

  /**
   * Ask the width of a street, railway, waterway, fringe, or the streets of a
   * grid; or of several of them at once.
   */
  private async askStreetWidth(street: { width: number } | { width: number }[]): Promise<void> {
    const st = this.map.style;
    const first = [street].flat()[0].width;
    const shown = String(toMeters(first, st));
    const answer = await this.ask("Width (m)", shown, true);
    if (answer === null) return;
    // Left as shown, exactly as wide: no rounding from meters.
    const width = answer === shown ? first : toPixels(Number(answer), st);
    const [min, max] = [toMeters(1, st), toMeters(1000, st)];
    if (!Number.isFinite(width) || width < 1 || width > 1000) {
      this.tell(`Width must be a number from ${min} to ${max}.`);
      return;
    }
    this.setStreetWidth(street, width);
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
   * grid; or of several of them at once: one undo step.
   */
  setStreetWidth(street: { width: number } | { width: number }[], width: number): void {
    this.saveUndo();
    for (const s of [street].flat()) {
      s.width = width;
      const grid = this.map.grids.find((g) => g === s);
      if (grid) this.fitGrid(grid);
    }
    this.changed();
  }

  /** Make a street or square auto or pedestrian. */
  setStreetType(road: Road, type: SquareType): void {
    if (road.type === type) return;
    this.saveUndo();
    road.type = type;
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

  setCanvasSize(width: number, height: number): void {
    if (width === this.map.width && height === this.map.height) return;
    this.saveUndo();
    this.map.width = width;
    this.map.height = height;
    for (const sea of this.map.seas) fitSea(sea, width, height);
    if (this.map.openSea) fitSea(this.map.openSea, width, height);
    this.changed();
  }

  /** The part of the canvas the view shows, map px, rounded outwards to whole px. */
  private visibleBox(): Box {
    const { host, zoom, map } = this;
    const at = (scroll: number) => (scroll - WORKSPACE_PADDING) / zoom;
    return [
      Math.max(0, Math.floor(at(host.scrollLeft))), Math.max(0, Math.floor(at(host.scrollTop))),
      Math.min(map.width, Math.ceil(at(host.scrollLeft + host.clientWidth))),
      Math.min(map.height, Math.ceil(at(host.scrollTop + host.clientHeight))),
    ];
  }

  /** File > New from visible: the map cut to the part of the canvas the view shows (see cropTo). */
  newFromVisible(): void {
    this.cropTo(this.visibleBox());
  }

  /** File > New from selection: the map cut to the selection box (see selectionBox, cropTo); none, nothing. */
  newFromSelection(): void {
    const box = this.selectionBox;
    if (box) this.cropTo([Math.floor(box[0]), Math.floor(box[1]), Math.ceil(box[2]), Math.ceil(box[3])]);
  }

  /**
   * The map cut to the box (map px, within the canvas), as a new map, with no
   * undo. Border, title and scale bar keep their places by the canvas edges.
   * What lies wholly outside is deleted: a grid or a railway network only if
   * all of it does, a fringe with its water or if its label line does. What
   * the edge cuts keeps its whole shape, and its label goes to the middle of
   * its part inside: an area's to that part's centre, a street's or fringe's
   * (one label) to the middle of its longest run inside. What lies wholly
   * inside keeps its labels where they were.
   */
  private cropTo([x1, y1, x2, y2]: Box): void {
    if (x2 - x1 < 1 || y2 - y1 < 1) return;
    const map = this.map;
    const frame: Point[] = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
    const within = ([x, y]: Point) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
    /** Of a shape by its convex pieces: null if wholly inside, else its parts inside (none if outside). */
    const cut = (pieces: Point[][]) => pieces.flat().every(within) ? null : sharedAreas(pieces, [frame]);
    const centerLabel = (a: Park | Sea, inside: Point[][]) => {
      let [sx, sy, sw] = [0, 0, 0];
      for (const piece of inside) {
        const w = Math.abs(signedArea(piece));
        const [cx, cy] = polygonCenter(piece);
        [sx, sy, sw] = [sx + cx * w, sy + cy * w, sw + w];
      }
      if (sw === 0) return;
      const [cx, cy] = areaCenter(a);
      a.labelDx = sx / sw - cx;
      a.labelDy = sy / sw - cy;
    };
    const lineLabel = (way: Street | Fringe, line: Point[]) => {
      const runs = polylineOutside(line, [frame], true);
      if (!way.name || runs.length === 0) return;
      const longest = runs.reduce((a, b) => (pathLength(b) > pathLength(a) ? b : a));
      way.labels = [this.labelPosAt(way, pointOnPath(longest, 0.5))];
    };
    /** The street or area is (partly) inside, its label placed if cut. */
    const kept = (o: Street | Park | Sea, pieces: Point[][]): boolean => {
      const inside = cut(pieces);
      if (inside === null) return true;
      if (inside.length === 0) return false;
      if ("controls" in o) lineLabel(o, streetPath(o));
      else centerLabel(o, inside);
      return true;
    };
    const doomed: ObjectRef[] = [];
    const owned = new Set([...map.grids.flatMap((g) => g.streets), ...map.stations.flatMap((s) => s.railways)]);
    for (const s of map.streets) {
      if (!owned.has(s.id) && !kept(s, roadPieces(s))) doomed.push({ kind: "street", id: s.id });
    }
    for (const g of map.grids) {
      const streets = g.streets.map((id) => map.getStreet(id)).filter((s): s is Street => s !== undefined);
      if (cut(convexPieces(g.points))?.length === 0 && streets.every((s) => cut(roadPieces(s))?.length === 0)) {
        doomed.push({ kind: "grid", id: g.id });
      }
    }
    for (const s of map.stations) {
      const railways = this.stationRailways(s).map((r) => kept(r, roadPieces(r)));
      if (!kept(s, convexPieces(s.points)) && !railways.some(Boolean)) doomed.push({ kind: "station", id: s.id });
    }
    const polygon = (a: Park) => convexPieces(a.points);
    const shaped = (a: Park) => convexPieces(shapeOutline((a as Building | Castle).shape, a.points));
    const shore = (a: Park) => roadPieces(a as Shore);
    const areas: [ObjectKind, (a: Park) => Point[][]][] = [
      ["park", polygon], ["district", polygon], ["building", shaped], ["castle", shaped],
      ["block", (a) => convexPieces(blockOutline(a as Block))],
      ["square", shore], ["basin", shore], ["sea", shore], ["island", shore],
    ];
    for (const [kind, pieces] of areas) {
      for (const a of map.items(kind) as Park[]) {
        if (!kept(a, pieces(a))) doomed.push({ kind, id: a.id });
      }
    }
    for (const l of map.landmarks) {
      if (!within([l.x, l.y])) doomed.push({ kind: "landmark", id: l.id });
    }
    for (const f of map.fringes) {
      const line = this.fringeLabelPath(f);
      if (line.length < 2 || line.every(within)) continue;
      if (polylineOutside(line, [frame], true).length === 0) doomed.push({ kind: "fringe", id: f.id });
      else lineLabel(f, line);
    }
    for (const ref of doomed) map.delete(ref);
    for (const ref of this.movableRefs(() => true)) this.shiftObject(ref, -x1, -y1);
    for (const sea of map.seas) sea.points = sea.points.map(([x, y]): Point => [x - x1, y - y1]);
    map.width = x2 - x1;
    map.height = y2 - y1;
    for (const sea of map.seas) fitSea(sea, map.width, map.height);
    if (map.openSea) fitSea(map.openSea, map.width, map.height);
    this.setMap(map);
  }

  /**
   * Delete the selected object, or objects, or group. Names and junctions
   * belong to streets: not deletable. A railway of a railway network goes
   * only with the whole network.
   */
  deleteSelected(): void {
    const sel = this.selection;
    if (!sel || sel.kind === "label" || sel.kind === "junction") return;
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
    if (!sel || sel.kind === "junction" || sel.kind === "multi") return [];
    if (sel.kind === "group") return sel.refs;
    return [sel.kind === "label" ? { kind: sel.of, id: sel.id } : sel];
  }

  /**
   * A sea, bound to the canvas edge, is not copied, nor a fringe, bound to
   * its shoreline: a group holds neither.
   */
  get canCopy(): boolean {
    const refs = this.copiedRefs();
    return this.currentTool === "select" && refs.length > 0
      && refs.every((r) => r.kind !== "sea" && r.kind !== "fringe");
  }

  get canPaste(): boolean {
    return this.currentTool === "select" && this.clipboard !== null;
  }

  /** A copy of the object of the map; of a railway station, with copies of its railways. */
  private copied(ref: ObjectRef): Copied {
    const obj = this.map.get(ref.kind, ref.id)!;
    const railways = ref.kind === "station" ? this.stationRailways(obj as Station) : [];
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
    for (const ref of refs) this.shiftObject(ref, ...move);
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

  /** Remember the map as it is now; call before changing it. */
  private saveUndo(): void {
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
   * how they meet others shows once the drag ends.
   */
  private showDragged(): void {
    const refs = this.draggedRefs();
    if (refs.length === 0) return;
    const picture = renderMap(document, this.viewMap(refs), this.zoom);
    const preview = svgEl(document, "g", { class: "drag-preview" });
    preview.append(...Array.from(picture.children).filter((el) => !el.matches("rect.land")));
    // Its ids (label paths, masks, clips) are the map's too, where the first, as drawn when the
    // drag began, would win: renamed, and referred to by the new names.
    const ids = new Set(Array.from(preview.querySelectorAll("[id]"), (el) => el.id));
    for (const el of [preview, ...Array.from(preview.querySelectorAll("*"))]) {
      if (ids.has(el.id)) el.id = `drag-${el.id}`;
      for (const attr of Array.from(el.attributes)) {
        const value = attr.value.replace(/#([\w-]+)/g, (ref, id: string) => (ids.has(id) ? `#drag-${id}` : ref));
        if (value !== attr.value) el.setAttribute(attr.name, value);
      }
    }
    this.scaleIcons(preview);
    for (const ref of refs) preview.querySelector(this.mainShapeSelector(ref))?.classList.add("selected");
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
