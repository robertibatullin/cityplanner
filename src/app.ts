/** Application shell: menu bar, file commands, dialogs, keyboard shortcuts, title and status. */

import { type MenuItem, showContextMenu } from "./contextMenu";
import { askValue, type FormField, showChoice, showForm, showMessage } from "./dialogs";
import { Editor, MAX_STATION_RAILWAYS, type Tool } from "./editor";
import { canChooseSaveTarget, chooseSaveTarget, downloadFile, openFile, writeFile } from "./files";
import { TOOL_ICONS } from "./icons";
import {
  type AnyShape, BASIN_SHAPES, BLOCK_PATTERNS, BUILDING_SHAPES, CASTLE_SHAPES, CASTLE_TOWERS, type CastleTowers, CityMap,
  FRINGE_TYPES, GRID_TYPES, ICONLESS_KINDS, type IconlessKind, isIconless, LANDMARK_KINDS, SHAPE_KINDS, SHAPE_NAMES,
  MIN_STREET_METERS, minStreetWidth, type ScaleBar, type Title, TITLE_HORIZONTAL, TITLE_VERTICAL,
} from "./model";
import { type MapStyle, PT_PER_PX, toMeters, toPixels, toPoints } from "./style";
import { parseMap, serializeMap } from "./svgio";
import { version } from "../package.json";

const APP_NAME = "CityPlanner";

/** How long a notice stays in the status line, ms (see App.notify). */
const NOTICE_TIME = 6000;

/** The help's contents page, opened by Help > Help and F1, relative to the app's page. */
const HELP_PAGE = "help/index.html";

/** The message of Help > About this app; the version is package.json's. */
const ABOUT = `${APP_NAME}\nVersion ${version}\nBy Robert Ibatullin and Claude\nMIT License`;

/** The help, in a window of its own, the same one each time. */
function openHelp(): void {
  window.open(HELP_PAGE, "cityplanner-help");
}

/** Settings of the editor that a tool's variant sets with the tool (see variant). */
type ToolSettings = Partial<Pick<Editor,
  "shapeKind" | "castleTowers" | "gridType" | "gridWater" | "fringeType" | "waterwayShape" | "landmarkKind"
  | "blockPattern">>;

/**
 * A choice of a drawing tool: a variant of a tool family (see
 * TOOL_FAMILIES), or with `variants`, choices of its own (a castle's
 * shapes), which it is active if any of them is.
 */
interface ToolChoice {
  label: string;
  /**
   * Its plain key, a letter: one of no variants is chosen by it, one with
   * variants opens a menu of them at the mouse.
   */
  key?: string;
  /** The editor's tool is this choice (one of no variants). */
  active?: (ed: Editor) => boolean;
  /** Make it the editor's tool (one of no variants). */
  choose?: (ed: Editor) => void;
  variants?: ToolChoice[];
}

/** A tool and its variants (none: the tool alone), in the Draw menu's order. */
interface ToolFamily extends ToolChoice {
  /** The Draw menu's submenu it is in; none: the Draw menu itself. */
  group?: string;
  /** Its variants are listed in its group's submenu itself, not in a submenu of their own. */
  inline?: boolean;
  /** Its button's icon in the tool palette (see TOOL_ICONS). */
  icon: string;
}

/** The tool `tool` with the settings: a choice of no variants. */
function variant(label: string, tool: Tool, settings: ToolSettings = {}, key?: string): ToolChoice {
  const entries = Object.entries(settings) as [keyof ToolSettings, unknown][];
  return {
    label, key,
    active: (ed) => ed.tool === tool && entries.every(([name, value]) => ed[name] === value),
    choose: (ed) => {
      Object.assign(ed, settings);
      ed.tool = tool;
    },
  };
}

/** The choice is active: the editor's tool is it, or one of its variants. */
function isActive(ed: Editor, choice: ToolChoice): boolean {
  return choice.variants ? choice.variants.some((v) => isActive(ed, v)) : choice.active!(ed);
}

/** Names of the label tool's choices. */
const LABEL_NAMES: Record<IconlessKind, string> = { Area: "Area name", Label: "Label" };

/** Names of what stands at a castle's corners, in the castle tool's choices. */
const TOWER_NAMES: Record<CastleTowers, string> = {
  plain: "Plain corners", bastion: "Bastions", round: "Round towers",
};

const gridVariants = (water: boolean) =>
  GRID_TYPES.map((type) => variant(capitalized(type), "grid", { gridType: type, gridWater: water }));
const shapeVariants = (tool: Tool, shapes: readonly AnyShape[]) =>
  shapes.map((shape) => variant(SHAPE_NAMES[shape], tool, { shapeKind: shape }));

/**
 * The drawing tools, by family, in workflow order (by label only in long
 * lists of equals: landmark kinds): the Draw menu is built from them (see
 * drawItems), and the plain keys (see keyChoice).
 */
const TOOL_FAMILIES: ToolFamily[] = [
  {
    label: "Street", group: "Streets", inline: true, icon: TOOL_ICONS.street,
    variants: [variant("Straight", "street", {}, "S"), variant("Polyline", "polyline", {}, "P"),
      variant("Curved", "curve", {}, "C"), variant("Ring", "ring")],
  },
  { label: "Street grid", key: "G", group: "Streets", variants: gridVariants(false), icon: TOOL_ICONS.streetGrid },
  { label: "Square", key: "Q", group: "Streets", variants: shapeVariants("square", SHAPE_KINDS), icon: TOOL_ICONS.square },
  {
    label: "Railway", group: "Railways", inline: true, icon: TOOL_ICONS.railway,
    variants: [variant("Single railway", "railway", {}, "R"), variant("Railway network", "station")],
  },
  {
    label: "Waterway", key: "W", group: "Water", icon: TOOL_ICONS.waterway,
    variants: [variant("Straight", "waterway", { waterwayShape: "street" }),
      variant("Polyline", "waterway", { waterwayShape: "polyline" }),
      variant("Curved", "waterway", { waterwayShape: "curve" }), variant("Ring", "waterway", { waterwayShape: "ring" })],
  },
  { label: "Waterway grid", group: "Water", variants: gridVariants(true), icon: TOOL_ICONS.waterwayGrid },
  { label: "Basin/bay", group: "Water", variants: shapeVariants("basin", BASIN_SHAPES), icon: TOOL_ICONS.basin },
  { ...variant("Seashore", "sea"), group: "Water", icon: TOOL_ICONS.seashore },
  {
    label: "Shoreline fringe", key: "F", group: "Water", icon: TOOL_ICONS.fringe,
    variants: FRINGE_TYPES.map((type) => variant(capitalized(type), "fringe", { fringeType: type })),
  },
  {
    label: "Island/peninsula/hill", group: "Water", variants: shapeVariants("island", BASIN_SHAPES),
    icon: TOOL_ICONS.island,
  },
  {
    // The building shapes and castles: one selector, opened by B.
    label: "Building", key: "B", group: "Buildings", icon: TOOL_ICONS.building,
    variants: [
      ...shapeVariants("building", BUILDING_SHAPES),
      {
        label: "Castle",
        variants: CASTLE_SHAPES.map((shape) => ({
          label: SHAPE_NAMES[shape],
          variants: CASTLE_TOWERS.map((towers) =>
            variant(TOWER_NAMES[towers], "castle", { shapeKind: shape, castleTowers: towers })),
        })),
      },
    ],
  },
  {
    label: "City block", group: "Buildings", icon: TOOL_ICONS.block,
    variants: BLOCK_PATTERNS.map((pattern) => variant(capitalized(pattern), "block", { blockPattern: pattern })),
  },
  { ...variant("District", "district", {}, "D"), group: "Areas", icon: TOOL_ICONS.district },
  { ...variant("Park", "park", {}, "K"), group: "Areas", icon: TOOL_ICONS.park },
  {
    label: "Text", key: "T", icon: TOOL_ICONS.text,
    variants: ICONLESS_KINDS.map((kind) => variant(LABEL_NAMES[kind], "landmark", { landmarkKind: kind })),
  },
  {
    label: "Landmark", key: "L", icon: TOOL_ICONS.landmark,
    variants: [...LANDMARK_KINDS].sort().map((kind) => variant(kind, "landmark", { landmarkKind: kind })),
  },
];

/** The Select tool, first in the tool palette (see App.buildPalette); not in the Draw menu. */
const SELECT_TOOL: ToolFamily = { ...variant("Select", "select", {}, "V"), icon: TOOL_ICONS.select };

/** The choice of no variants that the choice is or holds, active in the editor, if any. */
function activeVariant(ed: Editor, choice: ToolChoice): ToolChoice | undefined {
  if (!choice.variants) return choice.active!(ed) ? choice : undefined;
  for (const v of choice.variants) {
    const active = activeVariant(ed, v);
    if (active) return active;
  }
  return undefined;
}

/** The first choice of no variants that the choice is or holds. */
function firstVariant(choice: ToolChoice): ToolChoice {
  return choice.variants ? firstVariant(choice.variants[0]) : choice;
}

/** A tool palette button's tooltip: the family's name and keys, its own or, listed in its group, its variants'. */
function paletteTooltip(family: ToolFamily): string {
  const keys = [family.key, ...(family.inline ? family.variants!.map((v) => v.key) : [])].filter((k) => k);
  return keys.length ? `${family.label} (${keys.join(", ")})` : family.label;
}

/** The tool choice of the plain key (a letter), if any: a family, or a variant listed in its group. */
function keyChoice(key: string): ToolChoice | undefined {
  return TOOL_FAMILIES.flatMap((f) => (f.inline ? f.variants! : [f])).find((c) => c.key === key);
}

/** Measuring tools chosen by Alt and a key (KeyboardEvent.code), as in the Measure menu. */
const MEASURE_KEYS: Record<string, Tool> = { KeyR: "distance", KeyL: "length", KeyA: "area", KeyP: "population" };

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

/**
 * Map colors set in Map > Colors, in dialog order: by group, groups and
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

/** The min and max of a field asking in meters a size whose limits are in map px. */
function metersRange(min: number, max: number, st: MapStyle): { min: number; max: number } {
  return { min: toMeters(min, st), max: toMeters(max, st) };
}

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
  /** The tool palette: a button per tool family, Select first (see buildPalette). */
  private readonly palette = byId("palette");
  private readonly paletteButtons: [ToolFamily, HTMLButtonElement][] = [];
  /** The variant of each family last used, chosen by its palette button. */
  private readonly lastVariant = new Map<ToolFamily, ToolChoice>();
  /** Latest mouse position in the window, where a key opens a menu of a family's variants (see keyChoice). */
  private mouse = { x: 0, y: 0 };
  /** The notice shown in the status line, if any (see notify). */
  private notice: string | null = null;
  private noticeTimer = 0;

  constructor() {
    this.editor = new Editor(this.workspace);
    this.editor.onChange = () => this.refresh();
    this.editor.ask = askValue;
    this.editor.askForm = showForm;
    this.editor.tell = (message) => this.notify(message);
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
        { label: "Subtitle", type: "text", value: title.subtitle },
        ...placementFields(title),
        { label: "Frame", type: "checkbox", value: title.enclosed },
        { label: "Font size (m)", type: "number", value: toMeters(title.fontSize, st), ...metersRange(4, 1000, st) },
        { label: "Font color", type: "color", value: title.color },
      ]);
      return values && {
        text: values[0],
        subtitle: values[1].trim(),
        vertical: values[2].toLowerCase() as Title["vertical"],
        horizontal: values[3].toLowerCase() as Title["horizontal"],
        enclosed: values[4] === "true",
        fontSize: toPixels(Number(values[5]), st),
        color: values[6],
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
    for (const name of ["File", "Edit", "View", "Draw", "Map", "Measure", "Help"]) {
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
    this.buildPalette();
    document.addEventListener("keydown", (e) => this.onKeyDown(e));
    // Space held pans (see Editor.holdSpace); leaving the window, it is no longer known to be held.
    document.addEventListener("keyup", (e) => {
      if (e.code === "Space") this.editor.holdSpace(false);
    });
    window.addEventListener("blur", () => this.editor.holdSpace(false));
    document.addEventListener("mousemove", (e) => {
      this.mouse = { x: e.clientX, y: e.clientY };
    });
    // The next click takes the notice away; caught first, so a notice the click itself gives stays.
    document.addEventListener("mousedown", () => this.notify(null), true);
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
        { label: "Select", shortcut: "V", ...tool("select") },
        { label: "Select all", shortcut: "Ctrl+A", action: () => ed.selectAll() },
        { label: "Undo", shortcut: "Ctrl+Z", disabled: !ed.canUndo, action: () => ed.undo() },
        { label: "Redo", shortcut: "Ctrl+Y", disabled: !ed.canRedo, action: () => ed.redo() },
        { label: "Copy", shortcut: "Ctrl+C", disabled: !ed.canCopy, action: () => ed.copy() },
        { label: "Paste", shortcut: "Ctrl+V", disabled: !ed.canPaste, action: () => ed.paste() },
        { label: "Preferences…", action: () => void this.askPreferences() },
      ];
    }
    if (name === "Map") {
      return [
        { label: "Canvas size…", action: () => void this.askCanvasSize() },
        { label: "Colors…", action: () => void this.askColors() },
        { label: "Map settings…", action: () => void this.askMapSettings() },
        { label: "Border…", action: () => void ed.editBorder() },
        { label: "Title…", action: () => void ed.editTitle() },
        { label: "Scale bar…", action: () => void ed.editScaleBar() },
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
            {
              label: "Tool palette", checked: !this.palette.hidden,
              action: () => { this.palette.hidden = !this.palette.hidden; },
            },
          ]),
        },
      ];
    }
    if (name === "Measure") {
      return [
        { label: "Distance", shortcut: "Alt+R", ...tool("distance") },
        { label: "Polyline length", shortcut: "Alt+L", ...tool("length") },
        { label: "Area", shortcut: "Alt+A", ...tool("area") },
        { label: "Population", shortcut: "Alt+P", ...tool("population") },
      ];
    }
    if (name === "Help") {
      return [
        { label: "Help", shortcut: "F1", action: () => openHelp() },
        { label: "About this app", action: () => showMessage(ABOUT) },
      ];
    }
    return this.drawItems();
  }

  /**
   * The Draw menu: the tool families (see TOOL_FAMILIES) in their groups'
   * submenus, in their order; a group, a family and a choice of variants are
   * checked if one of their items is.
   */
  private drawItems(): MenuItem[] {
    const items: MenuItem[] = [];
    for (const family of TOOL_FAMILIES) {
      const entries = family.inline ? family.variants!.map((v) => this.choiceItem(v)) : [this.choiceItem(family)];
      if (!family.group) {
        items.push(...entries);
        continue;
      }
      let group = items.find((item) => item.label === family.group);
      if (!group) items.push(group = { label: family.group, submenu: [] });
      group.submenu!.push(...entries);
      group.checked ||= entries.some((item) => item.checked);
    }
    return items;
  }

  /** The menu item of a tool choice: a submenu of its variants, if it has any. */
  private choiceItem(choice: ToolChoice): MenuItem {
    const ed = this.editor;
    return {
      label: choice.label, shortcut: choice.key, checked: isActive(ed, choice),
      ...(choice.variants ? { submenu: choice.variants.map((v) => this.choiceItem(v)) } : { action: () => choice.choose!(ed) }),
    };
  }

  /**
   * The tool palette: Select, then a button per tool family, in the Draw
   * menu's order, its tooltip its name and keys. A click chooses the family:
   * its variant used last, or its first; a click on the active family's
   * button, or on the corner arrow of one with variants, opens a menu of its
   * variants beside it, as in the Draw menu.
   */
  private buildPalette(): void {
    for (const family of [SELECT_TOOL, ...TOOL_FAMILIES]) {
      const button = document.createElement("button");
      button.type = "button";
      button.title = paletteTooltip(family);
      button.setAttribute("aria-label", family.label);
      button.innerHTML = `<svg viewBox="-10 -10 20 20"><path fill-rule="evenodd" d="${family.icon}"/></svg>`;
      if (family.variants) {
        const more = document.createElement("span");
        more.className = "more";
        button.append(more);
      }
      button.addEventListener("click", (e) => {
        const ed = this.editor;
        const onArrow = (e.target as Element).closest(".more") !== null;
        if (family.variants && (onArrow || isActive(ed, family))) {
          const rect = button.getBoundingClientRect();
          showContextMenu(rect.right, rect.top, family.variants.map((v) => this.choiceItem(v)));
        } else {
          (this.lastVariant.get(family) ?? firstVariant(family)).choose!(ed);
        }
      });
      this.palette.append(button);
      this.paletteButtons.push([family, button]);
    }
  }

  private refresh(): void {
    for (const [family, button] of this.paletteButtons) {
      const active = activeVariant(this.editor, family);
      if (active) this.lastVariant.set(family, active);
      button.classList.toggle("active", !!active);
    }
    const name = this.fileName ?? "Untitled";
    document.title = `${this.editor.dirty ? "*" : ""}${name} - ${APP_NAME}`;
    const zoom = `Zoom ${Math.round(this.editor.zoom * 100)}%`;
    this.status.classList.toggle("notice", this.notice !== null);
    this.status.textContent = this.notice ?? `${this.hint()}  |  Right-click: edit  |  ${zoom}`;
  }

  /**
   * Show the message in the status line, highlighted, in place of the hint,
   * until NOTICE_TIME has passed or the next click; null: take it away. The
   * editor's messages (see Editor.tell) are such notices, not dialogs, so
   * they do not stop the work.
   */
  private notify(message: string | null): void {
    if (message === null && this.notice === null) return;
    window.clearTimeout(this.noticeTimer);
    this.notice = message;
    if (message !== null) this.noticeTimer = window.setTimeout(() => this.notify(null), NOTICE_TIME);
    this.refresh();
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
        return "Click: select · double-click label: rename ·drag: move/reshape · arrows: move pointed handle · "
          + "right-drag: rotate · Ctrl+click: merge · drag on empty/Ctrl+A: group · Del: delete";
      case "street":
        return drawing ? `Straight ${way}: click end` + cancel : `Straight ${way}: click start`;
      case "distance":
        return drawing ? "Distance: click end" + cancel : "Distance: click start" + (ed.measurement ? cancel : "");
      case "length":
        return drawing ? "Polyline length: click points" + finish
          : "Polyline length: click start" + (ed.measurement ? cancel : "");
      case "area":
      case "population": {
        const what = tool === "area" ? "Area" : "Population";
        return drawing ? `${what}: click vertices` + finish
          : `${what}: click first vertex` + (ed.measurement ? cancel : "");
      }
      case "ring":
        return drawing ? `Ring ${way}: click opposite corner` + cancel : `Ring ${way}: click a corner`;
      case "station":
        return drawing ? "Railway network: click the station's opposite corner" + cancel
          : "Railway network: click a corner of the station";
      case "block": {
        const what = `City block (${ed.blockPattern})`;
        return drawing ? `${what}: click opposite corner` + cancel : `${what}: click a corner`;
      }
      case "polyline":
      case "curve":
      case "railway": {
        const what = tool === "railway" ? "Single railway"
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
    if (e.key === "F1") {
      e.preventDefault(); // not the browser's own help
      openHelp();
    } else if (typing) {
      return; // Esc too: it closes the name editor only
    } else if (e.key === "Escape") {
      this.editor.cancel();
    } else if (e.code === "Space") {
      e.preventDefault(); // Space would scroll the page or press a focused button
      if (!e.repeat) this.editor.holdSpace(true);
    } else if (e.key === "Delete") {
      this.editor.deleteSelected();
    } else if (e.key === "Enter") {
      this.editor.finishDrawing();
    } else if (plain && !e.shiftKey && e.key in ARROW_KEYS) {
      // Not scrolling the workspace, when a handle is moved.
      if (this.editor.nudge(...ARROW_KEYS[e.key], e.repeat)) e.preventDefault();
    } else if (plain && (e.key === "+" || e.key === "=" || e.key === "-")) {
      this.editor.zoomBy(e.key === "-" ? -1 : 1); // "=" is "+" without Shift
    } else if (plain && !e.shiftKey && e.code === "KeyV") {
      this.editor.tool = "select";
    } else if (plain && !e.shiftKey && e.code.startsWith("Key") && keyChoice(e.code.slice(3))) {
      // A tool, or a menu of a family's variants at the mouse.
      const choice = keyChoice(e.code.slice(3))!;
      if (choice.variants) showContextMenu(this.mouse.x, this.mouse.y, this.choiceItem(choice).submenu!);
      else choice.choose!(this.editor);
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

  // ---------- Edit and Map menu dialogs ----------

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
   * Map > Map settings, kept in the map: its scale, label font size (pt),
   * default street width (m) and the opacity of all districts' fills (%). A
   * new scale changes no drawing: the street width, if left as shown, stays
   * as wide; if changed, it is taken in meters on the new scale.
   */
  private async askMapSettings(): Promise<void> {
    const ed = this.editor;
    const style = ed.map.style;
    const width = String(toMeters(style.streetWidth, style));
    const values = await showForm("Map settings", [
      { label: "Meters per pixel", type: "number", value: style.metersPerPixel, min: 0.001, max: 1000 },
      { label: "Font size (pt)", type: "number", value: toPoints(style.fontSize), min: 3, max: 54 },
      { label: "Default street width (m)", type: "number", value: width, ...metersRange(1, 1000, style) },
      {
        label: "District opacity (%)", type: "number", value: Math.round(style.districtOpacity * 100),
        min: 0, max: 100,
      },
    ]);
    if (!values) return;
    const scaled = { ...style, metersPerPixel: Number(values[0]) };
    const streetWidth = values[2] === width ? style.streetWidth : toPixels(Number(values[2]), scaled);
    const least = minStreetWidth(scaled);
    ed.setStyle({
      ...scaled,
      fontSize: Number(values[1]) / PT_PER_PX,
      streetWidth: Math.max(streetWidth, least),
      districtOpacity: Number(values[3]) / 100,
    });
    if (streetWidth < least) {
      this.notify(`No street is narrower than ${MIN_STREET_METERS} m: the default width is raised to it.`);
    }
  }

  /**
   * Edit > Preferences, of the editor, not kept in the map: the coordinate
   * grid's spacing (m; shown or not as before) and whether right-drags
   * rotate in 15° steps.
   */
  private async askPreferences(): Promise<void> {
    const ed = this.editor;
    const style = ed.map.style;
    const spacing = String(toMeters(ed.coordinateSpacing, style));
    const values = await showForm("Preferences", [
      { label: "Coordinate grid spacing (m)", type: "number", value: spacing, ...metersRange(5, 1000, style) },
      { label: "Rotate in 15° steps", type: "checkbox", value: ed.rotateSteps },
    ]);
    if (!values) return;
    ed.rotateSteps = values[1] === "true";
    if (values[0] !== spacing) ed.setCoordinateGrid(ed.coordinateGrid, toPixels(Number(values[0]), style));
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
      showMessage(`Cannot open the file:\n${(err as Error).message}`);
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
      showMessage(`Cannot save the file:\n${(err as Error).message}`);
    }
  }

  private async write(handle: FileSystemFileHandle): Promise<void> {
    try {
      await writeFile(handle, serializeMap(this.editor.map));
    } catch (err) {
      showMessage(`Cannot save the file:\n${(err as Error).message}`);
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
