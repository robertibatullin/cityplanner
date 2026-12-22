import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeContextMenu } from "../src/contextMenu";
import { type FormField } from "../src/dialogs";
import {
  CLASH_MESSAGES, Editor, FEW_POINTS_MESSAGE, FIXED_POINT_MESSAGE, ISLAND_QUAY_MESSAGE, LABEL_OVERLAP_MESSAGE, MIN_PAGE_SIZE, OTHER_SHORE_MESSAGE, PASTE_OFFSET, SLOT_MESSAGES,
  CANVAS_SEASHORE_MESSAGE, NARROW_BUILDING_MESSAGE, SMALL_PAGE_MESSAGE, SURFACE_MESSAGES,
} from "../src/editor";
import { findJunctions, narrowestPart, pairJunctions, type Point, shapeOutline } from "../src/geometry";
import { passOver } from "./helpers";
import { askLayers } from "../src/menus";
import { fringeShores, shoreRuns } from "../src/shores";
import {
  ALL_SHOWN, type BuildingShape, CityMap, DEFAULT_TITLE, isTrafficWay, isWater, LANDMARK_LABEL_RANGE, type LabelOverride, type ObjectRef, type Page, type ShoreEnd,
  type Way, wayName,
} from "../src/model";
import { DEFAULT_STYLE, DISTRICT_COLORS } from "../src/style";
import { parseMap, serializeMap } from "../src/svgio";

let host: HTMLElement;
let editor: Editor;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  editor = new Editor(host);
  // jsdom lays nothing out: window points are taken as map points, 1:1.
  vi.spyOn(editor, "toMapPoint").mockImplementation((x, y) => [x, y]);
});

afterEach(() => {
  closeContextMenu();
  document.querySelector("input.name-editor")?.remove(); // one an object drawn opened
  host.remove();
  vi.restoreAllMocks();
});

/** How ways a and b meet at their junction n (0: the first along the street keeping it), on the map as drawn. */
function meet(a: Way, b: Way, n = 0): number | null {
  return editor.upperAt(pairJunctions(a, b, editor.junctions)[n], a, b);
}

function drawStreet(): void {
  editor.streetClick(0, 50);
  editor.streetClick(200, 50);
}

/** Close the name editor an object just drawn opened (see Editor.renameDrawn), keeping its name. */
function closeNameEditor(): void {
  document.querySelector("input.name-editor")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
}

function rightClick(el: Element): void {
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
}

/** Let the dialogs answered (see Editor.ask) resolve, and their actions run. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function menuButtons(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(".context-menu button"));
}

/** Click the item of the open menu (or of its submenus) of the label. */
function clickItem(label: string): void {
  menuButtons().find((b) => b.textContent === label)!.click();
}

/** What the Properties form asked (see openProperties), and the error its check gave, if any. */
interface Asked {
  title: string;
  fields: FormField[];
  error: string | null;
}

/**
 * Open the Properties form of the object right-clicked by the element, and
 * answer it with its values changed as given, by field label. Refused by its
 * check, the form is taken as cancelled.
 */
async function openProperties(el: Element, changes: Record<string, string | number | boolean> = {}): Promise<Asked> {
  const asked: Asked = { title: "", fields: [], error: null };
  vi.spyOn(editor, "askForm").mockImplementation(async (title, fields, check) => {
    const values = fields.map((f) => String(f.label in changes ? changes[f.label] : f.value));
    Object.assign(asked, { title, fields, error: check?.(values) ?? null });
    return asked.error ? null : values;
  });
  rightClick(el);
  clickItem("Properties…");
  await settle();
  return asked;
}

/** The labels of the fields of the form asked. */
const fieldLabels = (asked: Asked) => asked.fields.map((f) => f.label);

/** A double click on the element: its second press, as the editor takes it (see Editor.onMouseDown). */
function doubleClick(el: Element): void {
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 2 }));
  document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
}

describe("Editor", () => {
  it("draws a street with two clicks", () => {
    editor.streetClick(100, 100);
    expect(editor.map.streets).toEqual([]);
    expect(editor.pending).toEqual([[100, 100]]);
    expect(host.querySelector(".preview")).not.toBeNull();

    editor.streetClick(300, 100);
    expect(editor.map.streets).toHaveLength(1);
    expect(editor.pending).toEqual([]);
    expect(editor.dirty).toBe(true);
    expect(host.querySelector(".preview")).toBeNull();
    expect(host.querySelector("text.label")?.textContent).toBe("Street #1");
  });

  it("ignores a second click on the start point", () => {
    editor.streetClick(100, 100);
    editor.streetClick(100, 100);
    expect(editor.map.streets).toEqual([]);
    expect(editor.pending).toEqual([[100, 100]]);
  });

  it("finds the street under any of its shapes", () => {
    drawStreet();
    const shapes = host.querySelectorAll("polygon[data-street], polyline[data-street], text.label");
    expect(shapes).toHaveLength(4);
    for (const el of shapes) {
      expect(editor.objectAt(el)).toEqual({ kind: "street", id: 1 });
    }
    expect(editor.objectAt(host.querySelector("rect.land"))).toBeUndefined();
  });

  it("shows a context menu on right-click of a street only", () => {
    drawStreet();
    rightClick(host.querySelector("rect.land")!);
    expect(menuButtons()).toHaveLength(0);
    rightClick(host.querySelector("g.street polygon")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Properties…", "Rename…", "Delete street"]);
    // In Layout, its label items, then the active page's.
    editor.setMode("layout");
    rightClick(host.querySelector("g.street polygon")!);
    expect(menuButtons().map((b) => b.textContent))
      .toEqual(["Automatic", "Always shown", "Hidden", "Add a label here", "Border…", "Title…", "Scale bar…"]);
  });

  it("selects without drawing the map anew: only its marks", () => {
    drawStreet();
    editor.map.addStreet([[0, 150], [200, 150]]);
    editor.redraw();
    const land = host.querySelector("rect.land");
    editor.select({ kind: "street", id: 1 });
    expect(host.querySelector("rect.land")).toBe(land);
    expect(host.querySelectorAll(".selected")).toHaveLength(1);
    expect(host.querySelectorAll("circle.handle")).toHaveLength(3);
    editor.select({ kind: "street", id: 2 });
    expect(host.querySelector("rect.land")).toBe(land);
    expect(Array.from(host.querySelectorAll(".selected"), (el) => el.getAttribute("data-street"))).toEqual(["2"]);
    expect(host.querySelectorAll("g.marks")).toHaveLength(1);
    editor.select(null);
    expect(host.querySelectorAll(".selected, circle.handle")).toHaveLength(0);
  });

  it("does not make a street of a double click, e.g. on a street name", () => {
    drawStreet();
    editor.streetClick(100, 50);
    editor.streetClick(103, 48);
    expect(editor.map.streets).toHaveLength(1);
    expect(host.querySelectorAll("text.label")).toHaveLength(1);
  });

  it("sets a street's values from its Properties form, as one undo step", async () => {
    drawStreet();
    const street = () => host.querySelector("g.street polygon")!;
    let asked = await openProperties(street(), { "Width (m)": 6, Pedestrian: true });
    expect(asked.title).toBe("Street properties");
    expect(fieldLabels(asked)).toEqual(["Width (m)", "Pedestrian", "Boulevard"]); // no Name: renamed by Rename… only
    expect(asked.fields[0]).toMatchObject({ value: 20, min: 1, max: 1000 });
    const values = () => [editor.map.streets[0].width, editor.map.streets[0].type];
    expect(values()).toEqual([6, "pedestrian"]);
    editor.undo();
    expect(values()).toEqual([20, "auto"]);
    editor.redo();

    // In meters on the map's scale: at 2 m per px, 6 px are shown as 12 m, and 10 m are 5 px.
    editor.map.style.metersPerPixel = 2;
    asked = await openProperties(street(), { "Width (m)": 10 });
    expect(asked.fields[0]).toMatchObject({ value: 12, min: 2, max: 2000 });
    expect(editor.map.streets[0].width).toBe(5);
  });

  it("cancels drawing when the tool changes", () => {
    editor.streetClick(10, 10);
    editor.tool = "select";
    expect(editor.pending).toEqual([]);
    expect(host.dataset.tool).toBe("select");
  });
});

describe("Zoom", () => {
  /** The workspace as a window of the size, the canvas in it at 1:1 padded by 16 px. */
  function sizeHost(width: number, height: number): void {
    Object.defineProperty(host, "clientWidth", { configurable: true, value: width });
    Object.defineProperty(host, "clientHeight", { configurable: true, value: height });
  }
  const svgSize = () => ["width", "height"].map((a) => Number(host.querySelector("svg")!.getAttribute(a)));
  // A zoom step's redraw waits for the steps to stop (see setZoom).
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const zoomBy = (steps: number) => {
    editor.zoomBy(steps);
    vi.runAllTimers();
  };

  it("scales the picture at once, drawing it anew once the steps stop", () => {
    drawStreet();
    const svg = host.querySelector("svg")!;
    editor.zoomBy(1);
    vi.advanceTimersByTime(100);
    editor.zoomBy(1);
    expect(editor.zoom).toBeCloseTo(1.2);
    expect(host.querySelector("svg")).toBe(svg); // not yet drawn anew, only scaled
    expect(svgSize().map(Math.round)).toEqual([1440, 960]);
    vi.advanceTimersByTime(100);
    expect(host.querySelector("svg")).toBe(svg); // the second step put it off
    vi.advanceTimersByTime(100);
    expect(host.querySelector("svg")).not.toBe(svg);
    expect(svgSize().map(Math.round)).toEqual([1440, 960]);
    expect(Number(host.querySelector("text.label")!.getAttribute("font-size"))).toBeCloseTo(DEFAULT_STYLE.fontSize / 1.2);
  });

  it("scales shapes, not labels, icons nor handles; zooms in up to 5 times", () => {
    drawStreet();
    editor.tool = "landmark";
    editor.placeLandmark(100, 100);
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    zoomBy(5);
    expect(editor.zoom).toBeCloseTo(1.5);
    expect(svgSize()).toEqual([1800, 1200]);
    const fontSize = Number(host.querySelector("text.label")!.getAttribute("font-size"));
    expect(fontSize).toBeCloseTo(DEFAULT_STYLE.fontSize / 1.5);
    expect(host.querySelector("g.landmark")!.getAttribute("transform")).toContain("scale(0.666");
    expect(Number(host.querySelector("circle.handle")!.getAttribute("r"))).toBeCloseTo(5 / 1.5);
    const label = host.querySelector('text.label[data-landmark="1"]')!;
    expect(Number(label.getAttribute("y"))).toBeCloseTo(100 + 20 / 1.5); // the same on screen
    editor.zoomBy(100);
    expect(editor.zoom).toBe(5);
  });

  it("steps by 10 % of the normal size, from the full canvas to the next whole ten", () => {
    sizeHost(1032, 632); // the 1200x800 canvas fits at 75 %
    editor.zoomBy(1);
    expect(editor.zoom).toBeCloseTo(1.1);
    editor.zoomBy(-1);
    expect(editor.zoom).toBeCloseTo(1);
    editor.zoomBy(-3);
    expect(editor.zoom).toBeCloseTo(0.75); // not below the full canvas
    editor.zoomBy(1);
    expect(editor.zoom).toBeCloseTo(0.8);
    editor.zoomBy(-1);
    expect(editor.zoom).toBeCloseTo(0.75);
    editor.zoomBy(10);
    editor.setMap(new CityMap());
    expect(editor.zoom).toBe(1); // a new map at the normal size
  });

  it("zooms out to the full canvas, hiding shapes smaller than 5 px on screen", () => {
    sizeHost(632, 432); // the 1200x800 canvas fits at half size
    drawStreet();
    editor.setStreetWidth(editor.map.streets[0], 8);
    const shown = () => host.querySelectorAll('[data-street="1"]').length;
    zoomBy(-2);
    expect(editor.zoom).toBeCloseTo(0.8); // 6.4 px wide on screen
    expect(shown()).toBeGreaterThan(0);
    zoomBy(-10);
    expect(editor.zoom).toBeCloseTo(0.5); // 4 px wide: hidden, label too
    expect(svgSize()).toEqual([600, 400]);
    expect(shown()).toBe(0);
    expect(host.querySelector("text.label")).toBeNull();
    expect(editor.map.streets).toHaveLength(1); // still in the map
  });

  it("a hidden street meets nothing: no gaps in the sides of streets it crosses", () => {
    sizeHost(632, 432);
    drawStreet(); // #1, 20 wide, along y = 50
    editor.map.addStreet([[100, 0], [100, 100]], [], 4); // #2 across it, 4 wide
    editor.redraw();
    const sides = () => host.querySelectorAll('g.sides polyline[data-street="1"]').length;
    expect(sides()).toBe(4); // a crossing at normal size, though thinner than 5 px
    expect(host.querySelectorAll(".junction")).not.toHaveLength(0);
    zoomBy(-1);
    expect(host.querySelectorAll('[data-street="2"]')).toHaveLength(0);
    expect(sides()).toBe(2);
    expect(host.querySelectorAll(".junction")).toHaveLength(0);
    zoomBy(1); // laid out anew: the shapes shown are not those last laid out
    expect(sides()).toBe(4);
    expect(host.querySelectorAll(".junction")).not.toHaveLength(0);
  });

  it("lays out anew a map changed since it was last drawn", () => {
    drawStreet(); // #1, along y = 50
    editor.map.addStreet([[100, 0], [100, 100]], [], 20); // #2 across it
    editor.redraw();
    const junctions = () => host.querySelectorAll(".junction").length;
    expect(junctions()).toBeGreaterThan(0);
    editor.moveControlPoint({ kind: "street", id: 2 }, 0, [100, 0], [600, 0]);
    editor.moveControlPoint({ kind: "street", id: 2 }, 1, [100, 100], [600, 20]);
    expect(junctions()).toBe(0);
    zoomBy(1);
    expect(junctions()).toBe(0);
  });

  it("shows a narrow street's label once zooming in makes it readable inside the street", () => {
    drawStreet(); // along y = 50
    editor.setStreetWidth(editor.map.streets[0], 8); // its label would be 6 px high on screen
    const label = () => host.querySelector("text.label");
    expect(label()).toBeNull();
    zoomBy(4);
    expect(label()).not.toBeNull();
    expect(Number(label()!.getAttribute("y"))).toBeCloseTo(50);
    expect(Number(label()!.getAttribute("font-size")) * editor.zoom).toBeGreaterThanOrEqual(8);
  });

  it("full canvas fills a workspace larger than the canvas", () => {
    sizeHost(2432, 1632);
    editor.zoomFull();
    expect(editor.zoom).toBeCloseTo(2);
    editor.zoomBy(-10);
    expect(editor.zoom).toBe(1); // not below the normal size
  });

  it("is a view only: the file keeps the normal size", () => {
    drawStreet();
    editor.zoomBy(2);
    expect(serializeMap(editor.map)).toContain('width="1200"');
  });

  /** The workspace scrolled to (left, top): its scroll kept as set (jsdom keeps none). */
  function scrollHost(left: number, top: number): void {
    const scroll: Record<string, number> = { scrollLeft: left, scrollTop: top };
    for (const name of Object.keys(scroll)) {
      Object.defineProperty(host, name, {
        configurable: true, get: () => scroll[name], set: (v: number) => { scroll[name] = v; },
      });
    }
  }
  const wheel = (deltaY: number, x: number, y: number, shiftKey = false) => {
    const e = new WheelEvent("wheel", { deltaY, clientX: x, clientY: y, shiftKey, bubbles: true, cancelable: true });
    host.querySelector("svg")!.dispatchEvent(e);
    return e;
  };

  it("zooms by the wheel around the mouse: the map point under it stays put", () => {
    sizeHost(400, 300);
    scrollHost(0, 0);
    // The mouse at (116, 66) in the workspace: map point (100, 50), past the 16 px padding.
    expect(wheel(-100, 116, 66).defaultPrevented).toBe(true);
    expect(editor.zoom).toBeCloseTo(1.1);
    expect((host.scrollLeft + 116 - 16) / editor.zoom).toBeCloseTo(100);
    expect((host.scrollTop + 66 - 16) / editor.zoom).toBeCloseTo(50);
    wheel(100, 116, 66);
    expect(editor.zoom).toBeCloseTo(1);
    expect(host.scrollLeft).toBeCloseTo(0);
  });

  it("adds up small wheel travels to whole steps; leaves Shift+wheel to the browser", () => {
    wheel(-40, 0, 0);
    expect(editor.zoom).toBe(1);
    wheel(-60, 0, 0);
    expect(editor.zoom).toBeCloseTo(1.1);
    expect(wheel(-100, 0, 0, true).defaultPrevented).toBe(false);
    expect(editor.zoom).toBeCloseTo(1.1);
  });

  it("pans by the middle button, or the left while Space is held, a drawing keeping its points", () => {
    scrollHost(50, 50);
    editor.streetClick(10, 10);
    const svg = host.querySelector("svg")!;
    const press = (button: number) =>
      svg.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button, clientX: 100, clientY: 100 }));
    const moveAndRelease = () => {
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: 60, clientY: 70 }));
      document.dispatchEvent(new MouseEvent("mouseup", {}));
    };
    press(1);
    moveAndRelease();
    expect([host.scrollLeft, host.scrollTop]).toEqual([90, 80]);
    editor.holdSpace(true);
    press(0);
    moveAndRelease();
    host.querySelector("svg")!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, clientX: 60, clientY: 70 }));
    editor.holdSpace(false);
    expect([host.scrollLeft, host.scrollTop]).toEqual([130, 110]);
    expect(editor.tool).toBe("street");
    expect(editor.pending).toEqual([[10, 10]]);
    expect(editor.map.streets).toEqual([]);
  });
});

describe("Esc", () => {
  it("cancels the drawing first, then returns to the Select tool", () => {
    editor.streetClick(10, 10);
    editor.cancel();
    expect(editor.pending).toEqual([]);
    expect(editor.tool).toBe("street");
    editor.cancel();
    expect(editor.tool).toBe("select");
  });
});

describe("Merging", () => {
  function ctrlClick(el: Element): void {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, ctrlKey: true, button: 0 }));
  }
  const street = (id: number) => host.querySelector(`g.fills polygon[data-street="${id}"]`)!;

  it("picks several ways by Ctrl+click, without handles; sets their width at once", async () => {
    editor.map.addStreet([[0, 50], [200, 50]]);
    editor.map.addStreet([[300, 50], [500, 50]]);
    editor.tool = "select";
    street(1).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    ctrlClick(street(2));
    expect(editor.selection).toEqual(
      { kind: "multi", refs: [{ kind: "street", id: 1 }, { kind: "street", id: 2 }] });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(0);
    expect(host.querySelectorAll("polygon.selected")).toHaveLength(2);
    rightClick(street(2));
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Set width…", "Merge"]);
    vi.spyOn(editor, "ask").mockResolvedValue("12");
    menuButtons()[0].click();
    await settle();
    expect(editor.map.streets.map((s) => s.width)).toEqual([12, 12]);
    expect(editor.canUndo).toBe(true);
    editor.undo();
    expect(editor.map.streets.map((s) => s.width)).toEqual([20, 20]);

    editor.tool = "select";
    ctrlClick(street(1));
    ctrlClick(street(2));
    ctrlClick(street(1)); // out again: street 2 alone, with handles
    expect(editor.selection).toEqual({ kind: "street", id: 2 });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(3);
  });

  it("splits a curve or polyline into its pieces, all at once", () => {
    const curve = editor.map.addStreet([[0, 0], [100, 0], [200, 100], [300, 100]], [1, 2]); // a curve
    const across = editor.map.addStreet([[150, -50], [150, 150]]); // #2, over #1
    passOver(editor.map, across, curve);
    editor.map.addStreet([[400, 0], [500, 0]]); // #3, straight: no Split
    editor.tool = "select";
    rightClick(street(3));
    expect(menuButtons().map((b) => b.textContent)).not.toContain("Split");
    rightClick(street(1));
    menuButtons().find((b) => b.textContent === "Split")!.click();
    expect(editor.map.streets.map((s) => s.id)).toEqual([1, 2, 3, 4]);
    const [first, , , second] = editor.map.streets;
    expect(first).toMatchObject({ points: [[0, 0], [100, 0], [150, 50]], controls: [1], name: "Street #1" });
    expect(second).toMatchObject({ points: [[150, 50], [200, 100], [300, 100]], controls: [1], name: "Street #1" });
    // Both pieces meet the street across where the curve did: under it.
    expect([meet(first, across), meet(second, across)]).toEqual([across.id, across.id]);
    // A piece of one control has no Split.
    rightClick(street(4));
    expect(menuButtons().map((b) => b.textContent)).not.toContain("Split");
    editor.undo();
    expect(editor.map.streets).toHaveLength(3);
  });

  it("merges streets into the first picked, offering their names", () => {
    editor.map.addStreet([[0, 50], [200, 50]]);
    editor.map.addStreet([[300, 150], [300, 300]]);
    const across = editor.map.addStreet([[250, 250], [350, 250]]); // #3, over #2
    passOver(editor.map, across, editor.map.getStreet(2)!);
    editor.map.getStreet(2)!.name = "High Street";
    editor.tool = "select";
    ctrlClick(street(1));
    ctrlClick(street(2));
    rightClick(street(1));
    menuButtons()[1].click();
    expect(editor.map.streets.map((s) => s.id)).toEqual([1, 3]);
    // On to the corner (300,50), rounded by an arc of 1.5 widths (30): from (270,50) to (300,80).
    const merged = editor.map.streets[0];
    expect(merged.controls).toEqual([3, 4]);
    expect(merged.points.slice(0, 3)).toEqual([[0, 50], [200, 50], [270, 50]]);
    expect(merged.points.slice(5).map(([x, y]) => [x, Math.round(y)]))
      .toEqual([[300, 80], [300, 150], [300, 300]]);
    expect(meet(merged, across)).toBe(across.id); // still under it
    // The names menu.
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Street #1", "High Street", "Other…"]);
    menuButtons()[1].click();
    expect(editor.map.streets[0].name).toBe("High Street");
    editor.undo(); // the merge and its name at once
    expect(editor.map.streets).toHaveLength(3);
  });

  it("merges only ways of one kind and width", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.map.addStreet([[0, 50], [200, 50]]);
    editor.map.addRailway([[300, 50], [500, 50]]);
    editor.map.addStreet([[0, 150], [200, 150]], [], 8);
    const ref = (id: number) => ({ kind: "street", id }) as const;
    expect(editor.mergeRefusal([ref(1), ref(2)])).toContain("of one kind");
    expect(editor.mergeRefusal([ref(1), ref(3)])).toContain("equal width");
    editor.merge([ref(1), ref(3)]);
    expect(alert).toHaveBeenCalledOnce();
    expect(editor.map.streets).toHaveLength(3);
  });

  it("merges quays of one shoreline along it, over the gap between them", async () => {
    editor.map.addWaterway([[0, 200], [600, 200]]); // banks at y 190 and 210
    editor.tool = "fringe";
    editor.fringeClick(50, 190);
    editor.fringeClick(200, 190);
    editor.fringeClick(400, 190);
    editor.fringeClick(550, 190);
    editor.fringeClick(300, 210); // the other bank
    editor.fringeClick(500, 210);
    const [a, b, c] = editor.map.fringes.map((f) => ({ kind: "fringe", id: f.id }) as const);
    expect(editor.mergeRefusal([a, c])).toContain("same shoreline");
    vi.spyOn(editor, "ask").mockResolvedValue("Long Quay");
    editor.merge([b, a]);
    expect(editor.map.fringes).toHaveLength(2);
    const waters = editor.map.roads().filter(isWater);
    const [shore] = fringeShores(editor.map.fringes[0], shoreRuns(waters), waters);
    const xs = shore.map(([x]) => x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([50, 550]);
    menuButtons().at(-1)!.click(); // Other…
    await settle();
    expect(editor.map.fringes[0].name).toBe("Long Quay");
  });

  it("keeps the quays of waterways merged where they were", () => {
    editor.map.addWaterway([[0, 200], [290, 200]]); // banks at y 190 and 210
    editor.map.addWaterway([[600, 200], [310, 200]]); // drawn right to left
    editor.tool = "fringe";
    editor.fringeClick(50, 190);
    editor.fringeClick(200, 190);
    editor.fringeClick(100, 210);
    editor.fringeClick(250, 210);
    editor.fringeClick(400, 210); // on the second canal
    editor.fringeClick(550, 210);
    const where = () => {
      const waters = editor.map.shores();
      return editor.map.fringes.map((f) => {
        const [shore] = fringeShores(f, shoreRuns(waters), waters);
        const xs = shore.map(([x]) => Math.round(x));
        return [Math.min(...xs), Math.max(...xs), Math.round(shore[0][1])];
      });
    };
    const before = where();
    expect(before).toEqual([[50, 200, 190], [100, 250, 210], [400, 550, 210]]);
    editor.tool = "select";
    vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.merge([{ kind: "street", id: 1 }, { kind: "street", id: 2 }]);
    expect(editor.map.streets).toHaveLength(1);
    expect(editor.map.fringes.map((f) => [f.from.water, f.to.water])).toEqual([[1, 1], [1, 1], [1, 1]]);
    expect(where()).toEqual(before);
  });

  it("keeps the quays of a waterway split where they were, on its pieces", () => {
    editor.map.addWaterway([[0, 200], [300, 200], [600, 200]]); // banks at y 190 and 210
    editor.tool = "fringe";
    editor.fringeClick(50, 190);
    editor.fringeClick(550, 190); // across the point it is split at
    editor.fringeClick(100, 210);
    editor.fringeClick(250, 210); // on the first piece only
    const where = () => {
      const waters = editor.map.shores();
      return editor.map.fringes.map((f) => {
        const xs = fringeShores(f, shoreRuns(waters), waters).flat().map(([x]) => Math.round(x));
        return [Math.min(...xs), Math.max(...xs)];
      });
    };
    const before = where();
    expect(before).toEqual([[50, 550], [100, 250]]);
    editor.split(editor.map.streets[0]);
    expect(editor.map.streets).toHaveLength(2);
    // The new piece is #4: the quays are #2 and #3. The upper bank's quay runs right to left.
    expect(editor.map.fringes.map((f) => [f.from.water, f.to.water])).toEqual([[4, 1], [1, 1]]);
    expect(where()).toEqual(before);
  });

  it("closes a polyline, its seam moved as one point, not merged; opens it again", () => {
    editor.tool = "polyline";
    for (const [x, y] of [[0, 0], [0, 100], [100, 100], [100, 0]]) editor.curveClick(x, y);
    editor.finishDrawing();
    const s = editor.map.streets[0];
    editor.close(s);
    expect(s.closed).toBe(true);
    expect(s.points).toEqual([[0, 0], [0, 100], [100, 100], [100, 0], [0, 0]]);
    // Its handles: the points but the repeated start, and the centre of those.
    expect(editor.controlPoints({ kind: "street", id: s.id })).toEqual([[0, 0], [0, 100], [100, 100], [100, 0], [50, 50]]);
    editor.moveControlPoint({ kind: "street", id: s.id }, 0, [0, 0], [10, -10]);
    expect(s.points[0]).toEqual([10, -10]);
    expect(s.points.at(-1)).toEqual([10, -10]);
    expect(parseMap(serializeMap(editor.map)).streets[0].closed).toBe(true);
    // No ends to merge at.
    vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.streetClick(300, 0);
    editor.streetClick(400, 0);
    expect(editor.mergeRefusal([{ kind: "street", id: s.id }, { kind: "street", id: 2 }])).not.toBeNull();
    editor.open(s);
    expect(s.closed).toBeUndefined();
    expect(s.points).toEqual([[10, -10], [0, 100], [100, 100], [100, 0]]);
  });
});

describe("Deleting", () => {
  function press(el: Element): void {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  }

  beforeEach(() => {
    drawStreet(); // (0,50)-(200,50), id 1
    editor.streetClick(100, 0);
    editor.streetClick(100, 200); // id 2, crosses id 1
    editor.tool = "select";
  });

  it("deletes a street selected by a click", () => {
    press(host.querySelector('g.street polygon[data-street="2"]')!);
    expect(editor.selection).toEqual({ kind: "street", id: 2 });
    expect(host.querySelector('polygon[data-street="2"]')!.classList.contains("selected"))
      .toBe(true);

    editor.deleteSelected();
    expect(editor.map.streets.map((s) => s.id)).toEqual([1]);
    expect(editor.selection).toBeNull();
    expect(host.querySelector(".junction")).toBeNull();
  });

  it("deletes a street from its context menu", () => {
    rightClick(host.querySelector('g.street polygon[data-street="1"]')!);
    menuButtons().find((b) => b.textContent === "Delete street")!.click();
    expect(editor.map.streets.map((s) => s.id)).toEqual([2]);
  });

  it("does not delete names or junctions", () => {
    press(host.querySelector(".junction")!);
    editor.deleteSelected();
    editor.select({ kind: "label", of: "street", id: 1 });
    editor.deleteSelected();
    expect(editor.map.streets).toHaveLength(2);
  });
});

describe("Undo", () => {
  it("undoes and redoes changes in order", () => {
    expect([editor.canUndo, editor.canRedo]).toEqual([false, false]);
    drawStreet();
    const s = editor.map.streets[0];
    editor.setName(s, "Main");
    editor.setStreetWidth(editor.map.streets[0], 8);

    editor.undo();
    expect(editor.map.streets[0]).toMatchObject({ name: "Main", width: 20 });
    editor.undo();
    expect(editor.map.streets[0].name).toBe("Street #1");
    expect(host.querySelector("text.label")?.textContent).toBe("Street #1");
    editor.undo();
    expect(editor.map.streets).toEqual([]);
    expect(editor.canUndo).toBe(false);
    editor.undo(); // nothing left: no effect
    expect(editor.map.streets).toEqual([]);

    editor.redo();
    editor.redo();
    expect(editor.map.streets[0]).toMatchObject({ name: "Main", width: 20 });
    expect(editor.canRedo).toBe(true);
  });

  it("undoes deleting a street with its bridges", () => {
    drawStreet();
    editor.streetClick(100, 0);
    editor.streetClick(100, 200);
    const [a, b] = editor.map.streets;
    editor.setLayers(editor.junctions[0], [[b.id], [a.id]]);
    expect(a.meetings).toEqual([{ with: b.id, at: 0, upper: b.id }]); // kept by the earlier street
    editor.select({ kind: "street", id: b.id });
    editor.deleteSelected();
    expect(editor.map.streets[0].meetings).toBeUndefined();

    editor.undo();
    expect(editor.map.streets[0].meetings).toEqual([{ with: b.id, at: 0, upper: b.id }]);
  });

  it("forgets redo after a new change, and all history with a new map", () => {
    drawStreet();
    editor.undo();
    editor.streetClick(0, 0);
    editor.streetClick(50, 0);
    expect(editor.canRedo).toBe(false);

    editor.setMap(new CityMap());
    expect([editor.canUndo, editor.canRedo]).toEqual([false, false]);
  });
});

describe("Street label", () => {
  function label(): Element {
    return host.querySelector("text.label")!;
  }

  function clickLabel(): void {
    label().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }

  function nameEditor(): HTMLInputElement | null {
    return document.querySelector<HTMLInputElement>("input.name-editor");
  }

  function key(el: Element, k: string): void {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  }

  beforeEach(() => {
    drawStreet();
    // A street just drawn opens its name editor: closed here, its name kept.
    expect(nameEditor()?.value).toBe("Street #1");
    closeNameEditor();
    editor.tool = "select";
  });

  afterEach(() => nameEditor()?.remove());

  it("opens its name editor when its street is drawn, over the label", () => {
    nameEditor()?.remove();
    editor.tool = "street";
    editor.streetClick(100, 300);
    editor.streetClick(400, 300);
    expect(editor.selection).toEqual({ kind: "label", of: "street", id: 2 });
    const input = nameEditor()!;
    expect(input.value).toBe("Street #2");
    input.value = "Elm";
    key(input, "Enter");
    expect(editor.map.streets[1].name).toBe("Elm");
  });

  it("stays open through the second click of a double click that finished the drawing, starting nothing", () => {
    nameEditor()?.remove();
    const svg = { dispatchEvent: (e: Event) => host.querySelector("svg")!.dispatchEvent(e) }; // drawn anew at each change
    /** A press and click at (x, y), the detail-th of a run of clicks; the press's default action not prevented moves focus away. */
    function click(x: number, y: number, detail = 1): void {
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: x, clientY: y, detail });
      svg.dispatchEvent(down);
      if (!down.defaultPrevented) (document.activeElement as HTMLElement | null)?.blur();
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: x, clientY: y }));
      svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y, detail }));
    }
    editor.tool = "park";
    click(100, 100); click(300, 100); click(300, 300);
    click(100, 100); click(100, 100, 2); // closed on its first vertex by a double click
    svg.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 100, clientY: 100 }));
    expect(editor.map.parks).toHaveLength(1);
    expect(nameEditor()?.value).toBe("Park #1");
    expect(document.activeElement).toBe(nameEditor());
    closeNameEditor();

    editor.tool = "landmark";
    click(400, 400); click(400, 400, 2);
    expect(editor.map.landmarks).toHaveLength(1);
    expect(document.activeElement).toBe(nameEditor());
  });

  it("opens no name editor for a nameless object drawn: a railway", () => {
    editor.tool = "railway";
    editor.curveClick(100, 300);
    editor.curveClick(400, 300);
    editor.finishDrawing();
    expect(editor.map.streets[1].type).toBe("railway");
    expect(nameEditor()).toBeNull();
  });

  it("is selected with its street when clicked, and edited in place when double-clicked", () => {
    clickLabel();
    expect(editor.selection).toEqual({ kind: "street", id: 1 });
    expect(nameEditor()).toBeNull();
    doubleClick(label());
    expect(editor.selection).toEqual({ kind: "label", of: "street", id: 1 });
    expect(label().classList.contains("selected")).toBe(true);
    const input = nameEditor()!;
    expect(input.value).toBe("Street #1");

    input.value = "  Broadway ";
    key(input, "Enter");
    expect(nameEditor()).toBeNull();
    expect(editor.map.streets[0].name).toBe("Broadway");
    expect(label().textContent).toBe("Broadway");
  });

  it("is not edited by a double click on its street, nor on a handle of it", () => {
    doubleClick(host.querySelector("g.street polygon")!);
    expect(nameEditor()).toBeNull();
    expect(editor.selection).toEqual({ kind: "street", id: 1 });
    doubleClick(host.querySelector("circle.handle")!);
    expect(nameEditor()).toBeNull();
  });

  it("keeps the name when editing is cancelled", () => {
    doubleClick(label());
    nameEditor()!.value = "Other";
    key(nameEditor()!, "Escape");
    expect(editor.map.streets[0].name).toBe("Street #1");
  });

  it("makes the street nameless when left empty, and gets a name by Rename", () => {
    doubleClick(label());
    nameEditor()!.value = "  ";
    nameEditor()!.blur();
    expect(nameEditor()).toBeNull();
    expect(editor.map.streets[0].name).toBe("");
    expect(host.querySelector("text.label")).toBeNull();

    rightClick(host.querySelector("g.street polygon")!);
    // Nameless, it has no Label submenu.
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Properties…", "Rename…", "Delete street"]);
    clickItem("Rename…");
    nameEditor()!.value = "Elm";
    key(nameEditor()!, "Enter");
    expect(editor.map.streets[0].name).toBe("Elm");
    expect(label().textContent).toBe("Elm");
  });

  it("is not edited in the street tool", () => {
    editor.tool = "street";
    doubleClick(label());
    expect(nameEditor()).toBeNull();
  });

  it("moves along the street, in Layout only", () => {
    editor.dirty = false;
    editor.moveLabel({ kind: "street", id: 1 }, 150, 80);
    expect(editor.map.streets[0].labels[0]).toBe(0.5); // not in Draw
    expect(editor.dirty).toBe(false);
    editor.setMode("layout");
    editor.moveLabel({ kind: "street", id: 1 }, 150, 80);
    expect(editor.map.streets[0].labels[0]).toBeCloseTo(0.75);
    expect(Number(label().getAttribute("x"))).toBeCloseTo(150);
    expect(editor.dirty).toBe(true);
  });
});

describe("Points deleted and inserted", () => {
  /** The mouse over handle `index` of the selected object, then Delete. */
  function deleteAt(index: number): void {
    host.querySelector(`circle.handle[data-handle="${index}"]`)!
      .dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    editor.deleteSelected();
  }

  /** A double click at map (x, y) on the element (the view maps window px 1:1). */
  function doubleClickAt(el: Element, x: number, y: number): void {
    for (const detail of [1, 2]) {
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail, clientX: x, clientY: y }));
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    }
  }

  it("Delete over a handle deletes a line's point, not the line; an end takes its segment; at least 2 stay", () => {
    const s = editor.map.addStreet([[0, 0], [100, 0], [200, 100], [300, 100]], [1, 2]);
    editor.tool = "select";
    editor.select({ kind: "street", id: s.id });
    deleteAt(1);
    expect(editor.map.streets[0]).toMatchObject({ points: [[0, 0], [200, 100], [300, 100]], controls: [1] });
    deleteAt(2);
    expect(editor.map.streets[0]).toMatchObject({ points: [[0, 0], [200, 100]], controls: [] });
    let told = "";
    editor.tell = (m) => { told = m; };
    deleteAt(0);
    expect(editor.map.streets[0].points).toHaveLength(2);
    expect(told).toBe(FEW_POINTS_MESSAGE);
    editor.undo();
    expect(editor.map.streets[0].points).toHaveLength(3);
    // Not over a handle: the street itself goes.
    editor.select({ kind: "street", id: s.id });
    host.querySelector("rect.land")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    editor.deleteSelected();
    expect(editor.map.streets).toHaveLength(0);
  });

  it("a double click on the selected line puts a point in: a corner on a straight one, one undo step", () => {
    const s = editor.map.addStreet([[0, 100], [400, 100]]);
    editor.redraw();
    editor.tool = "select";
    editor.select({ kind: "street", id: s.id });
    doubleClickAt(host.querySelector("g.street polygon")!, 150, 104);
    expect(editor.map.streets[0]).toMatchObject({ points: [[0, 100], [150, 100], [400, 100]], controls: [] });
    editor.undo();
    expect(editor.map.streets[0].points).toHaveLength(2);
  });

  it("a polygon's vertex deleted and one inserted on its outline; a district's shared ones in both", () => {
    const left = editor.map.addDistrict([[0, 0], [200, 0], [200, 100], [200, 200], [0, 200]]);
    editor.map.addDistrict([[200, 0], [400, 0], [400, 200], [200, 200], [200, 100]]);
    editor.redraw();
    editor.tool = "select";
    editor.select({ kind: "district", id: left.id });
    deleteAt(2); // (200, 100), shared
    expect(editor.map.districts.map((d) => d.points.length)).toEqual([4, 4]);
    expect(editor.map.districts[1].points).not.toContainEqual([200, 100]);
    // Put back on the shared edge: in both.
    editor.insertPoint({ kind: "district", id: left.id }, [203, 60]);
    expect(editor.map.districts[0].points).toEqual([[0, 0], [200, 0], [200, 60], [200, 200], [0, 200]]);
    expect(editor.map.districts[1].points).toEqual([[200, 0], [400, 0], [400, 200], [200, 200], [200, 60]]);
    // A park: a double click inside, far from the outline, puts none in.
    const park = editor.map.addPark([[500, 0], [700, 0], [700, 200], [500, 200]]);
    editor.redraw();
    editor.select({ kind: "park", id: park.id });
    doubleClickAt(host.querySelector(`[data-park="${park.id}"]`)!, 600, 100);
    expect(editor.map.parks[0].points).toHaveLength(4);
    doubleClickAt(host.querySelector(`[data-park="${park.id}"]`)!, 600, 3);
    expect(editor.map.parks[0].points).toEqual([[500, 0], [600, 0], [700, 0], [700, 200], [500, 200]]);
  });

  it("a selected district: a double click near its border, on what lies under it, puts a point in", () => {
    const d = editor.map.addDistrict([[0, 0], [200, 0], [200, 200], [0, 200]]);
    editor.redraw();
    editor.tool = "select";
    editor.select({ kind: "district", id: d.id });
    doubleClickAt(host.querySelector("rect.land")!, 100, 5);
    expect(editor.selection).toEqual({ kind: "district", id: d.id });
    expect(editor.map.districts[0].points).toEqual([[0, 0], [100, 0], [200, 0], [200, 200], [0, 200]]);
    // Farther off, the click is the land's: the district is no longer selected.
    doubleClickAt(host.querySelector("rect.land")!, 100, 100);
    expect(editor.map.districts[0].points).toHaveLength(5);
    expect(editor.selection).toBeNull();
  });

  it("a seashore's shoreline: inner points deleted and inserted as a curve's; its ends on the canvas edge not deleted", () => {
    editor.map.width = 800;
    editor.map.height = 600;
    const sea = editor.map.addSea([[0, 300], [200, 250], [400, 350], [600, 250], [800, 300]], true, []);
    editor.redraw();
    editor.tool = "select";
    editor.select({ kind: "sea", id: sea.id });
    let told = "";
    editor.tell = (m) => { told = m; };
    deleteAt(0);
    deleteAt(4);
    expect(editor.map.seas[0].points).toHaveLength(5);
    expect(told).toBe(FIXED_POINT_MESSAGE);
    deleteAt(2);
    expect(editor.map.seas[0].points).toEqual([[0, 300], [200, 250], [600, 250], [800, 300]]);
    expect(editor.insertPoint({ kind: "sea", id: sea.id }, [400, 255])).toBe(true);
    expect(editor.map.seas[0].points).toEqual([[0, 300], [200, 250], [400, 250], [600, 250], [800, 300]]);
  });

  it("a network railway: its points deleted and inserted, but not its end at the station", () => {
    const station = editor.map.addStation([[100, 100], [200, 100], [200, 140], [100, 140]], 1);
    const r = editor.map.addRailway([[100, 120], [0, 120], [-100, 200]]);
    station.railways.push(r.id);
    editor.redraw();
    editor.tool = "select";
    editor.select({ kind: "station", id: station.id });
    // Handles: the station's 4 corners, then the railway's points but its attached end, then the centre.
    deleteAt(4); // the railway's point (0, 120)
    expect(editor.map.streets[0].points).toEqual([[100, 120], [-100, 200]]);
    let told = "";
    editor.tell = (m) => { told = m; };
    deleteAt(4); // its free end: 2 points stay
    expect(told).toBe(FEW_POINTS_MESSAGE);
    expect(editor.map.streets[0].points).toHaveLength(2);
    // A double click on the railway puts a point into it; the attached end is never deleted.
    editor.insertPoint({ kind: "street", id: r.id }, [0, 160]);
    const [start, inserted, end] = editor.map.streets[0].points;
    expect([start, end]).toEqual([[100, 120], [-100, 200]]);
    expect(inserted[0]).toBeCloseTo(0);
    expect(inserted[1]).toBeCloseTo(160);
    editor.deletePoint({ kind: "street", id: r.id }, 0);
    expect(told).toBe(FIXED_POINT_MESSAGE);
    expect(editor.map.streets[0].points[0]).toEqual([100, 120]);
    // A station's corner stands for no point: Delete there deletes the network.
    deleteAt(0);
    expect([editor.map.stations.length, editor.map.streets.length]).toEqual([0, 0]);
  });

  it("a box shape has no points to delete: Delete over a corner deletes the building", () => {
    const b = editor.map.addBuilding("rectangle", [[0, 0], [100, 0], [100, 60], [0, 60]]);
    editor.tool = "select";
    editor.select({ kind: "building", id: b.id });
    deleteAt(0);
    expect(editor.map.buildings).toHaveLength(0);
  });
});

describe("Junction", () => {
  beforeEach(() => {
    drawStreet(); // (0,50)-(200,50)
    editor.streetClick(100, 0);
    editor.streetClick(100, 200);
    closeNameEditor();
    editor.tool = "select";
  });

  function junction(): Element {
    return host.querySelector(".junction")!;
  }

  it("is selected by a click", () => {
    junction().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.selection).toEqual({ kind: "junction", ids: [1, 2] });
    expect(junction().classList.contains("selected")).toBe(true);

    host.querySelector("rect.land")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.selection).toBeNull();
  });

  it("has its layers arranged from the context menu", () => {
    const [a, b] = editor.map.streets;
    a.name = "Main";
    b.name = "High";
    rightClick(junction());
    const labels = () => menuButtons().map((btn) => btn.textContent);
    const checked = () => menuButtons().findIndex((btn) => btn.classList.contains("checked"));
    expect(labels()).toEqual(["Arrange layers", "All crossing at the same level", "Main over High", "High over Main",
      "Roundabout", "Cloverleaf: Main over High", "Cloverleaf: High over Main"]);
    expect(checked()).toBe(1);

    menuButtons()[3].click();
    expect(meet(a, b)).toBe(b.id);
    expect(a.meetings).toEqual([{ with: b.id, at: 0, upper: b.id }]); // kept by the earlier street
    expect(editor.dirty).toBe(true);
    rightClick(junction());
    expect(checked()).toBe(3);

    menuButtons()[1].click();
    expect(a.meetings).toBeUndefined(); // the default: nothing kept
  });

  const item = (label: string) => menuButtons().find((b) => b.textContent === label)!;
  beforeEach(() => {
    editor.map.streets[0].name = "Main";
    editor.map.streets[1].name = "High";
  });

  it("may be a roundabout: a crossing, kept by the earlier street, saved with it", () => {
    const [a, b] = editor.map.streets;
    rightClick(junction());
    item("Roundabout").click();
    expect(a.meetings).toEqual([{ with: b.id, at: 0, upper: null, interchange: "roundabout" }]);
    expect(host.querySelectorAll('g.fills polygon[data-interchange="1:2:0"]')).toHaveLength(2); // ring and lawn
    expect(host.querySelector('g.sides polyline[data-interchange="1:2:0"]')).not.toBeNull();
    expect(parseMap(serializeMap(editor.map)).streets[0].meetings).toEqual(a.meetings);
    // Its ring is a part of its junction: a click selects the junction, a right-click opens its menu.
    host.querySelector('[data-interchange="1:2:0"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.selection).toEqual({ kind: "junction", ids: [1, 2] });
    rightClick(host.querySelector('[data-interchange="1:2:0"]')!);
    expect(item("Roundabout").classList.contains("checked")).toBe(true);
    item("Main over High").click(); // other layers: no interchange
    expect(a.meetings).toEqual([{ with: b.id, at: 0, upper: a.id }]);
    expect(host.querySelector("[data-interchange]")).toBeNull();
    editor.undo();
    expect(editor.map.streets[0].meetings![0].interchange).toBe("roundabout");
    // Deleting a street of it drops it.
    editor.select({ kind: "street", id: 2 });
    editor.deleteSelected();
    expect(editor.map.streets[0].meetings).toBeUndefined();
  });

  it("may be a cloverleaf: a bridge, its ramps selected by a click, its loops resized by its handle", () => {
    const [a, b] = editor.map.streets;
    rightClick(junction());
    item("Cloverleaf: High over Main").click();
    expect(meet(a, b)).toBe(b.id);
    expect(a.meetings).toEqual([{ with: b.id, at: 0, upper: b.id, interchange: "cloverleaf" }]);
    const ramps = host.querySelectorAll('g.fills polygon[data-interchange="1:2:0"]');
    expect(ramps).toHaveLength(8);
    ramps[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.selection).toEqual({ kind: "interchange", key: "1:2:0" });
    expect(host.querySelector('polygon[data-interchange="1:2:0"].selected')).not.toBeNull();
    const handle = host.querySelector("circle.interchange-handle")!;
    const [x, y] = [Number(handle.getAttribute("cx")), Number(handle.getAttribute("cy"))];
    const press = (type: string, px: number, py: number, target: EventTarget) => target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: px, clientY: py, button: 0 }));
    press("mouseup", 0, 0, document); // a drag an earlier test's editor began, listening on the document, ends
    press("mousedown", x, y, handle);
    press("mousemove", x + 50, y + 50, document);
    press("mouseup", x + 50, y + 50, document);
    const least = 2 * a.width;
    expect(a.meetings![0].radius).toBeGreaterThan(least);
    expect(parseMap(serializeMap(editor.map)).streets[0].meetings![0].radius).toBeCloseTo(a.meetings![0].radius!);
    press("mousedown", x + 50, y + 50, host.querySelector("circle.interchange-handle")!);
    press("mousemove", x - 500, y - 500, document); // no smaller than 2 widths
    press("mouseup", x - 500, y - 500, document);
    expect(a.meetings![0].radius).toBe(least);
    // The other bridge keeps it, and its size.
    rightClick(junction());
    expect(item("Cloverleaf: High over Main").classList.contains("checked")).toBe(true);
    item("Cloverleaf: Main over High").click();
    expect(a.meetings).toEqual([{ with: b.id, at: 0, upper: a.id, interchange: "cloverleaf", radius: least }]);
  });

  it("crosses another street with a cloverleaf's ramps as streets cross: side lines broken at both", () => {
    editor.map.streets = [];
    const a = editor.map.addStreet([[0, 500], [1000, 500]]);
    const b = editor.map.addStreet([[500, 0], [500, 1000]]);
    a.meetings = [{ with: b.id, at: 0, upper: b.id, interchange: "cloverleaf" }];
    // Through the first quarter's ramps, clear of both streets.
    const c = editor.map.addStreet([[540, 580], [760, 580]]);
    editor.redraw();
    const points = (el: Element) => (el.getAttribute("points") ?? "").trim().split(/\s+/)
      .map((p) => p.split(",").map(Number) as Point);
    // Its side lines, two whole ones without ramps, are broken where the ramps cross it.
    const sides = Array.from(host.querySelectorAll(`g.sides polyline[data-street="${c.id}"]`));
    expect(sides.length).toBeGreaterThan(2);
    // No ramp's side line runs inside it.
    const inside = ([x, y]: Point) => x > 545 && x < 755 && Math.abs(y - 580) < c.width / 2 - 1;
    const rampSides = Array.from(host.querySelectorAll("g.sides polyline[data-interchange]"));
    expect(rampSides.length).toBeGreaterThan(0);
    expect(rampSides.flatMap(points).filter(inside)).toEqual([]);
  });

  it("keeps a roundabout and a cloverleaf of a street with two others merged into one", () => {
    // Street 1 across; 2 and 3 down it, ending below it, merged into a U crossing it twice.
    const [a] = editor.map.streets; // (0,50)-(200,50); street 2 is (100,0)-(100,200)
    editor.map.getStreet(2)!.points = [[50, -100], [50, 200]];
    const c = editor.map.addStreet([[350, 200], [350, -100]]); // #3
    a.points = [[0, 50], [400, 50]];
    editor.redraw();
    const at = (id: number) => editor.junctions.find((j) => j.ways.some((w) => w.id === id))!;
    editor.setLayers(at(2), [[1, 2]], "roundabout");
    editor.setLayers(at(3), [[3], [1]], "cloverleaf");
    expect(host.querySelectorAll("[data-interchange]").length).toBeGreaterThan(0);
    editor.merge([{ kind: "street", id: 2 }, { kind: "street", id: c.id }]);
    const merged = editor.map.getStreet(2)!;
    expect(meet(a, merged, 0)).toBeNull();
    expect(meet(a, merged, 1)).toBe(merged.id);
    expect(a.meetings).toEqual([
      { with: 2, at: 0, upper: null, interchange: "roundabout" },
      { with: 2, at: 1, upper: 2, interchange: "cloverleaf" },
    ]);
    expect(new Set(Array.from(host.querySelectorAll("[data-interchange]"), (el) => el.getAttribute("data-interchange"))))
      .toEqual(new Set(["1:2:0", "1:2:1"]));
  });
});

describe("Junction of three ways", () => {
  // Down Street and Up Street cross at the middle of Mid River.
  beforeEach(() => {
    editor.map.addStreet([[0, 100], [400, 100]]).name = "Down Street"; // id 1
    editor.map.addStreet([[150, 0], [250, 200]]).name = "Up Street"; // id 2
    Object.assign(editor.map.addWaterway([[200, 0], [200, 200]]), { name: "Mid River", width: 40 }); // id 3
    editor.tool = "select";
  });

  const labels = () => menuButtons().map((btn) => btn.textContent);
  const checked = () => menuButtons().find((btn) => btn.classList.contains("checked"))?.textContent;

  it("is one junction, with its possible layers only: no crossing, one tunnel at most", () => {
    const areas = host.querySelectorAll(".junction");
    expect(new Set(Array.from(areas, (el) => el.getAttribute("data-ways")))).toEqual(
      new Set(["1 2 3"]));
    rightClick(areas[0]);
    expect(labels()).toEqual([
      "Arrange layers",
      "All crossing at the same level",
      "Down Street over Up Street over Mid River",
      "Down Street over Mid River over Up Street",
      "Up Street over Down Street over Mid River",
      "Up Street over Mid River over Down Street",
    ]);
    expect(menuButtons()[1].disabled).toBe(true);
    // By default the later street passes over the earlier one.
    expect(checked()).toBe("Up Street over Down Street over Mid River");
    expect(host.querySelectorAll('g.sides polyline[data-street="2"]')).toHaveLength(2);
  });

  it("draws a street in a tunnel under the bridge over it", () => {
    rightClick(host.querySelector(".junction")!);
    menuButtons().find((b) => b.textContent === "Up Street over Mid River over Down Street")!.click();
    const [down, up, river] = editor.map.roads();
    expect([meet(up, down), meet(river, down), meet(up, river)]).toEqual([up.id, river.id, up.id]);
    expect(host.querySelector('g.fills polygon[data-street="1"]')!.getAttribute("mask"))
      .toBe("url(#cut-mask-1)");
    expect(host.querySelector('g.fills polygon[data-street="2"]')!.hasAttribute("mask"))
      .toBe(false);
    // Each side of Down Street is dashed under the river, but not under Up Street.
    expect(host.querySelectorAll('g.tunnels [data-street="1"]')).toHaveLength(4);
    rightClick(host.querySelector(".junction")!);
    expect(checked()).toBe("Up Street over Mid River over Down Street");
  });

  it("is arranged in a dialog when asked so, and impossible layers are refused", async () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    const j = editor.junctions[0];
    editor.askLevels = async () => [3, 3, 1]; // both streets under the river: two tunnels
    await askLayers(editor, j);
    expect(alert).toHaveBeenCalledOnce();
    editor.askLevels = async (ways) => {
      expect(ways).toEqual([
        { name: "Down Street", level: 2 }, { name: "Up Street", level: 1 },
        { name: "Mid River", level: 3 }]);
      return [3, 1, 2];
    };
    await askLayers(editor, j);
    const [down, , river] = editor.map.roads();
    expect(meet(down, river)).toBe(river.id);
  });
});

describe("Junctions of the same pair", () => {
  it("are each arranged on their own", () => {
    // A river arching across Street #1 twice.
    const s1 = editor.map.addStreet([[0, 100], [400, 100]]); // id 1
    const river = editor.map.addWaterway([[50, 0], [200, 300], [350, 0]], [1]); // id 2
    editor.tool = "select";
    const places = host.querySelectorAll('.junction[data-ways="1 2"]');
    rightClick(places[0]);
    expect(labels()).toEqual(["Arrange layers", "All crossing at the same level", "Street #1 over Waterway #1",
      "Waterway #1 over Street #1"]);
    expect(menuButtons().map((b) => b.disabled)).toEqual([false, true, false, false]);
    const first = editor.junctionAt(places[0])!;
    menuButtons().find((b) => b.textContent === "Waterway #1 over Street #1")!.click();
    // A tunnel there only: the street still passes over the river at its other place.
    const n = pairJunctions(s1, river, editor.junctions).findIndex((j) => j.areas[0][0][0] === first.areas[0][0][0]);
    expect([meet(s1, river, n), meet(s1, river, 1 - n)]).toEqual([river.id, s1.id]);
  });

  function labels(): (string | null)[] {
    return menuButtons().map((btn) => btn.textContent);
  }
});

describe("Street control points", () => {
  beforeEach(() => {
    drawStreet(); // (0,50)-(200,50)
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
  });

  it("are shown on selection: ends and middle", () => {
    const handles = Array.from(host.querySelectorAll("circle.handle"))
      .map((c) => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))]);
    expect(handles).toEqual([[0, 50], [200, 50], [100, 50]]);
    expect(host.querySelectorAll("circle.handle.center")).toHaveLength(1);
  });

  it("move one end, the other stays", () => {
    const ref = { kind: "street", id: 1 } as const;
    expect(editor.moveControlPoint(ref, 1, [200, 50], [210, 90])).toBe(true);
    expect(editor.map.streets[0].points).toEqual([[0, 50], [210, 90]]);
    expect(editor.selection).toEqual(ref);
  });

  it("refuse to bring an end too close to the other", () => {
    expect(editor.moveControlPoint({ kind: "street", id: 1 }, 0, [0, 50], [195, 50])).toBe(false);
    expect(editor.map.streets[0].points).toEqual([[0, 50], [200, 50]]);
  });

  it("move the whole street with the middle one, its label too", () => {
    const before = Number(host.querySelector("text.label")!.getAttribute("y"));
    editor.moveControlPoint({ kind: "street", id: 1 }, 2, [100, 50], [110, 80]);
    expect(editor.map.streets[0]).toMatchObject({ points: [[10, 80], [210, 80]], labels: [0.5] });
    expect(Number(host.querySelector("text.label")!.getAttribute("y"))).toBe(before + 30);
  });
});

describe("Landmark", () => {
  beforeEach(() => {
    editor.tool = "landmark";
    editor.landmarkKind = "Architectural monument";
    editor.placeLandmark(100, 100);
  });

  it("is placed by a click and drawn as an icon over the streets", () => {
    expect(editor.map.landmarks[0]).toMatchObject({ kind: "Architectural monument", name: "Architectural monument #1", x: 100 });
    const icon = host.querySelector('g.landmark[data-landmark="1"]')!;
    expect(icon.parentElement!.getAttribute("class")).toBe("landmarks");
    expect(host.querySelector('text.label[data-landmark="1"]')?.textContent).toBe("Architectural monument #1");
  });

  it("is selected, moved with its label, and deleted", () => {
    editor.tool = "select";
    host.querySelector("g.landmark path")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.selection).toEqual({ kind: "landmark", id: 1 });
    expect(host.querySelector("g.landmark")!.classList.contains("selected")).toBe(true);
    expect(host.querySelector("circle.handle")).toBeNull();

    editor.moveControlPoint({ kind: "landmark", id: 1 }, 0, [0, 0], [5, -10]);
    const label = host.querySelector("text.label")!;
    expect([label.getAttribute("x"), label.getAttribute("y")]).toEqual(["105", "110"]);

    editor.deleteSelected();
    expect(editor.map.landmarks).toEqual([]);
  });

  it("keeps its label near it", () => {
    editor.setMode("layout");
    editor.moveLabel({ kind: "landmark", id: 1 }, 400, 100);
    expect(editor.map.landmarks[0]).toMatchObject({ labelDx: LANDMARK_LABEL_RANGE, labelDy: 0 });
    expect(editor.selection).toEqual({ kind: "label", of: "landmark", id: 1 });
  });

  it("has only Rename and Delete in its context menu; in Layout, its label's and the page's items", () => {
    rightClick(host.querySelector("g.landmark path")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Rename…", "Delete landmark"]);
    editor.setMode("layout");
    rightClick(host.querySelector("g.landmark path")!);
    expect(menuButtons().map((b) => b.textContent))
      .toEqual(["Automatic", "Always shown", "Hidden", "Border…", "Title…", "Scale bar…"]);
  });

  it("is hidden with its label while the page's icons are hidden; a text label and a building's label stay", () => {
    editor.landmarkKind = "Label";
    editor.placeLandmark(300, 300);
    const b = editor.map.addBuilding("rectangle", [[500, 500], [560, 500], [560, 540], [500, 540]]);
    b.icon = "Church";
    editor.setMode("layout");
    editor.select({ kind: "landmark", id: 1 });
    editor.dirty = false;
    editor.setShown("icons", false);
    expect(editor.map.shown.icons).toBe(false);
    expect(editor.dirty).toBe(true);
    expect(editor.selection).toBeNull();
    expect(host.querySelector('g.landmark[data-landmark="1"]')!.getAttribute("display")).toBe("none");
    expect(host.querySelector('text.label[data-landmark="1"]')).toBeNull();
    expect(host.querySelector('text.label[data-landmark="2"]')).not.toBeNull();
    expect(host.querySelector("path[data-building]")).toBeNull();
    expect(host.querySelector("text.label[data-building]")).not.toBeNull();
    // Saved as the whole-canvas page's setting: the landmark kept as data, not shown.
    const saved = parseMap(serializeMap(editor.map));
    expect([saved.shown.icons, saved.landmarks[0].name]).toEqual([false, "Architectural monument #1"]);
    editor.undo(); // one undo step
    expect(editor.map.shown.icons).toBe(true);
    expect(host.querySelector('text.label[data-landmark="1"]')).not.toBeNull();
    expect(host.querySelector("path[data-building]")).not.toBeNull();
  });
});

describe("Districts shown", () => {
  it("are hidden in Draw, with their labels, there only: not in the map, its file or Layout", () => {
    const d = editor.map.addDistrict([[0, 0], [300, 0], [300, 300], [0, 300]]);
    editor.redraw();
    const before = serializeMap(editor.map);
    editor.select({ kind: "label", of: "district", id: d.id });
    editor.setShown("districts", false);
    expect(editor.selection).toBeNull();
    expect(host.querySelector("g.districts")!.getAttribute("display")).toBe("none");
    expect(host.querySelector("text.label[data-district]")).toBeNull();
    expect(serializeMap(editor.map)).toBe(before);
    expect([editor.dirty, editor.canUndo]).toEqual([false, false]);
    editor.setMode("layout");
    expect(editor.isShown("districts")).toBe(true);
    expect(host.querySelector("text.label[data-district]")).not.toBeNull();
    editor.setMode("draw");
    expect(editor.isShown("districts")).toBe(false); // as left
  });

  it("and all else hidden in Layout on the whole-canvas page stay shown in Draw and on other pages", () => {
    editor.map.addDistrict([[0, 0], [300, 0], [300, 300], [0, 300]]);
    editor.map.border = { width: 10 };
    editor.map.title = { ...DEFAULT_TITLE };
    editor.map.scaleBar = { length: 200, vertical: "bottom", horizontal: "left" };
    editor.setMode("layout");
    editor.selectInBox([0, 0], [400, 400]);
    editor.newPage();
    editor.setPage(null);
    const hidden = () => ["path.border", "g.title", "g.scale-bar", "g.districts"]
      .map((s) => host.querySelector(s)!.getAttribute("display") === "none");
    for (const what of ["border", "title", "scaleBar", "districts", "icons"] as const) editor.setShown(what, false);
    expect(hidden()).toEqual([true, true, true, true]);
    expect(editor.map.pages[0].shown).toEqual(ALL_SHOWN);
    editor.setMode("draw");
    expect(hidden()).toEqual([false, false, false, false]);
    expect(editor.isShown("icons")).toBe(true);
    editor.setMode("layout");
    expect(hidden()).toEqual([true, true, true, true]);
  });

  it("nor does Draw take a label's mode from the whole-canvas page: every label is automatic there", () => {
    const park = editor.map.addPark([[100, 100], [300, 100], [300, 300], [100, 300]]);
    editor.setMode("layout");
    editor.setLabelMode({ kind: "park", id: park.id }, "hidden");
    const label = () => host.querySelector("text.label[data-park]");
    expect(label()).toBeNull();
    editor.setMode("draw");
    expect(label()).not.toBeNull();
    expect(serializeMap(editor.map)).toContain('data-label-mode="hidden"'); // the file: as the whole-canvas page
    editor.setMode("layout");
    expect(label()).toBeNull();
  });

  it("are hidden or shown in Layout on the active page only, one undo step", () => {
    editor.map.addDistrict([[0, 0], [300, 0], [300, 300], [0, 300]]);
    editor.setMode("layout");
    editor.selectInBox([0, 0], [400, 400]);
    editor.newPage(); // active
    editor.setShown("districts", false);
    expect([editor.map.pages[0].shown.districts, editor.map.shown.districts]).toEqual([false, true]);
    expect(editor.isShown("districts")).toBe(false);
    expect(host.querySelector("svg.page-picture g.districts")!.getAttribute("display")).toBe("none");
    editor.setPage(null); // the whole-canvas page: the map's own
    expect(editor.isShown("districts")).toBe(true);
    editor.setShown("icons", false);
    expect([editor.map.shown.icons, editor.map.pages[0].shown.icons]).toEqual([false, true]);
    editor.undo();
    expect(editor.map.shown.icons).toBe(true);
  });

  it("have an opacity of their own per page: Opacity… in their menu in Layout", async () => {
    const d = editor.map.addDistrict([[0, 0], [300, 0], [300, 300], [0, 300]]);
    d.name = "Old Town";
    const ref = { kind: "district" as const, id: d.id };
    editor.redraw();
    rightClick(host.querySelector("text.label[data-district]")!);
    expect(menuButtons().map((b) => b.textContent)).not.toContain("Opacity…"); // not in Draw
    closeContextMenu();
    editor.setMode("layout");
    editor.selectInBox([0, 0], [400, 400]);
    editor.newPage();
    let asked: FormField[] = [];
    let answer = ["false", "40"];
    editor.askForm = async (_, fields) => {
      asked = fields;
      return answer;
    };
    rightClick(host.querySelector("svg.page-picture text.label[data-district]")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Automatic", "Always shown", "Hidden", "Opacity…"]);
    clickItem("Opacity…");
    await vi.waitFor(() => expect(editor.map.pages[0].labels).toEqual([{ ref, opacity: 0.4 }]));
    // None of its own: the map's, the box checked.
    expect(asked.map((f) => f.value)).toEqual([true, Math.round(editor.map.style.districtOpacity * 100)]);
    expect(asked[1].disabledBy).toBe(0);
    expect(d.opacity).toBeUndefined(); // the master's unchanged
    expect(host.querySelector("svg.page-picture polygon.district")!.getAttribute("fill-opacity")).toBe("0.4");
    // The box checked again: none of its own on the page any more.
    answer = ["true", "40"];
    rightClick(host.querySelector("svg.page-picture text.label[data-district]")!);
    clickItem("Opacity…");
    await vi.waitFor(() => expect(editor.map.pages[0].labels).toEqual([]));
    expect(asked.map((f) => f.value)).toEqual([false, 40]);
    expect(host.querySelector("svg.page-picture polygon.district")!.getAttribute("fill-opacity"))
      .toBe(String(editor.map.style.districtOpacity));
    // On the whole-canvas page: the district's own, not taken by the partial page.
    editor.setPage(null);
    editor.setOpacity(ref, 0.7);
    expect(editor.map.districts[0].opacity).toBe(0.7);
    editor.setPage(1);
    expect(host.querySelector("svg.page-picture polygon.district")!.getAttribute("fill-opacity"))
      .toBe(String(editor.map.style.districtOpacity));
    editor.setPage(null);
    editor.setOpacity(ref, undefined);
    expect(editor.map.districts[0]).not.toHaveProperty("opacity");
    editor.undo();
    expect(editor.map.districts[0].opacity).toBe(0.7);
  });
});

describe("Selection box", () => {
  it("is the box dragged over the canvas, cut to it, shown until the selection changes", () => {
    editor.selectInBox([500, 350], [100.5, 50.5]);
    expect(editor.selectionBox).toEqual([100.5, 50.5, 500, 350]);
    expect(host.querySelector("rect.box-selection")?.getAttribute("width")).toBe("399.5");
    editor.select(null);
    expect(editor.selectionBox).toBeNull();
    expect(host.querySelector("rect.box-selection")).toBeNull();
  });
});

describe("Atlas pages", () => {
  const page = (labels: LabelOverride[]): Page => ({
    id: 1, name: "A", box: [0, 0, 400, 300], border: null, title: null, scaleBar: null, labels,
    shown: { ...ALL_SHOWN },
  });

  it("lose the label values of a deleted object; undo brings them back", () => {
    drawStreet();
    const park = editor.map.addPark([[200, 100], [300, 100], [300, 150], [200, 150]]);
    editor.map.pages = [page([{ ref: { kind: "park", id: park.id }, labelDx: 5 }])];
    editor.select({ kind: "park", id: park.id });
    editor.deleteSelected();
    expect(editor.map.pages[0].labels).toEqual([]);
    editor.undo();
    expect(editor.map.pages[0].labels).toHaveLength(1);
  });

  it("lose a street's label positions when it is split or merged, keeping its label mode", () => {
    editor.tool = "polyline";
    for (const [x, y] of [[0, 50], [100, 50], [100, 150]]) editor.curveClick(x, y);
    editor.finishDrawing();
    editor.map.pages = [page([{ ref: { kind: "street", id: 1 }, labels: [0.2], labelMode: "hidden" }])];
    editor.split(editor.map.streets[0]);
    expect(editor.map.pages[0].labels).toEqual([{ ref: { kind: "street", id: 1 }, labelMode: "hidden" }]);
    editor.map.pages[0].labels = [{ ref: { kind: "street", id: 1 }, labels: [0.2] }];
    editor.merge([{ kind: "street", id: 1 }, { kind: "street", id: 2 }]);
    expect(editor.map.pages[0].labels).toEqual([]);
  });

  it("are copied with the map, apart from it", () => {
    editor.map.pages = [page([])];
    const copy = editor.map.clone();
    copy.pages[0].name = "B";
    expect(editor.map.pages[0].name).toBe("A");
  });
});

describe("Draw and Layout", () => {
  /** Mouse events at map (x, y): the view is stubbed to map client px to map px 1:1. */
  function mouse(type: string, x: number, y: number, target: EventTarget, init: MouseEventInit = {}): void {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ...init }));
  }
  const release = () => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  /** A park (label at 150, 150) and a street (label at 500, 400), with a page round the park only. */
  function setUp(): void {
    release(); // a drag an earlier test's editor began, listening on the document, ends
    vi.spyOn(editor as unknown as { toMapPoint: (x: number, y: number) => [number, number] },
      "toMapPoint").mockImplementation((x, y) => [x, y]);
    editor.map.addPark([[100, 100], [200, 100], [200, 200], [100, 200]]);
    editor.map.addStreet([[300, 400], [700, 400]]);
    editor.tool = "select";
  }
  /** The page round the park, made from a box dragged over the canvas, active. */
  function newPage(box: [number, number, number, number] = [50, 50, 400, 300]): void {
    editor.setMode("layout");
    editor.selectInBox([box[0], box[1]], [box[2], box[3]]);
    editor.newPage();
  }

  it("Draw refuses the border, title, scale bar and labels; a press on a label selects, not drags", async () => {
    setUp();
    const before = serializeMap(editor.map);
    editor.askBorder = async (b) => b;
    editor.askTitle = async (t) => ({ ...t, text: "Riverton" });
    await editor.editBorder();
    await editor.editTitle();
    editor.setLabelMode({ kind: "park", id: 1 }, "hidden");
    editor.addLabel(editor.map.streets[0], [600, 400]);
    editor.moveLabel({ kind: "park", id: 1 }, 170, 170);
    const label = host.querySelector('text.label[data-park="1"]')!;
    mouse("mousedown", 150, 150, label);
    mouse("mousemove", 180, 180, document);
    release();
    expect(editor.selection).toEqual({ kind: "park", id: 1 });
    expect(serializeMap(editor.map)).toBe(before);
    expect(editor.canUndo).toBe(false);
  });

  it("Layout refuses what changes shapes and names; Select and measuring stay", () => {
    setUp();
    editor.setCoordinateGrid(true, 50);
    editor.setMode("layout");
    const before = serializeMap(editor.map);
    editor.tool = "street";
    expect(editor.tool).toBe("select");
    editor.select({ kind: "park", id: 1 });
    expect(host.querySelectorAll("circle.handle, .junction, .coordinate-grid")).toHaveLength(0);
    expect(editor.nudge(1, 0, false)).toBe(false);
    expect([editor.canCopy, editor.canPaste]).toEqual([false, false]);
    editor.deleteSelected();
    editor.selectAll();
    doubleClick(host.querySelector('text.label[data-park="1"]')!);
    expect(document.querySelector("input.name-editor")).toBeNull();
    rightClick(host.querySelector("polygon.park")!);
    expect(menuButtons()[0].textContent).toBe("Automatic"); // no Properties, Rename, Delete
    closeContextMenu();
    editor.selectInBox([0, 0], [800, 800]); // the box only, no group
    expect(editor.selection).toBeNull();
    expect(editor.selectionBox).not.toBeNull();
    expect(serializeMap(editor.map)).toBe(before);
    expect(editor.canUndo).toBe(false);
    editor.tool = "distance";
    expect(editor.tool).toBe("distance");
  });

  it("makes a page of the box dragged, drawn over the dimmed master; the other pages dashed", () => {
    setUp();
    newPage();
    expect(editor.map.pages).toEqual([{
      id: 1, name: "Page 1", box: [50, 50, 400, 300], border: null, title: null, scaleBar: null, labels: [],
      shown: ALL_SHOWN,
    }]);
    expect(editor.page?.id).toBe(1);
    const picture = host.querySelector("svg.page-picture")!;
    expect([picture.getAttribute("x"), picture.getAttribute("width")]).toEqual(["50", "350"]);
    expect(picture.querySelector('text.label[data-park="1"]')).not.toBeNull();
    expect(picture.querySelector("[data-street]")).toBeNull(); // outside the page
    expect(host.querySelector("path.page-dim")).not.toBeNull();
    expect(host.querySelectorAll("circle.page-handle")).toHaveLength(4);
    editor.setPage(null);
    expect(host.querySelector("svg.page-picture, path.page-dim, circle.page-handle")).toBeNull();
    expect(host.querySelectorAll("rect.page-frame")).toHaveLength(1);
    editor.undo();
    expect(editor.map.pages).toEqual([]);
  });

  it("draws a label once on a partial page cutting its object: the page's, not the master's outside it", () => {
    setUp();
    newPage([250, 300, 500, 500]); // cuts the street (300..700, 400)
    const labels = Array.from(host.querySelectorAll('text.label[data-street="1"]'));
    expect(labels).toHaveLength(1);
    expect(labels[0].closest("svg.page-picture")).not.toBeNull();
  });

  it("gives a new page the map's border, title and scale bar, scaled to its width", () => {
    setUp();
    editor.map.border = { width: 10 };
    editor.map.title = { ...DEFAULT_TITLE, fontSize: 36 };
    editor.map.scaleBar = { length: 500, vertical: "bottom", horizontal: "left" };
    newPage([0, 0, 400, 300]); // a third of the canvas width
    const page = editor.page!;
    expect(page.border).toEqual({ width: 10 });
    expect(page.title!.fontSize).toBeCloseTo(12);
    expect(page.scaleBar!.length).toBe(200); // 166.7 m, to whole 100 m
    expect(editor.map.title!.fontSize).toBe(36);
    page.border!.width = 5;
    expect(editor.map.border.width).toBe(10); // copies
  });

  it("offers New page from selection in the selection box's menu, the page's elements in the page's", async () => {
    setUp();
    editor.setMode("layout");
    editor.selectInBox([600, 500], [900, 700]);
    const at = (x: number, y: number) => {
      closeContextMenu();
      host.querySelector("rect.land")!.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      return menuButtons().map((b) => b.querySelector("span")!.textContent);
    };
    expect(at(700, 600)).toEqual(["New page from selection"]);
    expect(menuButtons()[0].querySelector(".shortcut")?.textContent).toBe("Alt+S");
    menuButtons()[0].click();
    expect(editor.page?.box).toEqual([600, 500, 900, 700]);
    expect(at(700, 600)).toEqual(["Border…", "Title…", "Scale bar…", "Delete page"]); // exporting: in File
    editor.askBorder = async () => ({ width: 8 });
    clickItem("Border…");
    await settle();
    expect(editor.page!.border).toEqual({ width: 8 });
    expect(at(100, 100)).toEqual([]); // outside the active page
    at(700, 600);
    clickItem("Delete page");
    expect([editor.map.pages, editor.page]).toEqual([[], null]);
  });

  it("exports a page's picture at 100 %, or at the visible size as the view shows it", () => {
    setUp();
    editor.map.addStreet([[60, 250], [350, 250]]).width = 6; // under 5 px on screen at 50 %
    newPage();
    const size = (svg: SVGSVGElement) => [Number(svg.getAttribute("width")), Number(svg.getAttribute("height"))];
    const full = editor.exportPicture(editor.page, false);
    expect(size(full)).toEqual([350, 250]);
    expect(full.querySelectorAll("[data-street]").length).toBeGreaterThan(0);
    expect(full.querySelector("g.pages")).toBeNull(); // a map file of its own
    editor.zoom = 0.5;
    const visible = editor.exportPicture(editor.page, true);
    expect(size(visible)).toEqual([175, 125]);
    expect(visible.getAttribute("viewBox")).toBe("0 0 350 250");
    expect(visible.querySelectorAll("[data-street]")).toHaveLength(0); // too small at the zoom
    expect(visible.querySelector("[data-park]")).not.toBeNull();
    // The whole-canvas page: the map without its pages.
    expect(size(editor.exportPicture(null, false))).toEqual([editor.map.width, editor.map.height]);
  });

  it("refuses a page smaller than MIN_PAGE_SIZE, and deletes the active one", () => {
    setUp();
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    newPage([0, 0, 30, 400]);
    expect(alert).toHaveBeenCalledWith(SMALL_PAGE_MESSAGE);
    expect(editor.map.pages).toEqual([]);
    newPage();
    editor.deletePage();
    expect([editor.map.pages, editor.page]).toEqual([[], null]);
  });

  it("changes a partial page's labels and frame as its own, the map's staying; undo covers them", async () => {
    setUp();
    newPage();
    const park = editor.map.parks[0];
    editor.moveLabel({ kind: "park", id: 1 }, 170, 140);
    expect([park.labelDx, park.labelDy]).toEqual([0, 0]);
    expect(editor.page!.labels).toEqual([{ ref: { kind: "park", id: 1 }, labelDx: 20, labelDy: -10 }]);
    expect(Number(host.querySelector('svg.page-picture text.label[data-park="1"]')!.getAttribute("x"))).toBe(120);
    editor.setLabelMode({ kind: "park", id: 1 }, "hidden");
    expect(park.labelMode).toBeUndefined();
    expect(editor.page!.labels[0].labelMode).toBe("hidden");
    expect(host.querySelector('svg.page-picture text.label[data-park="1"]')).toBeNull();
    expect(host.querySelector('text.label[data-park="1"]')).toBeNull(); // nor the master's, under the page
    editor.setLabelMode({ kind: "park", id: 1 }, undefined);
    expect(editor.page!.labels[0].labelMode).toBeNull(); // automatic, whatever the master's
    editor.askTitle = async (t) => ({ ...t, text: "Old Town" });
    await editor.editTitle();
    expect([editor.page!.title?.text, editor.map.title]).toEqual(["Old Town", null]);
    expect(host.querySelector("svg.page-picture g.title text")!.textContent).toBe("Old Town");
    // The title and the 2 modes (a label moved is the undo step of its drag, which saves it as it begins).
    for (let i = 0; i < 3; i++) editor.undo();
    expect(editor.page!.labels).toEqual([{ ref: { kind: "park", id: 1 }, labelDx: 20, labelDy: -10 }]);
    expect(editor.page!.title).toBeNull();
  });

  it("adds and removes a street's labels on a partial page as its own", () => {
    setUp();
    newPage([250, 300, 800, 500]);
    const s = editor.map.streets[0];
    editor.addLabel(s, [650, 400]);
    expect(s.labels).toEqual([0.5]);
    const own = editor.page!.labels[0];
    expect(own.labels).toHaveLength(2);
    expect(own.labels![1]).toBeCloseTo(0.875);
    expect(host.querySelectorAll('svg.page-picture text.label[data-street="1"]')).toHaveLength(2);
    editor.removeLabel(s, 0);
    expect(editor.page!.labels[0].labels).toHaveLength(1);
    expect(s.labels).toEqual([0.5]);
  });

  it("drags a label on a partial page, previewed as the page draws it, kept as the page's", () => {
    setUp();
    newPage();
    const label = host.querySelector('svg.page-picture text.label[data-park="1"]')!;
    mouse("mousedown", 150, 150, label);
    mouse("mousemove", 160, 170, document);
    expect(host.querySelector("svg.drag-preview")?.getAttribute("x")).toBe("50");
    release();
    expect(host.querySelector(".drag-preview")).toBeNull();
    expect(editor.page!.labels).toEqual([{ ref: { kind: "park", id: 1 }, labelDx: 10, labelDy: 20 }]);
    expect(editor.map.parks[0].labelDx).toBe(0);
    editor.undo();
    expect(editor.page!.labels).toEqual([]);
  });

  it("activates by a click the smallest page under it; outside every one, the whole-canvas page", () => {
    setUp();
    newPage([0, 0, 600, 600]);
    newPage([100, 100, 300, 300]);
    editor.setPage(null);
    const click = (x: number, y: number, target: Element) => {
      mouse("mousedown", x, y, target);
      release();
    };
    click(250, 250, host.querySelector("rect.land")!);
    expect(editor.page?.name).toBe("Page 2");
    click(500, 500, host.querySelector("path.page-dim")!);
    expect(editor.page?.name).toBe("Page 1");
    click(900, 700, host.querySelector("path.page-dim")!);
    expect(editor.page).toBeNull();
    // A label is selected, not a page activated.
    click(150, 150, host.querySelector('text.label[data-park="1"]')!);
    expect([editor.page, editor.selection]).toEqual([null, { kind: "park", id: 1 }]);
  });

  it("activates no page by a press on the workspace's scrollbar, in Layout; in Draw, keeps the selection", () => {
    setUp();
    newPage();
    const sizes = { clientWidth: 785, offsetWidth: 800, clientHeight: 585, offsetHeight: 600 };
    for (const [key, value] of Object.entries(sizes)) Object.defineProperty(host, key, { configurable: true, value });
    const press = (x: number, y: number) => {
      mouse("mousedown", x, y, host);
      release();
    };
    press(790, 300); // the vertical one
    press(300, 590); // the horizontal one
    expect(editor.page?.id).toBe(1);
    press(780, 580); // the workspace round the canvas
    expect(editor.page).toBeNull();
    editor.setMode("draw");
    editor.select({ kind: "park", id: 1 });
    press(790, 300);
    expect(editor.selection).toEqual({ kind: "park", id: 1 });
  });

  it("activates no page by a press whose release was missed, at a later release elsewhere", () => {
    setUp();
    newPage([100, 100, 300, 300]);
    editor.setPage(null);
    mouse("mousedown", 250, 250, host.querySelector("rect.land")!); // released outside the window: no mouseup
    // The next press, outside the drawing area (the menu bar), and its release.
    mouse("mousedown", 900, 5, document.body);
    release();
    expect(editor.page).toBeNull();
  });

  it("resizes the active page by a corner, the opposite one fixed, within the canvas; Ctrl keeps its proportions", () => {
    setUp();
    newPage([100, 100, 300, 200]);
    const drag = (corner: number, to: [number, number], init: MouseEventInit = {}) => {
      const handle = host.querySelector(`circle.page-handle[data-corner="${corner}"]`)!;
      const [x, y] = [Number(handle.getAttribute("cx")), Number(handle.getAttribute("cy"))];
      mouse("mousedown", x, y, handle, init);
      mouse("mousemove", ...to, document);
      release();
    };
    drag(2, [400, 260]);
    expect(editor.page!.box).toEqual([100, 100, 400, 260]);
    drag(0, [-50, 120]); // not off the canvas
    expect(editor.page!.box).toEqual([0, 120, 400, 260]);
    drag(2, [300, 300]);
    expect(editor.page!.box).toEqual([0, 120, 300, 300]); // 300 by 180
    // Twice as wide would be twice as high, 360, up past the canvas's top: as high as it lets.
    drag(1, [600, 120], { ctrlKey: true });
    expect(editor.page!.box).toEqual([0, 0, 500, 300]);
    editor.undo();
    expect(editor.page!.box).toEqual([0, 120, 300, 300]);
    drag(2, [20, 20]); // no smaller than MIN_PAGE_SIZE
    expect(editor.page!.box).toEqual([0, 120, MIN_PAGE_SIZE, 120 + MIN_PAGE_SIZE]);
  });
});

describe("Park and district", () => {
  function drawSquare([x, y]: [number, number] = [0, 0]): void {
    editor.polygonClick(x, y);
    editor.polygonClick(x + 100, y);
    editor.polygonClick(x + 100, y + 100);
    editor.polygonClick(x, y + 100);
  }

  it("are drawn vertex by vertex and closed at the first vertex", () => {
    editor.tool = "park";
    drawSquare();
    expect(editor.map.parks).toEqual([]);
    expect(host.querySelector(".preview")).not.toBeNull();
    editor.polygonClick(3, 2);
    expect(editor.map.parks[0].points).toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
    expect(editor.pending).toEqual([]);
    const label = host.querySelector('text.label[data-park="1"]')!;
    expect([label.getAttribute("x"), label.getAttribute("y")]).toEqual(["50", "50"]);
  });

  it("are closed by finishDrawing (Enter, double-click) once they have 3 vertices", () => {
    editor.tool = "district";
    editor.polygonClick(0, 0);
    editor.polygonClick(100, 0);
    editor.finishDrawing();
    expect(editor.map.districts).toEqual([]);
    editor.polygonClick(100, 100);
    editor.polygonClick(102, 101); // the second click of a double-click
    editor.finishDrawing();
    expect(editor.map.districts[0].points).toHaveLength(3);
  });

  it("parks lie under the streets, districts over all but labels, see-through", () => {
    editor.tool = "park";
    drawSquare();
    editor.finishDrawing();
    editor.tool = "district";
    drawSquare([300, 300]);
    editor.finishDrawing();
    const layers = Array.from(host.querySelector("svg")!.children)
      .map((el) => el.getAttribute("class"));
    expect(layers.indexOf("parks")).toBeLessThan(layers.indexOf("fills"));
    expect(layers.indexOf("landmarks")).toBeLessThan(layers.indexOf("districts"));
    expect(layers.indexOf("districts")).toBe(layers.indexOf("labels") - 1);
    const district = host.querySelector("polygon.district")!;
    expect(district.getAttribute("fill-opacity")).toBe("0.1");
    editor.setStyle({ ...editor.map.style, districtOpacity: 0.25 });
    expect(host.querySelector("polygon.district")!.getAttribute("fill-opacity")).toBe("0.25");
  });

  it("are reshaped by a vertex and moved by the centre, label included", () => {
    editor.tool = "park";
    drawSquare();
    editor.finishDrawing();
    editor.tool = "select";
    editor.select({ kind: "park", id: 1 });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(5);

    const ref = { kind: "park", id: 1 } as const;
    editor.moveControlPoint(ref, 4, [50, 50], [60, 70]);
    expect(editor.map.parks[0].points).toEqual([[10, 20], [110, 20], [110, 120], [10, 120]]);
    const label = () => host.querySelector('text.label[data-park="1"]')!;
    expect([label().getAttribute("x"), label().getAttribute("y")]).toEqual(["60", "70"]);

    editor.moveControlPoint(ref, 2, [110, 120], [130, 120]);
    expect(editor.map.parks[0].points).toEqual([[10, 20], [110, 20], [130, 120], [10, 120]]);
  });

  it("keep a moved label's place relative to the centre", () => {
    editor.tool = "park";
    drawSquare();
    editor.finishDrawing();
    editor.setMode("layout");
    editor.moveLabel({ kind: "park", id: 1 }, 50, 80);
    editor.setMode("draw");
    editor.moveControlPoint({ kind: "park", id: 1 }, 4, [0, 0], [100, 0]);
    const label = host.querySelector('text.label[data-park="1"]')!;
    expect([label.getAttribute("x"), label.getAttribute("y")]).toEqual(["150", "80"]);
  });

  it("district color is chosen in its Properties form", async () => {
    editor.tool = "district";
    drawSquare([100, 100]); // its label on the canvas
    editor.finishDrawing();
    const asked = await openProperties(host.querySelector("polygon.district")!, { Color: DISTRICT_COLORS[1].name });
    expect(fieldLabels(asked)).toEqual(["Color"]);
    expect(asked.fields[0].options).toEqual(DISTRICT_COLORS.map((c) => c.name));
    expect(editor.map.districts[0].color).toBe(1);
    expect(host.querySelector("polygon.district")!.getAttribute("fill"))
      .toBe(DISTRICT_COLORS[1].fill);
  });

  it("district label is larger and spaced out", () => {
    editor.tool = "district";
    drawSquare([100, 100]); // its label on the canvas
    editor.finishDrawing();
    const label = host.querySelector('text.label[data-district="1"]')!;
    expect(Number(label.getAttribute("font-size"))).toBeGreaterThan(editor.map.style.fontSize);
    expect(label.hasAttribute("letter-spacing")).toBe(true);
  });

  /** District 1: the square (0, 0) to (100, 100); district 2 shares its right edge. */
  function drawNeighbours(): void {
    editor.tool = "district";
    drawSquare();
    editor.finishDrawing();
    editor.polygonClick(103, 2); // takes (100, 0) exactly
    editor.polygonClick(98, 103); // (100, 100): next to it along district 1
    editor.polygonClick(200, 100);
    editor.polygonClick(200, 0);
    editor.polygonClick(101, 1); // closes
  }

  it("a new district shares marked vertices of others, taken exactly", () => {
    drawNeighbours();
    expect(editor.map.districts[1].points).toEqual([[100, 0], [100, 100], [200, 100], [200, 0]]);
    // All vertices are on an edge bordering no district.
    expect(editor.districtSnapVertices()).toHaveLength(6);
    expect(host.querySelectorAll("circle.snap")).toHaveLength(6);
    editor.tool = "select";
    expect(host.querySelectorAll("circle.snap")).toHaveLength(0);
  });

  it("a new district takes shared vertices only in their order, and none inside districts", () => {
    editor.tool = "district";
    drawSquare();
    editor.finishDrawing();
    editor.polygonClick(50, 50); // inside district 1
    expect(editor.pending).toEqual([]);
    editor.polygonClick(0, 100);
    editor.polygonClick(100, 0); // skips (100, 100), or (0, 0): refused
    expect(editor.pending).toEqual([[0, 100]]);
    editor.polygonClick(100, 100); // next along it
    expect(editor.pending).toEqual([[0, 100], [100, 100]]);
  });

  it("a new district does not take an edge two districts share already", () => {
    drawNeighbours();
    expect(editor.map.districts).toHaveLength(2);
    editor.polygonClick(100, 0);
    editor.polygonClick(100, 100);
    expect(editor.pending).toEqual([[100, 0]]);
  });

  it("is selected by a click on its label, renamed by a double click; a press inside it starts a box", () => {
    editor.tool = "district";
    drawSquare([100, 100]); // its label on the canvas
    editor.finishDrawing();
    editor.tool = "select";
    // Nothing clickable inside it but its label: a press there falls on the canvas.
    expect(host.querySelector('[data-district="1"]:not(polygon.district):not(text.label)')).toBeNull();
    const clickLabel = () => {
      host.querySelector('text.label[data-district="1"]')!
        .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    };
    document.querySelectorAll("input.name-editor").forEach((el) => el.remove()); // left by others
    clickLabel();
    expect(editor.selection).toEqual({ kind: "district", id: 1 });
    expect(host.querySelector("polygon.district")!.classList.contains("selected")).toBe(true);
    expect(document.querySelector("input.name-editor")).toBeNull();
    clickLabel();
    expect(document.querySelector("input.name-editor")).toBeNull(); // a click only selects
    doubleClick(host.querySelector('text.label[data-district="1"]')!);
    expect(editor.selection).toEqual({ kind: "label", of: "district", id: 1 });
    expect(document.querySelector("input.name-editor")).not.toBeNull();
  });

  it("moves a shared vertex in all districts having it, by a vertex, the centre or rotation", () => {
    drawNeighbours();
    const [d1, d2] = editor.map.districts;
    editor.tool = "select";
    editor.moveControlPoint({ kind: "district", id: 1 }, 1, [100, 0], [110, -10]); // (100, 0)
    expect(d1.points[1]).toEqual([110, -10]);
    expect(d2.points[0]).toEqual([110, -10]);
    editor.moveControlPoint({ kind: "district", id: 2 }, 4, [0, 0], [5, 0]); // whole district 2
    expect(d1.points.slice(1, 3)).toEqual([[115, -10], [105, 100]]);
    editor.rotateControlPoint({ kind: "district", id: 1 }, 0, [0, 0], [10, 0]);
    expect(d2.points[0]).toEqual(d1.points[1]);
    expect(d2.points[1]).toEqual(d1.points[2]);
    // Moved together in a group, both move once.
    editor.moveGroup([{ kind: "district", id: 1 }, { kind: "district", id: 2 }], [0, 0], [1, 2]);
    expect(d2.points[0]).toEqual(d1.points[1]);
    expect(d2.points[2]).toEqual([206, 102]);
  });

  it("an interior vertex of districts all round it is not marked", () => {
    editor.map.addDistrict([[0, 0], [100, 0], [100, 100], [0, 100]]);
    editor.map.addDistrict([[100, 0], [200, 0], [200, 100], [100, 100]]);
    editor.map.addDistrict([[0, 100], [100, 100], [100, 200], [0, 200]]);
    editor.map.addDistrict([[100, 100], [200, 100], [200, 200], [100, 200]]);
    editor.tool = "district";
    const marked = editor.districtSnapVertices();
    expect(marked).toHaveLength(8);
    expect(marked).not.toContainEqual([100, 100]);
  });
});

describe("Coordinate grid", () => {
  it("is drawn over the map at its spacing, in the editor only", () => {
    editor.setCoordinateGrid(false);
    expect(host.querySelector(".coordinate-grid")).toBeNull();
    editor.setCoordinateGrid(true, 100);
    const grid = host.querySelector(".coordinate-grid")!;
    // Over the map: among the editor's marks, drawn last.
    expect(host.querySelector("svg")!.lastElementChild).toBe(grid.parentElement);
    expect(grid.parentElement!.classList.contains("marks")).toBe(true);
    const lines = grid.getAttribute("d")!.split("M").filter((s) => s !== "");
    // A 1200 x 800 map: 11 vertical and 7 horizontal lines.
    expect(lines).toHaveLength(18);
    expect(lines[0]).toBe("100 0V800");
    expect(serializeMap(editor.map)).not.toContain("coordinate-grid");
    editor.setCoordinateGrid(false);
    expect(host.querySelector(".coordinate-grid")).toBeNull();
  });

  /** Mouse events at map (x, y): the view is stubbed to map client px to map px 1:1. */
  function mouse(type: string, x: number, y: number, init: MouseEventInit = {}, target?: Element): void {
    (target ?? host.querySelector("svg")!).dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y, ...init,
    }));
  }

  beforeEach(() => {
    vi.spyOn(editor as unknown as { toMapPoint: (x: number, y: number) => [number, number] },
      "toMapPoint").mockImplementation((x, y) => [x, y]);
    editor.setCoordinateGrid(true, 50);
  });

  it("moves a click near a node onto it, unless Alt is held", () => {
    editor.tool = "street";
    mouse("click", 104, 97);
    expect(editor.pending).toEqual([[100, 100]]);
    mouse("click", 290, 120); // 20 px off any node
    expect(editor.map.streets[0].points).toEqual([[100, 100], [290, 120]]);
    mouse("click", 104, 97, { altKey: true });
    expect(editor.pending).toEqual([[104, 97]]);
  });

  it("snaps only when shown, within 8 screen px at any zoom", () => {
    editor.tool = "street";
    editor.setCoordinateGrid(false);
    mouse("click", 104, 97);
    expect(editor.pending).toEqual([[104, 97]]);
    editor.cancel();
    editor.setCoordinateGrid(true);
    editor.zoom = 2; // 5 map px = 10 screen px
    mouse("click", 104, 97);
    expect(editor.pending).toEqual([[104, 97]]);
  });

  it("lets a district's shared vertex and a polygon's closing win", () => {
    // Snapped to (100, 100), the click would miss the vertex.
    editor.map.addDistrict([[108, 108], [300, 108], [300, 300], [108, 300]]);
    editor.tool = "district";
    mouse("click", 104, 104);
    expect(editor.pending).toEqual([[108, 108]]);
    editor.cancel();
    editor.tool = "park";
    for (const [x, y] of [[403, 403], [600, 400], [600, 600]]) mouse("click", x, y);
    expect(editor.pending[0]).toEqual([400, 400]);
    editor.pending[0] = [406, 406]; // a first vertex off the grid, 8.5 px from the node
    mouse("click", 403, 403);
    expect(editor.map.parks).toHaveLength(1);
  });

  it("lands a dragged control point on a node, the centre too", () => {
    editor.map.addStreet([[100, 100], [300, 100]]);
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    const handle = (i: number) => host.querySelector(`circle.handle[data-handle="${i}"]`)!;
    mouse("mousedown", 300, 100, {}, handle(1));
    mouse("mousemove", 340, 110, {}, document.body);
    mouse("mousemove", 340, 140, {}, document.body);
    expect(editor.map.streets[0].points[1]).toEqual([340, 140]);
    mouse("mousemove", 349, 152, {}, document.body);
    expect(editor.map.streets[0].points[1]).toEqual([350, 150]);
    mouse("mousemove", 349, 152, { altKey: true }, document.body);
    expect(editor.map.streets[0].points[1]).toEqual([349, 152]);
    mouse("mouseup", 349, 152, {}, document.body);

    // The centre, at (224.5, 126), would go to (202.5, 103): it lands on (200, 100).
    mouse("mousedown", 225, 126, {}, handle(2));
    mouse("mousemove", 203, 103, {}, document.body);
    expect(editor.map.streets[0].points).toEqual([[75.5, 74], [324.5, 126]]);
    mouse("mouseup", 203, 103, {}, document.body);
  });

  it("keeps a way in line on Ctrl+drag of an end or its centre, unsnapped", () => {
    editor.map.addStreet([[100, 100], [300, 200], [500, 200]]); // a polyline
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    const handle = (i: number) => host.querySelector(`circle.handle[data-handle="${i}"]`)!;
    const points = () => editor.map.streets[0].points.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6));
    // The start slides along its segment, direction (2, 1): by (40, -20), 12 px along x.
    mouse("mousedown", 100, 100, { ctrlKey: true }, handle(0));
    mouse("mousemove", 140, 80, {}, document.body);
    expect(points()[0]).toEqual([124, 112]);
    mouse("mouseup", 140, 80, {}, document.body);
    // The end slides along its own segment, horizontal.
    mouse("mousedown", 500, 200, { ctrlKey: true }, handle(2));
    mouse("mousemove", 530, 260, {}, document.body);
    expect(points()[2]).toEqual([530, 200]);
    mouse("mouseup", 530, 260, {}, document.body);
    // An inner point moves freely; a Ctrl+drag of it is a plain drag.
    mouse("mousedown", 300, 200, { ctrlKey: true }, handle(1));
    mouse("mousemove", 300, 250, {}, document.body);
    expect(points()[1]).toEqual([300, 250]);
    mouse("mouseup", 300, 250, {}, document.body);
    // The centre moves the whole along the line from first to last point.
    editor.map.streets[0].points = [[100, 100], [300, 100]];
    editor.select({ kind: "street", id: 1 });
    mouse("mousedown", 200, 100, { ctrlKey: true }, handle(2));
    mouse("mousemove", 223, 160, {}, document.body);
    expect(points()).toEqual([[123, 100], [323, 100]]);
    mouse("mouseup", 223, 160, {}, document.body);
  });

  it("draws only the dragged object anew while dragging, the whole map once the drag ends", () => {
    editor.map.addBuilding("rectangle", [[100, 100], [200, 100], [200, 160], [100, 160]]);
    editor.map.addBuilding("rectangle", [[300, 100], [400, 100], [400, 160], [300, 160]]);
    editor.tool = "select";
    editor.select({ kind: "building", id: 1 });
    const other = host.querySelector('polygon.building[data-building="2"]');
    mouse("mousedown", 200, 160, {}, host.querySelector('circle.handle[data-handle="2"]')!);
    mouse("mousemove", 230, 170, {}, document.body);
    expect(editor.map.buildings[0].points[2]).toEqual([230, 170]);
    // The map is not redrawn: the other building is the same element.
    expect(host.querySelector('polygon.building[data-building="2"]')).toBe(other);
    // The dragged one shows as it is now, over its old shape, hidden.
    const shapes = host.querySelectorAll('polygon.building[data-building="1"]');
    expect(shapes).toHaveLength(2);
    expect(shapes[0].getAttribute("display")).toBe("none");
    expect(shapes[1].closest(".drag-preview")).not.toBeNull();
    expect(shapes[1].getAttribute("points")).toContain("230,170");
    expect(host.querySelector('circle.handle[data-handle="2"]')!.getAttribute("cx")).toBe("230");
    mouse("mousemove", 240, 180, {}, document.body);
    expect(host.querySelectorAll(".drag-preview")).toHaveLength(1);
    mouse("mouseup", 240, 180, {}, document.body);
    expect(host.querySelector(".drag-preview")).toBeNull();
    expect(host.querySelector('polygon.building[data-building="2"]')).not.toBe(other);
    expect(host.querySelectorAll('polygon.building[data-building="1"]')).toHaveLength(1);
  });

  it("drags a building over another to a free place; one ending on another goes back, with a message", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.map.addBuilding("rectangle", [[100, 100], [200, 100], [200, 160], [100, 160]]);
    editor.map.addBuilding("rectangle", [[300, 100], [400, 100], [400, 160], [300, 160]]);
    editor.tool = "select";
    editor.select({ kind: "building", id: 1 });
    const centre = () => host.querySelector('circle.handle[data-handle="4"]')!;
    // Across the other building, to the free place beyond it.
    mouse("mousedown", 150, 130, {}, centre());
    mouse("mousemove", 350, 130, {}, document.body);
    expect(editor.map.buildings[0].points[0]).toEqual([300, 100]); // over it, on the way
    mouse("mousemove", 600, 130, {}, document.body);
    mouse("mouseup", 600, 130, {}, document.body);
    expect(editor.map.buildings[0].points[0]).toEqual([550, 100]);
    expect(alert).not.toHaveBeenCalled();
    // Ending on the other building: back where the drag began.
    mouse("mousedown", 600, 130, {}, centre());
    mouse("mousemove", 380, 130, {}, document.body);
    mouse("mouseup", 380, 130, {}, document.body);
    expect(editor.map.buildings[0].points[0]).toEqual([550, 100]);
    expect(alert).toHaveBeenCalledWith(CLASH_MESSAGES.building);
    expect(editor.selection).toEqual({ kind: "building", id: 1 });
  });

  it("keeps a box square on Ctrl+drag of a corner, the opposite corner fixed", () => {
    editor.map.addBuilding("ellipse", [[100, 100], [200, 100], [200, 160], [100, 160]]);
    editor.tool = "select";
    editor.select({ kind: "building", id: 1 });
    const handle = (i: number) => host.querySelector(`circle.handle[data-handle="${i}"]`)!;
    // The bottom right corner to (230, 170): sides 130 and 70, the longer one taken.
    mouse("mousedown", 200, 160, { ctrlKey: true }, handle(2));
    mouse("mousemove", 230, 170, {}, document.body);
    expect(editor.map.buildings[0].points).toEqual([[100, 100], [230, 100], [230, 230], [100, 230]]);
    mouse("mousemove", 180, 150, {}, document.body);
    expect(editor.map.buildings[0].points).toEqual([[100, 100], [180, 100], [180, 180], [100, 180]]);
    mouse("mouseup", 180, 150, {}, document.body);
  });

  it("makes a cross symmetrical on Ctrl+drag of any corner: its box square, its arms centred, equally wide", () => {
    const cross: Point[] = [[100, 100], [220, 100], [220, 180], [100, 180], [145, 130], [175, 150]];
    const points = () => editor.map.buildings[0].points;
    const expectAt = (want: Point[]) => {
      expect(points()).toHaveLength(want.length);
      points().forEach(([x, y], i) => {
        expect(x).toBeCloseTo(want[i][0]);
        expect(y).toBeCloseTo(want[i][1]);
      });
    };
    editor.tool = "select";
    const handle = (i: number) => host.querySelector(`circle.handle[data-handle="${i}"]`)!;
    // An inner corner: the box (100,100)-(220,180) squared round its centre (160,140) to 120;
    // the arms as wide as the farther of the corner's distances from the middle lines: 2 × 25.
    editor.map.addBuilding("cross", cross);
    editor.select({ kind: "building", id: 1 });
    mouse("mousedown", 145, 130, { ctrlKey: true }, handle(4));
    mouse("mousemove", 135, 125, {}, document.body);
    expectAt([[100, 80], [220, 80], [220, 200], [100, 200], [135, 115], [185, 165]]);
    // Past the centre: refused, the cross staying.
    mouse("mousemove", 170, 150, {}, document.body);
    expectAt([[100, 80], [220, 80], [220, 200], [100, 200], [135, 115], [185, 165]]);
    mouse("mouseup", 170, 150, {}, document.body);
    // A box corner: the box square as a box's, (100,100)-(240,240); the arms a quarter of its
    // side, as they were of theirs on average (30 of 120, 20 of 80), centred at (170,170).
    editor.map.setItems("building", []);
    editor.map.addBuilding("cross", cross);
    editor.select({ kind: "building", id: editor.map.buildings[0].id });
    mouse("mousedown", 220, 180, { ctrlKey: true }, handle(2));
    mouse("mousemove", 240, 190, {}, document.body);
    mouse("mouseup", 240, 190, {}, document.body);
    expectAt([[100, 100], [240, 100], [240, 240], [100, 240], [152.5, 152.5], [187.5, 187.5]]);
    // Without Ctrl, an inner corner moves alone.
    mouse("mousedown", 187.5, 187.5, {}, handle(5));
    mouse("mousemove", 197.5, 187.5, {}, document.body);
    mouse("mouseup", 197.5, 187.5, {}, document.body);
    expectAt([[100, 100], [240, 100], [240, 240], [100, 240], [152.5, 152.5], [197.5, 187.5]]);
  });

  it("makes an L-, T- or H-shape symmetrical on Ctrl+drag of an inner corner: arms equally wide, its box kept", () => {
    // The box (100,100)-(220,180), its centre (160,140): half sizes 60 and 40.
    const box: Point[] = [[100, 100], [220, 100], [220, 180], [100, 180]];
    const handle = (i: number) => host.querySelector(`circle.handle[data-handle="${i}"]`)!;
    const ctrlDrag = (shape: BuildingShape, inner: Point[], index: number, to: Point) => {
      editor.map.setItems("building", []);
      editor.map.addBuilding(shape, [...box, ...inner]);
      editor.select({ kind: "building", id: editor.map.buildings[0].id });
      mouse("mousedown", ...inner[index - 4], { ctrlKey: true }, handle(index));
      mouse("mousemove", ...to, {}, document.body);
      mouse("mouseup", ...to, {}, document.body);
      return editor.map.buildings[0].points;
    };
    editor.tool = "select";
    // An L's legs 40 wide, as the upright one the mouse gives (40; the level one 25).
    expect(ctrlDrag("lshape", [[130, 150]], 4, [140, 155])).toEqual([...box, [140, 140]]);
    // A T's stem and bar 50 wide, as the stem the mouse gives (50; the bar 35).
    expect(ctrlDrag("tshape", [[180, 130]], 4, [185, 135])).toEqual([...box, [185, 150]]);
    // An H's side wings and bar 44 wide, as the bar the mouse gives (44; the wings 35), centred.
    expect(ctrlDrag("hshape", [[190, 120], [190, 150]], 4, [185, 118])).toEqual([...box, [176, 118], [176, 162]]);
  });

  it("resizes a free-form polygon around its centre on Ctrl+drag of a vertex, keeping its shape", () => {
    editor.map.addPark([[100, 100], [200, 100], [200, 200], [100, 200]]); // centre (150, 150)
    editor.tool = "select";
    editor.select({ kind: "park", id: 1 });
    const handle = (i: number) => host.querySelector(`circle.handle[data-handle="${i}"]`)!;
    // To (250, 230): along the diagonal through the vertex, 1.8 times as far from the centre.
    mouse("mousedown", 200, 200, { ctrlKey: true }, handle(2));
    mouse("mousemove", 250, 230, {}, document.body);
    expect(editor.map.parks[0].points).toEqual([[60, 60], [240, 60], [240, 240], [60, 240]]);
    // Past the centre: refused.
    mouse("mousemove", 140, 140, {}, document.body);
    expect(editor.map.parks[0].points).toEqual([[60, 60], [240, 60], [240, 240], [60, 240]]);
    mouse("mouseup", 140, 140, {}, document.body);
    // A polygon building too, of any shape.
    editor.map.addBuilding("polygon", [[400, 100], [500, 100], [450, 200]]);
    editor.select({ kind: "building", id: 1 });
    const [cx, cy] = editor.controlPoints({ kind: "building", id: 1 })[3];
    mouse("mousedown", 450, 200, { ctrlKey: true }, handle(2));
    mouse("mousemove", 450, 200 + (200 - cy), {}, document.body); // twice as far from the centre
    const scaled = editor.map.buildings[0].points.map(([x, y]) => [x - cx, y - cy]);
    expect(scaled[0][0]).toBeCloseTo(2 * (400 - cx));
    expect(scaled[0][1]).toBeCloseTo(2 * (100 - cy));
    mouse("mouseup", 450, 400 - cy, {}, document.body);
  });

  it("moves the pointed control point a grid cell by the arrow keys, else by 1 px", () => {
    editor.map.addStreet([[100, 100], [310, 100]]);
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    expect(editor.nudge(1, 0, false)).toBe(false); // no handle pointed at
    const handle = (i: number) => host.querySelector(`circle.handle[data-handle="${i}"]`)!;
    mouse("mousemove", 310, 100, {}, handle(1));
    expect(editor.nudge(1, 0, false)).toBe(true);
    expect(editor.map.streets[0].points[1]).toEqual([360, 100]); // off the grid: stays off it
    // The handle has left the resting mouse; the keys still move it.
    editor.nudge(0, 1, true);
    expect(editor.map.streets[0].points[1]).toEqual([360, 150]);
    editor.setCoordinateGrid(false);
    editor.nudge(-1, -1, false);
    expect(editor.map.streets[0].points[1]).toEqual([359, 149]);
    editor.undo();
    editor.undo(); // a repeat is in the undo step of its first press
    expect(editor.map.streets[0].points[1]).toEqual([310, 100]);
    editor.select({ kind: "street", id: 1 });
    mouse("mousemove", 0, 0, {}, host.querySelector("svg")!);
    expect(editor.nudge(1, 0, false)).toBe(false);
  });

  it("brings an object back by as many steps back by the arrow keys", () => {
    editor.map.addBuilding("rectangle", [[110, 115], [190, 115], [190, 175], [110, 175]]); // centre off the grid
    editor.tool = "select";
    editor.select({ kind: "building", id: 1 });
    mouse("mousemove", 150, 145, {}, host.querySelector("circle.handle.center")!);
    const before = structuredClone(editor.map.buildings[0].points);
    for (const dy of [-1, -1, 1, 1]) editor.nudge(0, dy, false);
    expect(editor.map.buildings[0].points).toEqual(before);
  });

  it("rotates by right-drag in 15° steps when set", () => {
    editor.map.addStreet([[100, 100], [300, 100]]); // centre (200, 100)
    editor.tool = "select";
    editor.rotateSteps = true;
    editor.select({ kind: "street", id: 1 });
    const handle = host.querySelector(`circle.handle[data-handle="1"]`)!;
    mouse("mousedown", 300, 100, { button: 2 }, handle);
    mouse("mousemove", 300, 110, { button: 2 }, document.body); // 5.7°: not yet a step
    expect(editor.map.streets[0].points[1]).toEqual([300, 100]);
    mouse("mousemove", 300, 130, { button: 2 }, document.body); // 16.7°: one step
    const [x, y] = editor.map.streets[0].points[1];
    expect(x).toBeCloseTo(200 + 100 * Math.cos(Math.PI / 12));
    expect(y).toBeCloseTo(100 + 100 * Math.sin(Math.PI / 12));
    mouse("mouseup", 300, 130, {}, document.body);
    editor.rotateSteps = false;
  });

  it("in 15° steps, turns straight streets and box shapes to compass directions, others by steps", () => {
    editor.tool = "select";
    editor.rotateSteps = true;
    const degrees = ([x1, y1]: number[], [x2, y2]: number[]) => (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    /** Right-drag control point 1 of the object, from its place by about 20° around (cx, cy). */
    const turn = (ref: ObjectRef, [px, py]: number[], [cx, cy]: number[]) => {
      editor.select(ref);
      const a = (20 * Math.PI) / 180;
      const [dx, dy] = [px - cx, py - cy];
      mouse("mousedown", px, py, { button: 2 }, host.querySelector('circle.handle[data-handle="1"]')!);
      mouse("mousemove", cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a),
        { button: 2 }, document.body);
      mouse("mouseup", 0, 0, {}, document.body);
    };
    // A street at about 7°: comes to 30°, not 7° + 15°.
    const street = editor.map.addStreet([[100, 100], [300, 100 + 200 * Math.tan((7 * Math.PI) / 180)]]);
    turn({ kind: "street", id: street.id }, street.points[1], [200, 100 + 100 * Math.tan((7 * Math.PI) / 180)]);
    expect(degrees(street.points[0], street.points[1])).toBeCloseTo(30);
    // A rectangle building turned to 10°: comes to 30° too.
    const c = Math.cos((10 * Math.PI) / 180);
    const s = Math.sin((10 * Math.PI) / 180);
    const corner = ([x, y]: number[]): [number, number] => [500 + x * c - y * s, 500 + x * s + y * c];
    const b = editor.map.addBuilding("rectangle", [[-50, -30], [50, -30], [50, 30], [-50, 30]].map(corner));
    turn({ kind: "building", id: b.id }, b.points[1], [500, 500]);
    expect(degrees(b.points[0], b.points[1])).toBeCloseTo(30);
    // A polyline keeps its 7° off the compass: turned by one step.
    const poly = editor.map.addStreet([[100, 600], [300, 600 + 200 * Math.tan((7 * Math.PI) / 180)], [300, 750]]);
    const [cx, cy] = [0, 1, 2].reduce(([sx, sy], i) => [sx + poly.points[i][0] / 3, sy + poly.points[i][1] / 3], [0, 0]);
    turn({ kind: "street", id: poly.id }, poly.points[1], [cx, cy]);
    expect(degrees(poly.points[0], poly.points[1])).toBeCloseTo(22);
    editor.rotateSteps = false;
  });
});

describe("Junction areas", () => {
  it("lie under buildings and landmarks, so these are clicked on a junction", () => {
    editor.map.addStreet([[0, 100], [200, 100]]);
    editor.map.addStreet([[100, 0], [100, 200]]);
    editor.map.addLandmark("Church", 100, 100);
    editor.redraw();
    const area = host.querySelector(".junction")!;
    for (const layer of ["g.buildings", "g.landmarks"]) {
      expect(area.compareDocumentPosition(host.querySelector(layer)!)
        & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe("Railway network", () => {
  /** A station from (300, 300) to (400, 360), with `count` railways on each of `sides`. */
  async function drawNetwork(sides: 1 | 2 = 2, count = 1): Promise<void> {
    editor.askStation = async () => ({ sides, count });
    editor.tool = "station";
    editor.boxClick(300, 300);
    editor.boxClick(400, 360);
    await new Promise((resolve) => setTimeout(resolve));
    editor.tool = "select";
  }

  const station = () => editor.map.stations[0];
  const railways = () => station().railways.map((id) => editor.map.getStreet(id)!);
  const ref = { kind: "station", id: 1 } as const;

  it("is drawn as a station by 2 corners, then its railways as asked", async () => {
    await drawNetwork(2, 3);
    expect(station()).toMatchObject({
      name: "Station #1", sides: 2, points: [[300, 300], [400, 300], [400, 360], [300, 360]],
    });
    expect(railways().map((r) => r.type)).toEqual(Array(6).fill("railway"));
    expect(railways()[0]).toMatchObject({ points: [[300, 315], [260, 315], [220, 315]], controls: [1] });
    expect(railways()[5].points).toEqual([[400, 345], [440, 345], [480, 345]]);
    expect(host.querySelector('polygon.station[data-station="1"]')).not.toBeNull();
    expect(editor.canUndo).toBe(true);
  });

  it("is not drawn if its dialog is cancelled", async () => {
    editor.askStation = async () => null;
    editor.tool = "station";
    editor.boxClick(300, 300);
    editor.boxClick(400, 360);
    await new Promise((resolve) => setTimeout(resolve));
    expect(editor.map.stations).toEqual([]);
    expect(editor.pending).toEqual([]);
  });

  it("is selected by a click on a railway, with all its handles", async () => {
    await drawNetwork();
    expect(editor.objectAt(host.querySelector(`[data-street="${railways()[1].id}"]`))).toEqual(ref);
    editor.select(ref);
    // 4 corners, 2 points of each railway, the centre.
    expect(host.querySelectorAll("circle.handle")).toHaveLength(9);
  });

  it("moves whole by its centre, and turns whole by a corner", async () => {
    await drawNetwork();
    editor.moveControlPoint(ref, 8, [0, 0], [10, 20]);
    expect(station().points[0]).toEqual([310, 320]);
    expect(railways()[0].points).toEqual([[310, 350], [270, 350], [230, 350]]);
    // A half turn around the centre (360, 350): the left railway goes right.
    editor.rotateControlPoint(ref, 0, [310, 320], [410, 380]);
    const [a, , c] = railways()[0].points;
    expect(a[0]).toBeCloseTo(410);
    expect(a[1]).toBeCloseTo(350);
    expect(c[0]).toBeCloseTo(490);
  });

  it("resizes its station by a corner: the railways' attached ends follow the sides", async () => {
    await drawNetwork();
    editor.moveControlPoint(ref, 0, [300, 300], [290, 280]); // the opposite corner fixed: 110 x 80
    expect(station().points).toEqual([[290, 280], [400, 280], [400, 360], [290, 360]]);
    expect(railways()[0].points).toEqual([[290, 320], [260, 330], [220, 330]]);
    expect(railways()[1].points).toEqual([[400, 320], [440, 330], [480, 330]]);
    // An attached end may not come too close to the next point.
    expect(editor.moveControlPoint(ref, 0, [290, 280], [257, 300])).toBe(false);
  });

  it("reshapes each railway by its control point and free end", async () => {
    await drawNetwork();
    editor.moveControlPoint(ref, 4, [260, 330], [260, 300]); // control of the left railway
    editor.moveControlPoint(ref, 7, [480, 330], [500, 400]); // free end of the right one
    expect(railways()[0].points).toEqual([[300, 330], [260, 300], [220, 330]]);
    expect(railways()[1].points).toEqual([[400, 330], [440, 330], [500, 400]]);
  });

  it("is deleted whole; its railways not alone", async () => {
    await drawNetwork();
    editor.map.addRailway([[100, 100], [150, 150]]);
    editor.select({ kind: "multi", refs: [{ kind: "street", id: 1 }, { kind: "street", id: 3 }] });
    editor.deleteSelected();
    expect(editor.map.streets.map((s) => s.id)).toEqual([1, 2]);
    editor.select(ref);
    editor.deleteSelected();
    expect([editor.map.stations, editor.map.streets]).toEqual([[], []]);
    editor.undo();
    expect(railways()).toHaveLength(2);
  });

  it("moves with its railways in a group, which holds the station only", async () => {
    await drawNetwork();
    editor.selectAll();
    expect(editor.selection).toEqual({ kind: "group", refs: [ref] });
    editor.moveGroup([ref], [0, 0], [5, 5]);
    expect(railways()[0].points[0]).toEqual([305, 335]);
  });

  it("may not overlap buildings or other stations; its railways may", async () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.map.addBuilding("rectangle", [[200, 320], [240, 320], [240, 340], [200, 340]]);
    await drawNetwork(); // its left railway runs over the building
    expect(editor.map.stations).toHaveLength(1);
    editor.tool = "station";
    editor.boxClick(350, 340); // over the first station
    editor.boxClick(450, 400);
    await new Promise((resolve) => setTimeout(resolve));
    expect(editor.map.stations).toHaveLength(1);
    expect(alert).toHaveBeenLastCalledWith(CLASH_MESSAGES.station);
    editor.cancel();
    editor.tool = "building";
    editor.boxClick(390, 350);
    editor.boxClick(450, 400);
    expect(editor.map.buildings).toHaveLength(1);
    expect(alert).toHaveBeenLastCalledWith(CLASH_MESSAGES.building);
    // Moved whole, resized or turned onto the building: refused.
    editor.tool = "select";
    expect(editor.moveControlPoint(ref, 8, [350, 330], [280, 330])).toBe(false);
    expect(editor.moveControlPoint(ref, 0, [300, 300], [230, 300])).toBe(false);
    expect(station().points[0]).toEqual([300, 300]);
  });

  it("is copied and pasted with its railways", async () => {
    await drawNetwork();
    editor.select(ref);
    expect(editor.canCopy).toBe(true);
    editor.copy();
    editor.paste(); // PASTE_OFFSET would overlap the station: moved on, clear of it
    const [orig, copy] = editor.map.stations;
    expect(copy.railways).toHaveLength(2);
    expect(copy.railways.some((id) => orig.railways.includes(id))).toBe(false);
    const [dx, dy] = [copy.points[0][0] - 300, copy.points[0][1] - 300];
    const moved = (r: number) => editor.map.getStreet(r)!.points;
    expect(moved(copy.railways[0])).toEqual(moved(orig.railways[0]).map(([x, y]) => [x + dx, y + dy]));
    expect(editor.selection).toEqual({ kind: "station", id: copy.id });
  });

  it("takes in a railway merged to its free end; not one merged at its station", async () => {
    await drawNetwork();
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    const free = editor.map.addRailway([[215, 330], [150, 300]]);
    editor.merge([{ kind: "street", id: free.id }, { kind: "street", id: 1 }]);
    expect(alert).not.toHaveBeenCalled();
    expect(station().railways).toEqual([free.id, 2]);
    expect(railways()[0].points[0]).toEqual([300, 330]);
    // The free railway is shifted to the network's, not the network's off its station.
    expect(railways()[0].points.at(-1)).toEqual([155, 300]);
    expect(editor.selection).toEqual(ref);

    const atStation = editor.map.addRailway([[400, 330], [400, 200]]);
    expect(editor.mergeRefusal([{ kind: "street", id: atStation.id }, { kind: "street", id: 2 }]))
      .toContain("attached");
    expect(editor.mergeRefusal([{ kind: "street", id: free.id }, { kind: "street", id: 2 }]))
      .toContain("no network");
  });
});

describe("Building and square", () => {
  it("are drawn by 2 opposite corners in the chosen shape", () => {
    editor.tool = "building";
    editor.shapeKind = "ellipse";
    editor.boxClick(100, 80);
    expect(host.querySelector(".preview")).not.toBeNull();
    editor.boxClick(105, 200); // too narrow: ignored
    editor.boxClick(0, 0);
    expect(editor.map.buildings[0]).toMatchObject({
      shape: "ellipse", points: [[0, 0], [100, 0], [100, 80], [0, 80]],
    });
    expect(host.querySelector("polygon.building")).not.toBeNull();
  });

  it("are drawn as polygons vertex by vertex", () => {
    editor.tool = "square";
    editor.shapeKind = "polygon";
    editor.polygonClick(0, 0);
    editor.polygonClick(100, 0);
    editor.polygonClick(50, 80);
    editor.polygonClick(1, 1);
    expect(editor.map.squares[0]).toMatchObject({ shape: "polygon", type: "auto" });
    expect(editor.map.squares[0].points).toHaveLength(3);
  });

  it("box shapes are resized by a corner, moved by the centre, turned by the right button", () => {
    editor.tool = "building";
    editor.boxClick(0, 0);
    editor.boxClick(100, 60);
    editor.tool = "select";
    editor.select({ kind: "building", id: 1 });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(5);
    const ref = { kind: "building", id: 1 } as const;
    expect(editor.moveControlPoint(ref, 2, [100, 60], [110, 80])).toBe(true);
    expect(editor.map.buildings[0].points).toEqual([[0, 0], [110, 0], [110, 80], [0, 80]]);
    expect(editor.moveControlPoint(ref, 2, [110, 80], [-50, 80])).toBe(false); // past the opposite corner
    editor.moveControlPoint(ref, 4, [55, 40], [65, 40]);
    expect(editor.map.buildings[0].points[0]).toEqual([10, 0]);
    expect(editor.rotateControlPoint(ref, 1, [120, 0], [120, 100])).toBe(true);
  });

  it("an L-, T- or H-shaped building has handles at its inner corners too", () => {
    editor.tool = "building";
    editor.shapeKind = "hshape";
    editor.boxClick(0, 0);
    editor.boxClick(90, 90);
    const ref = { kind: "building", id: 1 } as const;
    expect(editor.map.buildings[0].points.slice(4)).toEqual([[60, 30], [60, 60]]);
    editor.tool = "select";
    editor.select(ref);
    expect(host.querySelectorAll("circle.handle")).toHaveLength(7);
    // The bottom notch made of no depth: |_|. Not above the top one's.
    expect(editor.moveControlPoint(ref, 5, [60, 60], [60, 90])).toBe(true);
    expect(editor.map.buildings[0].points[5]).toEqual([60, 90]);
    expect(editor.moveControlPoint(ref, 5, [60, 90], [60, 20])).toBe(false);
    // Either inner corner sets both notches' width: the other follows across.
    expect(editor.moveControlPoint(ref, 4, [60, 30], [70, 30])).toBe(true);
    expect(editor.map.buildings[0].points.slice(4)).toEqual([[70, 30], [70, 90]]);
    expect(editor.moveControlPoint(ref, 4, [70, 30], [60, 30])).toBe(true);
    // Resized, the inner corners keep their places in the box.
    expect(editor.moveControlPoint(ref, 2, [90, 90], [180, 90])).toBe(true);
    expect(editor.map.buildings[0].points.slice(4)).toEqual([[120, 30], [120, 90]]);
  });

  it("a building is not drawn or made narrower than 5 m", () => {
    editor.map.style.metersPerPixel = 0.25; // 5 m: 20 px
    const tell = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.tool = "building";
    editor.boxClick(0, 0);
    editor.boxClick(12, 60); // 3 m wide: the click is ignored, with a message
    expect(editor.map.buildings).toEqual([]);
    expect(editor.pending).toEqual([[0, 0]]);
    expect(tell).toHaveBeenCalledOnce();
    editor.boxClick(20, 60);
    const b = editor.map.buildings[0];
    expect(narrowestPart({ shape: "rectangle", points: b.points })).toBeCloseTo(20);
    // A corner drag stops at 5 m; growing is fine.
    const ref = { kind: "building", id: b.id } as const;
    expect(editor.moveControlPoint(ref, 2, [20, 60], [19, 60])).toBe(false);
    expect(editor.moveControlPoint(ref, 2, [20, 60], [30, 60])).toBe(true);
    // An L in a box 45 px square: its legs 20 px, not a third (15 px).
    editor.shapeKind = "lshape";
    editor.boxClick(100, 0);
    editor.boxClick(145, 45);
    expect(editor.map.buildings[1].points.slice(4)).toEqual([[120, 25]]);
    editor.shapeKind = "rectangle";
    // A cross's inner corner may not make an arm narrower than 5 m.
    editor.shapeKind = "cross";
    editor.boxClick(200, 0);
    editor.boxClick(290, 90); // arms 30 px wide
    const cross = { kind: "building", id: editor.map.buildings.at(-1)!.id } as const;
    expect(editor.moveControlPoint(cross, 5, [260, 60], [245, 60])).toBe(false); // 15 px
    expect(editor.moveControlPoint(cross, 5, [260, 60], [250, 60])).toBe(true); // 20 px
  });

  it("a square, basin and island can be a cross, with handles at its inner corners", () => {
    for (const tool of ["square", "basin", "island"] as const) {
      editor.tool = tool;
      editor.shapeKind = "cross";
      editor.boxClick(0, 0);
      editor.boxClick(90, 90);
    }
    for (const obj of [editor.map.squares[0], editor.map.basins[0], editor.map.islands[0]]) {
      expect(obj.shape).toBe("cross");
      expect(obj.points.slice(4)).toEqual([[30, 30], [60, 60]]);
    }
    editor.tool = "select";
    editor.select({ kind: "square", id: editor.map.squares[0].id });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(7);
  });

  it("a building gets a landmark icon in its Properties form, its label moved below", async () => {
    editor.tool = "building";
    editor.boxClick(0, 0);
    editor.boxClick(100, 60);
    const building = () => host.querySelector("polygon.building")!;
    const asked = await openProperties(building(), { "Landmark icon": "Church" });
    expect(fieldLabels(asked)).toEqual(["Landmark icon"]);
    expect(asked.fields[0]).toMatchObject({ value: "None", options: ["None", "Monument", "Church", "Mosque", "Synagogue", "Architectural monument", "Theatre",
      "Government", "Factory", "Science"] });
    expect(editor.map.buildings[0]).toMatchObject({ icon: "Church", labelDy: 20 });
    expect(host.querySelector('g.buildings path[data-building="1"]')).not.toBeNull();
    expect((await openProperties(building(), { "Landmark icon": "None" })).fields[0].value).toBe("Church");
    expect(editor.map.buildings[0].icon).toBeNull();
  });

  it("a square is made pedestrian in its Properties form", async () => {
    editor.tool = "square";
    editor.boxClick(0, 0);
    editor.boxClick(100, 60);
    const square = () => host.querySelector("polygon.square")!;
    rightClick(square());
    expect(menuButtons().map((b) => b.textContent))
      .toEqual(["Properties…", "Rename…", "Delete square"]);
    closeContextMenu();
    const asked = await openProperties(square(), { Pedestrian: true });
    expect(fieldLabels(asked)).toEqual(["Pedestrian", "Lawn"]);
    expect(editor.map.squares[0].type).toBe("pedestrian");
    expect(square().getAttribute("fill")).toBe(editor.map.style.pedestrianFill);
    expect((await openProperties(square(), { Pedestrian: false })).fields[0].value).toBe(true);
    expect(editor.map.squares[0].type).toBe("auto");
  });

  it("square junctions are arranged like street junctions", () => {
    editor.tool = "square";
    editor.boxClick(0, 0);
    editor.boxClick(100, 100); // id 1
    editor.tool = "street";
    editor.streetClick(50, 50);
    editor.streetClick(300, 50); // id 2
    editor.tool = "railway";
    editor.curveClick(80, -50);
    editor.curveClick(80, 300);
    editor.finishDrawing(); // id 3, across both at one place
    editor.tool = "select";
    const labels = () => menuButtons().map((b) => b.textContent);
    rightClick(host.querySelector('.junction[data-ways="1 2 3"]')!);
    // The railway shares a level with nothing: 2 orders of 2 levels, 6 of 3.
    expect(labels().slice(0, 4)).toEqual(["Arrange layers", "All crossing at the same level",
      "Square #1 and Street #2 crossing over Railway #3", "Railway #3 over Square #1 and Street #2 crossing"]);
    expect(labels()).toHaveLength(10);
    expect(menuButtons().find((b) => b.classList.contains("checked"))?.textContent)
      .toBe("Square #1 and Street #2 crossing over Railway #3");
  });

  it("squares may not overlap: drawing and moving are refused with an alert", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.tool = "square";
    editor.boxClick(0, 0);
    editor.boxClick(100, 100);
    editor.boxClick(50, 50);
    editor.boxClick(200, 200);
    expect(editor.map.squares).toHaveLength(1);
    expect(alert).toHaveBeenCalledOnce();
    expect(editor.canUndo).toBe(true); // the first square only
    expect(editor.pending).toEqual([[50, 50]]); // another opposite corner may be clicked
    editor.cancel();
    editor.boxClick(150, 0);
    editor.boxClick(250, 100);
    expect(editor.map.squares).toHaveLength(2);

    const ref = { kind: "square", id: 2 } as const;
    expect(editor.moveControlPoint(ref, 4, [200, 50], [150, 50])).toBe(true); // edges touch
    expect(editor.moveControlPoint(ref, 4, [150, 50], [140, 50])).toBe(false);
    expect(editor.moveControlPoint(ref, 0, [100, 0], [90, 0])).toBe(false);
    expect(editor.map.squares[1].points[0]).toEqual([100, 0]);

    expect(alert).toHaveBeenCalledOnce(); // no drag: the drag end alerts
  });

  it("buildings may not overlap buildings either, but may overlap squares", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.tool = "building";
    editor.boxClick(0, 0);
    editor.boxClick(100, 100);
    editor.boxClick(50, 50);
    editor.boxClick(200, 200);
    expect(editor.map.buildings).toHaveLength(1);
    expect(alert).toHaveBeenCalledWith(CLASH_MESSAGES.building);
    editor.cancel();
    editor.tool = "square";
    editor.boxClick(50, 50);
    editor.boxClick(200, 200);
    expect(editor.map.squares).toHaveLength(1);
    expect(editor.rotateControlPoint({ kind: "building", id: 1 }, 1, [100, 0], [100, 100]))
      .toBe(true); // a square: no matter
  });

  it("copies of buildings and squares are pasted at the nearest free place", () => {
    editor.tool = "building";
    editor.boxClick(0, 0);
    editor.boxClick(100, 100);
    editor.boxClick(100, 0);
    editor.boxClick(200, 100); // id 2, right of building 1
    editor.tool = "select";
    editor.select({ kind: "building", id: 1 });
    editor.copy();
    editor.paste();
    const [[x, y]] = editor.map.buildings[2].points;
    // The nearest free place to (20, 20) is (20, 100), below building 1: found
    // to the step of the search.
    expect(Math.hypot(x - 20, y - 20)).toBeGreaterThanOrEqual(80);
    expect(Math.hypot(x - 20, y - 20)).toBeLessThanOrEqual(85);
    expect(y).toBeGreaterThanOrEqual(100);
    expect(editor.selection).toEqual({ kind: "building", id: 3 });
    editor.undo();
    expect(editor.map.buildings).toHaveLength(2);
  });

  it("an arc is drawn by its box, its band half way to the centre; its band is set, its outer edge kept", () => {
    let told = "";
    editor.tell = (m) => { told = m; };
    editor.tool = "building";
    editor.shapeKind = "arc";
    editor.boxClick(0, 0);
    editor.boxClick(100, 60);
    const b = editor.map.buildings[0];
    expect(b).toMatchObject({
      shape: "arc", points: [[0, 0], [100, 0], [100, 60], [0, 60]], arc: { width: 15, start: 270, end: 90 },
    });
    const ref = { kind: "building", id: b.id } as const;
    editor.setArc(ref, { width: 4, start: 270, end: 90 }); // narrower than a building may be
    expect(told).toBe(NARROW_BUILDING_MESSAGE);
    editor.setArc(ref, { width: 20, start: 0, end: 3 }); // its middle line too short
    expect(b.arc!.width).toBe(15);
    editor.setArc(ref, { width: 10, start: 0, end: 180 });
    expect(b.arc).toEqual({ width: 10, start: 0, end: 180 });
    editor.undo();
    expect(editor.map.buildings[0].arc).toEqual({ width: 15, start: 270, end: 90 });
    // Resized by a corner as an ellipse, its band as wide.
    expect(editor.moveControlPoint(ref, 2, [100, 60], [120, 80])).toBe(true);
    expect(editor.map.buildings[0].arc!.width).toBe(15);
    // A square, basin and island are arcs too.
    for (const tool of ["square", "basin", "island"] as const) {
      editor.tool = tool;
      editor.boxClick(200, 200);
      editor.boxClick(300, 300);
    }
    for (const obj of [editor.map.squares[0], editor.map.basins[0], editor.map.islands[0]]) {
      expect(obj).toMatchObject({ shape: "arc", arc: { width: 25, start: 270, end: 90 } });
    }
  });

  it("an arc's band is set in its Properties form: width, start and end angles, not the same", async () => {
    editor.tool = "basin";
    editor.shapeKind = "arc";
    editor.boxClick(0, 0);
    editor.boxClick(100, 100);
    editor.tool = "select";
    const basin = () => host.querySelector('polygon[data-basin="1"]')!;
    const [width, start, end] = ["Width (m)", "Start angle (°)", "End angle (°)"];
    let asked = await openProperties(basin(), { [start]: 90, [end]: 450 });
    expect(fieldLabels(asked)).toEqual([width, start, end]);
    expect(asked.fields[0]).toMatchObject({ value: 25, max: 50 }); // to the centre, a sector
    expect(asked.error).toBe("The start and end angles must differ.");
    asked = await openProperties(basin(), { [width]: 40, [start]: 0, [end]: 270 });
    expect(asked.error).toBeNull();
    expect(editor.map.basins[0].arc).toEqual({ width: 40, start: 0, end: 270 });
    // A building's: no narrower than a building may be, with its landmark icon.
    editor.tool = "building";
    editor.boxClick(200, 0);
    editor.boxClick(300, 100);
    editor.tool = "select";
    asked = await openProperties(host.querySelector('polygon[data-building="1"]')!);
    expect(fieldLabels(asked)).toEqual(["Landmark icon", width, start, end]);
    expect(asked.fields[1].min).toBe(5);
  });

  it("a capsule is drawn at least as wide as high, and kept so", () => {
    editor.tool = "square";
    editor.shapeKind = "capsule";
    editor.boxClick(100, 0);
    editor.boxClick(60, 100); // 40 wide, 100 high: widened to the left
    expect(editor.map.squares[0].points).toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
    const ref = { kind: "square", id: 1 } as const;
    expect(editor.moveControlPoint(ref, 2, [100, 100], [90, 100])).toBe(false);
    expect(editor.moveControlPoint(ref, 2, [100, 100], [110, 100])).toBe(true);
  });

  it("a building's landmark icon stays upright when the building turns", () => {
    editor.tool = "building";
    editor.boxClick(0, 0);
    editor.boxClick(100, 60);
    editor.setBuildingIcon(editor.map.buildings[0], "Church");
    editor.rotateControlPoint({ kind: "building", id: 1 }, 1, [100, 0], [100, 100]);
    const icon = host.querySelector('g.buildings path[data-building="1"]')!;
    expect(icon.getAttribute("transform")).toBe("translate(50 30)");
  });
});

describe("Castle", () => {
  function drawCastle(x: number, y: number): void {
    editor.tool = "castle";
    editor.boxClick(x, y);
    editor.boxClick(x + 120, y + 60);
  }

  it("with round towers is drawn as a rectangle or a polygon, walled in black", () => {
    editor.castleTowers = "round";
    drawCastle(100, 100);
    expect(editor.map.castles[0]).toMatchObject({
      name: "Castle #1", shape: "rectangle", towers: "round", points: [[100, 100], [220, 100],
        [220, 160], [100, 160]],
    });
    editor.shapeKind = "polygon";
    [[400, 100], [500, 100], [450, 200]].forEach(([x, y]) => editor.polygonClick(x, y));
    editor.finishDrawing();
    expect(editor.map.castles[1]).toMatchObject({ shape: "polygon", towers: "round" });
    // Its own polygon, 3 towers, and walls.
    expect(host.querySelectorAll('g.castles polygon[data-castle="2"]')).toHaveLength(4);
    expect(host.querySelector('g.castles polyline[data-castle="2"]')!.getAttribute("stroke"))
      .toBe("#000000");
  });

  it("with round towers has their protrusion set in its Properties form, kept off other castles", async () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.castleTowers = "round";
    drawCastle(100, 100);
    // 21 apart: the facing towers (30 wide, the other's at 25%) 32 apart at 50% protrusion, 27 at 100%.
    drawCastle(241, 100);
    editor.tool = "select";
    const castle = () => host.querySelector('g.castles polygon[data-castle="1"]')!;
    const protrusion = "Tower protrusion (% of tower width)";
    const asked = await openProperties(castle(), { [protrusion]: 50 });
    expect(fieldLabels(asked)).toEqual([protrusion]);
    expect(editor.map.castles[0].protrusion).toBe(50);
    await openProperties(castle(), { [protrusion]: 100 });
    expect(editor.map.castles[0].protrusion).toBe(50);
    expect(alert).toHaveBeenCalledWith(CLASH_MESSAGES.castle);
  });

  it("with bastions is made a polygon with them, its bastions reshaped by their vertices", () => {
    drawCastle(0, 0);
    const castle = editor.map.castles[0];
    expect(castle).toMatchObject({ shape: "polygon", towers: "bastion" });
    expect(castle.points).toHaveLength(12); // see geometry: bastionOutline
    expect(castle.points[0]).toEqual([-7.5, -7.5]); // a bastion's tip
    editor.tool = "select";
    editor.select({ kind: "castle", id: 1 });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(13);
    expect(editor.moveControlPoint({ kind: "castle", id: 1 }, 0, [-7.5, -7.5], [-20, -20]))
      .toBe(true);
    expect(castle.points[0]).toEqual([-20, -20]);
    expect(host.querySelectorAll('g.castles polygon[data-castle="1"]')).toHaveLength(1);
  });

  it("with plain corners stays a rectangle, with nothing at its corners", () => {
    editor.castleTowers = "plain";
    drawCastle(0, 0);
    expect(editor.map.castles[0]).toMatchObject({
      shape: "rectangle", towers: "plain", points: [[0, 0], [120, 0], [120, 60], [0, 60]],
    });
    expect(host.querySelectorAll('g.castles polygon[data-castle="1"]')).toHaveLength(1);
  });

  it("may not overlap another castle, its towers included", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    drawCastle(0, 0);
    drawCastle(130, 0); // the walls 10 apart, the bastions 7.5 out of each: overlap
    expect(editor.map.castles).toHaveLength(1);
    expect(alert).toHaveBeenCalledWith("Castles cannot overlap.");
    editor.cancel();
    drawCastle(200, 0);
    expect(editor.map.castles).toHaveLength(2);
    const ref = { kind: "castle", id: 2 } as const;
    expect(editor.moveControlPoint(ref, 12, [260, 30], [200, 30])).toBe(true); // 5 apart
    expect(editor.moveControlPoint(ref, 12, [200, 30], [190, 30])).toBe(false);
  });

  it("with bastions has no Properties, only its name to edit", () => {
    drawCastle(0, 0);
    editor.tool = "select";
    rightClick(host.querySelector("polygon.castle")!);
    expect(menuButtons().map((b) => b.textContent))
      .toEqual(["Rename…", "Delete castle"]);
  });
});

describe("Lawn", () => {
  it("is set in a square's Properties form, if the square is large enough", async () => {
    editor.tool = "square";
    editor.boxClick(0, 0);
    editor.boxClick(100, 30); // 30 high: less than 2 street widths
    editor.boxClick(200, 0);
    editor.boxClick(300, 100);
    editor.tool = "select";
    const small = await openProperties(host.querySelector('polygon.square[data-square="1"]')!);
    expect(small.fields[1]).toMatchObject({ label: "Lawn", disabled: true });
    const large = await openProperties(host.querySelector('polygon.square[data-square="2"]')!, { Lawn: true });
    expect(large.fields[1].disabled).toBe(false);
    expect(editor.map.squares[1].lawn).toBe(true);
    const lawn = host.querySelector(`g.fills polygon[data-square="2"][fill="${DEFAULT_STYLE.parkFill}"]`);
    expect(lawn!.getAttribute("points")).toBe("220,20 280,20 280,80 220,80");
  });
});

describe("Groups", () => {
  function drawGrid(): void {
    editor.tool = "grid";
    for (const [x, y] of [[400, 300], [600, 300], [600, 500]]) editor.polygonClick(x, y);
    editor.finishDrawing();
  }

  it("Select all selects every object but a grid's streets, in select mode, with no menu", () => {
    drawStreet(); // id 1
    drawGrid();
    const m = editor.map;
    m.addLandmark("Church", 100, 100);
    m.addBuilding("rectangle", [[300, 0], [350, 0], [350, 40], [300, 40]]);
    editor.selectAll();

    expect(editor.tool).toBe("select");
    expect(editor.selection).toEqual({
      kind: "group",
      refs: [{ kind: "street", id: 1 }, { kind: "landmark", id: m.landmarks[0].id },
        { kind: "building", id: m.buildings[0].id }, { kind: "grid", id: m.grids[0].id }],
    });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(0);
    expect(host.querySelector('[data-street="1"]')!.classList.contains("selected")).toBe(true);
    expect(editor.canCopy).toBe(true);
    rightClick(host.querySelector('g.fills polygon[data-street="1"]')!);
    expect(menuButtons()).toHaveLength(0);
    editor.deleteSelected();
    expect([m.streets, m.landmarks, m.buildings, m.grids]).toEqual([[], [], [], []]);
    expect(editor.selection).toBeNull();
  });

  it("copies and pastes a group, as a group, away from buildings it would overlap", () => {
    const m = editor.map;
    drawStreet(); // (0,50)-(200,50)
    m.addBuilding("rectangle", [[300, 0], [350, 0], [350, 40], [300, 40]]);
    m.addBuilding("rectangle", [[320, 45], [370, 45], [370, 80], [320, 80]]); // left out
    editor.tool = "select";
    editor.selectInBox([-10, -10], [360, 60]);
    editor.copy();
    editor.paste();
    expect(m.streets).toHaveLength(2);
    expect(m.buildings).toHaveLength(3);
    expect(editor.selection).toEqual({
      kind: "group", refs: [{ kind: "street", id: m.streets[1].id }, { kind: "building", id: 3 }],
    });
    // PASTE_OFFSET would put the copy on building 2: the whole group moves on, together.
    const [dx, dy] = [m.buildings[2].points[0][0] - 300, m.buildings[2].points[0][1]];
    expect(Math.hypot(dx - PASTE_OFFSET, dy - PASTE_OFFSET)).toBeGreaterThan(0);
    expect(m.streets[1].points[0]).toEqual([dx, 50 + dy]);
  });

  it("a box selects the objects wholly inside it; an empty box nothing", () => {
    drawStreet(); // (0,50)-(200,50)
    editor.map.addLandmark("Church", 100, 100);
    editor.map.addLandmark("Architectural monument", 300, 100);
    editor.tool = "select";
    editor.selectInBox([250, 0], [-10, 120]);
    expect(editor.selection).toEqual({
      kind: "group", refs: [{ kind: "street", id: 1 }, { kind: "landmark", id: 1 }],
    });
    editor.selectInBox([150, 0], [-10, 120]); // the street sticks out
    expect(editor.selection).toEqual({ kind: "group", refs: [{ kind: "landmark", id: 1 }] });
    editor.selectInBox([500, 500], [600, 600]);
    expect(editor.selection).toBeNull();
  });

  it("moves all its objects together, a grid with its streets", () => {
    drawStreet();
    drawGrid();
    const m = editor.map;
    m.addLandmark("Church", 100, 100);
    m.addPark([[0, 200], [50, 200], [0, 250]]);
    const gridStreet = m.getStreet(m.grids[0].streets[0])!.points[0];
    editor.selectAll();
    const refs = (editor.selection as { refs: ObjectRef[] }).refs;

    expect(editor.moveGroup(refs, [0, 0], [10, 100])).toBe(true);
    expect(m.streets[0].points).toEqual([[10, 150], [210, 150]]);
    expect([m.landmarks[0].x, m.landmarks[0].y]).toEqual([110, 200]);
    expect(m.parks[0].points[0]).toEqual([10, 300]);
    expect(m.grids[0].points[0]).toEqual([410, 400]);
    const moved = m.getStreet(m.grids[0].streets[0])!.points[0];
    expect(moved[0]).toBeCloseTo(gridStreet[0] + 10);
    expect(moved[1]).toBeCloseTo(gridStreet[1] + 100);
  });

  it("is not moved onto a building left in place; its own buildings do not clash", () => {
    const m = editor.map;
    const box = (x: number): [number, number][] => [[x, 0], [x + 40, 0], [x + 40, 40], [x, 40]];
    m.addBuilding("rectangle", box(0));
    m.addBuilding("rectangle", box(50));
    m.addBuilding("rectangle", box(200));
    editor.tool = "select";
    editor.selectInBox([-10, -10], [100, 50]);
    const refs = (editor.selection as { refs: ObjectRef[] }).refs;
    expect(refs).toHaveLength(2);
    expect(editor.moveGroup(refs, [0, 0], [30, 0])).toBe(true); // the first onto the second's old place
    expect(editor.moveGroup(refs, [0, 0], [100, 0])).toBe(false); // onto the third
    expect(m.buildings[0].points[0]).toEqual([30, 0]);
  });

  it("a click on an object of the group selects that object alone", () => {
    drawStreet();
    editor.map.addLandmark("Church", 100, 100);
    editor.selectAll();
    host.querySelector('g.fills polygon[data-street="1"]')!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(editor.selection).toEqual({ kind: "street", id: 1 });
  });
});

describe("Map style", () => {
  it("is changed and undone like any other change", () => {
    drawStreet();
    editor.setStyle({ ...editor.map.style, landColor: "#000000", fontSize: 10 }); // fits the street
    expect(host.querySelector("rect.land")!.getAttribute("fill")).toBe("#000000");
    expect(host.querySelector("text.label")!.getAttribute("font-size")).toBe("10");
    editor.setCanvasSize(500, 400);
    expect(host.querySelector("svg")!.getAttribute("width")).toBe("500");

    editor.undo();
    editor.undo();
    expect(editor.map.style).toEqual(DEFAULT_STYLE);
    expect(editor.map.width).toBe(1200);
  });

  it("gives new streets the default width of the settings", () => {
    editor.setStyle({ ...editor.map.style, streetWidth: 7 });
    drawStreet();
    expect(editor.map.streets[0].width).toBe(7);
  });

  it("is not changed by an unchanged dialog", () => {
    editor.setStyle({ ...editor.map.style });
    editor.setCanvasSize(editor.map.width, editor.map.height);
    expect(editor.canUndo).toBe(false);
  });
});

describe("Curved street and railway", () => {
  /** An arch from (0, 100) over (100, 0) to (200, 100), shifted down by dy (labels on the canvas). */
  function drawArch(dy = 0): void {
    editor.curveClick(0, 100 + dy);
    editor.curveClick(100, dy);
    editor.curveClick(102, 1 + dy); // the second click of a double-click
    editor.curveClick(200, 100 + dy);
  }

  it("are drawn by control points and finished by finishDrawing", () => {
    editor.tool = "curve";
    drawArch();
    expect(host.querySelectorAll(".preview")).toHaveLength(2); // control line and curve
    editor.finishDrawing();
    expect(editor.map.streets[0]).toMatchObject({
      controls: [1], type: "auto", points: [[0, 100], [100, 0], [200, 100]],
    });
    expect(host.querySelector("text.label textPath")?.textContent).toBe("Street #1");

    editor.tool = "railway";
    editor.curveClick(0, 50);
    editor.finishDrawing(); // one point: nothing
    editor.curveClick(200, 50);
    editor.curveClick(400, 100);
    editor.finishDrawing();
    expect(editor.map.streets[1]).toMatchObject({ type: "railway", controls: [1], name: "" });
  });

  it("a polyline street passes through all its points, its label bent along it", () => {
    editor.tool = "polyline";
    drawArch(100);
    expect(host.querySelectorAll(".preview")).toHaveLength(1); // no curve
    editor.finishDrawing();
    expect(editor.map.streets[0]).toMatchObject({
      controls: [], type: "auto", points: [[0, 200], [100, 100], [200, 200]],
    });
    expect(host.querySelector("text.label textPath")?.textContent).toBe("Street #1");
  });

  it("has its label dragged along it, drawn by its own path, not the map's as the drag began", () => {
    editor.tool = "polyline";
    drawArch(100);
    editor.finishDrawing();
    editor.setMode("layout"); // labels are dragged in Layout
    vi.spyOn(editor as unknown as { toMapPoint: (x: number, y: number) => [number, number] },
      "toMapPoint").mockImplementation((x, y) => [x, y]);
    const mouse = (type: string, x: number, y: number, target: Element) => target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
    mouse("mousedown", 100, 100, host.querySelector("text.label")!);
    mouse("mousemove", 150, 150, document.body);
    const text = host.querySelector(".drag-preview text.label textPath")!;
    const href = text.getAttribute("href")!;
    expect(href).toMatch(/^#drag-/);
    expect(host.querySelectorAll(href)).toHaveLength(1);
    expect(host.querySelector(href)!.closest(".drag-preview")).not.toBeNull();
    mouse("mouseup", 150, 150, document.body);
    expect(host.querySelector(".drag-preview")).toBeNull();
    expect(editor.map.streets[0].labels[0]).toBeCloseTo(0.75, 1);
  });

  it("have a handle per control point and a centre", () => {
    editor.tool = "curve";
    drawArch();
    editor.finishDrawing();
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(4);
    editor.moveControlPoint({ kind: "street", id: 1 }, 1, [100, 0], [100, -50]);
    expect(editor.map.streets[0].points[1]).toEqual([100, -50]);
  });

  it("railway junctions are bridges arranged from the context menu", () => {
    drawStreet(); // (0,50)-(200,50), id 1
    editor.tool = "railway";
    editor.curveClick(100, 0);
    editor.curveClick(100, 200);
    editor.finishDrawing(); // id 2
    editor.curveClick(50, 0);
    editor.curveClick(150, 200);
    editor.finishDrawing(); // id 3
    editor.tool = "select";
    const labels = () => menuButtons().map((b) => b.textContent);
    const checked = () => menuButtons().find((b) => b.classList.contains("checked"))?.textContent;

    rightClick(host.querySelector('.junction[data-ways="1 2"]')!);
    expect(labels()).toEqual(
      ["Arrange layers", "All crossing at the same level", "Street #1 over Railway #2", "Railway #2 over Street #1"]);
    expect(menuButtons()[1].disabled).toBe(true);
    expect(checked()).toBe("Street #1 over Railway #2");
    menuButtons()[3].click();
    expect(meet(editor.map.streets[0], editor.map.streets[1])).toBe(2); // the railway over the street

    rightClick(host.querySelector('.junction[data-ways="2 3"]')!);
    expect(labels()).toEqual(
      ["Arrange layers", "All crossing at the same level", "Railway #2 over Railway #3", "Railway #3 over Railway #2"]);
    expect(checked()).toBe("Railway #3 over Railway #2");

    rightClick(host.querySelector('g.street polygon[data-street="2"]')!);
    expect(labels()).toEqual(["Delete railway"]);
  });
});

describe("Street grid", () => {
  const grid = { kind: "grid", id: 1 } as const;

  beforeEach(() => {
    editor.tool = "grid";
    for (const [x, y] of [[0, 0], [200, 0], [200, 200], [0, 200]]) editor.polygonClick(x, y);
    editor.finishDrawing();
    editor.tool = "select";
  });

  const streetIds = () => editor.map.streets.map((s) => s.id);
  const streetEl = (id: number) => host.querySelector(`g.street polygon[data-street="${id}"]`)!;

  it.each([["rectangular", 30], ["radial", 22]] as const)(
    "in 15° steps, turns a %s grid to %d° from 7° (compass directions only for a rectangular one)",
    (type, expected) => {
    editor.map.grids[0].type = type;
    const turnBy = (deg: number) => {
      const a = (deg * Math.PI) / 180;
      return [100 + 100 * Math.cos(a) + 100 * Math.sin(a), 100 + 100 * Math.sin(a) - 100 * Math.cos(a)];
    };
    editor.rotateControlPoint(grid, 1, [200, 0], turnBy(7) as [number, number]); // turned freely to 7°
    expect(editor.map.grids[0].angle).toBeCloseTo(7);
    vi.spyOn(editor as unknown as { toMapPoint: (x: number, y: number) => [number, number] },
      "toMapPoint").mockImplementation((x, y) => [x, y]);
    editor.rotateSteps = true;
    editor.select(grid);
    const [x0, y0] = turnBy(7);
    const [x1, y1] = turnBy(27);
    const event = (type: string, x: number, y: number, target: Element) => target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
    event("mousedown", x0, y0, host.querySelector('circle.handle[data-handle="1"]')!);
    event("mousemove", x1, y1, document.body);
    event("mouseup", x1, y1, document.body);
    expect(editor.map.grids[0].angle).toBeCloseTo(expected);
    if (type === "rectangular") {
      for (const s of editor.map.streets) {
        const [[ax, ay], [bx, by]] = s.points;
        const deg = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
        expect(Math.abs(deg - 15 * Math.round(deg / 15))).toBeLessThan(1e-6);
      }
    }
    editor.rotateSteps = false;
  });

  it("is drawn as a polygon, with nameless streets inside", () => {
    expect(editor.map.grids).toHaveLength(1);
    expect(editor.map.grids[0]).toMatchObject({ type: "rectangular", counts: [1, 1], streets: [1, 2] });
    expect(editor.map.streets.map((s) => s.name)).toEqual(["", ""]);
    expect(host.querySelector("text.label")).toBeNull();
  });

  it("is selected by its streets, and shows its vertices, anchor and centre", () => {
    expect(editor.objectAt(streetEl(1))).toEqual(grid);
    editor.select(grid);
    expect(host.querySelector("polygon.grid")!.classList.contains("selected")).toBe(true);
    expect(host.querySelectorAll("circle.handle")).toHaveLength(6);
    expect(host.querySelectorAll("circle.handle.anchor")).toHaveLength(1);
  });

  it("moves its streets, not its polygon, by its anchor; they keep their ids", () => {
    editor.moveControlPoint(grid, 4, [100, 50], [130, 50]);
    expect(editor.map.grids[0].points[0]).toEqual([0, 0]);
    expect(streetIds()).toEqual([1, 2]);
    expect(editor.map.streets[1].points.map(([x]) => x)).toEqual([130, 130]);
  });

  it("rotates its streets around their origin by its anchor", () => {
    editor.rotateControlPoint(grid, 4, [100, 50], [150, 100]);
    expect(editor.map.grids[0].angle).toBeCloseTo(90);
    expect(editor.map.grids[0].points[0]).toEqual([0, 0]);
  });

  it("is set up in its Properties form, one undo step; Separate leaves its streets as streets", async () => {
    rightClick(streetEl(1));
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Properties…", "Separate", "Delete street grid"]);
    closeContextMenu();
    const asked = await openProperties(streetEl(1), { "Number of horizontal streets": 3, "Street width (m)": 3 });
    expect(asked.title).toBe("Street grid properties");
    expect(fieldLabels(asked)).toEqual(["Number of horizontal streets", "Number of vertical streets",
      "Street width (m)", "Pedestrian", "Randomness"]);
    expect(asked.fields[0]).toMatchObject({ value: 1, min: 0, max: 50, whole: true });
    expect(editor.map.grids[0].counts).toEqual([3, 1]);
    expect(editor.map.streets).toHaveLength(4);
    expect(streetIds().slice(0, 2)).toEqual([1, 2]);
    expect(editor.map.streets.every((s) => s.width === 3)).toBe(true);
    editor.undo();
    expect(editor.map.grids[0].counts).toEqual([1, 1]);
    expect(editor.map.streets.map((s) => s.width)).toEqual([20, 20]);
    editor.redo();

    rightClick(streetEl(1));
    clickItem("Separate");
    expect(editor.map.grids).toEqual([]);
    expect(editor.map.streets).toHaveLength(4);
    expect(editor.objectAt(streetEl(1))).toEqual({ kind: "street", id: 1 });
    rightClick(streetEl(1));
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Properties…", "Rename…", "Delete street"]); // nameless
  });

  it("makes all its streets pedestrian at once, new ones too, and back", async () => {
    const pedestrian = () => editor.map.streets.map((s) => s.type === "pedestrian");
    await openProperties(streetEl(1), { Pedestrian: true });
    expect(editor.map.grids[0].pedestrian).toBe(true);
    expect(pedestrian()).toEqual([true, true]);
    await openProperties(streetEl(1), { "Number of horizontal streets": 3 }); // 2 more
    expect(pedestrian()).toEqual([true, true, true, true]);
    const asked = await openProperties(streetEl(1), { Pedestrian: false });
    expect(asked.fields[3].value).toBe(true);
    expect(pedestrian()).toEqual([false, false, false, false]);
    editor.undo();
    expect(pedestrian()).toEqual([true, true, true, true]);
  });

  it("refuses its streets not pedestrian if narrower than 3 m", async () => {
    const asked = await openProperties(streetEl(1), { "Street width (m)": 2 });
    expect(asked.error).toBe("Streets narrower than 3 m are pedestrian.");
    expect(editor.map.streets[0].width).toBe(20);
    await openProperties(streetEl(1), { "Street width (m)": 2, Pedestrian: true });
    expect(editor.map.streets.map((s) => [s.width, s.type])).toEqual([[2, "pedestrian"], [2, "pedestrian"]]);
  });

  it("irregular: is set up by block size and dead end fraction", async () => {
    editor.gridType = "irregular";
    editor.tool = "grid";
    for (const [x, y] of [[300, 0], [500, 0], [500, 200], [300, 200]]) editor.polygonClick(x, y);
    editor.finishDrawing();
    editor.tool = "select";
    const g = editor.map.grids[1];
    expect(g).toMatchObject({ type: "irregular", counts: [80, 20] });
    expect(g.streets.length).toBeGreaterThan(0);
    const asked = await openProperties(streetEl(g.streets[0]), { "Block size (m)": 150 });
    expect(fieldLabels(asked).slice(0, 2)).toEqual(["Block size (m)", "Dead end fraction (%)"]);
    expect(asked.fields.slice(0, 2).map((f) => f.value)).toEqual([80, 20]);
    expect(g.counts).toEqual([150, 20]);
    expect(g.streets.length).toBeLessThanOrEqual(3);
  });

  it("is deleted with its streets, and undone", () => {
    editor.select(grid);
    editor.deleteSelected();
    expect(editor.map.streets).toEqual([]);
    editor.undo();
    expect(editor.map.grids).toHaveLength(1);
    expect(streetIds()).toEqual([1, 2]);
  });

  it("is pasted with streets of its own", () => {
    editor.select(grid);
    editor.copy();
    editor.paste();
    expect(editor.map.grids.map((g) => g.streets)).toEqual([[1, 2], [3, 4]]);
    expect(editor.map.streets[2].points[0][1]).toBe(100 + PASTE_OFFSET);
  });
});

describe("Ring street", () => {
  beforeEach(() => {
    editor.tool = "ring";
    editor.boxClick(100, 100);
    editor.boxClick(105, 300); // too narrow: ignored
    editor.boxClick(300, 200);
  });

  it("is drawn by 2 opposite corners of its box", () => {
    expect(editor.map.streets[0]).toMatchObject({
      name: "Street #1", controls: [], ring: true,
      points: [[100, 100], [300, 100], [300, 200], [100, 200]],
    });
    expect(host.querySelector("text.label textPath")?.textContent).toBe("Street #1");
  });

  it("has 2 labels alike on opposite sides, renamed and moved together", () => {
    const labels = () => Array.from(host.querySelectorAll("text.label textPath"));
    const paths = () => Array.from(host.querySelectorAll("defs path"), (p) => p.getAttribute("d"));
    expect(labels().map((l) => l.textContent)).toEqual(["Street #1", "Street #1"]);
    const before = paths();
    expect(before[0]).not.toEqual(before[1]);

    editor.tool = "select";
    doubleClick(host.querySelectorAll("text.label")[1]);
    expect(host.querySelectorAll("text.label.selected")).toHaveLength(2);
    const input = document.querySelector<HTMLInputElement>("input.name-editor")!;
    input.value = "Ring Road";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(labels().map((l) => l.textContent)).toEqual(["Ring Road", "Ring Road"]);

    editor.setMode("layout");
    editor.moveLabel({ kind: "street", id: 1 }, 200, 210); // to the bottom of the ring
    expect(editor.map.streets[0].labels[0]).toBeCloseTo(0.25, 1);
    expect(paths()).not.toEqual(before);
    expect(host.querySelectorAll("text.label")).toHaveLength(2);
  });

  it("has handles at its box corners and centre; a corner resizes it, the opposite one fixed", () => {
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(5);
    expect(editor.moveControlPoint({ kind: "street", id: 1 }, 2, [300, 200], [320, 230]))
      .toBe(true);
    expect(editor.map.streets[0].points).toEqual([[100, 100], [320, 100], [320, 230], [100, 230]]);
    // Not past the opposite corner.
    expect(editor.moveControlPoint({ kind: "street", id: 1 }, 2, [320, 230], [90, 150]))
      .toBe(false);
    editor.moveControlPoint({ kind: "street", id: 1 }, 4, [210, 165], [220, 165]);
    expect(editor.map.streets[0].points[0]).toEqual([110, 100]);
  });

  it("is a street in its menu", () => {
    editor.tool = "select";
    rightClick(host.querySelector('g.street polygon[data-street="1"]')!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Properties…", "Rename…", "Delete street"]);
  });
});

describe("Boulevard", () => {
  const stripes = (id: number) => Array.from(host.querySelectorAll(
    `g.fills polygon[data-street="${id}"][fill="${DEFAULT_STYLE.parkFill}"]`));
  const xs = (el: Element) => el.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0]));

  it("is a green stripe a third of the street's width along its middle, broken where a street crosses it", () => {
    editor.streetClick(0, 100);
    editor.streetClick(400, 100); // 20 wide: a boulevard may be
    const s = editor.map.streets[0];
    editor.setBoulevard(s, true);
    expect(stripes(s.id)).toHaveLength(1);
    // Its round ends a stripe's width (20 / 3) short of the street's ends: their tips half that.
    expect(Math.min(...xs(stripes(s.id)[0]))).toBeCloseTo(20 / 6);
    expect(Math.max(...xs(stripes(s.id)[0]))).toBeCloseTo(400 - 20 / 6);
    editor.streetClick(200, 0);
    editor.streetClick(200, 200); // across it, 20 wide: its sides at x 190 and 210
    expect(stripes(s.id)).toHaveLength(2);
    expect(Math.max(...xs(stripes(s.id)[0]))).toBeCloseTo(190 - 20 / 6);
    expect(parseMap(serializeMap(editor.map)).streets[0].boulevard).toBe(true);
    editor.undo();
    editor.undo();
    expect(editor.map.streets[0].boulevard).toBeUndefined();
  });

  it("is refused to a street too narrow, as entered, and taken away when it is narrowed", async () => {
    drawStreet();
    const s = editor.map.streets[0];
    editor.setBoulevard(s, true);
    editor.setStreetWidth(s, 15);
    expect(s.boulevard).toBeUndefined();
    expect(stripes(s.id)).toHaveLength(0);
    const street = host.querySelector("g.street polygon")!;
    expect((await openProperties(street, { Boulevard: true })).error).toBe("A boulevard is at least 20 m wide.");
    expect(s.boulevard).toBeUndefined();
    // Widened in the same form, it may be one.
    expect((await openProperties(street, { Boulevard: true, "Width (m)": 20 })).error).toBeNull();
    expect([s.width, s.boulevard]).toEqual([20, true]);
    editor.setStreetWidth(s, 15);
    editor.setBoulevard(s, true);
    expect(s.boulevard).toBeUndefined();
  });

  it("is a ring along a closed street shown whole", () => {
    editor.map.addStreet([[0, 0], [400, 0], [400, 300], [0, 300]]).ring = true;
    editor.setBoulevard(editor.map.streets[0], true);
    const [ring] = Array.from(host.querySelectorAll(`g.fills path[data-street="1"]`));
    expect(ring.getAttribute("fill-rule")).toBe("evenodd");
    expect(ring.getAttribute("d")!.match(/Z/g)).toHaveLength(2);
  });
});

describe("Rotation", () => {
  it("turns a street around its centre", () => {
    drawStreet(); // (0,50)-(200,50), centre (100,50)
    const ref = { kind: "street", id: 1 } as const;
    expect(editor.rotateControlPoint(ref, 1, [200, 50], [100, 150])).toBe(true);
    const [[x1, y1], [x2, y2]] = editor.map.streets[0].points;
    expect([x1, y1, x2, y2].map((v) => Math.round(v))).toEqual([100, -50, 100, 150]);
  });

  it("turns a park and its moved label; not by the centre, not a landmark", () => {
    editor.tool = "park";
    editor.polygonClick(0, 0);
    editor.polygonClick(100, 0);
    editor.polygonClick(100, 100);
    editor.polygonClick(0, 100);
    editor.finishDrawing();
    const ref = { kind: "park", id: 1 } as const;
    editor.setMode("layout");
    editor.moveLabel(ref, 80, 50); // 30 right of the centre (50,50)
    editor.setMode("draw");
    expect(editor.rotateControlPoint(ref, 4, [50, 50], [60, 60])).toBe(false);
    editor.rotateControlPoint(ref, 1, [100, 0], [100, 100]); // a quarter turn
    const p = editor.map.parks[0];
    const round = (v: number) => Math.round(v) + 0; // no -0
    expect(p.points.map(([x, y]) => [round(x), round(y)]))
      .toEqual([[100, 0], [100, 100], [0, 100], [0, 0]]);
    expect([round(p.labelDx), round(p.labelDy)]).toEqual([0, 30]);

    editor.placeLandmark(10, 10);
    expect(editor.rotateControlPoint({ kind: "landmark", id: 1 }, 0, [10, 0], [0, 10]))
      .toBe(false);
  });

  it("is a right-button drag of a control point, which opens no menu", () => {
    drawStreet();
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    const handle = host.querySelector('circle.handle[data-handle="1"]')!;
    handle.dispatchEvent(new MouseEvent("mousedown", { button: 2, bubbles: true, cancelable: true }));
    rightClick(handle);
    expect(menuButtons()).toHaveLength(0);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(editor.selection).toEqual({ kind: "street", id: 1 });
  });
});

describe("Copy and paste", () => {
  beforeEach(() => {
    drawStreet();
    editor.setName(editor.map.streets[0], "Main");
  });

  it("work in select mode only", () => {
    editor.select({ kind: "street", id: 1 });
    expect(editor.canCopy).toBe(false);
    editor.tool = "select";
    editor.select({ kind: "street", id: 1 });
    expect([editor.canCopy, editor.canPaste]).toEqual([true, false]);
  });

  it("paste a copy with the same name, offset, selected; again further", () => {
    editor.tool = "select";
    editor.select({ kind: "label", of: "street", id: 1 }); // copying a label copies its object
    editor.copy();
    editor.paste();
    const copy = editor.map.streets[1];
    expect(copy).toMatchObject({ id: 2, name: "Main" });
    expect(copy.points).toEqual([[PASTE_OFFSET, 50 + PASTE_OFFSET], [200 + PASTE_OFFSET, 50 + PASTE_OFFSET]]);
    expect(editor.selection).toEqual({ kind: "street", id: 2 });
    editor.paste();
    expect(editor.map.streets[2].points[0]).toEqual([2 * PASTE_OFFSET, 50 + 2 * PASTE_OFFSET]);

    editor.undo();
    editor.undo();
    expect(editor.map.streets).toHaveLength(1);
  });

  it("copy any kind of object", () => {
    editor.tool = "district";
    editor.polygonClick(0, 0);
    editor.polygonClick(100, 0);
    editor.polygonClick(100, 100);
    editor.finishDrawing();
    editor.setDistrictColor(editor.map.districts[0], 3);
    editor.tool = "select";
    editor.select({ kind: "district", id: 1 });
    editor.copy();
    editor.paste();
    expect(editor.map.districts[1]).toMatchObject({ id: 2, name: "District #1", color: 3 });
    expect(editor.map.districts[1].points[0]).toEqual([PASTE_OFFSET, PASTE_OFFSET]);
  });
});

describe("Pedestrian street", () => {
  it("is set in the street's Properties form", async () => {
    drawStreet();
    await openProperties(host.querySelector("g.street polygon")!, { Pedestrian: true });
    expect(editor.map.streets[0].type).toBe("pedestrian");
    expect(host.querySelector("g.street polygon")!.getAttribute("fill"))
      .toBe(editor.map.style.pedestrianFill);
    expect((await openProperties(host.querySelector("g.street polygon")!)).fields[1])
      .toMatchObject({ label: "Pedestrian", value: true });
  });

  it("is any street narrower than 3 m, refused open to traffic; no street is narrower than 1 m", async () => {
    const tell = vi.spyOn(editor, "tell").mockImplementation(() => {});
    drawStreet();
    const s = editor.map.streets[0];
    expect(s.type).toBe("auto");
    editor.setStreetWidth(s, 0.5); // metersPerPixel 1: map px are meters
    expect(s.width).toBe(1);
    expect(tell).toHaveBeenCalledOnce();
    expect(s.type).toBe("pedestrian");
    const street = () => host.querySelector("g.street polygon")!;
    expect((await openProperties(street(), { Pedestrian: false })).error).toBe("A street narrower than 3 m is pedestrian.");
    expect(s.type).toBe("pedestrian");
    // Widened in the same form, it may be open to traffic.
    await openProperties(street(), { Pedestrian: false, "Width (m)": 3 });
    expect([s.width, s.type]).toEqual([3, "auto"]);
    // The form asks no width narrower than 1 m: at 0.1 m per px, 10 px.
    editor.map.style.metersPerPixel = 0.1;
    expect((await openProperties(street())).fields[0].min).toBe(1);
    editor.map.style.metersPerPixel = 1;
    // Waterways take any width.
    const w = editor.map.addWaterway([[0, 500], [200, 500]]);
    editor.setStreetWidth(w, 0.5);
    expect(w.width).toBe(0.5);
    expect(tell).toHaveBeenCalledOnce();
    // Drawn narrow: pedestrian from the start.
    editor.map.style.streetWidth = 2;
    editor.tool = "street";
    editor.streetClick(0, 300);
    editor.streetClick(200, 300);
    expect(editor.map.streets.at(-1)!.type).toBe("pedestrian");
  });

  it("of a grid: each street too narrow, and none narrower than 1 m", () => {
    editor.map.style.streetWidth = 2;
    editor.tool = "grid";
    for (const [x, y] of [[0, 0], [400, 0], [400, 400], [0, 400]]) editor.polygonClick(x, y);
    editor.finishDrawing();
    const g = editor.map.grids[0];
    expect(g.pedestrian).toBe(true);
    expect(g.streets.map((id) => editor.map.getStreet(id)!.type)).toContain("pedestrian");
    editor.setGrid(g, { width: 0.2 });
    expect(g.streets.every((id) => editor.map.getStreet(id)!.width === 1)).toBe(true);
  });
});

describe("Water", () => {
  it("draws waterways of all the shapes of streets", async () => {
    editor.tool = "waterway";
    editor.waterwayShape = "street";
    editor.streetClick(0, 100);
    editor.streetClick(300, 100);
    for (const shape of ["curve", "polyline"] as const) {
      editor.waterwayShape = shape;
      editor.curveClick(0, 200);
      editor.curveClick(150, 250);
      editor.curveClick(300, 200);
      editor.finishDrawing();
    }
    editor.waterwayShape = "ring";
    editor.boxClick(400, 100);
    editor.boxClick(600, 300);
    const w = editor.map.style.streetWidth;
    expect(editor.map.streets.map((s) => [s.type, s.controls, s.ring, s.name, s.width])).toEqual([
      ["water", [], false, "Waterway #1", w], ["water", [1], false, "Waterway #2", w],
      ["water", [], false, "Waterway #3", w], ["water", [], true, "Waterway #4", w],
    ]);
    const waterway = host.querySelector(`g.water [data-street="2"]`)!;
    rightClick(waterway);
    expect(menuButtons().map((b) => b.textContent))
      .toEqual(["Properties…", "Rename…", "Close", "Delete waterway"]);
    closeContextMenu();
    // From 1 map px, not a street's least: at 0.1 m per px, 0.1 m.
    editor.map.style.metersPerPixel = 0.1;
    const asked = await openProperties(waterway);
    expect(fieldLabels(asked)).toEqual(["Width (m)"]);
    expect(asked.fields[0].min).toBe(0.1);
  });

  it("offers a braided grid its numbers of streets and turns, widest width and winding", async () => {
    editor.tool = "grid";
    editor.gridType = "braided";
    for (const [x, y] of [[100, 100], [500, 100], [500, 400], [100, 400]]) editor.polygonClick(x, y);
    editor.finishDrawing();
    const g = editor.map.grids[0];
    editor.tool = "select";
    const asked = await openProperties(host.querySelector(`[data-street="${g.streets[0]}"]`)!, { Winding: 70 });
    expect(fieldLabels(asked)).toEqual(["Number of streets", "Number of turns", "Max street width (m)", "Pedestrian",
      "Winding"]);
    expect(g.winding).toBe(70);
  });

  it("draws a waterway grid of unnamed waterways, with no pedestrian toggle", async () => {
    editor.tool = "grid";
    editor.gridWater = true;
    for (const [x, y] of [[100, 100], [500, 100], [500, 400], [100, 400]]) editor.polygonClick(x, y);
    editor.finishDrawing();
    const g = editor.map.grids[0];
    expect(g.water).toBe(true);
    expect(g.streets.length).toBeGreaterThan(0);
    expect(g.streets.map((id) => editor.map.getStreet(id)!).every((s) => s.type === "water" && s.name === ""))
      .toBe(true);
    // A waterway drawn after it is numbered apart from the grid's.
    expect(editor.map.addWaterway([[0, 0], [50, 50]]).name).toBe("Waterway #1");
    editor.tool = "select";
    const asked = await openProperties(host.querySelector(`[data-street="${g.streets[0]}"]`)!);
    expect(asked.title).toBe("Waterway grid properties");
    expect(fieldLabels(asked)).toContain("Waterway width (m)");
    expect(fieldLabels(asked)).not.toContain("Pedestrian");
  });

  it("draws a curved polygon basin, closed at the first vertex", () => {
    editor.shapeKind = "curved";
    editor.tool = "basin";
    editor.polygonClick(100, 100);
    editor.polygonClick(200, 100);
    editor.polygonClick(150, 200);
    editor.polygonClick(101, 101);
    expect(editor.map.basins).toHaveLength(1);
    expect(editor.map.basins[0]).toMatchObject({ shape: "curved", name: "Basin #1" });
    expect(host.querySelector("polygon.basin")).not.toBeNull();
  });

  it("lets basins overlap", () => {
    editor.shapeKind = "rectangle";
    editor.tool = "basin";
    editor.boxClick(100, 100);
    editor.boxClick(200, 200);
    editor.boxClick(150, 150);
    editor.boxClick(250, 250);
    expect(editor.map.basins).toHaveLength(2);
  });

  it("draws a sea from edge to edge, then on the side clicked", () => {
    editor.tool = "sea";
    editor.seaClick(600, 5); // snaps to the top edge
    editor.seaClick(700, 400);
    expect(editor.seaShoreDone).toBe(false);
    editor.seaClick(1190, 600); // near the right edge: ends the shoreline
    expect(editor.pending).toEqual([[600, 0], [700, 400], [1200, 600]]);
    expect(editor.seaShoreDone).toBe(true);
    editor.seaClick(1100, 100);
    const [sea] = editor.map.seas;
    expect(sea.corners).toEqual([[1200, 0]]);
    expect(editor.pending).toEqual([]);
  });

  it("keeps a sea's shoreline ends on the canvas edge, and does not move it whole", () => {
    editor.map.addSea([[600, 0], [700, 400], [1200, 600]], false, [[1200, 0]]);
    const ref = { kind: "sea", id: 1 } as const;
    expect(editor.moveControlPoint(ref, 0, [600, 0], [650, 30])).toBe(true);
    expect(editor.map.seas[0].points[0]).toEqual([650, 0]);
    expect(editor.moveControlPoint(ref, 3, [0, 0], [10, 10])).toBe(false);
    expect(editor.rotateControlPoint(ref, 1, [700, 400], [600, 400])).toBe(false);
    editor.setCanvasSize(1000, 500);
    expect(editor.map.seas[0].points.at(-1)).toEqual([1200, 600]); // cut off, not moved
  });

  it("does not reshape a seashore cut off by a smaller canvas: it closes round its ends off the canvas", () => {
    const { width: w, height: h } = editor.map; // 1200 × 800
    editor.map.addSea([[600, 0], [700, 400], [w, 600]], false, [[w, 0]]); // ends on the top and right edges
    const shoreline = structuredClone(editor.map.seas[0].points);
    editor.setCanvasSize(1000, 500);
    expect(editor.map.seas[0].points).toEqual(shoreline);
    expect(editor.map.seas[0].corners).toEqual([[w, 0]]); // the box holding the canvas and the ends
    // Grown back, the ends are on the edges again.
    editor.setCanvasSize(w, h);
    expect(editor.map.seas[0].points).toEqual(shoreline);
    expect(editor.map.seas[0].corners).toEqual([[w, 0]]);
    // An end off the canvas may not end up inside it, off its edge.
    editor.setCanvasSize(1000, 500);
    expect(editor.canvasRefusal(1100, 500, { horizontal: "left", vertical: "top" })).toBeNull(); // still off it
    expect(editor.canvasRefusal(1300, 700, { horizontal: "left", vertical: "top" })).toBe(CANVAS_SEASHORE_MESSAGE("right"));
    // Its ends cut off on the left, by a canvas aligned right: the sea still closes round the top right.
    editor.setCanvasSize(w, h);
    editor.setCanvasSize(500, h, { horizontal: "right", vertical: "top" });
    expect(editor.map.seas[0].points).toEqual(shoreline.map(([x, y]) => [x - 700, y]));
    expect(editor.map.seas[0].corners).toEqual([[500, 0]]);
  });

  it("resizes the canvas with its content aligned left, centred or right, top, centred or bottom", () => {
    const { width: w, height: h } = editor.map;
    editor.map.addStreet([[100, 100], [300, 100]]);
    editor.map.pages.push({
      id: 1, name: "Page 1", box: [0, 0, 200, 200], border: null, title: null, scaleBar: null, labels: [],
      shown: { ...ALL_SHOWN },
    });
    editor.map.title = { ...DEFAULT_TITLE, text: "Town" };
    editor.setCanvasSize(w + 200, h + 100, { horizontal: "center", vertical: "bottom" });
    expect(editor.map.streets[0].points).toEqual([[200, 200], [400, 200]]);
    expect(editor.map.pages[0].box).toEqual([100, 100, 300, 300]);
    expect(editor.map.title).toMatchObject({ vertical: DEFAULT_TITLE.vertical, horizontal: DEFAULT_TITLE.horizontal });
    // Cropped on the left: the content keeps to the right edge, nothing deleted.
    editor.setCanvasSize(w, h + 100, { horizontal: "right", vertical: "top" });
    expect(editor.map.streets[0].points).toEqual([[0, 200], [200, 200]]);
    editor.setCanvasSize(w - 100, h + 100, { horizontal: "right", vertical: "top" });
    expect(editor.map.streets[0].points).toEqual([[-100, 200], [100, 200]]);
    // By default, as before: left and top.
    editor.setCanvasSize(w, h);
    expect(editor.map.streets[0].points).toEqual([[-100, 200], [100, 200]]);
  });

  it("refuses a canvas resize giving blank space at an edge a seashore's shoreline ends on", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    const { width: w, height: h } = editor.map;
    editor.map.addSea([[600, 0], [700, 400], [w, 600]], false, [[w, 0]]); // ends on the top and right edges
    const left = { horizontal: "left", vertical: "bottom" } as const;
    expect(editor.canvasRefusal(w + 100, h, left)).toBe(CANVAS_SEASHORE_MESSAGE("right"));
    editor.setCanvasSize(w + 100, h, left);
    expect(alert).toHaveBeenCalledWith(CANVAS_SEASHORE_MESSAGE("right"));
    expect(editor.map.width).toBe(w);
    expect(editor.canvasRefusal(w, h + 100, { horizontal: "left", vertical: "top" })).toBeNull(); // blank at the bottom
    expect(editor.canvasRefusal(w, h + 100, left)).toBe(CANVAS_SEASHORE_MESSAGE("top"));
    expect(editor.canvasRefusal(w - 100, h, left)).toBeNull(); // cropped: no blank space
    // Aligned right, the shoreline keeps its ends on the edges.
    editor.setCanvasSize(w + 100, h + 100, { horizontal: "right", vertical: "top" });
    expect(editor.map.seas[0].points).toEqual([[700, 0], [800, 400], [w + 100, 600]]);
  });

  it("offers a bridge or a tunnel where a street meets water, nothing where water meets", () => {
    drawStreet(); // (0,50)-(200,50), id 1
    editor.map.addWaterway([[100, 0], [100, 200]]);
    editor.map.addWaterway([[0, 150], [200, 150]]);
    editor.tool = "select";
    const junctions = host.querySelectorAll(".junction");
    expect(junctions).toHaveLength(1);
    rightClick(junctions[0]);
    expect(menuButtons().map((b) => b.textContent)).toEqual(
      ["Arrange layers", "All crossing at the same level", "Street #1 over Waterway #1", "Waterway #1 over Street #1"]);
    expect(menuButtons()[1].disabled).toBe(true);
    menuButtons()[3].click();
    expect(meet(editor.map.getRoad(2)!, editor.map.getRoad(1)!)).toBe(2); // the street in a tunnel
    expect(host.querySelectorAll(`g.tunnels [data-street="1"]`)).toHaveLength(2);
  });
});

describe("Shoreline fringes", () => {
  /** A basin of the corners, drawn by the map: its shoreline 800 long. */
  function basin(corners: [number, number][]) {
    const b = editor.map.addBasin("polygon", corners);
    editor.tool = "fringe";
    return b;
  }

  /** A shoreline end, its position rounded. */
  const rounded = ({ water, side, pos }: ShoreEnd) => ({ water, side, pos: Math.round(pos * 1e6) / 1e6 });

  it("draws a quay by two clicks on one shoreline, clockwise around a basin", () => {
    basin([[100, 100], [300, 100], [300, 300], [100, 300]]);
    editor.fringeClick(200, 50); // too far from the shoreline
    expect(editor.pending).toEqual([]);
    editor.fringeClick(200, 95);
    expect(editor.pending).toEqual([[200, 100]]);
    editor.fringeClick(303, 200);
    const [f] = editor.map.fringes;
    expect({ ...f, from: rounded(f.from), to: rounded(f.to) }).toEqual({
      id: 2, name: "Quay #1", type: "quay", // numbered on after the basin
      // Kept with land on its right: counterclockwise around the basin.
      from: { water: 1, side: 0, pos: 0.375 }, to: { water: 1, side: 0, pos: 0.125 },
      via: [[1, 0]], width: DEFAULT_STYLE.streetWidth, labels: [0.5],
    });
    expect(host.querySelector("text.label[data-fringe]")?.textContent).toBe("Quay #1");
  });

  it("runs clockwise on screen also around a basin drawn the other way", () => {
    basin([[100, 100], [100, 300], [300, 300], [300, 100]]);
    editor.fringeType = "beach";
    editor.fringeClick(200, 100);
    editor.fringeClick(300, 200);
    const f = editor.map.fringes[0];
    const waters = editor.map.roads().filter(isWater);
    const [shore] = fringeShores(f, shoreRuns(waters), waters);
    expect(f.type).toBe("beach");
    expect(shore.some(([x, y]) => x === 300 && y === 100)).toBe(true); // the corner between
    expect(shore).toHaveLength(3);
  });

  it("draws along a shoreline merged of two waters, not across to another", () => {
    editor.map.addWaterway([[0, 200], [300, 200]]);
    basin([[250, 100], [400, 100], [400, 300], [250, 300]]);
    editor.map.addWaterway([[600, 0], [600, 400]]);
    const tell = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.tool = "fringe";
    editor.fringeClick(100, 210); // the first canal's lower bank
    editor.fringeClick(590, 200); // the other canal: not connected
    expect(editor.map.fringes).toEqual([]);
    expect(tell).toHaveBeenCalledWith(OTHER_SHORE_MESSAGE);
    expect(editor.pending).toHaveLength(1); // the first end stays
    editor.fringeClick(100.5, 210); // too near the first end: ignored, no message
    expect(tell).toHaveBeenCalledTimes(1);
    editor.fringeClick(250, 260); // the basin's left side, below the first canal
    expect(editor.map.fringes[0].via).toEqual([[1, 0], [2, 0]]);
    expect(host.querySelectorAll("g.fringe polygon")).toHaveLength(1);
  });

  it("follows its water, slides its ends along the shoreline, and is not rotated", () => {
    const b = basin([[100, 100], [300, 100], [300, 300], [100, 300]]);
    editor.fringeClick(200, 100);
    editor.fringeClick(300, 200);
    const ref = { kind: "fringe", id: editor.map.fringes[0].id } as const;
    const points = () => editor.controlPoints(ref).map((p) => p.map(Math.round));
    editor.moveControlPoint({ kind: "basin", id: b.id }, 4, [0, 0], [10, 20]);
    expect(points()).toEqual([[310, 220], [210, 120]]);
    expect(editor.moveControlPoint(ref, 0, [310, 220], [250, 330])).toBe(true);
    expect(points()[0]).toEqual([250, 320]);
    expect(editor.moveControlPoint(ref, 0, [250, 320], [250, 500])).toBe(false); // off the shoreline
    expect(editor.rotateControlPoint(ref, 0, [210, 120], [210, 0])).toBe(false);
  });

  it("a quay meets a street as a street does, whatever its water does", () => {
    editor.map.addWaterway([[0, 200], [400, 200]]); // banks at y 190 and 210
    editor.tool = "fringe";
    editor.fringeClick(50, 190);
    editor.fringeClick(350, 190); // quay #2, from y 190 up to 170
    editor.map.addStreet([[200, 0], [200, 180]]); // street #3, ends on the quay
    editor.tool = "select";
    const fill = () => host.querySelector('g.fills polygon[data-street="3"]')!;
    /** How far down the street's sides show. */
    const sidesEnd = () => Math.max(...Array.from(host.querySelectorAll('g.sides polyline[data-street="3"]'))
      .flatMap((l) => l.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[1]))));

    rightClick(host.querySelector('.junction[data-ways="2 3"]')!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(
      ["Arrange layers", "All crossing at the same level", "Quay #1 over Street #3", "Street #3 over Quay #1",
        "Roundabout"]); // a half one: the street ends at the quay
    expect(menuButtons()[4].disabled).toBe(false);
    expect(menuButtons()[1].classList.contains("checked")).toBe(true); // a crossing by default
    expect(sidesEnd()).toBeCloseTo(170); // hidden on the quay
    expect(fill().hasAttribute("mask")).toBe(false); // its fill covers the quay's border

    menuButtons()[2].click(); // the quay over the street
    const [quay, street3] = [editor.map.fringes[0], editor.map.getStreet(3)!];
    expect(meet(quay, street3)).toBe(2);
    expect(street3.meetings).toEqual([{ with: 2, at: 0, upper: 2 }]); // kept by the street
    expect(sidesEnd()).toBeCloseTo(170);
    expect(fill().getAttribute("mask")).toBe("url(#cut-mask-3)");

    rightClick(host.querySelector('.junction[data-ways="2 3"]')!);
    menuButtons()[3].click(); // the street over the quay
    expect(meet(quay, street3)).toBe(3);
    expect(sidesEnd()).toBeCloseTo(180);
    expect(fill().hasAttribute("mask")).toBe(false);

    editor.select({ kind: "fringe", id: 2 });
    editor.deleteSelected();
    expect(editor.map.getStreet(3)!.meetings).toBeUndefined();
  });

  it("has a menu to set its width and delete it", async () => {
    basin([[100, 100], [300, 100], [300, 300], [100, 300]]);
    editor.fringeClick(200, 100);
    editor.fringeClick(300, 200);
    editor.tool = "select";
    rightClick(host.querySelector("g.fringe path.hit")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Properties…", "Rename…", "Delete quay"]);
    closeContextMenu();
    const asked = await openProperties(host.querySelector("g.fringe path.hit")!, { "Width (m)": 35 });
    expect(asked.title).toBe("Quay properties");
    expect(fieldLabels(asked)).toEqual(["Width (m)", "Pedestrian", "Boulevard"]);
    expect(editor.map.fringes[0].width).toBe(35);
    expect(editor.canCopy).toBe(false);
    editor.deleteSelected();
    expect(editor.map.fringes).toEqual([]);
  });

  it("a quay is made pedestrian from its Properties, and is when narrower than 3 m", async () => {
    basin([[100, 100], [300, 100], [300, 300], [100, 300]]);
    editor.fringeClick(200, 100);
    editor.fringeClick(300, 200);
    editor.tool = "select";
    const quay = editor.map.fringes[0];
    const fill = () => host.querySelector(`g.fringe polygon[data-fringe="${quay.id}"]`)!.getAttribute("fill");
    expect(quay.pedestrian).toBeUndefined();
    expect(fill()).toBe(editor.map.style.streetFill);
    await openProperties(host.querySelector("g.fringe path.hit")!, { Pedestrian: "true" });
    expect(quay.pedestrian).toBe(true);
    expect(fill()).toBe(editor.map.style.pedestrianFill);
    expect(isTrafficWay(quay)).toBe(false);
    await openProperties(host.querySelector("g.fringe path.hit")!, { Pedestrian: "false" });
    expect(quay.pedestrian).toBeUndefined();
    // Narrowed below 3 m, it is pedestrian, and the form refuses it open to traffic.
    editor.setStreetWidth(quay, 2);
    expect(quay.pedestrian).toBe(true);
    const asked = await openProperties(host.querySelector("g.fringe path.hit")!, { Pedestrian: "false" });
    expect(asked.error).toBe("A quay narrower than 3 m is pedestrian.");
    expect(quay.pedestrian).toBe(true);
  });

  it("a quay is a boulevard as a street is: its stripe along its middle, broken where a street crosses it", () => {
    editor.map.addWaterway([[0, 200], [400, 200]]); // banks at y 190 and 210
    editor.tool = "fringe";
    editor.fringeClick(50, 190);
    editor.fringeClick(350, 190); // quay #2, from y 190 up to 170
    const quay = editor.map.fringes[0];
    editor.setBoulevard(quay, true);
    const stripes = () => Array.from(host.querySelectorAll(`g.fills polygon[data-fringe="${quay.id}"]`));
    expect(stripes()).toHaveLength(1);
    editor.map.addStreet([[200, 0], [200, 250]]); // street #3, across the quay
    editor.redraw();
    expect(stripes()).toHaveLength(2);
    const ys = stripes().flatMap((el) => el.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[1])));
    expect(Math.min(...ys)).toBeCloseTo(180 - 20 / 6);
    expect(Math.max(...ys)).toBeCloseTo(180 + 20 / 6);
    expect(parseMap(serializeMap(editor.map)).fringes[0].boulevard).toBe(true);
  });

  it("has several labels, as a street, apart from one another", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    basin([[100, 100], [500, 100], [500, 300], [100, 300]]);
    editor.fringeClick(100, 100);
    editor.fringeClick(500, 100); // along the top, 400 long
    editor.setMode("layout");
    const quay = editor.map.fringes[0];
    const labels = () => Array.from(host.querySelectorAll(`text.label[data-fringe="${quay.id}"]`));
    editor.addLabel(quay, [400, 90]);
    expect(quay.labels).toHaveLength(2);
    expect(labels().map((l) => l.getAttribute("data-label"))).toEqual(["0", "1"]);
    editor.addLabel(quay, [310, 90]); // on the middle one: put next to it
    expect(alert).not.toHaveBeenCalled();
    expect(quay.labels).toHaveLength(3);
    expect(Math.abs(quay.labels[2] - 0.5)).toBeGreaterThan(0.05); // a label's length, about 0.1
    expect(Math.abs(quay.labels[2] - 0.5)).toBeLessThan(0.15);
    expect(labels()).toHaveLength(3);
    const before = quay.labels[1];
    editor.moveLabel({ kind: "fringe", id: quay.id }, 300, 90, 1); // onto label 0: stays
    expect(quay.labels[1]).toBe(before);
    rightClick(labels()[1]);
    clickItem("Remove this label");
    expect(quay.labels).toHaveLength(2);
    expect(labels()).toHaveLength(2);
  });
});

describe("Island", () => {
  beforeEach(() => {
    editor.map.addBasin("rectangle", [[0, 0], [600, 0], [600, 400], [0, 400]]);
    editor.tool = "island";
    editor.shapeKind = "rectangle";
  });

  it("is drawn on water as a basin is, numbered with streets, and deleted with its fringes", () => {
    editor.boxClick(100, 100);
    editor.boxClick(200, 200);
    expect(editor.map.islands[0]).toMatchObject({
      id: 2, name: "Island #1", shape: "rectangle", points: [[100, 100], [200, 100], [200, 200], [100, 200]],
    });
    editor.tool = "fringe";
    editor.fringeType = "beach";
    editor.fringeClick(150, 97);
    editor.fringeClick(203, 150);
    expect(editor.map.fringes[0].via).toEqual([[2, 0]]);
    editor.tool = "select";
    editor.select({ kind: "island", id: 2 });
    expect(host.querySelectorAll("circle.handle")).toHaveLength(5);
    editor.deleteSelected();
    expect([editor.map.islands, editor.map.fringes]).toEqual([[], []]);
  });

  it("takes a quay only if wider than 2 default street widths", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.boxClick(100, 100);
    editor.boxClick(140, 200); // 40 wide: 2 street widths
    editor.tool = "fringe";
    editor.fringeClick(120, 97);
    expect(alert).toHaveBeenCalledWith(ISLAND_QUAY_MESSAGE);
    expect(editor.pending).toEqual([]);
    editor.fringeType = "beach";
    editor.fringeClick(120, 97);
    expect(editor.pending).toHaveLength(1);
  });

  it("makes streets crossing on it meet as on land: a crossing, not a bridge", () => {
    editor.boxClick(100, 100);
    editor.boxClick(300, 300);
    editor.tool = "street";
    editor.streetClick(-50, 200);
    editor.streetClick(650, 200);
    editor.streetClick(200, -50);
    editor.streetClick(200, 450);
    // Their junction is of them only, not of the water too.
    const [a, b] = editor.map.streets;
    expect(host.querySelector(`.junction[data-ways="${a.id} ${b.id}"]`)).not.toBeNull();
    expect(host.querySelector(`.junction[data-ways="1 ${a.id} ${b.id}"]`)).toBeNull();
  });
});

describe("Sea background", () => {
  /** A sea map with land right of x = 600 (Land #1, id 1). */
  function seaMap(): void {
    editor.setMap(new CityMap(1200, 800, true));
    editor.tool = "sea";
    editor.seaClick(600, 0);
    editor.seaClick(600, 800);
    editor.seaClick(900, 400); // the land side
  }

  it("fills the canvas with water; a seashore makes land, with its shoreline", () => {
    seaMap();
    expect(editor.map.seas).toMatchObject([{ id: 1, type: "land", name: "Land #1" }]);
    expect(editor.map.seas[0].corners).toContainEqual([1200, 0]); // on the side clicked
    const st = editor.map.style;
    expect(host.querySelector("polygon.open-sea")!.getAttribute("fill")).toBe(st.waterFill);
    expect(host.querySelector('polygon[data-sea="1"]')!.getAttribute("fill")).toBe(st.landColor);
    expect(host.querySelector('g.shorelines polyline[data-sea="1"]')).not.toBeNull();
    expect(host.querySelector('[data-sea="0"]')).toBeNull(); // the open sea is no object
  });

  it("has streets meet the open sea by a bridge, off the land only", () => {
    seaMap();
    const across = editor.map.addStreet([[300, 400], [900, 400]]);
    const onLand = editor.map.addStreet([[700, 200], [1100, 200]]);
    editor.redraw();
    const map = editor.map;
    const junctions = findJunctions(map.roads(), [], map.lands());
    const withSea = junctions.filter((j) => j.ways.some((w) => w.id === 0));
    expect(withSea.map((j) => j.ways.map((w) => w.id))).toEqual([[0, across.id]]);
    expect(meet(map.openSea!, across)).toBe(across.id);
    expect(junctions.some((j) => j.ways.includes(onLand))).toBe(false);
  });

  it("refuses water all on water and land all on land; partly is allowed", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    seaMap();
    const box = (tool: "basin" | "island", x1: number, x2: number) => {
      editor.tool = tool;
      editor.boxClick(x1, 100);
      editor.boxClick(x2, 300);
    };
    box("basin", 100, 300); // all on the open sea
    expect(alert).toHaveBeenLastCalledWith(SURFACE_MESSAGES.water);
    expect(editor.map.basins).toHaveLength(0);
    box("basin", 500, 700);
    box("island", 100, 300);
    expect(editor.map.basins).toHaveLength(1);
    expect(editor.map.islands).toHaveLength(1);
    // Land all on the island just drawn.
    editor.tool = "sea";
    editor.seaClick(0, 150);
    editor.seaClick(150, 200);
    editor.seaClick(0, 250);
    editor.seaClick(50, 200);
    expect(alert).toHaveBeenCalledTimes(2);
    expect(editor.map.seas).toHaveLength(1);

    // On land: a canal all in a basin.
    alert.mockClear();
    editor.setMap(new CityMap());
    box("basin", 100, 300);
    editor.tool = "waterway";
    editor.waterwayShape = "street";
    editor.streetClick(150, 200);
    editor.streetClick(250, 200);
    expect(alert.mock.calls).toEqual([[SURFACE_MESSAGES.water]]);
    expect(editor.map.streets).toHaveLength(0);
  });

  it("makes an island in water, a peninsula partly on land and a hill all on land", () => {
    seaMap();
    const box = (x1: number, x2: number) => {
      editor.tool = "island";
      editor.boxClick(x1, 100);
      editor.boxClick(x2, 300);
    };
    box(100, 300); // all on the open sea
    box(500, 700); // across the seashore
    box(800, 1000); // all on Land #1
    box(850, 950); // on that hill
    expect(editor.map.islands.map((i) => [i.type, i.name])).toEqual([
      ["island", "Island #1"], ["peninsula", "Peninsula #1"], ["hill", "Hill #1"], ["hill", "Hill #2"],
    ]);
    // Hills are shaded; their shade is not taken for an island of the file.
    expect(host.querySelectorAll("g.hill-shade")).toHaveLength(2);
    const loaded = parseMap(serializeMap(editor.map));
    expect(loaded.islands.map((i) => i.type)).toEqual(["island", "peninsula", "hill", "hill"]);
  });

  it("names the open sea in junction menus", () => {
    seaMap();
    expect(wayName(editor.map.openSea!)).toBe("Open sea");
  });

  it("names a basin partly on the open sea a bay, but not a lake on an island", () => {
    seaMap();
    const box = (tool: "basin" | "island", x1: number, y1: number, x2: number, y2: number) => {
      editor.tool = tool;
      editor.boxClick(x1, y1);
      editor.boxClick(x2, y2);
    };
    box("basin", 500, 100, 700, 300); // across the seashore
    box("island", 100, 400, 400, 700);
    box("basin", 150, 450, 250, 550); // all on the island
    expect(editor.map.basins.map((b) => b.name)).toEqual(["Bay #1", "Basin #1"]);
  });
});

describe("Basins and bays, moved water and islands", () => {
  /** Mouse events at map (x, y): the view is stubbed to map client px to map px 1:1. */
  function mouse(type: string, x: number, y: number, target?: Element): void {
    (target ?? document.body).dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0,
    }));
  }
  function box(tool: "basin" | "island", x1: number, y1: number, x2: number, y2: number): void {
    editor.tool = tool;
    editor.boxClick(x1, y1);
    editor.boxClick(x2, y2);
  }
  /** Drag the object by its centre, from (x1, y1) to (x2, y2). */
  function dragCentre(ref: ObjectRef, x1: number, y1: number, x2: number, y2: number): void {
    editor.tool = "select";
    editor.select(ref);
    mouse("mousedown", x1, y1, host.querySelector("circle.handle.center")!);
    mouse("mousemove", x2, y2);
    mouse("mouseup", x2, y2);
  }

  beforeEach(() => {
    vi.spyOn(editor as unknown as { toMapPoint: (x: number, y: number) => [number, number] },
      "toMapPoint").mockImplementation((x, y) => [x, y]);
  });

  it("names a basin partly over a waterway a bay; over another basin only, a basin", () => {
    editor.map.asWaterway(editor.map.addStreet([[0, 200], [1200, 200]]));
    box("basin", 100, 150, 300, 350); // across the waterway
    box("basin", 500, 300, 700, 500);
    box("basin", 650, 450, 800, 600); // across the basin just drawn
    box("basin", 900, 100, 1000, 300); // across the waterway
    expect(editor.map.basins.map((b) => b.name)).toEqual(["Bay #1", "Basin #1", "Basin #2", "Bay #2"]);
  });

  it("makes a hill moved onto water an island, renamed only if its name is automatic", () => {
    box("basin", 100, 100, 500, 500); // Basin #1, id 1
    box("island", 700, 100, 800, 200); // Hill #1, id 2
    box("island", 900, 100, 1000, 200); // Hill #2, id 3
    closeNameEditor();
    editor.map.islands[1].name = "Mount Rose";
    expect(editor.map.islands.map((i) => i.type)).toEqual(["hill", "hill"]);
    dragCentre({ kind: "island", id: 2 }, 750, 150, 300, 300);
    dragCentre({ kind: "island", id: 3 }, 950, 150, 420, 180); // clear of the other island
    expect(editor.map.islands.map((i) => [i.type, i.name])).toEqual([
      ["island", "Island #1"], ["island", "Mount Rose"],
    ]);
    expect(host.querySelectorAll("g.hill-shade")).toHaveLength(0);
    // Halfway off the water: a peninsula.
    dragCentre({ kind: "island", id: 2 }, 300, 300, 500, 300);
    expect(editor.map.islands[0]).toMatchObject({ type: "peninsula", name: "Peninsula #1" });
    editor.undo();
    expect(editor.map.islands[0]).toMatchObject({ type: "island", name: "Island #1" });
  });

  it("puts back a basin moved all into water, with a message; one moved partly over a waterway is a bay", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    box("basin", 100, 100, 500, 500); // Basin #1, id 1
    box("basin", 700, 100, 800, 200); // Basin #2, id 2
    dragCentre({ kind: "basin", id: 2 }, 750, 150, 300, 300);
    expect(alert).toHaveBeenCalledWith(SURFACE_MESSAGES.water);
    expect(editor.map.basins[1].points[0]).toEqual([700, 100]);
    // Partly over the other basin: still a basin.
    dragCentre({ kind: "basin", id: 2 }, 750, 150, 500, 150);
    expect(editor.map.basins[1]).toMatchObject({ name: "Basin #2" });
    expect(editor.map.basins[1].points[0]).toEqual([450, 100]);
    // Partly over a waterway: a bay; and back on land, a basin again.
    editor.map.asWaterway(editor.map.addStreet([[0, 700], [1200, 700]]));
    dragCentre({ kind: "basin", id: 2 }, 500, 150, 900, 700);
    expect(editor.map.basins[1].name).toBe("Bay #1");
    dragCentre({ kind: "basin", id: 2 }, 900, 700, 900, 300);
    expect(editor.map.basins[1].name).toBe("Basin #2");
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("puts back water nudged by the arrow keys, or pasted, all into water", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    box("basin", 100, 100, 500, 500); // Basin #1, id 1
    box("basin", 400, 100, 510, 200); // Basin #2, id 2: its right side off Basin #1
    editor.setCoordinateGrid(true, 50); // the arrow keys move by 50
    editor.tool = "select";
    editor.select({ kind: "basin", id: 2 });
    // Its top right corner, pointed at, nudged left: the box all on Basin #1.
    (editor as unknown as { hovered: unknown }).hovered = { ref: { kind: "basin", id: 2 }, index: 1 };
    expect(editor.nudge(-1, 0, false)).toBe(true);
    expect(alert).toHaveBeenCalledWith(SURFACE_MESSAGES.water);
    expect(editor.map.basins[1].points[1]).toEqual([510, 100]);
    // A copy pasted all into water.
    alert.mockClear();
    editor.map.basins[1].points = [[200, 200], [250, 200], [250, 250], [200, 250]];
    editor.copy();
    editor.paste();
    expect(alert).toHaveBeenCalledWith(SURFACE_MESSAGES.water);
    expect(editor.map.basins).toHaveLength(2);
  });
});

describe("Several labels of a street", () => {
  beforeEach(() => {
    editor.map.addStreet([[0, 100], [600, 100]]).name = "Long"; // a label 20 to 30 px long
    editor.setMode("layout"); // labels are changed in Layout, on the whole-canvas page the map's own
  });
  const street = () => editor.map.streets[0];
  const labels = () => Array.from(host.querySelectorAll('text.label[data-street="1"]'));

  it("adds a label of the name at the point clicked, each drawn on its own", () => {
    editor.addLabel(street(), [450, 120]);
    expect(street().labels).toEqual([0.5, 0.75]);
    expect(labels().map((l) => [l.getAttribute("data-label"), l.textContent])).toEqual([["0", "Long"], ["1", "Long"]]);
    expect(Number(labels()[1].getAttribute("x"))).toBeCloseTo(450);
    expect(editor.selection).toEqual({ kind: "label", of: "street", id: 1, index: 1 });
    expect(labels()[1].classList.contains("selected")).toBe(true);
    expect(labels()[0].classList.contains("selected")).toBe(false);
    editor.undo();
    expect(street().labels).toEqual([0.5]);
  });

  it("adds a label clicked on another next to it, on the side clicked", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.addLabel(street(), [305, 100]);
    expect(alert).not.toHaveBeenCalled();
    const [, added] = street().labels;
    expect(added * 600 - 300).toBeGreaterThan(20); // a label's length and a letter to the right
    expect(added * 600 - 300).toBeLessThan(40);
    expect(labels()).toHaveLength(2);
    editor.addLabel(street(), [298, 100]); // on the left of the middle one
    expect(street().labels[2] * 600).toBeCloseTo(300 - (added * 600 - 300));
  });

  it("refuses a label with no room for it anywhere along the street, nor one moved onto another", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    const short = editor.map.addStreet([[0, 300], [40, 300]]); // room for one label only
    short.name = "Long";
    editor.addLabel(short, [30, 300]);
    expect(alert).toHaveBeenCalledWith(LABEL_OVERLAP_MESSAGE);
    expect(short.labels).toEqual([0.5]);
    editor.addLabel(street(), [120, 100]);
    editor.moveLabel({ kind: "street", id: 1 }, 290, 100, 1); // onto label 0: stays
    expect(street().labels).toEqual([0.5, 0.2]);
    editor.moveLabel({ kind: "street", id: 1 }, 60, 100, 1);
    expect(street().labels).toEqual([0.5, 0.1]);
  });

  it("removes a label right-clicked, but not the only one", () => {
    editor.addLabel(street(), [120, 100]);
    rightClick(labels()[0]);
    // A label's menu only: not the page's.
    expect(menuButtons().map((b) => b.textContent))
      .toEqual(["Automatic", "Always shown", "Hidden", "Add a label here", "Remove this label"]);
    clickItem("Remove this label");
    expect(street().labels).toEqual([0.2]);
    expect(labels()).toHaveLength(1);
    rightClick(labels()[0]);
    expect(menuButtons().map((b) => b.textContent)).not.toContain("Remove this label");
  });

  /** The label modes of the Label submenu, the one checked marked by "*". */
  const modes = () => menuButtons().filter((b) => ["Automatic", "Always shown", "Hidden"].includes(b.textContent!))
    .map((b) => `${b.classList.contains("checked") ? "*" : ""}${b.textContent}`);

  it("hides all its labels from its menu, and shows them again", () => {
    editor.addLabel(street(), [120, 100]);
    rightClick(labels()[0]);
    expect(modes()).toEqual(["*Automatic", "Always shown", "Hidden"]);
    clickItem("Hidden");
    expect(street().labelMode).toBe("hidden");
    expect(labels()).toHaveLength(0);
    expect(editor.selection).toEqual({ kind: "street", id: 1 });
    // Hidden: no label to add.
    rightClick(host.querySelector('.fills [data-street="1"]')!);
    expect(modes()).toEqual(["Automatic", "Always shown", "*Hidden"]);
    expect(menuButtons().find((b) => b.textContent === "Add a label here")!.disabled).toBe(true);
    clickItem("Automatic");
    expect(street().labelMode).toBeUndefined();
    expect(labels()).toHaveLength(2);
    editor.undo();
    expect(labels()).toHaveLength(0);
  });

  it("shows a label left out by decluttering from its menu, whatever decluttering decides", () => {
    const short = editor.map.addStreet([[0, 300], [40, 300]]);
    short.name = "A name far too long for it";
    editor.redraw();
    const shortLabels = () => host.querySelectorAll(`text.label[data-street="${short.id}"]`);
    expect(shortLabels()).toHaveLength(0); // longer than the street
    rightClick(host.querySelector(`.fills [data-street="${short.id}"]`)!);
    clickItem("Always shown");
    expect(short.labelMode).toBe("shown");
    expect(shortLabels()).toHaveLength(1);
    rightClick(host.querySelector(`.fills [data-street="${short.id}"]`)!);
    expect(modes()).toEqual(["Automatic", "*Always shown", "Hidden"]);
  });

  it("shows a new name of an object whose label was hidden and its name emptied", () => {
    editor.setLabelMode({ kind: "street", id: 1 }, "hidden");
    editor.setName(street(), "");
    editor.setName(street(), "Short");
    expect(labels()).toHaveLength(1);
  });

  it("offers no Hide label for a landmark with no icon, which is only its label", () => {
    const l = editor.map.addLandmark("Label", 300, 300);
    l.name = "Bridge";
    editor.redraw();
    rightClick(host.querySelector(`text.label[data-landmark="${l.id}"]`)!);
    expect(menuButtons().map((b) => b.textContent)).not.toContain("Hide label");
  });

  it("keeps a ring's label as a pair, apart from its other labels", () => {
    vi.spyOn(editor, "tell").mockImplementation(() => {});
    const ring = editor.map.addRing([[100, 300], [500, 300], [500, 700], [100, 700]]);
    ring.name = "Ring";
    ring.labels = [0.25];
    editor.addLabel(ring, [300, 300]); // the top: 0.75, where the pair's other half is: put next to it
    expect(ring.labels).toHaveLength(2);
    const d = Math.abs(ring.labels[1] - 0.75);
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(0.05);
    editor.addLabel(ring, [500, 500]); // the right side: 0
    expect(ring.labels).toHaveLength(3);
    expect(ring.labels[2]).toBeCloseTo(0);
    expect(host.querySelectorAll(`text.label[data-street="${ring.id}"]`)).toHaveLength(6);
  });
});

describe("Landmark with no icon", () => {
  const label = () => host.querySelector<SVGTextElement>("text.label[data-landmark]")!;
  const nameEditor = () => document.querySelector<HTMLInputElement>("input.name-editor");
  function type(text: string): void {
    const input = nameEditor()!;
    input.value = text;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  }
  /** Mouse events at map (x, y): the view is stubbed to map client px to map px 1:1. */
  function mouse(type: string, x: number, y: number, target: EventTarget): void {
    target.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0,
    }));
  }
  function place(kind: "Area" | "Label", x: number, y: number, name: string): void {
    editor.landmarkKind = kind;
    editor.tool = "landmark";
    mouse("click", x, y, host.querySelector("svg")!);
    type(name);
  }

  beforeEach(() => {
    vi.spyOn(editor as unknown as { toMapPoint: (x: number, y: number) => [number, number] },
      "toMapPoint").mockImplementation((x, y) => [x, y]);
  });

  it("a label: placed by a click and typed in, looking as a landmark's label, with no icon", () => {
    place("Label", 100, 120, "Old Bridge");
    expect(editor.map.landmarks).toEqual([{
      id: 1, kind: "Label", name: "Old Bridge", x: 100, y: 120, labelDx: 0, labelDy: 0,
    }]);
    expect(host.querySelector("g.landmark path")).toBeNull();
    expect(label().textContent).toBe("Old Bridge");
    expect(label().getAttribute("font-size")).toBe(String(DEFAULT_STYLE.fontSize));
    expect(label().getAttribute("fill")).toBe(DEFAULT_STYLE.labelColor);
    expect(label().getAttribute("letter-spacing")).toBeNull();
  });

  it("an area name: as a smaller district label, in its district's color, or black", () => {
    const d = editor.map.addDistrict([[0, 0], [200, 0], [200, 200], [0, 200]]);
    place("Area", 100, 170, "Old Town"); // off the district's own label, which would hide it
    const fontSize = DEFAULT_STYLE.fontSize * 1.25;
    expect(label().getAttribute("font-size")).toBe(String(fontSize));
    expect(Number(label().getAttribute("letter-spacing"))).toBeCloseTo(fontSize * 0.12);
    expect(label().getAttribute("fill")).toBe(DISTRICT_COLORS[d.color].dark);
    editor.moveControlPoint({ kind: "landmark", id: 1 }, 0, [100, 170], [300, 170]);
    expect(label().getAttribute("fill")).toBe("#000000");
  });

  it("is deleted when its name is emptied; a landmark with an icon only loses its label", () => {
    place("Label", 100, 120, "Old Bridge");
    editor.editName({ kind: "landmark", id: 1 });
    type("");
    expect(editor.map.landmarks).toEqual([]);
    editor.undo();
    expect(editor.map.landmarks[0].name).toBe("Old Bridge");

    editor.landmarkKind = "Monument";
    editor.placeLandmark(300, 300);
    editor.editName({ kind: "landmark", id: 2 });
    type("");
    expect(editor.map.landmarks.map((l) => l.name)).toEqual(["Old Bridge", ""]);
  });

  it("is dragged by its label as a whole, snapping to the coordinate grid; a double click edits it", () => {
    place("Label", 100, 120, "Old Bridge");
    editor.tool = "select";
    editor.setCoordinateGrid(true, 50);
    mouse("mousedown", 100, 120, label());
    mouse("mousemove", 148, 148, document);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(editor.map.landmarks[0]).toMatchObject({ x: 150, y: 150, labelDx: 0, labelDy: 0 });
    expect(nameEditor()).toBeNull();
    mouse("mousedown", 150, 150, label());
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(nameEditor()).toBeNull();
    expect(editor.selection).toEqual({ kind: "landmark", id: 1 });
    doubleClick(label());
    expect(nameEditor()?.value).toBe("Old Bridge");
  });

  it("is marked selected by its label, alone or in a group", () => {
    place("Label", 100, 120, "Old Bridge");
    editor.tool = "select";
    editor.select({ kind: "landmark", id: 1 });
    expect(label().classList.contains("selected")).toBe(true);
    editor.select(null);
    expect(label().classList.contains("selected")).toBe(false);
    editor.selectAll();
    expect(label().classList.contains("selected")).toBe(true);
  });

  it("has a menu of Rename and Delete label only", () => {
    place("Area", 100, 120, "Old Town");
    editor.tool = "select";
    rightClick(label());
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Rename…", "Delete label"]);
    menuButtons()[1].click();
    expect(editor.map.landmarks).toEqual([]);
  });
});

describe("Border and title", () => {
  // Changed in Layout, of the active page: here the whole-canvas page, the map's own.
  beforeEach(() => editor.setMode("layout"));

  it("are added and set by their dialogs, from the defaults, one undo step each", async () => {
    editor.askBorder = async (b) => ({ width: b.width + 5 });
    await editor.editBorder();
    expect(editor.map.border).toEqual({ width: 15 });
    editor.askTitle = async (t) => ({ ...t, text: "Riverton", horizontal: "left" });
    await editor.editTitle();
    expect(editor.map.title).toMatchObject({ text: "Riverton", horizontal: "left", vertical: "top" });
    expect(host.querySelector("g.title text")!.textContent).toBe("Riverton");
    editor.undo();
    expect(editor.map.title).toBeNull();
    expect(editor.map.border).toEqual({ width: 15 });
  });

  it("are not changed if cancelled; the title is deleted by emptying its text", async () => {
    editor.map.title = { ...DEFAULT_TITLE };
    editor.askTitle = async () => null;
    await editor.editTitle();
    expect(editor.map.title).toEqual(DEFAULT_TITLE);
    editor.askTitle = async (t) => ({ ...t, text: "  " });
    await editor.editTitle();
    expect(editor.map.title).toBeNull();
  });

  it("have menus to change or delete them", () => {
    editor.map.border = { width: 10 };
    editor.map.title = { ...DEFAULT_TITLE };
    editor.redraw();
    rightClick(host.querySelector("g.title text")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Title settings…", "Delete title"]);
    menuButtons()[1].click();
    expect(editor.map.title).toBeNull();
    rightClick(host.querySelector("path.border")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Border width…", "Delete border"]);
    menuButtons()[1].click();
    expect(editor.map.border).toBeNull();
  });

  it("zooms the title's font with the map, unlike labels", () => {
    editor.map.title = { ...DEFAULT_TITLE, fontSize: 30 };
    editor.zoomBy(2);
    editor.redraw();
    expect(host.querySelector("g.title text")!.getAttribute("font-size")).toBe("30");
  });
});

describe("Scale bar", () => {
  beforeEach(() => editor.setMode("layout"));

  it("is added and set by its dialog, keeping its length in meters on a new scale", async () => {
    editor.setStyle({ ...editor.map.style, metersPerPixel: 2 });
    editor.askScaleBar = async (s) => ({ ...s, length: 600, horizontal: "right" });
    await editor.editScaleBar();
    expect(editor.map.scaleBar).toEqual({ length: 600, vertical: "bottom", horizontal: "right" });
    const marks = Array.from(host.querySelectorAll("g.scale-bar text")).map((t) => t.textContent);
    expect(marks).toEqual(["0", "600 m"]);
    const parts = () => Array.from(host.querySelectorAll("g.scale-bar rect")).slice(1); // after its box
    expect(parts()).toHaveLength(4);
    expect(Number(parts()[0].getAttribute("width"))).toBeCloseTo(300 / 4); // 600 m at 2 m/px
    // A new scale: still 600 m, drawn twice as long.
    editor.setStyle({ ...editor.map.style, metersPerPixel: 1 });
    expect(editor.map.scaleBar!.length).toBe(600);
    expect(host.querySelectorAll("g.scale-bar text")[1].textContent).toBe("600 m");
    expect(Number(parts()[0].getAttribute("width"))).toBeCloseTo(600 / 4);
    editor.undo();
    editor.undo();
    expect(editor.map.scaleBar).toBeNull();
  });

  it("may not take the title's place, nor the title its own", async () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.map.title = { ...DEFAULT_TITLE, vertical: "bottom", horizontal: "left" };
    editor.askScaleBar = async (s) => s; // the default place: bottom left
    await editor.editScaleBar();
    expect(alert).toHaveBeenLastCalledWith(SLOT_MESSAGES.scaleBar);
    expect(editor.map.scaleBar).toBeNull();
    editor.askScaleBar = async (s) => ({ ...s, horizontal: "center" });
    await editor.editScaleBar();
    expect(editor.map.scaleBar).toMatchObject({ vertical: "bottom", horizontal: "center" });
    editor.askTitle = async (t) => ({ ...t, horizontal: "center" });
    await editor.editTitle();
    expect(alert).toHaveBeenLastCalledWith(SLOT_MESSAGES.title);
    expect(editor.map.title).toMatchObject({ horizontal: "left" });
  });

  it("has a menu to change or delete it", () => {
    editor.map.scaleBar = { length: 200, vertical: "top", horizontal: "left" };
    editor.redraw();
    rightClick(host.querySelector("g.scale-bar text")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Scale bar settings…", "Delete scale bar"]);
    menuButtons()[1].click();
    expect(editor.map.scaleBar).toBeNull();
  });
});

describe("Measurements", () => {
  const square = () => {
    editor.polygonClick(0, 0);
    editor.polygonClick(100, 0);
    editor.polygonClick(100, 100);
    editor.polygonClick(0, 100);
    editor.finishDrawing();
  };
  const caption = () => Array.from(host.querySelectorAll("g.measure tspan")).map((t) => t.textContent);

  it("distance: a ruler by 2 clicks, in meters on the map's scale, gone on Esc or another tool", () => {
    editor.map.style.metersPerPixel = 2;
    editor.tool = "distance";
    editor.distanceClick(0, 0);
    expect(editor.measurement).toBeNull();
    editor.distanceClick(30, 40);
    expect(caption()).toEqual(["100 m"]);
    expect(host.querySelector("g.measure polyline")).not.toBeNull();
    expect(editor.map.streets).toEqual([]);
    editor.cancel();
    expect(host.querySelector("g.measure")).toBeNull();
    editor.distanceClick(0, 0);
    editor.distanceClick(10, 0);
    editor.tool = "select";
    expect(editor.measurement).toBeNull();
  });

  it("polyline length: shown after each point, kept when finished", () => {
    editor.map.style.metersPerPixel = 2;
    editor.tool = "length";
    editor.lengthClick(0, 0);
    expect(editor.measurement).toBeNull();
    editor.lengthClick(30, 40);
    expect(caption()).toEqual(["100 m"]);
    editor.lengthClick(30, 40); // a double-click's second click adds nothing
    editor.lengthClick(30, 100);
    expect(caption()).toEqual(["220 m"]);
    editor.finishDrawing();
    expect(editor.pending).toEqual([]);
    expect(caption()).toEqual(["220 m"]);
    expect(editor.map.streets).toEqual([]);
  });

  it("area: a polygon, its area in m²", async () => {
    editor.tool = "area";
    square();
    await Promise.resolve();
    expect(caption()).toEqual(["10,000 m²"]);
    expect(editor.map.parks).toEqual([]);
    expect(editor.pending).toEqual([]);
  });

  it("population: the area, population and density from what is asked", async () => {
    editor.askPopulation = async () => ({ coverage: 0.5, storeys: 4, space: 40 });
    editor.tool = "population";
    square();
    await new Promise((r) => setTimeout(r, 0));
    expect(caption()).toEqual(["10,000 m²", "Population: 500", "Density: 50,000 per km²"]);
    // Cancelled: nothing shown.
    editor.askPopulation = async () => null;
    editor.cancel();
    square();
    await new Promise((r) => setTimeout(r, 0));
    expect(editor.measurement).toBeNull();
  });
});

describe("City block", () => {
  const ref = { kind: "block", id: 1 } as const;
  function drawBlock(pattern: "perimeter" | "open" | "sparse" | "suburban", x = 0, y = 0): void {
    editor.blockPattern = pattern;
    editor.blockRectangle = true;
    editor.tool = "block";
    editor.boxClick(x, y);
    editor.boxClick(x + 200, y + 100);
    editor.tool = "select";
  }
  const buildings = () => host.querySelectorAll('g.buildings path[data-block="1"]');

  it("lays out fewer buildings than asked if they would be narrower than 5 m, told once", () => {
    const tell = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.map.style.metersPerPixel = 0.1; // 5 m: 50 px; the block 20 m by 10 m
    drawBlock("perimeter");
    expect(tell).toHaveBeenCalledOnce();
    expect(tell.mock.calls[0][0]).toMatch(/fewer than asked fit in the block: none is narrower than 5 m/);
    const fitted = buildings().length;
    expect(fitted).toBeGreaterThan(0);
    expect(fitted).toBeLessThan(8);
    // Asked for no more than fit: no message.
    editor.setBlock(editor.map.blocks[0], { count: fitted });
    expect(tell).toHaveBeenCalledOnce();
    editor.separateBlock(editor.map.blocks[0]);
    expect(editor.map.buildings).toHaveLength(fitted);
  });

  it("is drawn by its corners as buildings, 14 m deep, and selected by any of them", () => {
    drawBlock("perimeter");
    expect(editor.map.blocks[0]).toMatchObject({
      pattern: "perimeter", name: "", points: [[0, 0], [200, 0], [200, 100], [0, 100]], depth: 14,
    });
    expect(buildings()).toHaveLength(8);
    expect(editor.objectAt(buildings()[3])).toEqual(ref);
    editor.select(ref);
    // Its vertices and centre: no anchor.
    expect(host.querySelectorAll("circle.handle")).toHaveLength(5);
    expect(host.querySelector("circle.handle.anchor")).toBeNull();
    expect(host.querySelector("polygon.block")!.classList.contains("selected")).toBe(true);
  });

  it("is drawn as a polygon by its vertices; one with too sharp or too wide a corner is refused", () => {
    const tell = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.blockPattern = "perimeter";
    editor.tool = "block";
    expect(editor.blockRectangle).toBe(false);
    // A concave corner of 224° inside: allowed.
    for (const p of [[0, 0], [200, 0], [200, 160], [100, 120], [0, 160]] as Point[]) editor.polygonClick(...p);
    editor.finishDrawing();
    expect(editor.map.blocks).toHaveLength(1);
    expect(editor.map.blocks[0].points).toHaveLength(5);
    expect(buildings().length).toBeGreaterThan(0);
    // 270° inside: refused, as a corner of 30° is.
    for (const p of [[300, 0], [500, 0], [500, 200], [400, 200], [400, 100], [300, 100]] as Point[]) {
      editor.polygonClick(...p);
    }
    editor.finishDrawing();
    expect(editor.map.blocks).toHaveLength(1);
    expect(tell).toHaveBeenLastCalledWith("A city block's corners are from 45° to 225° inside.");
    editor.cancel();
    for (const p of [[300, 300], [600, 300], [600, 140]] as Point[]) editor.polygonClick(...p);
    editor.finishDrawing();
    expect(editor.map.blocks).toHaveLength(1);
  });

  it("may not have its buildings overlap a building", () => {
    const alert = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.map.addBuilding("rectangle", [[10, 10], [30, 10], [30, 30], [10, 30]]);
    drawBlock("perimeter");
    expect(editor.map.blocks).toHaveLength(0);
    expect(alert).toHaveBeenCalledWith(CLASH_MESSAGES.block);
    editor.cancel();
    // In its courtyard (14 to 86 down) it fits; moved onto the building, refused.
    editor.map.buildings[0].points = [[90, 45], [110, 45], [110, 55], [90, 55]];
    drawBlock("perimeter");
    expect(editor.map.blocks).toHaveLength(1);
    expect(editor.moveControlPoint(ref, 4, [100, 50], [100, 85])).toBe(false);
    expect(editor.moveControlPoint(ref, 4, [100, 50], [300, 300])).toBe(true);
  });

  it("moves its vertices, keeping its corners from 45° to 225°, and rotates by a vertex", () => {
    drawBlock("perimeter");
    expect(editor.moveControlPoint(ref, 2, [200, 100], [250, 150])).toBe(true);
    expect(editor.map.blocks[0].points).toEqual([[0, 0], [200, 0], [250, 150], [0, 100]]);
    // A corner of 14°: refused.
    expect(editor.moveControlPoint(ref, 2, [250, 150], [600, 100])).toBe(false);
    expect(editor.map.blocks[0].points[2]).toEqual([250, 150]);
    // Ctrl+drag resizes it round its centre (see the free-form polygons' test); a vertex turns it whole.
    expect(editor.rotateControlPoint(ref, 0, [0, 0], [300, 0])).toBe(true);
    expect(editor.map.blocks[0].points[0][0]).not.toBeCloseTo(0);
  });

  it("sparse: the anchor shifts its buildings in its own directions, stopping at the edge, and turns them", () => {
    drawBlock("sparse");
    const b = editor.map.blocks[0];
    // 4 columns 50 wide, buildings 30 wide (spacing 40%): 10 px of room each way. 5 px right is
    // a tenth of a column; 10 more would take the last column out: refused.
    expect(editor.moveControlPoint(ref, 4, [25, 17], [30, 17])).toBe(true);
    expect(b.shift[0]).toBeCloseTo(0.1);
    expect(editor.moveControlPoint(ref, 4, [30, 17], [40, 17])).toBe(false);
    expect(b.shift[0]).toBeCloseTo(0.1);
    expect(editor.map.blocks.length).toBe(1);
    expect(host.querySelectorAll('g.buildings path[data-block="1"]')).toHaveLength(12);
    expect(editor.rotateControlPoint(ref, 4, [200, 50], [100, 150])).toBe(true);
    expect(b.angle).toBeCloseTo(90);
  });

  it("is set up in its Properties form, per pattern; Separate leaves its buildings as buildings", async () => {
    drawBlock("open");
    rightClick(buildings()[0]);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Properties…", "Separate", "Delete city block"]);
    closeContextMenu();
    let asked = await openProperties(buildings()[0], { "Number of buildings": 5, Chamfered: true, "Depth (m)": 12 });
    expect(asked.title).toBe("City block properties");
    expect(fieldLabels(asked)).toEqual(["Chamfered", "Randomness", "Number of buildings", "Depth (m)", "Spacing"]);
    expect(editor.map.blocks[0]).toMatchObject({ count: 5, chamfered: true, depth: 12 });
    expect(buildings()).toHaveLength(5);
    editor.undo();
    expect(editor.map.blocks[0]).toMatchObject({ chamfered: false, depth: 14 });
    expect(editor.map.blocks[0].count).not.toBe(5);
    editor.redo();
    editor.map.blocks[0].pattern = "perimeter";
    editor.select(ref);
    asked = await openProperties(buildings()[0]);
    // A perimeter block is no deeper than 14 m.
    expect(asked.fields.find((f) => f.label === "Depth (m)")).toMatchObject({ min: 5, max: 14 });
    editor.map.blocks[0].pattern = "sparse";
    editor.select(ref);
    asked = await openProperties(buildings()[0]);
    expect(fieldLabels(asked)).toEqual(["Chamfered", "Randomness", "Number of rows", "Number of columns", "Spacing"]);
    editor.map.blocks[0].pattern = "perimeter";
    editor.select(ref);
    rightClick(buildings()[0]);
    clickItem("Separate");
    expect(editor.map.blocks).toEqual([]);
    expect(editor.map.buildings).toHaveLength(5);
    expect(editor.map.buildings.every((b) => b.shape === "polygon" && b.name === "")).toBe(true);
    expect(editor.selection).toMatchObject({ kind: "group" });
  });

  it("suburban: no anchor, no Chamfered; Separate leaves its ground as parks", async () => {
    drawBlock("suburban");
    editor.select(ref);
    // Vertices and centre only: the centre (index 4) moves it whole.
    expect(editor.controlPoints(ref)).toHaveLength(5);
    expect(host.querySelectorAll("circle.handle.anchor")).toHaveLength(0);
    expect(editor.moveControlPoint(ref, 4, [100, 50], [110, 50])).toBe(true);
    expect(editor.map.blocks[0].points[0][0]).toBeCloseTo(10);
    expect(host.querySelector('polygon.block[data-block="1"]')!.getAttribute("fill")).not.toBe("none");
    const asked = await openProperties(buildings()[0], { "House offset": 100 });
    expect(fieldLabels(asked)).toEqual(["Randomness", "Number of buildings", "Spacing", "House offset"]);
    expect(editor.map.blocks[0].offset).toBe(100);
    // Its houses, not the plots' outlines.
    const houses = host.querySelectorAll('g.buildings path[data-block="1"]:not([fill="none"])').length;
    expect(houses).toBe(8);
    rightClick(buildings()[0]);
    clickItem("Separate");
    expect(editor.map.blocks).toEqual([]);
    expect(editor.map.buildings).toHaveLength(houses);
    // Each plot a nameless park.
    expect(editor.map.parks).toHaveLength(8);
    expect(editor.map.parks.every((p) => p.name === "")).toBe(true);
    expect(editor.selection).toMatchObject({ kind: "group" });
  });

  it("is copied and pasted to a free place, its buildings not overlapping", () => {
    drawBlock("perimeter");
    editor.select(ref);
    editor.copy();
    editor.paste();
    const [a, b] = editor.map.blocks;
    expect(b.points[0][0] - a.points[0][0] >= 200 || b.points[0][1] - a.points[0][1] >= 100).toBe(true);
  });
});

describe("block selection", () => {
  /** Alt+click at map (x, y), a drawing click. */
  function altClick(x: number, y: number): void {
    host.querySelector("svg")!.dispatchEvent(new MouseEvent("click", {
      bubbles: true, cancelable: true, clientX: x, clientY: y, altKey: true,
    }));
  }
  const rounded = (points: [number, number][]) => points.map(([x, y]) => [Math.round(x), Math.round(y)])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  beforeEach(() => {
    // Streets 20 px wide in a #, the middle a block from (110, 110) to (490, 290).
    for (const line of [[[0, 100], [1200, 100]], [[0, 300], [1200, 300]], [[100, 0], [100, 800]],
      [[500, 0], [500, 800]]] as [number, number][][]) editor.map.addStreet(line);
    editor.redraw();
  });

  it("makes a park, district or polygon building of the block clicked in", () => {
    const block = [[110, 110], [110, 290], [490, 110], [490, 290]];
    editor.tool = "park";
    altClick(300, 200);
    expect(rounded(editor.map.parks[0].points)).toEqual(block);
    expect(editor.pending).toEqual([]);
    editor.undo();
    editor.tool = "building";
    editor.shapeKind = "polygon";
    altClick(300, 200);
    expect(rounded(editor.map.buildings[0].points)).toEqual(block);
    editor.tool = "district";
    altClick(300, 200);
    expect(rounded(editor.map.districts[0].points)).toEqual(block);
    // A city block of the polygon tool (its buildings may not overlap the building); the rectangle tool takes none.
    editor.map.buildings.length = 0;
    editor.tool = "block";
    editor.blockRectangle = true;
    altClick(300, 200);
    expect(editor.map.blocks).toHaveLength(0);
    editor.cancel();
    editor.blockRectangle = false;
    altClick(300, 200);
    expect(rounded(editor.map.blocks[0].points)).toEqual(block);
  });

  it("makes a curved polygon follow the block, its corners sharp", () => {
    // A curved street closing the block from below, bulging down.
    editor.map.streets.splice(1, 1);
    editor.map.addStreet([[0, 300], [300, 400], [600, 300]], [1]);
    editor.redraw();
    editor.tool = "basin";
    editor.shapeKind = "curved";
    altClick(300, 200);
    const basin = editor.map.basins[0];
    expect(basin.shape).toBe("curved");
    const outline = shapeOutline({ shape: "curved", points: basin.points });
    // Sharp at the top corners; down to the street's edge, 10 px above its middle (350), in the middle.
    expect(outline).toContainEqual([110, 110]);
    expect(outline).toContainEqual([490, 110]);
    const bottom = Math.max(...outline.filter(([x]) => Math.abs(x - 300) < 5).map(([, y]) => y));
    expect(bottom).toBeCloseTo(340, 0);
  });

  it("measures the block's area", async () => {
    editor.tool = "area";
    altClick(300, 200);
    await settle();
    expect(rounded(editor.measurement!.points as [number, number][]))
      .toEqual([[110, 110], [110, 290], [490, 110], [490, 290]]);
  });

  it("tells when there is no block there, or the tool takes none", () => {
    const tell = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.tool = "park";
    altClick(300, 600); // reaching the canvas edge
    expect(editor.map.parks).toEqual([]);
    expect(tell).toHaveBeenCalledWith(expect.stringContaining("No block here"));
    // A vertex placed: Alt only stops snapping.
    editor.polygonClick(200, 150);
    altClick(300, 200);
    expect(editor.pending).toHaveLength(2);
    editor.cancel();
    // A box shape is drawn by its corners.
    editor.tool = "building";
    editor.shapeKind = "rectangle";
    altClick(300, 200);
    expect(editor.map.buildings).toEqual([]);
    expect(editor.pending).toEqual([[300, 200]]);
  });

  it("refuses what the tool refuses, as if its vertices had been clicked", () => {
    const tell = vi.spyOn(editor, "tell").mockImplementation(() => {});
    editor.map.addBuilding("rectangle", [[200, 150], [250, 150], [250, 200], [200, 200]]);
    editor.tool = "building";
    editor.shapeKind = "polygon";
    altClick(300, 250);
    expect(editor.map.buildings).toHaveLength(1);
    expect(editor.pending).toEqual([]);
    expect(tell).toHaveBeenCalledWith(CLASH_MESSAGES.building);
  });
});
