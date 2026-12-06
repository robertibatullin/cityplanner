/** The drawing area: shows the map and handles mouse interaction with it. */

import { type MenuItem, showContextMenu } from "./contextMenu";
import {
  boundingBox, boxesOverlap, convexPieces, curvePoints, findJunctions, type Point,
  polygonCenter, projectOnStreet, resizeBox, rotatePoint, shapeBox, shapeFits, shapeOutline,
  sharedAreas, streetCenter,
} from "./geometry";
import {
  type Building, CityMap, type District, isSquare, LANDMARK_KINDS, LANDMARK_LABEL_OFFSET,
  LANDMARK_LABEL_RANGE, type LandmarkKind, type MapObjects, OBJECT_KINDS, type ObjectKind,
  type ObjectRef, type Road, setUpperStreet, type ShapeKind, type Square, type SquareType,
  type Street, upperStreet,
} from "./model";
import { pointsAttr, renderMap, svgEl } from "./render";
import { DISTRICT_COLORS, type MapStyle } from "./style";

/** street: a straight street; curve: a curved street. */
export type Tool =
  | "select" | "street" | "curve" | "railway" | "landmark" | "park" | "district" | "building"
  | "square";

/** Buildings may not overlap buildings, nor squares squares. */
export const CLASH_MESSAGES = {
  building: "Buildings cannot overlap.", square: "Squares cannot overlap.",
} as const;
type Shaped = keyof typeof CLASH_MESSAGES;
/** Step of the search for a free place for a pasted building or square, map px. */
const PLACE_STEP = 5;

export type Selection =
  | ObjectRef
  | { kind: "label"; of: ObjectKind; id: number }
  | { kind: "junction"; a: number; b: number }
  | null;

/**
 * Shorter streets and polygon edges are taken for a double click or a shaky
 * click, and ignored.
 */
export const MIN_STREET_LENGTH = 10;
/** A click this close (map px) to the first vertex of a park or district closes it. */
export const CLOSE_DISTANCE = 8;
/** Radius of the control points of a selected object, map px. */
const HANDLE_RADIUS = 5;
/** Number of changes that can be undone. */
const UNDO_LIMIT = 200;
/** Mouse travel (screen px) that turns a press into a drag. */
const DRAG_THRESHOLD = 3;
/** A pasted copy is placed this far right and down of the object copied, map px. */
export const PASTE_OFFSET = 20;

const OBJECT_SELECTOR = OBJECT_KINDS.map((kind) => `[data-${kind}]`).join(",");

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
}

export class Editor {
  map = new CityMap();
  dirty = false;
  /** Points placed of the street, railway, park or district being drawn. */
  pending: Point[] = [];
  /** Kind of landmark the landmark tool places. */
  landmarkKind: LandmarkKind = "Monument";
  /** Shape the building and square tools draw. */
  shapeKind: ShapeKind = "rectangle";
  selection: Selection = null;
  /** Called after every change of the map, the tool or the drawing state. */
  onChange: () => void = () => {};

  private readonly host: HTMLElement;
  private currentTool: Tool = "street";
  private svg!: SVGSVGElement;
  /** Dashed line through the points placed, to the mouse. */
  private preview: SVGPolylineElement | null = null;
  /** The curve so far, when drawing a curved street or railway. */
  private previewCurve: SVGPolylineElement | null = null;
  private drag: Drag | null = null;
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
    this.svg = renderMap(document, this.map);
    this.addJunctionAreas();
    this.markSelection();
    this.addHandles();
    this.preview = null;
    this.previewCurve = null;
    if (this.pending.length > 0) {
      this.preview = svgEl(document, "polyline", { class: "preview" });
      this.svg.append(this.preview);
      if (this.drawsCurve) {
        this.previewCurve = svgEl(document, "polyline", { class: "preview curve" });
        this.svg.append(this.previewCurve);
      }
      this.showPreview(this.pending);
    }
    this.host.replaceChildren(this.svg);
    this.onChange();
  }

  private get drawsCurve(): boolean {
    return this.currentTool === "curve" || this.currentTool === "railway";
  }

  /** The building or square tool draws a shape other than a polygon: by 2 corners. */
  private get drawsBox(): boolean {
    return (this.currentTool === "building" || this.currentTool === "square")
      && this.shapeKind !== "polygon";
  }

  private showPreview(points: Point[]): void {
    if (this.drawsBox && points.length === 2) {
      const outline = shapeOutline(this.shapeKind, shapeBox(this.shapeKind, points[0], points[1]));
      this.preview?.setAttribute("points", pointsAttr([...outline, outline[0]]));
      return;
    }
    this.preview?.setAttribute("points", pointsAttr(points));
    this.previewCurve?.setAttribute("points", pointsAttr(curvePoints(points)));
  }

  /** Editor-only shapes to click junctions by; under the labels, so these stay clickable. */
  private addJunctionAreas(): void {
    const areas = findJunctions(this.map.roads()).map(({ a, b, area }) =>
      svgEl(document, "polygon", {
        class: "junction", "data-a": String(a.id), "data-b": String(b.id),
        points: pointsAttr(area),
      }));
    this.svg.querySelector("g.labels")!.before(...areas);
  }

  private markSelection(): void {
    const sel = this.selection;
    let el: Element | null = null;
    if (sel?.kind === "label") {
      el = this.svg.querySelector(`text.label[data-${sel.of}="${sel.id}"]`);
    } else if (sel?.kind === "junction") {
      // A curve may meet a street more than once: all these junctions are one.
      this.svg.querySelectorAll(`.junction[data-a="${sel.a}"][data-b="${sel.b}"]`)
        .forEach((j) => j.classList.add("selected"));
    } else if (sel) {
      // The object's main shape comes first (see render.ts).
      el = this.svg.querySelector(`[data-${sel.kind}="${sel.id}"]`);
    }
    el?.classList.add("selected");
  }

  /** Editor-only circles at the control points of a selected object other than a landmark. */
  private addHandles(): void {
    const sel = this.selection;
    if (!sel || sel.kind === "label" || sel.kind === "junction" || sel.kind === "landmark") {
      return;
    }
    const points = this.controlPoints(sel);
    points.forEach(([x, y], i) => this.svg.append(svgEl(document, "circle", {
      class: i === points.length - 1 ? "handle center" : "handle",
      "data-handle": String(i), cx: x, cy: y, r: HANDLE_RADIUS,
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

  /** Handle a click of the street tool at map coordinates (x, y). */
  streetClick(x: number, y: number): void {
    if (this.pending.length === 0) {
      this.pending = [[x, y]];
      this.redraw();
      return;
    }
    const [sx, sy] = this.pending[0];
    if (Math.hypot(x - sx, y - sy) < MIN_STREET_LENGTH) return;
    this.saveUndo();
    this.map.addStreet([[sx, sy], [x, y]]);
    this.pending = [];
    this.changed();
  }

  /** Handle a click of the curve or railway tool: add a control point. */
  curveClick(x: number, y: number): void {
    const last = this.pending.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < MIN_STREET_LENGTH) return;
    this.pending.push([x, y]);
    this.redraw();
  }

  /** Place a landmark of the current kind at (x, y). */
  placeLandmark(x: number, y: number): void {
    this.saveUndo();
    this.map.addLandmark(this.landmarkKind, x, y);
    this.changed();
  }

  /**
   * Handle a click of the building or square tool drawing a box shape: the
   * first click places a corner, the second the opposite corner.
   */
  boxClick(x: number, y: number): void {
    if (this.pending.length === 0) {
      this.pending = [[x, y]];
      this.redraw();
      return;
    }
    const [sx, sy] = this.pending[0];
    if (Math.abs(x - sx) < MIN_STREET_LENGTH || Math.abs(y - sy) < MIN_STREET_LENGTH) return;
    this.addShape(shapeBox(this.shapeKind, [sx, sy], [x, y]));
  }

  /**
   * Add a building or square of the current shape; one overlapping another
   * of its kind is refused.
   */
  private addShape(points: Point[]): void {
    const kind = this.currentTool === "building" ? "building" : "square";
    if (this.overlapTest(kind)(this.shapeKind, points)) {
      window.alert(CLASH_MESSAGES[kind]);
      return;
    }
    this.saveUndo();
    if (kind === "building") this.map.addBuilding(this.shapeKind, points);
    else this.map.addSquare(this.shapeKind, points);
    this.pending = [];
    this.changed();
  }

  /**
   * A test whether a building or square of a shape and points would overlap
   * one of its kind other than `id`. Prepared once, for many tests.
   */
  private overlapTest(kind: Shaped, id?: number): (shape: ShapeKind, points: Point[]) => boolean {
    const others = this.map.items(kind).filter((o) => o.id !== id).map((o) => {
      const outline = shapeOutline(o.shape, o.points);
      return { box: boundingBox(outline), pieces: convexPieces(outline) };
    });
    return (shape, points) => {
      const outline = shapeOutline(shape, points);
      const box = boundingBox(outline);
      const near = others.filter((o) => boxesOverlap(o.box, box));
      if (near.length === 0) return false;
      const pieces = convexPieces(outline);
      return near.some((o) => sharedAreas(pieces, o.pieces).length > 0);
    };
  }

  /**
   * The move nearest to `want` that puts a building or square of the shape
   * and points where it overlaps none of its kind: searched on rings around
   * `want`, PLACE_STEP apart.
   */
  private freeMove(kind: Shaped, shape: ShapeKind, points: Point[], want: Point): Point {
    const overlaps = this.overlapTest(kind);
    const limit = Math.hypot(this.map.width, this.map.height);
    for (let r = 0; r <= limit; r += PLACE_STEP) {
      const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / PLACE_STEP);
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n;
        const move: Point = [want[0] + r * Math.cos(a), want[1] + r * Math.sin(a)];
        const moved = points.map(([x, y]): Point => [x + move[0], y + move[1]]);
        if (!overlaps(shape, moved)) return move;
      }
    }
    return want;
  }

  /** Handle a click of the park or district tool: add a vertex, or close the polygon. */
  polygonClick(x: number, y: number): void {
    const pts = this.pending;
    if (pts.length >= 3 && Math.hypot(x - pts[0][0], y - pts[0][1]) < CLOSE_DISTANCE) {
      this.finishDrawing();
      return;
    }
    this.curveClick(x, y);
  }

  /**
   * Enter or double-click: make a curved street or railway of the control
   * points placed (at least 2), or a park, district, or polygon building or
   * square of the vertices (at least 3).
   */
  finishDrawing(): void {
    const tool = this.currentTool;
    const pts = this.pending;
    if (tool === "curve" || tool === "railway") {
      if (pts.length < 2) return;
      this.saveUndo();
      if (tool === "curve") this.map.addStreet(pts, true);
      else this.map.addRailway(pts);
    } else if ((tool === "building" || tool === "square") && !this.drawsBox) {
      if (pts.length >= 3) this.addShape(pts);
      return;
    } else if (tool === "park" || tool === "district") {
      if (pts.length < 3) return;
      this.saveUndo();
      if (tool === "park") this.map.addPark(pts);
      else this.map.addDistrict(pts);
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
    if (this.currentTool === "street") this.streetClick(...p);
    else if (this.currentTool === "landmark") this.placeLandmark(...p);
    else if (this.drawsCurve) this.curveClick(...p);
    else if (this.drawsBox) this.boxClick(...p);
    else this.polygonClick(...p);
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.preview) return;
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (p) this.showPreview([...this.pending, p]);
  }

  // ---------- selecting ----------

  /** The object drawn by the given element (any of its shapes or its label), if any. */
  objectAt(target: EventTarget | null): ObjectRef | undefined {
    const el = target instanceof Element ? target.closest(OBJECT_SELECTOR) : null;
    if (!el) return undefined;
    for (const kind of OBJECT_KINDS) {
      const id = el.getAttribute(`data-${kind}`);
      if (id !== null) return { kind, id: Number(id) };
    }
    return undefined;
  }

  /** The two streets (or street and square) of the junction drawn by the element, if any. */
  junctionAt(target: EventTarget | null): [Road, Road] | undefined {
    const el = target instanceof Element ? target.closest(".junction") : null;
    if (!el) return undefined;
    const a = this.map.getRoad(Number(el.getAttribute("data-a")));
    const b = this.map.getRoad(Number(el.getAttribute("data-b")));
    return a && b ? [a, b] : undefined;
  }

  /** The control point clicked, of the selected object, if any. */
  private handleAt(target: EventTarget | null): { ref: ObjectRef; index: number } | undefined {
    const handle = target instanceof Element ? target.closest("circle.handle") : null;
    const sel = this.selection;
    if (!handle || !sel || sel.kind === "label" || sel.kind === "junction") return undefined;
    return { ref: sel, index: Number(handle.getAttribute("data-handle")) };
  }

  /**
   * Select mode: the left button selects, drags a control point to move it,
   * drags a name to move it; the right button drags a control point to rotate.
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
    if (obj && target?.closest("text.label")) {
      this.startDrag(e, (_, to) => {
        this.moveLabel(obj, ...to);
        return true;
      }, () => this.editName(obj));
    } else if (junction) {
      this.select({ kind: "junction", a: junction[0].id, b: junction[1].id });
    } else if (obj) {
      this.select(obj);
      if (obj.kind === "landmark") {
        this.startDrag(e, (from, to) => this.moveControlPoint(obj, 0, from, to));
      }
    } else {
      this.select(null);
    }
  }

  private startDrag(e: MouseEvent, move: Drag["move"], click?: () => void): void {
    e.preventDefault(); // no text selection or focus change while dragging
    this.endNameEdit?.(true); // the open name editor keeps focus, so close it here
    this.drag = { x: e.clientX, y: e.clientY, last: null, move, click };
    this.clashed = null;
  }

  private onDragMove(e: MouseEvent): void {
    const drag = this.drag;
    if (!drag) return;
    if (!drag.last) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD) return;
      drag.last = this.toMapPoint(drag.x, drag.y);
      if (!drag.last) return;
      this.saveUndo(); // the whole drag is one undo step
    }
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (p && drag.move(drag.last, p)) drag.last = p;
  }

  private onDragEnd(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (!drag.last) drag.click?.();
    if (this.clashed) {
      window.alert(CLASH_MESSAGES[this.clashed]);
      this.clashed = null;
    }
  }

  // ---------- editing ----------

  /**
   * Points an object is dragged by. A street has its control points (ends of
   * a straight one) and centre, a park or district its vertices and centre, a
   * building or square its vertices or box corners and centre, a landmark its
   * position. The last point moves the whole object; the others reshape it,
   * or rotate it around the last one.
   */
  controlPoints(ref: ObjectRef): Point[] {
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      return [...s.points, streetCenter(s)];
    }
    if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      return [[l.x, l.y]];
    }
    const area = this.map.get(ref.kind, ref.id)!;
    return [...area.points, polygonCenter(area.points)];
  }

  /**
   * Move control point `index` of the object by the mouse travel from-to.
   * One step of a drag: the drag saves the undo state once, at its start.
   * A box corner resizes the box around its centre. Returns false if
   * refused: a street's control point may not come too close to the next
   * one, a box side may not get shorter than MIN_STREET_LENGTH nor a capsule
   * or D-shape too narrow (see shapeFits), and a building or square may not overlap another of
   * its kind.
   */
  moveControlPoint(ref: ObjectRef, index: number, from: Point, to: Point): boolean {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const whole = index === this.controlPoints(ref).length - 1;
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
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
      const box = "shape" in area && area.shape !== "polygon";
      const points = box && !whole
        ? resizeBox(area.points, index, [dx, dy], MIN_STREET_LENGTH)
        : area.points.map(([x, y], i): Point =>
          whole || i === index ? [x + dx, y + dy] : [x, y]);
      if (!points || !this.mayMove(ref, points)) return false;
      area.points = points;
    }
    this.changed();
    return true;
  }

  /**
   * Unless the object is a building or square that would not fit its shape,
   * or overlap another of its kind, at these points.
   */
  private mayMove(ref: ObjectRef, points: Point[]): boolean {
    if (ref.kind !== "building" && ref.kind !== "square") return true;
    const { shape } = this.map.get(ref.kind, ref.id)!;
    if (!shapeFits(shape, points)) return false;
    if (!this.overlapTest(ref.kind, ref.id)(shape, points)) return true;
    this.clashed = ref.kind;
    return false;
  }

  /**
   * Rotate the object around its centre (its last control point) by the
   * angle the mouse travel from-to turns control point `index` by. A moved
   * area label turns with it. One step of a drag. Returns false if refused:
   * the centre does not rotate, nor does a landmark, and a building or square
   * may not overlap another of its kind. A building's landmark icon stays
   * upright.
   */
  rotateControlPoint(ref: ObjectRef, index: number, from: Point, to: Point): boolean {
    const points = this.controlPoints(ref);
    if (ref.kind === "landmark" || index === points.length - 1) return false;
    const center = points[points.length - 1];
    const [cx, cy] = center;
    if (Math.hypot(from[0] - cx, from[1] - cy) < 1 || Math.hypot(to[0] - cx, to[1] - cy) < 1) {
      return false; // no direction this near the centre
    }
    const angle = Math.atan2(to[1] - cy, to[0] - cx) - Math.atan2(from[1] - cy, from[0] - cx);
    const turn = (p: Point) => rotatePoint(p, center, angle);
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      s.points = s.points.map(turn);
    } else {
      const area = this.map.get(ref.kind, ref.id)!;
      const turned = area.points.map(turn);
      if (!this.mayMove(ref, turned)) return false;
      area.points = turned;
      [area.labelDx, area.labelDy] = rotatePoint([area.labelDx, area.labelDy], [0, 0], angle);
    }
    this.changed();
    return true;
  }

  /**
   * Move the object's label to (x, y): a street label to the nearest point of
   * the street, a landmark label no farther than LANDMARK_LABEL_RANGE from it.
   * One step of a drag: the drag saves the undo state once, at its start.
   */
  moveLabel(ref: ObjectRef, x: number, y: number): void {
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      s.labelPos = projectOnStreet(s, x, y);
    } else if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      const scale = Math.min(1, LANDMARK_LABEL_RANGE / (Math.hypot(x - l.x, y - l.y) || 1));
      l.labelDx = (x - l.x) * scale;
      l.labelDy = (y - l.y) * scale;
    } else {
      const area = this.map.get(ref.kind, ref.id)!;
      const [cx, cy] = polygonCenter(area.points);
      area.labelDx = x - cx;
      area.labelDy = y - cy;
    }
    this.selection = { kind: "label", of: ref.kind, id: ref.id };
    this.changed();
  }

  /** Select the object's label and open a text box over it to edit the name. */
  editName(ref: ObjectRef): void {
    this.endNameEdit?.(true);
    const obj = this.map.get(ref.kind, ref.id);
    if (!obj) return;
    this.select({ kind: "label", of: ref.kind, id: ref.id });
    const label = this.svg.querySelector(`text.label[data-${ref.kind}="${ref.id}"]`)!;
    const rect = label.getBoundingClientRect();
    const input = document.createElement("input");
    input.className = "name-editor";
    input.value = obj.name;
    input.size = Math.max(obj.name.length + 2, 12);
    input.style.left = `${rect.left + rect.width / 2}px`;
    input.style.top = `${rect.top + rect.height / 2}px`;

    const end = (commit: boolean) => {
      if (this.endNameEdit !== end) return;
      this.endNameEdit = null;
      input.remove();
      const name = input.value.trim();
      if (commit && name && name !== obj.name) this.setName(obj, name);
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
    if (junction) {
      this.select({ kind: "junction", a: junction[0].id, b: junction[1].id });
      this.showJunctionMenu(e, ...junction);
    } else if (obj) {
      this.select(obj);
      showContextMenu(e.clientX, e.clientY, this.objectMenu(obj));
    } else {
      this.select(null);
    }
  }

  private objectMenu(ref: ObjectRef): MenuItem[] {
    const street = ref.kind === "street" ? this.map.get("street", ref.id)! : null;
    const what = street?.type === "railway" ? "railway" : ref.kind;
    const del: MenuItem = { label: `Delete ${what}`, action: () => this.deleteSelected() };
    if (street?.type === "railway") return [del];
    const road = street ?? (ref.kind === "square" ? this.map.get("square", ref.id)! : null);
    if (road) {
      const type = (label: string, t: SquareType): MenuItem => ({
        label, checked: road.type === t, action: () => this.setStreetType(road, t),
      });
      const types = [type("Auto", "auto"), type("Pedestrian", "pedestrian")];
      return street
        ? [{ label: "Set width…", action: () => this.askStreetWidth(street) }, ...types, del]
        : [...types, del];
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
   * Streets and squares meet by a crossing or a bridge; a railway meets
   * anything by a bridge.
   */
  private showJunctionMenu(e: MouseEvent, a: Road, b: Road): void {
    const upper = upperStreet(a, b);
    const item = (label: string, upperId: number | null) => ({
      label, checked: upper === upperId, action: () => this.setJunction(a, b, upperId),
    });
    const railA = a.type === "railway";
    const railB = b.type === "railway";
    let items: MenuItem[];
    if (railA && railB) {
      const [first, second] = a.id < b.id ? [a, b] : [b, a];
      items = [item("First railway above", first.id), item("Second railway above", second.id)];
    } else if (railA || railB) {
      const [rail, street] = railA ? [a, b] : [b, a];
      const what = isSquare(street) ? "Square" : "Street";
      items = [item(`${what} above`, street.id), item("Railway above", rail.id)];
    } else {
      items = [
        item("Crossing", null),
        item(`Bridge: ${a.name} over ${b.name}`, a.id),
        item(`Bridge: ${b.name} over ${a.name}`, b.id),
      ];
    }
    showContextMenu(e.clientX, e.clientY, items);
  }

  private askStreetWidth(street: Street): void {
    const answer = window.prompt("Street width (px):", String(street.width));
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

  setStreetWidth(street: Street, width: number): void {
    this.saveUndo();
    street.width = width;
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

  setDistrictColor(district: District, color: number): void {
    this.saveUndo();
    district.color = color;
    this.changed();
  }

  /** Make the junction of a and b a crossing (upperId null) or a bridge of upperId. */
  setJunction(a: Road, b: Road, upperId: number | null): void {
    this.saveUndo();
    setUpperStreet(a, b, upperId);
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
    this.changed();
  }

  /** Delete the selected object. Names and junctions belong to streets: not deletable. */
  deleteSelected(): void {
    const sel = this.selection;
    if (!sel || sel.kind === "label" || sel.kind === "junction") return;
    this.saveUndo();
    this.map.delete(sel);
    this.selection = null;
    this.changed();
  }

  // ---------- copy and paste ----------

  /** The object selected, or the object of the label selected. */
  private selectedObject(): ObjectRef | null {
    const sel = this.selection;
    if (!sel || sel.kind === "junction") return null;
    return sel.kind === "label" ? { kind: sel.of, id: sel.id } : sel;
  }

  get canCopy(): boolean {
    return this.currentTool === "select" && this.selectedObject() !== null;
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
   * paste goes PASTE_OFFSET further. A building or square copy goes to the
   * place nearest to that where it overlaps none of its kind.
   */
  paste(): void {
    const clip = this.clipboard;
    if (!this.canPaste || !clip) return;
    let move: Point = [PASTE_OFFSET, PASTE_OFFSET];
    if (clip.kind === "building" || clip.kind === "square") {
      const { shape, points } = clip.obj as Building | Square;
      move = this.freeMove(clip.kind, shape, points, move);
    }
    this.saveUndo();
    const copy = this.map.addCopy(clip.kind, clip.obj);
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
