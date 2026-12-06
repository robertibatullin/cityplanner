import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeContextMenu } from "../src/contextMenu";
import { Editor } from "../src/editor";
import { CityMap, LANDMARK_LABEL_RANGE } from "../src/model";
import { DEFAULT_STYLE, DISTRICT_COLORS } from "../src/style";

let host: HTMLElement;
let editor: Editor;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  editor = new Editor(host);
});

afterEach(() => {
  closeContextMenu();
  host.remove();
  vi.restoreAllMocks();
});

function drawStreet(): void {
  editor.streetClick(0, 50);
  editor.streetClick(200, 50);
}

function rightClick(el: Element): void {
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
}

function menuButtons(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(".context-menu button"));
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
    const shapes = host.querySelectorAll("polygon[data-street], line[data-street], text.label");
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
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Set width…", "Delete street"]);
  });

  it("does not make a street of a double click, e.g. on a street name", () => {
    drawStreet();
    editor.streetClick(100, 50);
    editor.streetClick(103, 48);
    expect(editor.map.streets).toHaveLength(1);
    expect(host.querySelectorAll("text.label")).toHaveLength(1);
  });

  it("changes width from the context menu and rejects bad input", () => {
    drawStreet();
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    const prompt = vi.spyOn(window, "prompt");

    prompt.mockReturnValue("6");
    rightClick(host.querySelector("g.street polygon")!);
    menuButtons()[0].click();
    expect(editor.map.streets[0].width).toBe(6);

    prompt.mockReturnValue("abc");
    rightClick(host.querySelector("g.street polygon")!);
    menuButtons()[0].click();
    expect(editor.map.streets[0].width).toBe(6);
    expect(alert).toHaveBeenCalledOnce();
  });

  it("cancels drawing when the tool changes", () => {
    editor.streetClick(10, 10);
    editor.tool = "select";
    expect(editor.pending).toEqual([]);
    expect(host.dataset.tool).toBe("select");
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
    menuButtons()[1].click();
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
    editor.setJunction(a, b, b.id);
    editor.select({ kind: "street", id: a.id });
    editor.deleteSelected();
    expect(editor.map.streets[0].over).toEqual([]);

    editor.undo();
    expect(editor.map.streets.map((s) => [s.id, s.over])).toEqual([[1, []], [2, [1]]]);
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
    editor.tool = "select";
  });

  afterEach(() => nameEditor()?.remove());

  it("is selected and edited in place when clicked", () => {
    clickLabel();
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

  it("keeps the name when editing is cancelled or left empty", () => {
    clickLabel();
    nameEditor()!.value = "Other";
    key(nameEditor()!, "Escape");
    expect(editor.map.streets[0].name).toBe("Street #1");

    clickLabel();
    nameEditor()!.value = "  ";
    nameEditor()!.blur();
    expect(nameEditor()).toBeNull();
    expect(editor.map.streets[0].name).toBe("Street #1");
  });

  it("is not edited in the street tool", () => {
    editor.tool = "street";
    clickLabel();
    expect(nameEditor()).toBeNull();
  });

  it("moves along the street", () => {
    editor.dirty = false;
    editor.moveLabel({ kind: "street", id: 1 }, 150, 80);
    expect(editor.map.streets[0].labelPos).toBeCloseTo(0.75);
    expect(Number(label().getAttribute("x"))).toBeCloseTo(150);
    expect(editor.dirty).toBe(true);
  });
});

describe("Junction", () => {
  beforeEach(() => {
    drawStreet(); // (0,50)-(200,50)
    editor.streetClick(100, 0);
    editor.streetClick(100, 200);
    editor.tool = "select";
  });

  function junction(): Element {
    return host.querySelector(".junction")!;
  }

  it("is selected by a click", () => {
    junction().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.selection).toEqual({ kind: "junction", a: 1, b: 2 });
    expect(junction().classList.contains("selected")).toBe(true);

    host.querySelector("rect.land")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.selection).toBeNull();
  });

  it("has its type chosen from the context menu", () => {
    const [a, b] = editor.map.streets;
    a.name = "Main";
    b.name = "High";
    rightClick(junction());
    const labels = () => menuButtons().map((btn) => btn.textContent);
    const checked = () => menuButtons().findIndex((btn) => btn.classList.contains("checked"));
    expect(labels()).toEqual(["Crossing", "Bridge: Main over High", "Bridge: High over Main"]);
    expect(checked()).toBe(0);

    menuButtons()[2].click();
    expect([a.over, b.over]).toEqual([[], [a.id]]);
    expect(editor.dirty).toBe(true);
    rightClick(junction());
    expect(checked()).toBe(2);

    menuButtons()[0].click();
    expect([a.over, b.over]).toEqual([[], []]);
  });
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
    expect(editor.map.streets[0]).toMatchObject({ x1: 0, y1: 50, x2: 210, y2: 90 });
    expect(editor.selection).toEqual(ref);
  });

  it("refuse to bring an end too close to the other", () => {
    expect(editor.moveControlPoint({ kind: "street", id: 1 }, 0, [0, 50], [195, 50])).toBe(false);
    expect(editor.map.streets[0]).toMatchObject({ x1: 0, x2: 200 });
  });

  it("move the whole street with the middle one, its label too", () => {
    const before = Number(host.querySelector("text.label")!.getAttribute("y"));
    editor.moveControlPoint({ kind: "street", id: 1 }, 2, [100, 50], [110, 80]);
    expect(editor.map.streets[0]).toMatchObject({ x1: 10, y1: 80, x2: 210, y2: 80, labelPos: 0.5 });
    expect(Number(host.querySelector("text.label")!.getAttribute("y"))).toBe(before + 30);
  });
});

describe("Landmark", () => {
  beforeEach(() => {
    editor.tool = "landmark";
    editor.landmarkKind = "Museum";
    editor.placeLandmark(100, 100);
  });

  it("is placed by a click and drawn as an icon over the streets", () => {
    expect(editor.map.landmarks[0]).toMatchObject({ kind: "Museum", name: "Museum #1", x: 100 });
    const icon = host.querySelector('g.landmark[data-landmark="1"]')!;
    expect(icon.parentElement!.getAttribute("class")).toBe("landmarks");
    expect(host.querySelector('text.label[data-landmark="1"]')?.textContent).toBe("Museum #1");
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
    editor.moveLabel({ kind: "landmark", id: 1 }, 400, 100);
    expect(editor.map.landmarks[0]).toMatchObject({ labelDx: LANDMARK_LABEL_RANGE, labelDy: 0 });
    expect(editor.selection).toEqual({ kind: "label", of: "landmark", id: 1 });
  });

  it("has only Delete in its context menu", () => {
    rightClick(host.querySelector("g.landmark path")!);
    expect(menuButtons().map((b) => b.textContent)).toEqual(["Delete landmark"]);
  });
});

describe("Park and district", () => {
  function drawSquare(): void {
    editor.polygonClick(0, 0);
    editor.polygonClick(100, 0);
    editor.polygonClick(100, 100);
    editor.polygonClick(0, 100);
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

  it("are closed by finishPolygon (Enter, double-click) once they have 3 vertices", () => {
    editor.tool = "district";
    editor.polygonClick(0, 0);
    editor.polygonClick(100, 0);
    editor.finishPolygon();
    expect(editor.map.districts).toEqual([]);
    editor.polygonClick(100, 100);
    editor.polygonClick(102, 101); // the second click of a double-click
    editor.finishPolygon();
    expect(editor.map.districts[0].points).toHaveLength(3);
  });

  it("are layered under the streets, districts under parks", () => {
    editor.tool = "park";
    drawSquare();
    editor.finishPolygon();
    editor.tool = "district";
    drawSquare();
    editor.finishPolygon();
    const layers = Array.from(host.querySelector("svg")!.children)
      .map((el) => el.getAttribute("class"));
    expect(layers.indexOf("districts")).toBeLessThan(layers.indexOf("parks"));
    expect(layers.indexOf("parks")).toBeLessThan(layers.indexOf("fills"));
  });

  it("are reshaped by a vertex and moved by the centre, label included", () => {
    editor.tool = "park";
    drawSquare();
    editor.finishPolygon();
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
    editor.finishPolygon();
    editor.moveLabel({ kind: "park", id: 1 }, 50, 80);
    editor.moveControlPoint({ kind: "park", id: 1 }, 4, [0, 0], [100, 0]);
    const label = host.querySelector('text.label[data-park="1"]')!;
    expect([label.getAttribute("x"), label.getAttribute("y")]).toEqual(["150", "80"]);
  });

  it("district color is chosen from its context menu", () => {
    editor.tool = "district";
    drawSquare();
    editor.finishPolygon();
    rightClick(host.querySelector("polygon.district")!);
    expect(menuButtons().map((b) => b.textContent))
      .toEqual(["Color", ...DISTRICT_COLORS.map((c) => c.name), "Delete district"]);
    menuButtons()[2].click(); // the second color, after the "Color" submenu title
    expect(editor.map.districts[0].color).toBe(1);
    expect(host.querySelector("polygon.district")!.getAttribute("fill"))
      .toBe(DISTRICT_COLORS[1].fill);
  });

  it("district label is larger and spaced out", () => {
    editor.tool = "district";
    drawSquare();
    editor.finishPolygon();
    const label = host.querySelector('text.label[data-district="1"]')!;
    expect(Number(label.getAttribute("font-size"))).toBeGreaterThan(editor.map.style.fontSize);
    expect(label.hasAttribute("letter-spacing")).toBe(true);
  });
});

describe("Map style", () => {
  it("is changed and undone like any other change", () => {
    drawStreet();
    editor.setStyle({ ...editor.map.style, landColor: "#000000", fontSize: 20 });
    expect(host.querySelector("rect.land")!.getAttribute("fill")).toBe("#000000");
    expect(host.querySelector("text.label")!.getAttribute("font-size")).toBe("20");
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