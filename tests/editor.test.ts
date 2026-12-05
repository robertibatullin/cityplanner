import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeContextMenu } from "../src/contextMenu";
import { Editor } from "../src/editor";
import { CityMap } from "../src/model";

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
    expect(editor.pendingStart).toEqual([100, 100]);
    expect(host.querySelector("line.preview")).not.toBeNull();

    editor.streetClick(300, 100);
    expect(editor.map.streets).toHaveLength(1);
    expect(editor.pendingStart).toBeNull();
    expect(editor.dirty).toBe(true);
    expect(host.querySelector("line.preview")).toBeNull();
    expect(host.querySelector("text.label")?.textContent).toBe("Street #1");
  });

  it("ignores a second click on the start point", () => {
    editor.streetClick(100, 100);
    editor.streetClick(100, 100);
    expect(editor.map.streets).toEqual([]);
    expect(editor.pendingStart).toEqual([100, 100]);
  });

  it("finds the street under any of its shapes", () => {
    drawStreet();
    const shapes = host.querySelectorAll("polygon[data-street], line[data-street], text.label");
    expect(shapes).toHaveLength(4);
    for (const el of shapes) {
      expect(editor.streetAt(el)?.name).toBe("Street #1");
    }
    expect(editor.streetAt(host.querySelector("rect.land"))).toBeUndefined();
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
    expect(editor.pendingStart).toBeNull();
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
    expect(editor.selection).toEqual({ kind: "street", street: 2 });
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
    editor.select({ kind: "label", street: 1 });
    editor.deleteSelected();
    expect(editor.map.streets).toHaveLength(2);
  });
});

describe("Undo", () => {
  it("undoes and redoes changes in order", () => {
    expect([editor.canUndo, editor.canRedo]).toEqual([false, false]);
    drawStreet();
    const s = editor.map.streets[0];
    editor.setStreetName(s, "Main");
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
    editor.select({ kind: "street", street: a.id });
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
    expect(editor.selection).toEqual({ kind: "label", street: 1 });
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
    editor.moveLabel(editor.map.streets[0], 150, 80);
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
