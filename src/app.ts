/** Application shell: menu bar, file commands, dialogs, keyboard shortcuts, title and status. */

import { type MenuItem, showContextMenu } from "./contextMenu";
import { Editor, MAX_STATION_RAILWAYS, type Tool, type WaterwayShape } from "./editor";
import { canChooseSaveTarget, chooseSaveTarget, downloadFile, openFile, writeFile } from "./files";
import {
  type AnyShape, BASIN_SHAPES, BLOCK_PATTERNS, BUILDING_SHAPES, CASTLE_SHAPES, CASTLE_TOWERS, type CastleTowers, CityMap,
  type FringeType, type GridType, ICONLESS_KINDS, type IconlessKind, isIconless, LANDMARK_KINDS, SHAPE_KINDS, SHAPE_NAMES,
  type ScaleBar, type Title, TITLE_HORIZONTAL, TITLE_VERTICAL,
} from "./model";
import { type MapStyle, PT_PER_PX, toMeters, toPixels, toPoints } from "./style";
import { parseMap, serializeMap } from "./svgio";

const APP_NAME = "CityPlanner";

/**
 * Tools chosen by a plain key press (KeyboardEvent.code). L opens a menu of
 * landmark kinds, T of text kinds (landmarks with no icon), B of Draw > Building, Q of square shapes, W a menu of
 * waterway types, F a menu of shoreline fringe types, G a menu of street grid types.
 */
const TOOL_KEYS: Record<string, Tool> = {
  Space: "select", KeyS: "street", KeyP: "polyline", KeyC: "curve", KeyR: "railway", KeyK: "park",
  KeyD: "district",
};

/** Measuring tools chosen by Alt and a key (KeyboardEvent.code), as in the Measure menu. */
const MEASURE_KEYS: Record<string, Tool> = { KeyR: "distance", KeyA: "area", KeyP: "population" };

/** Directions of the arrow keys, which move the control point under the mouse (KeyboardEvent.key). */
const ARROW_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

/** Choices of the new map dialog: the background. */
const LAND = "Land";
const SEA = "Sea";

/** Choices of the railway network dialog: railways from the station's left side, or both sides. */
const ONE_SIDE = "From one side";
const BOTH_SIDES = "From both sides";

/** Names of the label tool's choices. */
const LABEL_NAMES: Record<IconlessKind, string> = { Area: "Area name", Label: "Label" };

/** Names of what stands at a castle's corners, in the castle tool's choices. */
const TOWER_NAMES: Record<CastleTowers, string> = {
  plain: "Plain corners", bastion: "Bastions", round: "Round towers",
};

/**
 * Map colors set in Edit > Colors, in dialog order: by group, groups and
 * colors in each alphabetically.
 */
const COLOR_FIELDS: [keyof MapStyle, string, string][] = [
  ["buildingFill", "Buildings", "Land and buildings"],
  ["landColor", "Land", "Land and buildings"],
  ["landmarkColor", "Landmarks", "Land and buildings"],
  ["parkFill", "Parks", "Land and buildings"],
  ["labelColor", "Labels", "Labels"],
  ["parkLabelColor", "Park labels", "Labels"],
  ["pedestrianFill", "Pedestrian streets", "Streets"],
  ["railwayColor", "Railways", "Streets"],
  ["streetStroke", "Street sides", "Streets"],
  ["streetFill", "Streets", "Streets"],
  ["beachStroke", "Beach sides and labels", "Water"],
  ["beachFill", "Beaches", "Water"],
  ["waterStroke", "Shorelines and water labels", "Water"],
  ["waterFill", "Water", "Water"],
];

interface FormField {
  label: string;
  type: "color" | "number" | "select" | "text";
  value: string | number;
  min?: number;
  max?: number;
  /** The choices of a select field: its value is one of them. */
  options?: string[];
  /** Caption of the box the field is shown in, with the fields of the same group next to it. */
  group?: string;
}

/** The min and max of a field asking in meters a size whose limits are in map px. */
function metersRange(min: number, max: number, st: MapStyle): { min: number; max: number } {
  return { min: toMeters(min, st), max: toMeters(max, st) };
}

/** Choices of a yes-or-no setting. */
const YES = "Yes";
const NO = "No";

/** Choices of the title's frame (see Title.enclosed). */
const ENCLOSED = "Enclosed";
const NOT_ENCLOSED = "Not enclosed";

function capitalized(word: string): string {
  return word[0].toUpperCase() + word.slice(1);
}

/** The fields of the title's or scale bar's placement: vertical, then horizontal. */
function placementFields(at: Pick<Title, "vertical" | "horizontal">): FormField[] {
  return [
    { label: "Vertical placement", type: "select", value: capitalized(at.vertical),
      options: TITLE_VERTICAL.map(capitalized) },
    { label: "Horizontal placement", type: "select", value: capitalized(at.horizontal),
      options: TITLE_HORIZONTAL.map(capitalized) },
  ];
}

/** The menu items in alphabetical order of their labels. */
function byLabel(items: MenuItem[]): MenuItem[] {
  return items.slice().sort((a, b) => a.label.localeCompare(b.label));
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

/**
 * A modal form. Resolves to the values entered, or null if cancelled. Fields
 * of a group are shown in a captioned box; the boxes side by side, 2 a row.
 */
function showForm(title: string, fields: FormField[]): Promise<string[] | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    const form = document.createElement("form");
    form.className = "dialog";
    const heading = document.createElement("h2");
    heading.textContent = title;
    form.append(heading);
    const groups = new Map<string, HTMLFieldSetElement>();
    /** Where the field goes: the box of its group, made when first needed, or the form. */
    const place = (field: FormField): HTMLElement => {
      if (field.group === undefined) return form;
      let box = groups.get(field.group);
      if (!box) {
        if (groups.size === 0) {
          const grid = document.createElement("div");
          grid.className = "dialog-groups";
          form.append(grid);
        }
        box = document.createElement("fieldset");
        const legend = document.createElement("legend");
        legend.textContent = field.group;
        box.append(legend);
        form.querySelector(".dialog-groups")!.append(box);
        groups.set(field.group, box);
      }
      return box;
    };
    const inputs = fields.map((field) => {
      const label = document.createElement("label");
      const caption = document.createElement("span");
      caption.textContent = field.label;
      if (field.type === "select") {
        const select = document.createElement("select");
        for (const option of field.options ?? []) select.add(new Option(option));
        select.value = String(field.value);
        label.append(caption, select);
        place(field).append(label);
        return select;
      }
      const input = document.createElement("input");
      input.type = field.type;
      input.value = String(field.value);
      if (field.type === "number") {
        input.required = true;
        input.step = "any";
        if (field.min !== undefined) input.min = String(field.min);
        if (field.max !== undefined) input.max = String(field.max);
      }
      label.append(caption, input);
      place(field).append(label);
      return input;
    });
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.textContent = "OK";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    buttons.append(ok, cancel);
    form.append(buttons);

    const close = (values: string[] | null) => {
      overlay.remove();
      resolve(values);
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      close(inputs.map((input) => input.value));
    });
    cancel.addEventListener("click", () => close(null));
    form.addEventListener("keydown", (e) => {
      e.stopPropagation(); // keys typed here are not editor hotkeys
      if (e.key === "Escape") close(null);
    });
    overlay.append(form);
    document.body.append(overlay);
    inputs[0]?.focus();
  });
}

/** A modal message with a button per choice. Resolves to the choice clicked, or null on Esc. */
function showChoice(message: string, choices: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    const box = document.createElement("div");
    box.className = "dialog";
    box.tabIndex = -1;
    const heading = document.createElement("h2");
    heading.textContent = message;
    const buttons = document.createElement("div");
    buttons.className = "dialog-buttons";
    const close = (choice: string | null) => {
      overlay.remove();
      resolve(choice);
    };
    for (const choice of choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = choice;
      button.addEventListener("click", () => close(choice));
      buttons.append(button);
    }
    box.addEventListener("keydown", (e) => {
      e.stopPropagation(); // not editor hotkeys
      if (e.key === "Escape") close(null);
    });
    box.append(heading, buttons);
    overlay.append(box);
    document.body.append(overlay);
    (buttons.firstElementChild as HTMLElement | null)?.focus();
  });
}

/** Choices of the offer to save unsaved changes. */
const SAVE = "Save";
const DONT_SAVE = "Don't save";
const CANCEL = "Cancel";

export class App {
  readonly editor: Editor;
  private fileName: string | null = null;
  private fileHandle: FileSystemFileHandle | null = null;
  private readonly status = byId("status");
  /** The open menu of the menu bar, if any. */
  private barMenu: HTMLElement | null = null;
  private readonly workspace = byId("workspace");
  /** Latest mouse position in the window, where the L key opens its menu. */
  private mouse = { x: 0, y: 0 };

  constructor() {
    this.editor = new Editor(this.workspace);
    this.editor.onChange = () => this.refresh();
    this.editor.askLevels = async (ways) => {
      const values = await showForm("Arrange layers: 1 = top, same number = crossing",
        ways.map(({ name, level }) => (
          { label: name, type: "number", value: level, min: 1, max: ways.length })));
      return values && values.map(Number);
    };
    this.editor.askStation = async () => {
      const values = await showForm("Railway network", [
        { label: "Railways", type: "select", value: ONE_SIDE, options: [ONE_SIDE, BOTH_SIDES] },
        {
          label: "Number of railways (per side)", type: "number", value: 2,
          min: 1, max: MAX_STATION_RAILWAYS,
        },
      ]);
      return values && { sides: values[0] === BOTH_SIDES ? 2 : 1, count: Number(values[1]) };
    };
    this.editor.askBorder = async (border) => {
      const st = this.editor.map.style;
      const values = await showForm("Border", [
        { label: "Width (m)", type: "number", value: toMeters(border.width, st), ...metersRange(1, 1000, st) },
      ]);
      return values && { width: toPixels(Number(values[0]), st) };
    };
    this.editor.askPopulation = async () => {
      const values = await showForm("Population", [
        { label: "Residential coverage (%)", type: "number", value: 30, min: 0, max: 100 },
        { label: "Average storeys", type: "number", value: 4, min: 1, max: 200 },
        { label: "Living space per person (m²)", type: "number", value: 30, min: 1, max: 1000 },
      ]);
      return values && {
        coverage: Number(values[0]) / 100, storeys: Number(values[1]), space: Number(values[2]),
      };
    };
    this.editor.askTitle = async (title) => {
      const st = this.editor.map.style;
      const values = await showForm("Title", [
        { label: "Text", type: "text", value: title.text },
        ...placementFields(title),
        { label: "Frame", type: "select", value: title.enclosed ? ENCLOSED : NOT_ENCLOSED,
          options: [ENCLOSED, NOT_ENCLOSED] },
        { label: "Font size (m)", type: "number", value: toMeters(title.fontSize, st), ...metersRange(4, 1000, st) },
        { label: "Font color", type: "color", value: title.color },
      ]);
      return values && {
        text: values[0],
        vertical: values[1].toLowerCase() as Title["vertical"],
        horizontal: values[2].toLowerCase() as Title["horizontal"],
        enclosed: values[3] === ENCLOSED,
        fontSize: toPixels(Number(values[4]), st),
        color: values[5],
      };
    };
    this.editor.askScaleBar = async (scaleBar) => {
      const { style: st, width } = this.editor.map;
      const values = await showForm("Scale bar", [
        { label: "Length (m)", type: "number", value: scaleBar.length, ...metersRange(1, width / 2, st) },
        ...placementFields(scaleBar),
      ]);
      return values && {
        length: Number(values[0]), // kept in meters (see ScaleBar.length)
        vertical: values[1].toLowerCase() as ScaleBar["vertical"],
        horizontal: values[2].toLowerCase() as ScaleBar["horizontal"],
      };
    };

    const menubar = byId("menubar");
    for (const name of ["File", "Edit", "Draw", "View", "Measure"]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.addEventListener("click", () => this.openMenu(button, name));
      // As in Windows: while a menu is open, hovering another title opens its menu.
      button.addEventListener("mouseenter", () => {
        if (this.barMenu?.isConnected) this.openMenu(button, name);
      });
      menubar.append(button);
    }
    document.addEventListener("keydown", (e) => this.onKeyDown(e));
    document.addEventListener("mousemove", (e) => {
      this.mouse = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("beforeunload", (e) => {
      if (this.editor.dirty) e.preventDefault();
    });
    this.refresh();
  }

  private openMenu(button: HTMLElement, name: string): void {
    const rect = button.getBoundingClientRect();
    this.barMenu = showContextMenu(rect.left, rect.bottom, this.menuItems(name));
  }

  /** Items of a menu of the menu bar, built when it opens, so they show the current state. */
  private menuItems(name: string): MenuItem[] {
    const ed = this.editor;
    const tool = (t: Tool) => ({ checked: ed.tool === t, action: () => { ed.tool = t; } });
    if (name === "File") {
      return [
        { label: "New…", shortcut: "Alt+N", action: () => void this.newMap() },
        { label: "New from visible", shortcut: "Alt+V", action: () => void this.newFromVisible() },
        {
          label: "New from selection", shortcut: "Alt+S", disabled: !ed.selectionBox,
          action: () => void this.newFrom(() => ed.newFromSelection()),
        },
        { label: "Open…", shortcut: "Ctrl+O", action: () => void this.open() },
        { label: "Save", shortcut: "Ctrl+S", action: () => void this.save() },
        { label: "Save As…", shortcut: "Ctrl+Shift+S", action: () => void this.saveAs() },
      ];
    }
    if (name === "Edit") {
      return [
        { label: "Select", shortcut: "Space", ...tool("select") },
        { label: "Select all", shortcut: "Ctrl+A", action: () => ed.selectAll() },
        { label: "Undo", shortcut: "Ctrl+Z", disabled: !ed.canUndo, action: () => ed.undo() },
        { label: "Redo", shortcut: "Ctrl+Y", disabled: !ed.canRedo, action: () => ed.redo() },
        { label: "Copy", shortcut: "Ctrl+C", disabled: !ed.canCopy, action: () => ed.copy() },
        { label: "Paste", shortcut: "Ctrl+V", disabled: !ed.canPaste, action: () => ed.paste() },
        { label: "Canvas size…", action: () => void this.askCanvasSize() },
        { label: "Colors…", action: () => void this.askColors() },
        { label: "Settings…", action: () => void this.askSettings() },
      ];
    }
    if (name === "View") {
      // Checked while shown; hidden on screen only, still saved (see ui.css).
      const shown = (label: string, hide: string): MenuItem => ({
        label, checked: !this.workspace.classList.contains(hide),
        action: () => this.workspace.classList.toggle(hide),
      });
      return [
        {
          label: "Zoom",
          submenu: [
            { label: "Full canvas", action: () => ed.zoomFull() },
            { label: "Zoom in", shortcut: "+", action: () => ed.zoomBy(1) },
            { label: "Zoom out", shortcut: "-", action: () => ed.zoomBy(-1) },
          ],
        },
        {
          label: "Hide/show",
          submenu: byLabel([
            shown("Border", "hide-border"),
            shown("Title", "hide-title"),
            shown("Scale bar", "hide-scale-bar"),
            {
              label: "Coordinate grid", checked: ed.coordinateGrid,
              action: () => ed.setCoordinateGrid(!ed.coordinateGrid),
            },
            shown("Districts", "hide-districts"),
            { label: "Icons", checked: ed.icons, action: () => ed.setIcons(!ed.icons) },
          ]),
        },
      ];
    }
    if (name === "Measure") {
      return [
        { label: "Distance", shortcut: "Alt+R", ...tool("distance") },
        { label: "Area", shortcut: "Alt+A", ...tool("area") },
        { label: "Population", shortcut: "Alt+P", ...tool("population") },
      ];
    }
    // Tools in groups, each a submenu checked if one of its items is; all sorted by label.
    const group = (label: string, items: MenuItem[], shortcut?: string): MenuItem => {
      const submenu = byLabel(items);
      return { label, shortcut, checked: submenu.some((item) => item.checked), submenu };
    };
    return byLabel([
      group("Map elements", [
        { label: "Border…", action: () => void ed.editBorder() },
        { label: "Scale bar…", action: () => void ed.editScaleBar() },
        { label: "Title…", action: () => void ed.editTitle() },
      ]),
      group("Building", this.buildingItems(), "B"),
      group("Area", [
        { label: "District", shortcut: "D", ...tool("district") },
        { label: "Park", shortcut: "K", ...tool("park") },
        {
          label: "Island/peninsula/hill", checked: ed.tool === "island",
          submenu: this.shapeItems("island"),
        },
        {
          label: "Square", shortcut: "Q", checked: ed.tool === "square",
          submenu: this.shapeItems("square"),
        },
      ]),
      {
        label: "Text", shortcut: "T", checked: ed.tool === "landmark" && isIconless(ed.landmarkKind),
        submenu: this.labelItems(),
      },
      {
        label: "Landmark", shortcut: "L", checked: ed.tool === "landmark" && !isIconless(ed.landmarkKind),
        submenu: this.landmarkItems(),
      },
      group("Railways", [
        { label: "Single railway", shortcut: "R", ...tool("railway") },
        { label: "Railway network", ...tool("station") },
      ]),
      group("Streets", [
        {
          label: "Street",
          checked: ed.tool === "street" || ed.tool === "polyline" || ed.tool === "curve"
            || ed.tool === "ring",
          submenu: byLabel([
            { label: "Straight", shortcut: "S", ...tool("street") },
            { label: "Polyline", shortcut: "P", ...tool("polyline") },
            { label: "Curved", shortcut: "C", ...tool("curve") },
            { label: "Ring", ...tool("ring") },
          ]),
        },
        {
          label: "Street grid", shortcut: "G", checked: ed.tool === "grid" && !ed.gridWater,
          submenu: this.gridItems(false),
        },
      ]),
      group("Water", [
        {
          label: "Basin/bay", checked: ed.tool === "basin",
          submenu: this.shapeItems("basin"),
        },
        { label: "Seashore", ...tool("sea") },
        {
          label: "Shoreline fringe", shortcut: "F", checked: ed.tool === "fringe",
          submenu: this.fringeItems(),
        },
        {
          label: "Waterway", shortcut: "W", checked: ed.tool === "waterway",
          submenu: this.waterwayItems(),
        },
        {
          label: "Waterway grid", checked: ed.tool === "grid" && ed.gridWater,
          submenu: this.gridItems(true),
        },
      ]),
    ]);
  }

  /** Choices of Draw > Building, also opened by B: castles, the building shapes, city blocks. */
  private buildingItems(): MenuItem[] {
    const ed = this.editor;
    return byLabel([
      ...this.shapeItems("building"),
      { label: "Castle", checked: ed.tool === "castle", submenu: this.castleItems() },
      { label: "City block", checked: ed.tool === "block", submenu: this.blockItems() },
    ]);
  }

  /** Choices of the fringe tool: quay, beach or thicket. */
  private fringeItems(): MenuItem[] {
    const ed = this.editor;
    const item = (label: string, type: FringeType): MenuItem => ({
      label,
      checked: ed.tool === "fringe" && ed.fringeType === type,
      action: () => {
        ed.fringeType = type;
        ed.tool = "fringe";
      },
    });
    return byLabel([item("Quay", "quay"), item("Beach", "beach"), item("Thicket", "thicket")]);
  }

  /** Choices of the street grid tool, or waterway grid tool if `water`: one per grid type. */
  private gridItems(water: boolean): MenuItem[] {
    const ed = this.editor;
    const item = (label: string, type: GridType): MenuItem => ({
      label,
      checked: ed.tool === "grid" && ed.gridWater === water && ed.gridType === type,
      action: () => {
        ed.gridType = type;
        ed.gridWater = water;
        ed.tool = "grid";
      },
    });
    return byLabel([item("Rectangular", "rectangular"), item("Radial", "radial"),
      item("Irregular", "irregular"), item("Braided", "braided")]);
  }

  /** Choices of the building, square, basin or island tool: one per shape. */
  private shapeItems(t: "building" | "square" | "basin" | "island"): MenuItem[] {
    const ed = this.editor;
    const shapes: readonly AnyShape[] = t === "basin" || t === "island" ? BASIN_SHAPES
      : t === "building" ? BUILDING_SHAPES : SHAPE_KINDS;
    return byLabel(shapes.map((shape) => ({
      label: SHAPE_NAMES[shape],
      checked: ed.tool === t && ed.shapeKind === shape,
      action: () => {
        ed.shapeKind = shape;
        ed.tool = t;
      },
    })));
  }

  /**
   * Choices of the castle tool: a rectangle or polygon, each with a submenu
   * of corners: plain, bastions or round towers.
   */
  private castleItems(): MenuItem[] {
    const ed = this.editor;
    return byLabel(CASTLE_SHAPES.map((shape): MenuItem => ({
      label: SHAPE_NAMES[shape],
      checked: ed.tool === "castle" && ed.shapeKind === shape,
      submenu: CASTLE_TOWERS.map((towers): MenuItem => ({
        label: TOWER_NAMES[towers],
        checked: ed.tool === "castle" && ed.shapeKind === shape && ed.castleTowers === towers,
        action: () => {
          ed.shapeKind = shape;
          ed.castleTowers = towers;
          ed.tool = "castle";
        },
      })),
    })));
  }

  /** Choices of the city block tool: one per pattern. */
  private blockItems(): MenuItem[] {
    const ed = this.editor;
    return BLOCK_PATTERNS.map((pattern) => ({
      label: capitalized(pattern),
      checked: ed.tool === "block" && ed.blockPattern === pattern,
      action: () => {
        ed.blockPattern = pattern;
        ed.tool = "block";
      },
    }));
  }

  /** Choices of the waterway tool: the shapes of streets. */
  private waterwayItems(): MenuItem[] {
    const ed = this.editor;
    const item = (label: string, shape: WaterwayShape): MenuItem => ({
      label,
      checked: ed.tool === "waterway" && ed.waterwayShape === shape,
      action: () => {
        ed.waterwayShape = shape;
        ed.tool = "waterway";
      },
    });
    return byLabel([item("Straight", "street"), item("Polyline", "polyline"), item("Curved", "curve"),
      item("Ring", "ring")]);
  }

  /** Choices of the landmark tool: one per kind. */
  private landmarkItems(): MenuItem[] {
    const ed = this.editor;
    return byLabel(LANDMARK_KINDS.map((kind) => ({
      label: kind,
      checked: ed.tool === "landmark" && ed.landmarkKind === kind,
      action: () => {
        ed.landmarkKind = kind;
        ed.tool = "landmark";
      },
    })));
  }

  /** Choices of the label tool: landmarks with no icon (see ICONLESS_KINDS). */
  private labelItems(): MenuItem[] {
    const ed = this.editor;
    return ICONLESS_KINDS.map((kind) => ({
      label: LABEL_NAMES[kind],
      checked: ed.tool === "landmark" && ed.landmarkKind === kind,
      action: () => {
        ed.landmarkKind = kind;
        ed.tool = "landmark";
      },
    }));
  }

  private refresh(): void {
    const name = this.fileName ?? "Untitled";
    document.title = `${this.editor.dirty ? "*" : ""}${name} - ${APP_NAME}`;
    const zoom = `Zoom ${Math.round(this.editor.zoom * 100)}%`;
    this.status.textContent = `${this.hint()}  |  Right-click: edit  |  ${zoom}`;
  }

  /** What the current tool expects next, in a few words. */
  private hint(): string {
    const ed = this.editor;
    const drawing = ed.pending.length > 0;
    const cancel = " · Esc: cancel";
    const finish = " · Enter/double-click: finish" + cancel;
    // The waterway tool draws as the street tool of its shape.
    const way = ed.tool === "waterway" ? "waterway" : "street";
    const tool = ed.tool === "waterway" ? ed.waterwayShape : ed.tool;
    switch (tool) {
      case "select":
        if (ed.selection?.kind === "group") {
          return `${ed.selection.refs.length} selected: drag to move · Ctrl+C: copy · Del: delete`
            + cancel;
        }
        return "Click: select/rename · drag: move/reshape · arrows: move pointed handle · "
          + "right-drag: rotate · Ctrl+click: merge · drag on empty/Ctrl+A: group · Del: delete";
      case "street":
        return drawing ? `Straight ${way}: click end` + cancel : `Straight ${way}: click start`;
      case "distance":
        return drawing ? "Distance: click end" + cancel : "Distance: click start" + (ed.measurement ? cancel : "");
      case "area":
      case "population": {
        const what = tool === "area" ? "Area" : "Population";
        return drawing ? `${what}: click vertices` + finish
          : `${what}: click first vertex` + (ed.measurement ? cancel : "");
      }
      case "ring":
        return drawing ? `Ring ${way}: click opposite corner` + cancel : `Ring ${way}: click a corner`;
      case "station":
        return drawing ? "Railway station: click opposite corner" + cancel
          : "Railway station: click a corner";
      case "block": {
        const what = `City block (${ed.blockPattern})`;
        return drawing ? `${what}: click opposite corner` + cancel : `${what}: click a corner`;
      }
      case "polyline":
      case "curve":
      case "railway": {
        const what = tool === "railway" ? "Railway"
          : `${tool === "polyline" ? "Polyline" : "Curved"} ${way}`;
        return drawing ? `${what}: click points` + finish : `${what}: click start`;
      }
      case "sea":
        if (!drawing) return "Seashore: click the canvas edge";
        return ed.seaShoreDone ? `Seashore: click the ${ed.map.openSea ? "land" : "sea"} side` + cancel
          : "Seashore: click points, end at the canvas edge" + cancel;
      case "fringe": {
        const what = capitalized(ed.fringeType);
        return drawing ? `${what}: click the other end (clockwise round a basin)` + cancel
          : `${what}: click a shoreline`;
      }
      case "landmark":
        return isIconless(ed.landmarkKind)
          ? `${LABEL_NAMES[ed.landmarkKind]}: click to place, then type it`
          : `Landmark (${ed.landmarkKind}): click to place`;
      case "building":
      case "castle":
      case "square":
      case "basin":
      case "island": {
        const name = {
          building: "Building", castle: "Castle", square: "Square", basin: "Basin/bay",
          island: "Island/peninsula/hill",
        }[tool];
        const towers = tool === "castle" ? `, ${TOWER_NAMES[ed.castleTowers].toLowerCase()}` : "";
        const what = `${name} (${SHAPE_NAMES[ed.shapeKind]}${towers})`;
        if (ed.shapeKind !== "polygon" && ed.shapeKind !== "curved") {
          return drawing ? `${what}: click opposite corner` + cancel : `${what}: click a corner`;
        }
        return drawing ? `${what}: click vertices` + finish : `${what}: click first vertex`;
      }
      default: {
        const what = tool === "park" ? "Park" : tool === "district" ? "District"
          : `${ed.gridType[0].toUpperCase()}${ed.gridType.slice(1)} ${ed.gridWater ? "waterway " : ""}grid`;
        // A district can share the marked vertices of others, and has none inside them.
        const shared = tool === "district" ? " (marked: shared; none inside districts)" : "";
        return drawing ? `${what}: click vertices${shared}` + finish
          : `${what}: click first vertex${shared}`;
      }
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    // Keys typed into a text box (the name editor) are its own.
    const typing = e.target instanceof HTMLInputElement;
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (e.key === "Escape") {
      this.editor.cancel();
    } else if (typing) {
      return;
    } else if (e.key === "Delete") {
      this.editor.deleteSelected();
    } else if (e.key === "Enter") {
      this.editor.finishDrawing();
    } else if (plain && !e.shiftKey && e.key in ARROW_KEYS) {
      // Not scrolling the workspace, when a handle is moved.
      if (this.editor.nudge(...ARROW_KEYS[e.key], e.repeat)) e.preventDefault();
    } else if (plain && (e.key === "+" || e.key === "=" || e.key === "-")) {
      this.editor.zoomBy(e.key === "-" ? -1 : 1); // "=" is "+" without Shift
    } else if (plain && !e.shiftKey && e.code in TOOL_KEYS) {
      e.preventDefault(); // Space would scroll the page or press a focused button
      this.editor.tool = TOOL_KEYS[e.code];
    } else if (plain && !e.shiftKey && e.code === "KeyL") {
      showContextMenu(this.mouse.x, this.mouse.y, this.landmarkItems());
    } else if (plain && !e.shiftKey && e.code === "KeyT") {
      showContextMenu(this.mouse.x, this.mouse.y, this.labelItems());
    } else if (plain && !e.shiftKey && e.code === "KeyW") {
      showContextMenu(this.mouse.x, this.mouse.y, this.waterwayItems());
    } else if (plain && !e.shiftKey && e.code === "KeyF") {
      showContextMenu(this.mouse.x, this.mouse.y, this.fringeItems());
    } else if (plain && !e.shiftKey && e.code === "KeyG") {
      showContextMenu(this.mouse.x, this.mouse.y, this.gridItems(false));
    } else if (plain && !e.shiftKey && e.code === "KeyB") {
      showContextMenu(this.mouse.x, this.mouse.y, this.buildingItems());
    } else if (plain && !e.shiftKey && e.code === "KeyQ") {
      showContextMenu(this.mouse.x, this.mouse.y, this.shapeItems("square"));
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code in MEASURE_KEYS) {
      e.preventDefault(); // not the browser's own Alt shortcuts, where it lets the page have them
      this.editor.tool = MEASURE_KEYS[e.code];
    } else if (e.ctrlKey && e.code === "KeyA") {
      e.preventDefault(); // not the page's text
      this.editor.selectAll();
    } else if (e.ctrlKey && e.code === "KeyC") {
      this.editor.copy();
    } else if (e.ctrlKey && e.code === "KeyV") {
      e.preventDefault();
      this.editor.paste();
    } else if (e.ctrlKey && (e.code === "KeyY" || (e.shiftKey && e.code === "KeyZ"))) {
      e.preventDefault();
      this.editor.redo();
    } else if (e.ctrlKey && e.code === "KeyZ") {
      e.preventDefault();
      this.editor.undo();
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && ["KeyN", "KeyV", "KeyS"].includes(e.code)) {
      // Not Ctrl+N or Ctrl+Shift+N: browsers keep those for new windows.
      e.preventDefault();
      if (e.code === "KeyN") void this.newMap();
      else if (e.code === "KeyV") void this.newFromVisible();
      else if (this.editor.selectionBox) void this.newFrom(() => this.editor.newFromSelection());
    } else if (e.ctrlKey && e.code === "KeyO") {
      e.preventDefault();
      void this.open();
    } else if (e.ctrlKey && e.code === "KeyS") {
      e.preventDefault();
      void (e.shiftKey ? this.saveAs() : this.save());
    }
  }

  // ---------- Edit menu dialogs ----------

  private async askCanvasSize(): Promise<void> {
    const { width, height, style: st } = this.editor.map;
    const values = await showForm("Canvas size", [
      { label: "Width (m)", type: "number", value: toMeters(width, st), ...metersRange(100, 20000, st) },
      { label: "Height (m)", type: "number", value: toMeters(height, st), ...metersRange(100, 20000, st) },
    ]);
    if (values) this.editor.setCanvasSize(toPixels(Number(values[0]), st), toPixels(Number(values[1]), st));
  }

  private async askColors(): Promise<void> {
    const style = this.editor.map.style;
    const values = await showForm("Colors", COLOR_FIELDS.map(([key, label, group]) => (
      { label, type: "color", value: style[key], group })));
    if (!values) return;
    const changed = { ...style };
    COLOR_FIELDS.forEach(([key], i) => Object.assign(changed, { [key]: values[i] }));
    this.editor.setStyle(changed);
  }

  /**
   * Settings of the map, kept in it: its scale, label font size (pt),
   * default street width (m) and the opacity of all districts' fills (%);
   * and of the editor: the coordinate grid's spacing (m; shown or not as
   * before) and whether right-drags rotate in 15° steps. A new scale changes
   * no drawing: a size in meters, if left as shown, stays as large; if
   * changed, it is taken in meters on the new scale.
   */
  private async askSettings(): Promise<void> {
    const ed = this.editor;
    const style = ed.map.style;
    const width = String(toMeters(style.streetWidth, style));
    const spacing = String(toMeters(ed.coordinateSpacing, style));
    const values = await showForm("Settings", [
      { label: "Meters per pixel", type: "number", value: style.metersPerPixel, min: 0.001, max: 1000, group: "Map" },
      { label: "Font size (pt)", type: "number", value: toPoints(style.fontSize), min: 3, max: 54, group: "Map" },
      {
        label: "Default street width (m)", type: "number", value: width, ...metersRange(1, 1000, style),
        group: "Map",
      },
      {
        label: "District opacity (%)", type: "number", value: Math.round(style.districtOpacity * 100),
        min: 0, max: 100, group: "Map",
      },
      {
        label: "Coordinate grid spacing (m)", type: "number", value: spacing, ...metersRange(5, 1000, style),
        group: "Editor",
      },
      {
        label: "Rotate in 15° steps", type: "select", value: ed.rotateSteps ? YES : NO, options: [YES, NO],
        group: "Editor",
      },
    ]);
    if (!values) return;
    const scaled = { ...style, metersPerPixel: Number(values[0]) };
    ed.rotateSteps = values[5] === YES;
    ed.setCoordinateGrid(ed.coordinateGrid,
      values[4] === spacing ? ed.coordinateSpacing : toPixels(Number(values[4]), scaled));
    ed.setStyle({
      ...scaled,
      fontSize: Number(values[1]) / PT_PER_PX,
      streetWidth: values[2] === width ? style.streetWidth : toPixels(Number(values[2]), scaled),
      districtOpacity: Number(values[3]) / 100,
    });
  }

  // ---------- files ----------

  /**
   * With unsaved changes, offer to save them first. True to go on: saved,
   * or not to be saved; false if cancelled, or the save did not happen.
   */
  private async offerSave(): Promise<boolean> {
    if (!this.editor.dirty) return true;
    const choice = await showChoice("The map has unsaved changes. Save them?", [SAVE, DONT_SAVE, CANCEL]);
    if (choice === SAVE) await this.save();
    return choice === DONT_SAVE || (choice === SAVE && !this.editor.dirty);
  }

  /** A new map of the background chosen: land, or sea. It cannot be changed later. */
  async newMap(): Promise<void> {
    if (!(await this.offerSave())) return;
    const values = await showForm("New map", [
      { label: "Background", type: "select", value: LAND, options: [LAND, SEA] },
    ]);
    if (!values) return;
    this.fileName = null;
    this.fileHandle = null;
    this.editor.setMap(new CityMap(undefined, undefined, values[0] === SEA));
  }

  /** File > New from visible: a new map of the part of this one the view shows (see Editor.newFromVisible). */
  newFromVisible(): Promise<void> {
    return this.newFrom(() => this.editor.newFromVisible());
  }

  /** A new map cut from this one by `crop` (File > New from visible, New from selection), with no file yet. */
  private async newFrom(crop: () => void): Promise<void> {
    if (!(await this.offerSave())) return;
    this.fileName = null;
    this.fileHandle = null;
    crop();
  }

  async open(): Promise<void> {
    if (!(await this.offerSave())) return;
    try {
      const file = await openFile();
      if (!file) return;
      const map = parseMap(file.text);
      this.fileName = file.name;
      this.fileHandle = file.handle;
      this.editor.setMap(map);
    } catch (err) {
      window.alert(`Cannot open the file:\n${(err as Error).message}`);
    }
  }

  async save(): Promise<void> {
    if (!this.fileHandle) return this.saveAs();
    await this.write(this.fileHandle);
  }

  async saveAs(): Promise<void> {
    const suggested = this.fileName ?? "map.svg";
    if (!canChooseSaveTarget()) {
      downloadFile(suggested, serializeMap(this.editor.map));
      this.fileName = suggested;
      this.markSaved();
      return;
    }
    try {
      const handle = await chooseSaveTarget(suggested);
      if (!handle) return;
      await this.write(handle);
    } catch (err) {
      window.alert(`Cannot save the file:\n${(err as Error).message}`);
    }
  }

  private async write(handle: FileSystemFileHandle): Promise<void> {
    try {
      await writeFile(handle, serializeMap(this.editor.map));
    } catch (err) {
      window.alert(`Cannot save the file:\n${(err as Error).message}`);
      return;
    }
    this.fileHandle = handle;
    this.fileName = handle.name;
    this.markSaved();
  }

  private markSaved(): void {
    this.editor.dirty = false;
    this.refresh();
  }
}
