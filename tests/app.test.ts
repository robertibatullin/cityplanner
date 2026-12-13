import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app";
import { closeContextMenu } from "../src/contextMenu";

let app: App;

beforeEach(() => {
  document.body.innerHTML = '<div id="menubar"></div><div id="palette"></div><div id="workspace"></div><div id="status"></div>';
  app = new App();
});

afterEach(() => {
  closeContextMenu();
  document.body.innerHTML = "";
});

/** The labels of a menu's items: of the open menu, or of a submenu of its item `path`. */
function menuLabels(...path: string[]): string[] {
  let menu = document.querySelector(".context-menu")!;
  for (const label of path) {
    const host = Array.from(menu.querySelectorAll(":scope > .submenu-host"))
      .find((h) => h.querySelector(":scope > button > span")!.textContent === label)!;
    menu = host.querySelector(":scope > .context-menu")!;
  }
  return Array.from(menu.querySelectorAll(":scope > button > span:first-child, :scope > .submenu-host > button > span:first-child"),
    (span) => span.textContent!);
}

function openBarMenu(name: string): void {
  Array.from(document.querySelectorAll<HTMLButtonElement>("#menubar button")).find((b) => b.textContent === name)!.click();
}

const key = (code: string, type = "keydown") =>
  document.dispatchEvent(new KeyboardEvent(type, { code, key: code === "Space" ? " " : code.slice(3).toLowerCase(), bubbles: true }));

describe("Menu bar", () => {
  it("has File, Edit, View, Draw, Map, Measure, Help", () => {
    expect(Array.from(document.querySelectorAll("#menubar button"), (b) => b.textContent))
      .toEqual(["File", "Edit", "View", "Draw", "Map", "Measure", "Help"]);
  });

  it("lists the Draw menu's tools in workflow order, by group", () => {
    openBarMenu("Draw");
    expect(menuLabels()).toEqual(["Streets", "Railways", "Water", "Buildings", "Areas", "Text", "Landmark"]);
    expect(menuLabels("Streets")).toEqual(["Straight", "Polyline", "Curved", "Ring", "Street grid", "Square"]);
    expect(menuLabels("Railways")).toEqual(["Single railway", "Railway network"]);
    expect(menuLabels("Water")).toEqual(["Waterway", "Waterway grid", "Basin/bay", "Seashore", "Shoreline fringe",
      "Island/peninsula/hill"]);
    expect(menuLabels("Buildings")).toEqual(["Building", "City block"]);
    expect(menuLabels("Buildings", "Building").slice(-2)).toEqual(["H-shape", "Castle"]);
    expect(menuLabels("Buildings", "Building", "Castle", "Rectangle")).toEqual(["Plain corners", "Bastions", "Round towers"]);
    expect(menuLabels("Areas")).toEqual(["District", "Park"]);
    expect(menuLabels("Landmark")).toEqual(["Church", "Factory", "Government", "Monument", "Museum", "Science",
      "Theatre"]);
  });

  it("chooses a tool with its settings, and checks it and its groups", () => {
    openBarMenu("Draw");
    const menu = document.querySelector(".context-menu")!;
    const item = (label: string) => Array.from(menu.querySelectorAll("button"))
      .find((b) => b.querySelector("span")!.textContent === label)!;
    item("Bastions").click(); // the first: of Castle > Rectangle
    expect(app.editor.tool).toBe("castle");
    expect([app.editor.shapeKind, app.editor.castleTowers]).toEqual(["rectangle", "bastion"]);
    openBarMenu("Draw");
    const checked = Array.from(document.querySelectorAll(".context-menu button.checked span:first-child"),
      (s) => s.textContent);
    expect(checked).toEqual(["Buildings", "Building", "Castle", "Rectangle", "Bastions"]);
  });

  it("puts map settings and map elements in Map, the editor's preferences in Edit", () => {
    openBarMenu("Map");
    expect(menuLabels()).toEqual(["Canvas size…", "Colors…", "Map settings…", "Border…", "Title…", "Scale bar…"]);
    openBarMenu("Edit");
    expect(menuLabels()).toEqual(["Select", "Select all", "Undo", "Redo", "Copy", "Paste", "Preferences…"]);
  });
});

describe("Tool palette", () => {
  const button = (label: string) => document.querySelector<HTMLButtonElement>(`#palette button[aria-label="${label}"]`)!;
  const active = () => Array.from(document.querySelectorAll("#palette button.active"), (b) => b.getAttribute("aria-label"));

  it("has Select, then a button per tool family in the Draw menu's order, tooltips naming their keys", () => {
    expect(Array.from(document.querySelectorAll("#palette button"), (b) => b.getAttribute("aria-label"))).toEqual([
      "Select", "Street", "Street grid", "Square", "Railway", "Waterway", "Waterway grid", "Basin/bay", "Seashore",
      "Shoreline fringe", "Island/peninsula/hill", "Building", "City block", "District", "Park", "Text", "Landmark",
    ]);
    expect([button("Select").title, button("Street").title, button("Building").title, button("Seashore").title])
      .toEqual(["Select (V)", "Street (S, P, C)", "Building (B)", "Seashore"]);
    expect(button("Seashore").querySelector(".more")).toBeNull();
    expect(button("Square").querySelector(".more")).not.toBeNull();
    expect(active()).toEqual(["Street"]); // the editor's first tool
  });

  it("chooses a family's variant used last, or its first; on the active family, opens its variants", () => {
    button("Square").click();
    expect([app.editor.tool, app.editor.shapeKind]).toEqual(["square", "rectangle"]);
    expect(active()).toEqual(["Square"]);
    button("Square").click(); // active: its variants
    expect(menuLabels()[0]).toBe("Rectangle");
    Array.from(document.querySelectorAll<HTMLButtonElement>(".context-menu button"))
      .find((b) => b.querySelector("span")!.textContent === "Polygon")!.click();
    expect(app.editor.shapeKind).toBe("polygon");
    button("Select").click();
    expect(app.editor.tool).toBe("select");
    button("Square").click();
    expect([app.editor.tool, app.editor.shapeKind]).toEqual(["square", "polygon"]);
  });

  it("opens a family's variants by its corner arrow, active or not", () => {
    button("Building").querySelector<HTMLElement>(".more")!.click();
    expect(app.editor.tool).toBe("street"); // not chosen
    expect(menuLabels().slice(-1)).toEqual(["Castle"]);
  });

  it("is hidden and shown in View > Hide/show", () => {
    openBarMenu("View");
    expect(menuLabels("Hide/show")).toContain("Tool palette");
    Array.from(document.querySelectorAll<HTMLButtonElement>(".context-menu button"))
      .find((b) => b.querySelector("span")!.textContent === "Tool palette")!.click();
    expect(document.getElementById("palette")!.hidden).toBe(true);
  });
});

describe("Notices", () => {
  it("shows the editor's messages in the status line, highlighted, until the next click or a few seconds", () => {
    vi.useFakeTimers();
    const status = document.getElementById("status")!;
    app.editor.tell("Castles cannot overlap.");
    expect(document.querySelector(".dialog")).toBeNull(); // no dialog to click away
    expect(status.textContent).toBe("Castles cannot overlap.");
    expect(status.classList.contains("notice")).toBe(true);
    app.editor.tool = "park"; // the hint changes, the notice stays
    expect(status.textContent).toBe("Castles cannot overlap.");
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(status.classList.contains("notice")).toBe(false);
    expect(status.textContent).toContain("Park: click first vertex");
    app.editor.tell("Again.");
    vi.advanceTimersByTime(6000);
    expect(status.textContent).toContain("Park: click first vertex");
    vi.useRealTimers();
  });
});

describe("Keys", () => {
  it("V selects the Select tool; Space does not change the tool, but pans while held", () => {
    key("KeyD");
    expect(app.editor.tool).toBe("district");
    key("Space");
    expect(app.editor.tool).toBe("district");
    expect(document.getElementById("workspace")!.classList.contains("pan-ready")).toBe(true);
    key("Space", "keyup");
    expect(document.getElementById("workspace")!.classList.contains("pan-ready")).toBe(false);
    key("KeyV");
    expect(app.editor.tool).toBe("select");
  });

  it("chooses a tool of no variants by its key; opens a menu of a family's variants at the mouse", () => {
    const ed = app.editor;
    key("KeyC");
    expect(ed.tool).toBe("curve");
    key("KeyR");
    expect(ed.tool).toBe("railway");
    key("KeyW");
    expect(ed.tool).toBe("railway"); // unchanged until chosen
    expect(menuLabels()).toEqual(["Straight", "Polyline", "Curved", "Ring"]);
    key("KeyB");
    expect(menuLabels().slice(-2)).toEqual(["H-shape", "Castle"]);
    expect(menuLabels("Castle")).toEqual(["Rectangle", "Polygon"]);
  });

  it("shows the keys in the Draw menu", () => {
    openBarMenu("Draw");
    const shortcuts = Array.from(document.querySelectorAll(".context-menu button"), (b) =>
      `${b.querySelector("span")!.textContent}:${b.querySelector(".shortcut")?.textContent ?? ""}`);
    expect(shortcuts).toEqual(expect.arrayContaining(["Straight:S", "Polyline:P", "Ring:", "Street grid:G",
      "Single railway:R", "Railway network:", "Waterway:W", "Building:B", "City block:", "Castle:", "District:D",
      "Landmark:L"]));
  });
});
