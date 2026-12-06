/** The drawing area: shows the map and handles mouse interaction with it. */

import { type MenuItem, showContextMenu } from "./contextMenu";
import { findJunctions, type Point, polygonCenter, projectOnStreet } from "./geometry";
import {
  CityMap, type District, LANDMARK_LABEL_RANGE, type LandmarkKind, OBJECT_KINDS, type ObjectKind,
  type ObjectRef, setUpperStreet, type Street, upperStreet,
} from "./model";
import { pointsAttr, renderMap, svgEl } from "./render";
import { DISTRICT_COLORS, type MapStyle } from "./style";

export type Tool = "select" | "street" | "landmark" | "park" | "district";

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
  /** Points placed of the street, park or district being drawn. */
  pending: Point[] = [];
  /** Kind of landmark the landmark tool places. */
  landmarkKind: LandmarkKind = "Monument";
  selection: Selection = null;
  /** Called after every change of the map, the tool or the drawing state. */
  onChange: () => void = () => {};

  private readonly host: HTMLElement;
  private currentTool: Tool = "street";
  private svg!: SVGSVGElement;
  private preview: SVGPolylineElement | null = null;
  private drag: Drag | null = null;
  /** Closes the open name editor, saving its text if commit is true. */
  private endNameEdit: ((commit: boolean) => void) | null = null;
  /** The map as it was before each change: older first. */
  private undoStack: CityMap[] = [];
  private redoStack: CityMap[] = [];

  constructor(host: HTMLElement) {
    this.host = host;
    host.dataset.tool = this.currentTool;
    host.addEventListener("click", (e) => this.onClick(e));
    host.addEventListener("dblclick", () => this.finishPolygon());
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
    if (this.pending.length > 0) {
      this.preview = svgEl(document, "polyline", {
        class: "preview", points: pointsAttr(this.pending),
      });
      this.svg.append(this.preview);
    }
    this.host.replaceChildren(this.svg);
    this.onChange();
  }

  /** Editor-only shapes to click junctions by; under the labels, so these stay clickable. */
  private addJunctionAreas(): void {
    const areas = findJunctions(this.map.streets).map(({ a, b, area }) =>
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
      el = this.svg.querySelector(`.junction[data-a="${sel.a}"][data-b="${sel.b}"]`);
    } else if (sel) {
      // The object's main shape comes first (see render.ts).
      el = this.svg.querySelector(`[data-${sel.kind}="${sel.id}"]`);
    }
    el?.classList.add("selected");
  }

  /** Editor-only circles at the control points of a selected street, park or district. */
  private addHandles(): void {
    const sel = this.selection;
    if (sel?.kind !== "street" && sel?.kind !== "park" && sel?.kind !== "district") return;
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
    this.map.addStreet(sx, sy, x, y);
    this.pending = [];
    this.changed();
  }

  /** Place a landmark of the current kind at (x, y). */
  placeLandmark(x: number, y: number): void {
    this.saveUndo();
    this.map.addLandmark(this.landmarkKind, x, y);
    this.changed();
  }

  /** Handle a click of the park or district tool: add a vertex, or close the polygon. */
  polygonClick(x: number, y: number): void {
    const pts = this.pending;
    if (pts.length >= 3 && Math.hypot(x - pts[0][0], y - pts[0][1]) < CLOSE_DISTANCE) {
      this.finishPolygon();
      return;
    }
    const last = pts.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < MIN_STREET_LENGTH) return;
    pts.push([x, y]);
    this.redraw();
  }

  /** Make a park or district of the vertices placed, if there are at least 3. */
  finishPolygon(): void {
    if (this.pending.length < 3) return;
    if (this.currentTool !== "park" && this.currentTool !== "district") return;
    this.saveUndo();
    if (this.currentTool === "park") this.map.addPark(this.pending);
    else this.map.addDistrict(this.pending);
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
    else this.polygonClick(...p);
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.preview) return;
    const p = this.toMapPoint(e.clientX, e.clientY);
    if (p) this.preview.setAttribute("points", pointsAttr([...this.pending, p]));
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

  /** The two streets of the junction drawn by the given element, if any. */
  junctionAt(target: EventTarget | null): [Street, Street] | undefined {
    const el = target instanceof Element ? target.closest(".junction") : null;
    if (!el) return undefined;
    const a = this.map.getStreet(Number(el.getAttribute("data-a")));
    const b = this.map.getStreet(Number(el.getAttribute("data-b")));
    return a && b ? [a, b] : undefined;
  }

  private onMouseDown(e: MouseEvent): void {
    if (e.button !== 0 || this.currentTool !== "select") return;
    const target = e.target instanceof Element ? e.target : null;
    const handle = target?.closest("circle.handle");
    const sel = this.selection;
    if (handle && sel && sel.kind !== "label" && sel.kind !== "junction") {
      const index = Number(handle.getAttribute("data-handle"));
      this.startDrag(e, (from, to) => this.moveControlPoint(sel, index, from, to));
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
  }

  // ---------- editing ----------

  /**
   * Points an object is dragged by. A street has its ends and middle, a park
   * or district its vertices and centre, a landmark its position. The last
   * point moves the whole object; the others reshape it.
   */
  controlPoints(ref: ObjectRef): Point[] {
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      return [[s.x1, s.y1], [s.x2, s.y2], [(s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2]];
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
   * Returns false if refused: a street end may not come too close to the other end.
   */
  moveControlPoint(ref: ObjectRef, index: number, from: Point, to: Point): boolean {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const whole = index === this.controlPoints(ref).length - 1;
    if (ref.kind === "street") {
      const s = this.map.get("street", ref.id)!;
      const [x1, y1] = whole || index === 0 ? [s.x1 + dx, s.y1 + dy] : [s.x1, s.y1];
      const [x2, y2] = whole || index === 1 ? [s.x2 + dx, s.y2 + dy] : [s.x2, s.y2];
      if (Math.hypot(x2 - x1, y2 - y1) < MIN_STREET_LENGTH) return false;
      Object.assign(s, { x1, y1, x2, y2 });
    } else if (ref.kind === "landmark") {
      const l = this.map.get("landmark", ref.id)!;
      l.x += dx;
      l.y += dy;
    } else {
      const area = this.map.get(ref.kind, ref.id)!;
      area.points = area.points.map(([x, y], i): Point =>
        whole || i === index ? [x + dx, y + dy] : [x, y]);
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
    const del: MenuItem = { label: `Delete ${ref.kind}`, action: () => this.deleteSelected() };
    if (ref.kind === "street") {
      const street = this.map.get("street", ref.id)!;
      return [{ label: "Set width…", action: () => this.askStreetWidth(street) }, del];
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

  private showJunctionMenu(e: MouseEvent, a: Street, b: Street): void {
    const upper = upperStreet(a, b);
    const item = (label: string, upperId: number | null) => ({
      label, checked: upper === upperId, action: () => this.setJunction(a, b, upperId),
    });
    showContextMenu(e.clientX, e.clientY, [
      item("Crossing", null),
      item(`Bridge: ${a.name} over ${b.name}`, a.id),
      item(`Bridge: ${b.name} over ${a.name}`, b.id),
    ]);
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

  setDistrictColor(district: District, color: number): void {
    this.saveUndo();
    district.color = color;
    this.changed();
  }

  /** Make the junction of a and b a crossing (upperId null) or a bridge of upperId. */
  setJunction(a: Street, b: Street, upperId: number | null): void {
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
