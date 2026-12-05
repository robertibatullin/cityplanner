/** The drawing area: shows the map and handles mouse interaction with it. */

import { showContextMenu } from "./contextMenu";
import { findJunctions, type Point, projectOnStreet } from "./geometry";
import { CityMap, setUpperStreet, type Street, upperStreet } from "./model";
import { pointsAttr, renderMap, svgEl } from "./render";

export type Tool = "select" | "street";

export type Selection =
  | { kind: "street"; street: number }
  | { kind: "label"; street: number }
  | { kind: "junction"; a: number; b: number }
  | null;

/** Shorter "streets" are taken for a double click or a shaky click, and ignored. */
export const MIN_STREET_LENGTH = 10;
/** Number of changes that can be undone. */
const UNDO_LIMIT = 200;
/** Mouse travel (screen px) that turns a press on a label into a drag. */
const DRAG_THRESHOLD = 3;

export class Editor {
  map = new CityMap();
  dirty = false;
  /** First click of a street being drawn. */
  pendingStart: Point | null = null;
  selection: Selection = null;
  /** Called after every change of the map, the tool or the drawing state. */
  onChange: () => void = () => {};

  private readonly host: HTMLElement;
  private currentTool: Tool = "street";
  private svg!: SVGSVGElement;
  private preview: SVGLineElement | null = null;
  /** Label pressed with the mouse, until the button is released. */
  private drag: { street: Street; x: number; y: number; moved: boolean } | null = null;
  /** Closes the open name editor, saving its text if commit is true. */
  private endNameEdit: ((commit: boolean) => void) | null = null;
  /** Streets as they were before each change: older first. */
  private undoStack: Street[][] = [];
  private redoStack: Street[][] = [];

  constructor(host: HTMLElement) {
    this.host = host;
    host.dataset.tool = this.currentTool;
    host.addEventListener("click", (e) => this.onClick(e));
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
    this.pendingStart = null;
    this.selection = null;
    this.redraw();
  }

  setMap(map: CityMap): void {
    this.endNameEdit?.(false);
    this.map = map;
    this.dirty = false;
    this.pendingStart = null;
    this.selection = null;
    this.undoStack = [];
    this.redoStack = [];
    this.redraw();
  }

  redraw(): void {
    this.svg = renderMap(document, this.map);
    this.addJunctionAreas();
    this.markSelection();
    this.preview = null;
    if (this.pendingStart) {
      const [x, y] = this.pendingStart;
      this.preview = svgEl(document, "line", { class: "preview", x1: x, y1: y, x2: x, y2: y });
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
    if (sel?.kind === "street") {
      el = this.svg.querySelector(`g.street polygon[data-street="${sel.street}"]`);
    } else if (sel?.kind === "label") {
      el = this.svg.querySelector(`text.label[data-street="${sel.street}"]`);
    } else if (sel?.kind === "junction") {
      el = this.svg.querySelector(`.junction[data-a="${sel.a}"][data-b="${sel.b}"]`);
    }
    el?.classList.add("selected");
  }

  select(selection: Selection): void {
    this.selection = selection;
    this.redraw();
  }

  /** Esc: stop drawing a street and clear the selection. */
  cancel(): void {
    if (!this.pendingStart && !this.selection) return;
    this.pendingStart = null;
    this.selection = null;
    this.redraw();
  }

  // ---------- drawing ----------

  /** Handle a click of the street tool at map coordinates (x, y). */
  streetClick(x: number, y: number): void {
    if (!this.pendingStart) {
      this.pendingStart = [x, y];
      this.redraw();
      return;
    }
    const [sx, sy] = this.pendingStart;
    if (Math.hypot(x - sx, y - sy) < MIN_STREET_LENGTH) return;
    this.saveUndo();
    this.map.addStreet(sx, sy, x, y);
    this.pendingStart = null;
    this.changed();
  }

  private toMapPoint(e: MouseEvent): Point | null {
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [p.x, p.y];
  }

  private onClick(e: MouseEvent): void {
    if (e.button !== 0 || this.currentTool !== "street") return;
    const p = this.toMapPoint(e);
    if (p) this.streetClick(...p);
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.preview) return;
    const p = this.toMapPoint(e);
    if (!p) return;
    this.preview.setAttribute("x2", String(p[0]));
    this.preview.setAttribute("y2", String(p[1]));
  }

  // ---------- selecting ----------

  /** The street drawn by the given element (fill, side or label), if any. */
  streetAt(target: EventTarget | null): Street | undefined {
    const el = target instanceof Element ? target.closest("[data-street]") : null;
    return el ? this.map.getStreet(Number(el.getAttribute("data-street"))) : undefined;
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
    const junction = this.junctionAt(target);
    const street = this.streetAt(target);
    if (target?.closest("text.label")) {
      e.preventDefault(); // no text selection or focus change while dragging
      this.endNameEdit?.(true); // the open name editor keeps focus, so close it here
      this.drag = { street: street!, x: e.clientX, y: e.clientY, moved: false };
    } else if (junction) {
      this.select({ kind: "junction", a: junction[0].id, b: junction[1].id });
    } else if (street) {
      this.select({ kind: "street", street: street.id });
    } else {
      this.select(null);
    }
  }

  private onDragMove(e: MouseEvent): void {
    const drag = this.drag;
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD) return;
      drag.moved = true;
      this.saveUndo(); // the whole drag is one undo step
    }
    const p = this.toMapPoint(e);
    if (p) this.moveLabel(drag.street, ...p);
  }

  private onDragEnd(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (!drag.moved) this.editName(drag.street);
  }

  // ---------- editing ----------

  /**
   * Move the street's label to the point of the street nearest to (x, y).
   * One step of a drag: the drag saves the undo state once, at its start.
   */
  moveLabel(street: Street, x: number, y: number): void {
    street.labelPos = projectOnStreet(street, x, y);
    this.selection = { kind: "label", street: street.id };
    this.changed();
  }

  /** Select the street's label and open a text box over it to edit the name. */
  editName(street: Street): void {
    this.endNameEdit?.(true);
    this.select({ kind: "label", street: street.id });
    const label = this.svg.querySelector(`text.label[data-street="${street.id}"]`)!;
    const rect = label.getBoundingClientRect();
    const input = document.createElement("input");
    input.className = "name-editor";
    input.value = street.name;
    input.size = Math.max(street.name.length + 2, 12);
    input.style.left = `${rect.left + rect.width / 2}px`;
    input.style.top = `${rect.top + rect.height / 2}px`;

    const end = (commit: boolean) => {
      if (this.endNameEdit !== end) return;
      this.endNameEdit = null;
      input.remove();
      const name = input.value.trim();
      if (commit && name && name !== street.name) this.setStreetName(street, name);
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
    this.pendingStart = null;
    const junction = this.junctionAt(e.target);
    const street = this.streetAt(e.target);
    if (junction) {
      this.select({ kind: "junction", a: junction[0].id, b: junction[1].id });
      this.showJunctionMenu(e, ...junction);
    } else if (street) {
      this.select({ kind: "street", street: street.id });
      showContextMenu(e.clientX, e.clientY, [
        { label: "Set width…", action: () => this.askStreetWidth(street) },
        { label: "Delete street", action: () => this.deleteSelected() },
      ]);
    } else {
      this.select(null);
    }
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

  setStreetName(street: Street, name: string): void {
    this.saveUndo();
    street.name = name;
    this.changed();
  }

  setStreetWidth(street: Street, width: number): void {
    this.saveUndo();
    street.width = width;
    this.changed();
  }

  /** Make the junction of a and b a crossing (upperId null) or a bridge of upperId. */
  setJunction(a: Street, b: Street, upperId: number | null): void {
    this.saveUndo();
    setUpperStreet(a, b, upperId);
    this.changed();
  }

  /** Delete the selected street. Names and junctions belong to streets: not deletable. */
  deleteSelected(): void {
    if (this.selection?.kind !== "street") return;
    this.saveUndo();
    this.map.deleteStreet(this.selection.street);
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

  /** Remember the streets as they are now; call before changing them. */
  private saveUndo(): void {
    this.undoStack.push(this.copyStreets());
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Go back to the latest state of `from`, keeping the current one in `to`. */
  private restore(from: Street[][], to: Street[][]): void {
    const streets = from.pop();
    if (!streets) return;
    this.endNameEdit?.(false);
    to.push(this.copyStreets());
    this.map.streets = streets;
    this.pendingStart = null;
    this.selection = null;
    this.changed();
  }

  private copyStreets(): Street[] {
    return this.map.streets.map((s) => ({ ...s, over: [...s.over] }));
  }

  private changed(): void {
    this.dirty = true;
    this.redraw();
  }
}
