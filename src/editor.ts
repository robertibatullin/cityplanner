/** The drawing area: shows the map and handles mouse interaction with it. */

import { type MenuItem, showContextMenu } from "./contextMenu";
import {
  areaCenter, bastionOutline, boundingBox, boxesOverlap, castleParts, closedCurvePoints, convexPieces, curvePoints,
  edgeCorners, edgeDistance, findJunctions, fitSea, fringeCourse, fringeLabelLine, fringeLayout,
  fringeShores,
  gridAnchor, gridFrame, gridStreets,
  type Junction, junctionKey, minWidth, nearestEdgePoint, pathLength, type Point, pointInPolygon,
  polygonCenter,
  pointOnPath, projectOnPath, projectOnStreet, resizeBox, roadOutline, roadSides,
  rotatePoint, seaOutline,
  lawnOutline, shapeBox, shapeFits, shapeOutline, sharedAreas, type ShoreRun, shorePoint,
  streetCenter, wetPairs, joinLines,
} from "./geometry";
import {
  type Basin, type BasinShape, type Building, type Castle, type CastleShape, type CastleTowers,
  CityMap, type District, fixedJunction, type Fringe,
  type FringeType,
  type Grid, type GridType, innerIndexes, isBoxShape, type Island, isWater,
  LANDMARK_KINDS, LANDMARK_LABEL_OFFSET, LANDMARK_LABEL_RANGE, type LandmarkKind, type Layers,
  type MapObjects, OBJECT_KINDS, type ObjectKind, type ObjectRef, pairKey, possibleLayers,
  type Park, type Road, type Sea, type ShoreEnd,
  setUpperStreet, type ShapeKind, type Square, type SquareType, type Street, upperIn,
  type UpperOf, upperStreet, validLayers, wayLevels, wayName, type WaterwayType,
} from "./model";
import { pointsAttr, renderMap, svgEl } from "./render";
import { DISTRICT_COLORS, type MapStyle } from "./style";

/**
 * street: a straight street; polyline: a street of straight segments; curve:
 * a curved street; ring: a ring street; waterway: a canal or river; fringe: a
 * quay or beach; grid: a street grid.
 */
export type Tool =
  | "select" | "street" | "polyline" | "curve" | "ring" | "railway" | "landmark" | "park"
  | "district"
  | "building" | "castle" | "square" | "waterway" | "basin" | "sea" | "island" | "fringe" | "grid";

/** A point of a shoreline, as a shoreline end and on the map. */
interface ShorePoint {
  end: ShoreEnd;
  point: Point;
}

export const ISLAND_QUAY_MESSAGE =
  "This island is too small for a quay: it must be wider than 2 default street widths.";

/** Buildings may not overlap buildings, nor castles castles, nor squares squares. */
export const CLASH_MESSAGES = {
  building: "Buildings cannot overlap.", castle: "Castles cannot overlap.",
  square: "Squares cannot overlap.",
} as const;
type Shaped = keyof typeof CLASH_MESSAGES;
/** A building, castle or square, as far as its overlapping others goes. */
type ShapedLike = Pick<Building | Square, "shape" | "points">
  | Pick<Castle, "shape" | "points" | "towers">;
/** Step of the search for a free place for a pasted building, castle or square, map px. */
const PLACE_STEP = 5;

/** The polygons of a building or square (its outline), or of a castle with its towers. */
function shapedParts(o: ShapedLike): Point[][] {
  return "towers" in o ? castleParts(o) : [shapeOutline(o.shape, o.points)];
}

export type Selection =
  | ObjectRef
  | { kind: "label"; of: ObjectKind; id: number }
  /** A junction, by the ids of its ways, ascending. */
  | { kind: "junction"; ids: number[] }
  /** Streets, railways, waterways and fringes picked by Ctrl+click, in that order. */
  | { kind: "multi"; refs: ObjectRef[] }
  /** Objects selected by Select all or a box, to be moved together; nothing else (see movableRefs). */
  | { kind: "group"; refs: ObjectRef[] }
  | null;

/** What can be merged with what: streets, railways, waterways, quays, beaches. */
type Family = "street" | "railway" | "waterway" | "quay" | "beach";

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
const MAX_GRID_BLOCK = 2000;/** Most the view zooms in: times the normal size. */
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
  /** Kind of landmark the landmark tool places. */
  landmarkKind: LandmarkKind = "Monument";
  /**
   * Shape the building, square, basin and island tools draw; a curved
   * polygon is chosen for basins and islands only.
   */
  shapeKind: BasinShape = "rectangle";
  /** What the castle tool puts at the corners. */
  castleTowers: CastleTowers = "bastion";
  /** Kind of waterway the waterway tool draws. */
  waterwayType: WaterwayType = "river";
  /** Type of fringe the fringe tool draws. */
  fringeType: FringeType = "quay";
  /** Type of street grid the grid tool draws. */
  gridType: GridType = "rectangular";
  selection: Selection = null;
  /** Scale of the view: screen px per map px. Shapes scale; labels and icons do not. */
  zoom = 1;
  /** View > Coordinate grid: shown over the map, in the editor only. */
  coordinateGrid = false;
  /** Spacing of the coordinate grid, map px. */
  coordinateSpacing = 50;
  /** Called after every change of the map, the tool or the drawing state. */
  onChange: () => void = () => {};
  /**
   * Asks for the level of each way of a junction (1 = top); resolves to the
   * numbers, or null if cancelled. Set by the application.
   */
  askLevels: (ways: { name: string; level: number }[]) => Promise<number[] | null> =
    async () => null;

  private readonly host: HTMLElement;
  private currentTool: Tool = "street";
  private svg!: SVGSVGElement;
  /** Dashed line through the points placed, to the mouse. */
  private preview: SVGPolylineElement | null = null;
  /** The curve so far, when drawing a curved street or railway. */
  private previewCurve: SVGPolylineElement | null = null;
  private drag: Drag | null = null;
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
  /** Copy of the object copied last, and its kind. */
  private clipboard: { kind: ObjectKind; obj: MapObjects[ObjectKind] } | null = null;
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
    host.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    document.addEventListener("mousemove", (e) => this.onDragMove(e));
    document.addEventListener("mouseup", () => this.onDragEnd());
    this.redraw();
  }

  get tool(): Tool {
    return this.currentTool;
  }

  set tool(tool: Tool) {
    this.currentTool = tool;
    this.host.dataset.tool = tool;
    this.pending = [];
    this.selection = null;
    this.redraw();
  }

  setMap(map: CityMap): void {
    this.endNameEdit?.(false);
    this.map = map;
    this.dirty = false;
    this.pending = [];
    this.selection = null;
    this.undoStack = [];
    this.redoStack = [];
    this.redraw();
  }

  redraw(): void {
    const view = this.viewMap();
    this.svg = renderMap(document, view, this.zoom);
    this.addDistrictAreas(view);
    this.addJunctionAreas(view);
    this.markSelection();
    this.addHandles();
    this.addSnapVertices();
    this.addCoordinateGrid();
    this.applyZoom();
    this.preview = null;
    this.previewCurve = null;
    if (this.pending.length > 0) {
      this.preview = svgEl(document, "polyline", { class: "preview" });
      this.svg.append(this.preview);
      if (this.drawsCurve || this.currentTool === "sea" || this.drawsCurvedPolygon) {
        this.previewCurve = svgEl(document, "polyline", { class: "preview curve" });
        this.svg.append(this.previewCurve);
      }
      this.showPreview(this.pending);
    }
    this.host.replaceChildren(this.svg);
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
   */
  private viewMap(): CityMap {
    const { map, zoom } = this;
    // Zooming out, a shape is hidden once it shrinks below MIN_SHOWN_SIZE; one that small
    // at normal size shows until then.
    const shown = (size: number) => size * zoom >= Math.min(MIN_SHOWN_SIZE, size);
    const areaShown = (a: Park | Sea | Building | Castle | Square | Basin | Island) => {
      const outline = "corners" in a ? seaOutline(a)
        : "shape" in a ? shapeOutline(a.shape, a.points) : a.points;
      const [x1, y1, x2, y2] = boundingBox(outline);
      return shown(Math.min(x2 - x1, y2 - y1));
    };
    const view = new CityMap(map.width, map.height);
    view.style = { ...map.style, fontSize: map.style.fontSize / zoom };
    view.streets = map.streets.filter((s) => shown(s.width));
    view.landmarks = map.landmarks.map((l) => ({ ...l, labelDx: l.labelDx / zoom, labelDy: l.labelDy / zoom }));
    view.parks = map.parks.filter(areaShown);
    view.districts = map.districts.filter(areaShown);
    view.buildings = map.buildings.filter(areaShown);
    view.castles = map.castles.filter(areaShown);
    view.squares = map.squares.filter(areaShown);
    view.basins = map.basins.filter(areaShown);
    view.seas = map.seas.filter(areaShown);
    view.islands = map.islands.filter(areaShown);
    const waters = new Set(view.shores().map((w) => w.id));
    view.fringes = map.fringes.filter((f) => shown(f.width)
      && [f.from.water, f.to.water, ...f.via.map(([w]) => w)].every((w) => waters.has(w)));
    view.grids = map.grids;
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
    if (z === 1) return;
    for (const icon of svg.querySelectorAll("g.landmark, path[data-building]")) {
      icon.setAttribute("transform", `${icon.getAttribute("transform")} scale(${1 / z})`);
    }
  }

  /** The tool draws an open curve: a curved street, a railway or a river. */
  private get drawsCurve(): boolean {
    const tool = this.currentTool;
    return tool === "curve" || tool === "railway"
      || (tool === "waterway" && this.waterwayType === "river");
  }

  /** The tool draws an open line of many points: a curve or a polyline street. */
  private get drawsOpenLine(): boolean {
    return this.drawsCurve || this.currentTool === "polyline";
  }

  /** The tool draws a straight line by 2 clicks: a straight street or a canal. */
  private get drawsLine(): boolean {
    return this.currentTool === "street"
      || (this.currentTool === "waterway" && this.waterwayType === "canal");
  }

  private get drawsShape(): boolean {
    const tool = this.currentTool;
    return tool === "building" || tool === "castle" || tool === "square" || tool === "basin"
      || tool === "island";
  }

  /** The tool draws a box shape by 2 corners: a ring, or a building, castle, square, basin or island. */
  private get drawsBox(): boolean {
    return this.currentTool === "ring" || (this.drawsShape && isBoxShape(this.shapeKind));
  }

  /** Shape of what the tool draws: a ring is an ellipse. */
  private get drawnShape(): BasinShape {
    return this.currentTool === "ring" ? "ellipse" : this.shapeKind;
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
   * ways; under the labels, so these stay clickable. A junction of only
   * fixed pairs (see fixedJunction) has no choice of layers: not clickable.
   */
  private addJunctionAreas(view: CityMap): void {
    const { runs, quays } = fringeLayout(view.fringes, view.shores());
    this.junctions = findJunctions(view.roads(), quays, view.islands);
    this.runs = runs;
    this.wet = wetPairs(this.junctions);
    const areas = this.junctions
      .filter((j) => j.pairs.some(([a, b]) => !fixedJunction(a, b)))
      .flatMap((j) => j.areas.map((area) => svgEl(document, "polygon", {
        class: "junction", "data-ways": junctionKey(j), points: pointsAttr(area),
      })));
    this.svg.querySelector("g.labels")!.before(...areas);
  }

  private markSelection(): void {
    const sel = this.selection;
    let el: Element | null = null;
    if (sel?.kind === "label") {
      // A ring has 2 labels alike: both are selected.
      this.svg.querySelectorAll(`text.label[data-${sel.of}="${sel.id}"]`)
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
    // A fringe has no centre: it moves with its shoreline. A grid has an anchor before it.
    const center = sel.kind === "fringe" ? -1 : points.length - 1;
    const anchor = sel.kind === "grid" ? points.length - 2 : -1;
    points.forEach(([x, y], i) => this.svg.append(svgEl(document, "circle", {
      class: i === center ? "handle center" : i === anchor ? "handle anchor" : "handle",
      "data-handle": String(i), cx: x, cy: y, r: HANDLE_RADIUS / this.zoom,
    })));
  }

  select(selection: Selection): void {
    this.selection = selection;
    this.redraw();
  }

  /** Esc: stop drawing and clear the selection. */
  cancel(): void {
    if (this.pending.length === 0 && !this.selection) return;
    this.pending = [];
    this.selection = null;
    this.redraw();
  }

  // ---------- drawing ----------

  /** Handle a click of the street tool, or waterway tool drawing a canal, at map (x, y). */
  streetClick(x: number, y: number): void {
    if (this.pending.length === 0) {
      this.pending = [[x, y]];
      this.redraw();
      return;
    }
    const [sx, sy] = this.pending[0];
    if (Math.hypot(x - sx, y - sy) < MIN_STREET_LENGTH) return;
    this.saveUndo();
    if (this.currentTool === "waterway") this.map.addWaterway("canal", [[sx, sy], [x, y]]);
    else this.map.addStreet([[sx, sy], [x, y]]);
    this.pending = [];
    this.changed();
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
      this.saveUndo();
      this.map.addSea(points, clockwise, corners);
      this.pending = [];
      this.changed();
      return;
    }
    if (this.pending.length === 0) {
      this.pending = [nearestEdgePoint([x, y], width, height)];
      this.redraw();
      return;
    }
    const p: Point = edgeDistance([x, y], width, height) < EDGE_SNAP
      ? nearestEdgePoint([x, y], width, height) : [x, y];
    this.curveClick(...p);
  }

  /** Handle a click of the curve, polyline, railway or river tool: add a control point. */
  curveClick(x: number, y: number): void {
    const last = this.pending.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < MIN_STREET_LENGTH) return;
    this.pending.push([x, y]);
    this.redraw();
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
      window.alert(ISLAND_QUAY_MESSAGE);
      return;
    }
    if (this.pending.length === 0) {
      this.pending = [hit.point];
      this.redraw();
      return;
    }
    const start = this.shorePointAt(this.pending[0]);
    const course = start && this.fringeCourse(start.end, hit.end, false);
    if (!course) return;
    if (this.fringeType === "quay" && this.islandTooSmall(course.via)) {
      window.alert(ISLAND_QUAY_MESSAGE);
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

  /** Place a landmark of the current kind at (x, y). */
  placeLandmark(x: number, y: number): void {
    this.saveUndo();
    this.map.addLandmark(this.landmarkKind, x, y);
    this.changed();
  }

  /**
   * Handle a click of the ring tool, or the building, square or basin tool
   * drawing a box shape: the first click places a corner, the second the
   * opposite corner.
   */
  boxClick(x: number, y: number): void {
    if (this.pending.length === 0) {
      this.pending = [[x, y]];
      this.redraw();
      return;
    }
    const [sx, sy] = this.pending[0];
    if (Math.abs(x - sx) < MIN_STREET_LENGTH || Math.abs(y - sy) < MIN_STREET_LENGTH) return;
    const corners = shapeBox(this.drawnShape, [sx, sy], [x, y]);
    if (this.currentTool !== "ring") {
      this.addShape(corners);
      return;
    }
    this.saveUndo();
    this.map.addRing(corners);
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
    // Only basins are offered a curved polygon, only castles their towers.
    const shape = this.shapeKind as ShapeKind;
    const bastions = this.castleTowers === "bastion";
    const castle = {
      shape: bastions ? "polygon" : shape as CastleShape,
      points: bastions ? bastionOutline(points) : points,
      towers: this.castleTowers,
    };
    if (tool === "building" || tool === "castle" || tool === "square") {
      if (this.overlapTest(tool)(tool === "castle" ? castle : { shape, points })) {
        window.alert(CLASH_MESSAGES[tool]);
        return;
      }
    }
    this.saveUndo();
    if (tool === "building") this.map.addBuilding(shape, points);
    else if (tool === "castle") this.map.addCastle(castle.shape, castle.towers, castle.points);
    else if (tool === "square") this.map.addSquare(shape, points);
    else if (tool === "island") this.map.addIsland(this.shapeKind, points);
    else this.map.addBasin(this.shapeKind, points);
    this.pending = [];
    this.changed();
  }

  /**
   * A test whether a building, castle or square would overlap one of its
   * kind other than those of ids `except`. Prepared once, for many tests.
   */
  private overlapTest(kind: Shaped, except: number[] = []): (obj: ShapedLike) => boolean {
    const measure = (o: ShapedLike) => {
      const parts = shapedParts(o);
      return { box: boundingBox(parts.flat()), pieces: parts.flatMap(convexPieces) };
    };
    const others = this.map.items(kind).filter((o) => !except.includes(o.id)).map(measure);
    return (obj) => {
      const { box, pieces } = measure(obj);
      return others.some((o) => boxesOverlap(o.box, box)
        && sharedAreas(pieces, o.pieces).length > 0);
    };
  }

  /**
   * The move nearest to `want` that puts a building, castle or square where
   * it overlaps none of its kind: searched on rings around `want`,
   * PLACE_STEP apart.
   */
  private freeMove(kind: Shaped, obj: ShapedLike, want: Point): Point {
    const overlaps = this.overlapTest(kind);
    const limit = Math.hypot(this.map.width, this.map.height);
    for (let r = 0; r <= limit; r += PLACE_STEP) {
      const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / PLACE_STEP);
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n;
        const move: Point = [want[0] + r * Math.cos(a), want[1] + r * Math.sin(a)];
        const points = obj.points.map(([x, y]): Point => [x + move[0], y + move[1]]);
        if (!overlaps({ ...obj, points })) return move;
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
      this.redraw();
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
      this.svg.append(svgEl(document, "circle", {
        class: "snap", cx: x, cy: y, r: HANDLE_RADIUS / this.zoom,
      }));
    }
  }

  // ---------- coordinate grid ----------

  /** Show or hide the coordinate grid, and set its spacing (map px, above 0). */
  setCoordinateGrid(shown: boolean, spacing = this.coordinateSpacing): void {
    this.coordinateGrid = shown;
    this.coordinateSpacing = spacing;
    this.redraw();
  }

  /**
   * View > Coordinate grid: thin grey lines every coordinateSpacing map px,
   * over the whole map, in the editor only.
   */
  private addCoordinateGrid(): void {
    const step = this.coordinateSpacing;
    if (!this.coordinateGrid || !(step > 0)) return;
    const { width, height } = this.map;
    const lines: string[] = [];
    for (let x = step; x < width; x += step) lines.push(`M${x} 0V${height}`);
    for (let y = step; y < height; y += step) lines.push(`M0 ${y}H${width}`);
    this.svg.append(svgEl(document, "path", { class: "coordinate-grid", d: lines.join("") }));
  }

  /**
   * Enter or double-click: make a curved or polyline street, railway or river
   * of the control points placed (at least 2), or a park, district, street
   * grid, or polygon or curved polygon building, square or basin of the
   * vertices (at least 3).
   */
  finishDrawing(): void {
    const tool = this.currentTool;
    const pts = this.pending;
    if (this.drawsOpenLine) {
      if (pts.length < 2) return;
      this.saveUndo();
      if (tool === "curve") this.map.addStreet(pts, innerIndexes(pts));
      else if (tool === "polyline") this.map.addStreet(pts);
      else if (tool === "railway") this.map.addRailway(pts);
      else this.map.addWaterway("river", pts);
    } else if (this.drawsShape && !this.drawsBox) {
      if (pts.length >= 3) this.addShape(pts);
      return;
    } else if (tool === "park" || tool === "district" || tool === "grid") {
      if (pts.length < 3) return;
      if (tool === "district" && !this.districtStepAllowed(pts[pts.length - 1], pts[0])) return;
      this.saveUndo();
      if (tool === "park") this.map.addPark(pts);
      else if (tool === "district") this.map.addDistrict(pts);
      else this.fitGrid(this.map.addGrid(this.gridType, pts));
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
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (!p) return;
    if (this.drawsLine) this.streetClick(...p);
    else if (this.currentTool === "landmark") this.placeLandmark(...p);
    else if (this.currentTool === "sea") this.seaClick(...p);
    else if (this.currentTool === "fringe") this.fringeClick(...p);
    else if (this.drawsOpenLine) this.curveClick(...p);
    else if (this.drawsBox) this.boxClick(...p);
    else this.polygonClick(...p);
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.preview) return;
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (p) this.showPreview([...this.pending, p]);
  }

  // ---------- selecting ----------

  /**
   * The object drawn by the given element (any of its shapes or its label), if
   * any; a street of a grid stands for its grid.
   */
  objectAt(target: EventTarget | null): ObjectRef | undefined {
    const el = target instanceof Element ? target.closest(OBJECT_SELECTOR) : null;
    if (!el) return undefined;
    for (const kind of OBJECT_KINDS) {
      const id = Number(el.getAttribute(`data-${kind}`) ?? NaN);
      if (Number.isNaN(id)) continue;
      const grid = kind === "street" ? this.map.grids.find((g) => g.streets.includes(id)) : null;
      return grid ? { kind: "grid", id: grid.id } : { kind, id };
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
   * a control point to rotate.
   */
  private onMouseDown(e: MouseEvent): void {
    if (this.currentTool !== "select") return;
    const handle = this.handleAt(e.target);
    if (e.button === 2) {
      if (handle) {
        this.startDrag(e, (from, to) => this.rotateControlPoint(handle.ref, handle.index, from, to));
      }
      return;
    }
    if (e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (handle) {
      this.startDrag(e, (from, to) => this.moveControlPoint(handle.ref, handle.index, from, to));
      return;
    }
    const junction = this.junctionAt(target);
    const obj = this.objectAt(target);
    const label = target?.closest("text.label");
    const sel = this.selection;
    if (obj && sel?.kind === "group" && sel.refs.some((r) => sameRef(r, obj))) {
      this.startDrag(e, (from, to) => this.moveGroup(sel.refs, from, to), () => this.select(obj));
    } else if (e.ctrlKey && obj && this.family(obj)) {
      e.preventDefault();
      this.toggleInSelection(obj);
    } else if (obj && label) {
      // Of a ring's 2 labels, the one clicked is edited.
      const rect = label.getBoundingClientRect();
      const at: Point = [rect.left + rect.width / 2, rect.top + rect.height / 2];
      this.startDrag(e, (_, to) => {
        this.moveLabel(obj, ...to);
        return true;
      }, () => this.editName(obj, at));
    } else if (junction) {
      this.select({ kind: "junction", ids: junction.ways.map((w) => w.id) });
    } else if (obj) {
      this.select(obj);
      if (obj.kind === "landmark") {
        this.startDrag(e, (from, to) => this.moveControlPoint(obj, 0, from, to));
      }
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
    if (!drag.last) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD) return;
      drag.last = this.toMapPoint(drag.x, drag.y);
      if (!drag.last) return;
      if (!drag.end) this.saveUndo(); // the whole drag is one undo step
    }
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (p && drag.move(drag.last, p)) drag.last = p;
  }

  private onDragEnd(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (!drag.last) drag.click?.();
    else drag.end?.();
    if (this.clashed) {
      window.alert(CLASH_MESSAGES[this.clashed]);
      this.clashed = null;
    }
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
   * centre.
   */
  controlPoints(ref: ObjectRef): Point[] {
    if (ref.kind === "grid") {
      const g = this.map.get("grid", ref.id)!;
      return [...g.points, gridAnchor(g), polygonCenter(g.points)];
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
   * A box corner resizes the box around its centre. The ends of a sea's
   * shoreline slide along the canvas edge, the ends of a fringe along its
   * shoreline, to the point nearest the mouse. Returns false if refused: a
   * street's control point may not come too close to the next one, a box
   * side may not get shorter than MIN_STREET_LENGTH nor a capsule or D-shape
   * too narrow (see shapeFits), a building, castle or square may not overlap
   * another of its kind, a fringe may not get shorter than MIN_STREET_LENGTH, and a
   * sea, bound to the canvas edge, does not move whole. A grid's anchor moves
   * its streets, not its polygon.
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
      const tooClose = points.slice(1).some(([x, y], i) =>
        Math.hypot(x - points[i][0], y - points[i][1]) < MIN_STREET_LENGTH);
      if (tooClose) return false;
      s.points = points;
    } else if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      l.x += dx;
      l.y += dy;
    } else {
      const area = this.map.get(ref.kind, ref.id)!;
      const box = "shape" in area && isBoxShape(area.shape);
      const points = box && !whole
        ? resizeBox(area.points, index, [dx, dy], MIN_STREET_LENGTH)
        : area.points.map(([x, y], i): Point =>
          whole || i === index ? [x + dx, y + dy] : [x, y]);
      if (!points || !this.mayMove(ref, points)) return false;
      const old = area.points;
      area.points = points;
      if (ref.kind === "district") this.moveSharedVertices(area as District, old);
    }
    this.changed();
    return true;
  }

  /**
   * Unless the object is a building, castle, square, basin or island that
   * would not fit its shape, or a building, castle or square that would
   * overlap another of its kind, at these points.
   */
  private mayMove(ref: ObjectRef, points: Point[]): boolean {
    if (ref.kind === "basin" || ref.kind === "island") {
      return shapeFits(this.map.get(ref.kind, ref.id)!.shape, points);
    }
    if (ref.kind !== "building" && ref.kind !== "castle" && ref.kind !== "square") return true;
    const obj = this.map.get(ref.kind, ref.id)!;
    if (!shapeFits(obj.shape, points)) return false;
    if (!this.overlapTest(ref.kind, [ref.id])({ ...obj, points })) return true;
    this.clashed = ref.kind;
    return false;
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
    const points = this.controlPoints(ref);
    if (ref.kind === "landmark" || ref.kind === "sea" || ref.kind === "fringe"
      || index === points.length - 1) return false;
    const grid = ref.kind === "grid" ? this.map.get("grid", ref.id)! : null;
    const byAnchor = grid !== null && index === grid.points.length;
    const center = byAnchor ? gridFrame(grid).origin : points[points.length - 1];
    const [cx, cy] = center;
    if (Math.hypot(from[0] - cx, from[1] - cy) < 1 || Math.hypot(to[0] - cx, to[1] - cy) < 1) {
      return false; // no direction this near the centre
    }
    const angle = Math.atan2(to[1] - cy, to[0] - cx) - Math.atan2(from[1] - cy, from[0] - cx);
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
   * Move the object's label to (x, y): a street's or fringe's label to the
   * nearest point of it (either label of a ring: they are alike, the other
   * follows on the opposite side), a landmark label no farther than
   * LANDMARK_LABEL_RANGE from it on screen at normal size (the label keeps
   * its distance on screen at any zoom). One step of a drag: the drag saves
   * the undo state once, at its start.
   */
  moveLabel(ref: ObjectRef, x: number, y: number): void {
    if (ref.kind === "grid") return; // nameless
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      s.labelPos = projectOnStreet(s, x, y);
    } else if (ref.kind === "fringe") {
      const f = this.map.get("fringe", ref.id)!;
      const shores = this.map.shores();
      const line = fringeLabelLine(f, fringeShores(f, this.runs, shores), shores);
      f.labelPos = projectOnPath(line, x, y);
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
   * makes the object nameless.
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
      if (commit && name !== obj.name) this.setName(obj, name);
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
    const sel = this.selection;
    // A group can only be moved: it has no menu.
    if (obj && sel?.kind === "group" && sel.refs.some((r) => sameRef(r, obj))) return;
    if (obj && sel?.kind === "multi" && sel.refs.some((r) => sameRef(r, obj))) {
      showContextMenu(e.clientX, e.clientY, this.multiMenu(sel.refs, [e.clientX, e.clientY]));
    } else if (junction) {
      this.select({ kind: "junction", ids: junction.ways.map((w) => w.id) });
      // The redraw made new junction objects: take the selected one's.
      const j = this.junctions.find((o) => junctionKey(o) === junctionKey(junction))!;
      showContextMenu(e.clientX, e.clientY, this.junctionMenu(j));
    } else if (obj) {
      this.select(obj);
      showContextMenu(e.clientX, e.clientY, this.objectMenu(obj, [e.clientX, e.clientY]));
    } else {
      this.select(null);
    }
  }

  /**
   * The object's menu; a nameless object other than a railway, which has no
   * name, offers "Add label" first, opening the name editor at window point `at`.
   */
  private objectMenu(ref: ObjectRef, at: Point): MenuItem[] {
    const obj = this.map.get(ref.kind, ref.id)!;
    if (ref.kind === "grid") return this.gridMenu(obj as Grid);
    const items = this.objectItems(ref);
    if (!("name" in obj) || obj.name || ("type" in obj && obj.type === "railway")) return items;
    return [{ label: "Add label", action: () => this.editName(ref, at) }, ...items];
  }

  /**
   * A street grid's menu: its numbers of streets (an irregular grid: its block
   * size and dead end fraction), the width of its streets, whether they are
   * pedestrian, their randomness;
   * Separate, which leaves its streets as streets of their own.
   */
  private gridMenu(g: Grid): MenuItem[] {
    const count = (label: string, i: 0 | 1, max = MAX_GRID_STREETS): MenuItem => ({
      label: `${label}…`,
      action: () => this.askGridNumber(g, label, g.counts[i], max, (n) => {
        g.counts[i] = n;
      }),
    });
    const counts = g.type === "rectangular"
      ? [count("Number of horizontal streets", 0), count("Number of vertical streets", 1)]
      : g.type === "radial"
        ? [count("Number of radii", 0), count("Number of rings", 1)]
        : [count("Block size", 0, MAX_GRID_BLOCK), count("Dead end fraction", 1, 100)];
    return [
      ...counts,
      { label: "Street width…", action: () => this.askStreetWidth(g) },
      {
        label: "Pedestrian", checked: g.pedestrian,
        action: () => this.setGridPedestrian(g, !g.pedestrian),
      },
      {
        label: "Randomness…",
        action: () => this.askGridNumber(g, "Randomness", g.randomness, 100, (n) => {
          g.randomness = n;
        }),
      },
      { label: "Separate", action: () => this.separateGrid(g) },
      { label: "Delete grid", action: () => this.deleteSelected() },
    ];
  }

  /** Ask a whole number from 0 to max for the grid, set it and rebuild the grid's streets. */
  private askGridNumber(
    g: Grid, label: string, value: number, max: number, set: (n: number) => void,
  ): void {
    const answer = window.prompt(`${label} (0 to ${max}):`, String(value));
    if (answer === null) return;
    const n = Number(answer);
    if (!Number.isInteger(n) || n < 0 || n > max) {
      window.alert(`${label} must be a whole number from 0 to ${max}.`);
      return;
    }
    if (n === value) return;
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
      Object.assign(s, place, { name: "", type: g.pedestrian ? "pedestrian" : "auto" });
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

  // ---------- groups ----------

  /**
   * The objects a group may hold: all but seas, bound to the canvas edge, and
   * quays and beaches, which move with their water; a grid's streets are its
   * grid's. Those whose control points all pass the test.
   */
  private movableRefs(test: (p: Point) => boolean): ObjectRef[] {
    const gridStreets = new Set(this.map.grids.flatMap((g) => g.streets));
    return OBJECT_KINDS.filter((kind) => kind !== "sea" && kind !== "fringe")
      .flatMap((kind) => this.map.items(kind)
        .filter((o) => kind !== "street" || !gridStreets.has(o.id))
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

  /** Select as a group the objects wholly inside the box of corners a and b. */
  selectInBox(a: Point, b: Point): void {
    const [x1, y1, x2, y2] = boundingBox([a, b]);
    this.selectGroup(this.movableRefs(([x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2));
  }

  /**
   * Move the objects of a group together by the mouse travel from-to. One
   * step of a drag. Refused if a building, castle or square would overlap
   * one of its kind left in place.
   */
  moveGroup(refs: ObjectRef[], from: Point, to: Point): boolean {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const shift = (points: Point[]) => points.map(([x, y]): Point => [x + dx, y + dy]);
    for (const kind of ["building", "castle", "square"] as const) {
      const moved = refs.filter((r) => r.kind === kind).map((r) => r.id);
      if (moved.length === 0) continue;
      const overlaps = this.overlapTest(kind, moved);
      if (moved.some((id) => {
        const o = this.map.get(kind, id)!;
        return overlaps({ ...o, points: shift(o.points) });
      })) {
        this.clashed = kind;
        return false;
      }
    }
    const movedDistricts = refs.filter((r) => r.kind === "district").map((r) => r.id);
    for (const ref of refs) {
      const obj = this.map.get(ref.kind, ref.id)!;
      if ("x" in obj) {
        obj.x += dx;
        obj.y += dy;
      } else if ("points" in obj) {
        const old = obj.points;
        obj.points = shift(obj.points);
        if (ref.kind === "district") this.moveSharedVertices(obj as District, old, movedDistricts);
      }
      if (ref.kind === "grid") this.fitGrid(obj as Grid);
    }
    this.changed();
    return true;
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
    this.select(refs.length > 1 ? { kind: "multi", refs } : refs[0] ?? null);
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
   * one family, of equal width, and fringes along one shoreline.
   */
  mergeRefusal(refs: ObjectRef[]): string | null {
    const family = this.family(refs[0]);
    if (refs.length < 2 || refs.some((r) => this.family(r) !== family)) {
      return "Only streets, railways, waterways, quays or beaches of one kind can be merged.";
    }
    const widths = refs.map((r) => this.map.get(r.kind as "street" | "fringe", r.id)!.width);
    if (widths.some((w) => w !== widths[0])) return "Only ways of equal width can be merged.";
    if ((family === "quay" || family === "beach") && !this.mergedCourse(refs)) {
      return `Only ${family === "quay" ? "quays" : "beaches"} of the same shoreline can be merged.`;
    }
    return null;
  }

  /**
   * Merge the objects into the first one picked (see mergeRefusal), then offer
   * their names for it, in a menu at window point `at`. Streets, railways and
   * waterways are joined end to end (see geometry.joinLines); fringes run on
   * along their shoreline from end to end, over the gaps between them. The
   * merged way passes over all those its parts passed over, and under all
   * those that passed over its parts.
   */
  merge(refs: ObjectRef[], at: Point = [0, 0]): void {
    const refusal = this.mergeRefusal(refs);
    if (refusal) {
      window.alert(refusal);
      return;
    }
    const ways = refs.map((r) => this.map.getWay(r.id)!);
    const [kept, ...others] = ways;
    const course = "via" in kept ? this.mergedCourse(refs)! : null;
    this.saveUndo();
    if (course) Object.assign(kept, { from: course.from, to: course.to, via: course.via });
    else Object.assign(kept, joinLines(ways as Street[], MIN_STREET_LENGTH));
    (kept as Street | Fringe).labelPos = 0.5;
    const gone = new Set(others.map((o) => o.id));
    for (const w of [...this.map.roads(), ...this.map.fringes]) {
      if (w === kept || !w.over.some((id) => gone.has(id))) continue;
      w.over = [...new Set([...w.over.filter((id) => !gone.has(id)), kept.id])];
    }
    kept.over = [...new Set([...kept.over, ...others.flatMap((o) => o.over)])]
      .filter((id) => id !== kept.id && !gone.has(id) && !this.map.getWay(id)?.over.includes(kept.id));
    others.forEach((o) => this.map.deleteStreet(o.id));
    this.selection = { kind: refs[0].kind, id: kept.id };
    this.changed();
    const names = [...new Set(ways.map((w) => w.name).filter((n) => n !== ""))];
    if (names.length > 0) showContextMenu(...at, this.mergedNameItems(kept, names));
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
          const answer = window.prompt("Name:", way.name);
          if (answer !== null) name(answer.trim());
        },
      },
    ];
  }

  private objectItems(ref: ObjectRef): MenuItem[] {
    const street = ref.kind === "street" ? this.map.get("street", ref.id)! : null;
    const fringe = ref.kind === "fringe" ? this.map.get("fringe", ref.id)! : null;
    const special = street && (street.type === "railway" || isWater(street));
    const what = special ? street.type : fringe ? fringe.type : ref.kind;
    const del: MenuItem = { label: `Delete ${what}`, action: () => this.deleteSelected() };
    if (street?.type === "railway") return [del];
    const banded = fringe ?? (street && isWater(street) ? street : null);
    if (banded) {
      return [{ label: "Set width…", action: () => this.askStreetWidth(banded) }, del];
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
        return [{ label: "Set width…", action: () => this.askStreetWidth(street) }, ...types, del];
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
      window.alert("These layers are not possible: a railway or water cannot cross another way "
        + "on its level, water stays below squares, and only one way can go under water.");
    } else if (this.layersConflict(j, layers)) {
      window.alert("These layers contradict another junction of the same ways.");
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
  private askStreetWidth(street: { width: number } | { width: number }[]): void {
    const answer = window.prompt("Width (px):", String([street].flat()[0].width));
    if (answer === null) return;
    const width = Number(answer);
    if (!Number.isFinite(width) || width < 1 || width > 1000) {
      window.alert("Width must be a number from 1 to 1000.");
      return;
    }
    this.setStreetWidth(street, width);
  }

  setName(obj: { name: string }, name: string): void {
    this.saveUndo();
    obj.name = name;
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
    this.changed();
  }

  /**
   * Delete the selected object, or objects. Names and junctions belong to
   * streets: not deletable. A group can only be moved.
   */
  deleteSelected(): void {
    const sel = this.selection;
    if (!sel || sel.kind === "label" || sel.kind === "junction" || sel.kind === "group") return;
    this.saveUndo();
    for (const ref of sel.kind === "multi" ? sel.refs : [sel]) this.map.delete(ref);
    this.selection = null;
    this.changed();
  }

  // ---------- copy and paste ----------

  /** The object selected, or the object of the label selected. */
  private selectedObject(): ObjectRef | null {
    const sel = this.selection;
    if (!sel || sel.kind === "junction" || sel.kind === "multi" || sel.kind === "group") return null;
    return sel.kind === "label" ? { kind: sel.of, id: sel.id } : sel;
  }

  /** A sea, bound to the canvas edge, is not copied, nor a fringe, bound to its shoreline. */
  get canCopy(): boolean {
    const ref = this.selectedObject();
    return this.currentTool === "select" && ref !== null && ref.kind !== "sea"
      && ref.kind !== "fringe";
  }

  get canPaste(): boolean {
    return this.currentTool === "select" && this.clipboard !== null;
  }

  /** Ctrl+C in select mode: remember a copy of the selected object. */
  copy(): void {
    const ref = this.selectedObject();
    if (!this.canCopy || !ref) return;
    this.clipboard = { kind: ref.kind, obj: structuredClone(this.map.get(ref.kind, ref.id)!) };
  }

  /**
   * Ctrl+V in select mode: add a copy of the object copied, label and name
   * unchanged, PASTE_OFFSET right and down of it, and select it. The next
   * paste goes PASTE_OFFSET further. A building, castle or square copy goes to the
   * place nearest to that where it overlaps none of its kind.
   */
  paste(): void {
    const clip = this.clipboard;
    if (!this.canPaste || !clip) return;
    let move: Point = [PASTE_OFFSET, PASTE_OFFSET];
    if (clip.kind === "building" || clip.kind === "castle" || clip.kind === "square") {
      move = this.freeMove(clip.kind, clip.obj as Building | Castle | Square, move);
    }
    this.saveUndo();
    const copy = this.map.addCopy(clip.kind, clip.obj);
    // A grid copy gets streets of its own when moved into place.
    if (clip.kind === "grid") (copy as Grid).streets = [];
    const ref: ObjectRef = { kind: clip.kind, id: copy.id };
    this.selection = ref;
    const center = this.controlPoints(ref).length - 1;
    this.moveControlPoint(ref, center, [0, 0], move);
    clip.obj = structuredClone(copy);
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

  private changed(): void {
    this.dirty = true;
    this.redraw();
  }
}
