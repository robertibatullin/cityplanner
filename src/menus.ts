/** The context menus of map objects and junctions, their Properties forms, and the questions they ask. */

import { type MenuItem } from "./contextMenu";
import { type FormField } from "./dialogs";
import { type Editor } from "./editor";
import { type Junction, lawnOutline, type Point, splitLine } from "./geometry";
import {
  type Block, BOULEVARD_METERS, type Fringe, type Grid, isWater, type LabelMode, LANDMARK_KINDS, type LandmarkKind,
  type Layers, MAX_BLOCK_COUNT, mayBeBoulevard, MIN_STREET_METERS, mustBePedestrian, type ObjectRef, pairKey,
  PEDESTRIAN_METERS, possibleLayers, type Square, type Street, upperIn, type UpperOf, validLayers, wayLevels, wayName,
} from "./model";
import { DISTRICT_COLORS, type MapStyle, toMeters, toPixels } from "./style";

/** Most items "Arrange layers" lists; with more, it opens a dialog. */
const MAX_LAYER_ITEMS = 12;
/** Most ways of a junction "Arrange layers" lists the layers of; with more, it opens a dialog. */
const MAX_LISTED_WAYS = 5;
/** The item of "Arrange layers" making all ways of a junction cross. */
const ALL_CROSSING = "All crossing at the same level";
/** Most streets of a grid in either direction. */
const MAX_GRID_STREETS = 50;
/** Largest block size of an irregular grid, map px. */
const MAX_GRID_BLOCK = 2000;
/** Widths of streets, railways, waterways and fringes, map px. */
const MIN_WIDTH = 1;
const MAX_WIDTH = 1000;
/** The landmark icon field's choice of none. */
const NO_ICON = "None";

/**
 * The object's menu, of actions only: Properties… (see properties), if it
 * has values other than its name; for a named object, Rename… (see
 * Editor.hasName), opening the name editor over its label nearest window
 * point `at`, or at `at` if it has none on screen, and, if it has a name and
 * a label of its own (not a landmark with no icon, which is only its label),
 * the Label submenu (see labelItems); Split and Close/Open (a street), Separate
 * (a grid, a city block); Delete.
 */
export function objectMenu(editor: Editor, ref: ObjectRef, at: Point, label?: number): MenuItem[] {
  const obj = editor.map.get(ref.kind, ref.id)!;
  const named = editor.hasName(ref) ? obj as { name: string; labelMode?: LabelMode } : null;
  return [
    ...(properties(editor, ref) ? [{ label: "Properties…", action: () => void editProperties(editor, ref) }] : []),
    ...(named ? [{ label: "Rename…", action: () => editor.editName(ref, at) }] : []),
    ...(named?.name && !editor.isIconless(ref)
      ? [{ label: "Label", submenu: labelItems(editor, ref, named, at, label) }] : []),
    ...actionItems(editor, ref),
    { label: `Delete ${objectWhat(editor, ref)}`, action: () => editor.deleteSelected() },
  ];
}

/**
 * The Label submenu: its mode (see LabelMode), one of Automatic (shown as
 * decluttering decides), Always shown and Hidden; for a street, waterway or
 * fringe, Add a label here, another label of its name at the point of it
 * nearest window point `at`, or the nearest place with room for it (see
 * Editor.addLabel), and, right-clicked on one of its labels (`label`, its
 * index), if it has more, Remove this label.
 */
function labelItems(
  editor: Editor, ref: ObjectRef, obj: { labelMode?: LabelMode }, at: Point, label?: number,
): MenuItem[] {
  const mode = (text: string, m: LabelMode | undefined): MenuItem => ({
    label: text, checked: obj.labelMode === m, action: () => editor.setLabelMode(obj, m),
  });
  const items = [mode("Automatic", undefined), mode("Always shown", "shown"), mode("Hidden", "hidden")];
  if (ref.kind === "street" || ref.kind === "fringe") {
    const way = editor.map.get(ref.kind, ref.id)! as Street | Fringe;
    items.push({
      label: "Add a label here", disabled: obj.labelMode === "hidden",
      action: () => {
        const p = editor.toMapPoint(...at);
        if (p) editor.addLabel(way, p);
      },
    });
    if (label !== undefined && way.labels.length > 1) {
      items.push({ label: "Remove this label", action: () => editor.removeLabel(way, label) });
    }
  }
  return items;
}

/**
 * Split and Close or Open, of a polyline or curve (Close and Open not of a
 * railway network); Separate, of a grid (leaving its streets as streets of
 * their own) or a city block (leaving its buildings as buildings of their own).
 */
function actionItems(editor: Editor, ref: ObjectRef): MenuItem[] {
  if (ref.kind === "grid") return [{ label: "Separate", action: () => editor.separateGrid(editor.map.get("grid", ref.id)!) }];
  if (ref.kind === "block") {
    return [{ label: "Separate", action: () => editor.separateBlock(editor.map.get("block", ref.id)!) }];
  }
  if (ref.kind !== "street") return [];
  const street = editor.map.get("street", ref.id)!;
  if (street.ring) return [];
  const closable = street.points.length >= 3 && !editor.map.stationOf(street.id);
  return [
    ...(splitLine(street).length > 1 ? [{ label: "Split", action: () => editor.split(street) }] : []),
    ...(closable ? [street.closed ? { label: "Open", action: () => editor.open(street) }
      : { label: "Close", action: () => editor.close(street) }] : []),
  ];
}

/** What the object is, in words, as its menu and Properties form name it: "street", "quay", "street grid", … */
function objectWhat(editor: Editor, ref: ObjectRef): string {
  const map = editor.map;
  switch (ref.kind) {
    case "street": {
      const s = map.get("street", ref.id)!;
      return s.type === "railway" ? "railway" : isWater(s) ? "waterway" : "street";
    }
    case "fringe": return map.get("fringe", ref.id)!.type;
    case "island": return map.get("island", ref.id)!.type;
    case "sea": return map.get("sea", ref.id)!.type; // sea, or land on a sea map
    case "station": return "railway network";
    case "grid": return `${map.get("grid", ref.id)!.water ? "waterway" : "street"} grid`;
    case "block": return "city block";
    default: return editor.isIconless(ref) ? "label" : ref.kind;
  }
}

/** The values of a Properties form, by their fields' labels. */
type Values = (label: string) => string;

/**
 * An object's Properties form: its fields; the check of their values taken
 * together, the error to show if refused (each field's own limits are
 * checked by the form); and how the values are set, through the editor's
 * setters, each only if changed.
 */
interface Properties {
  fields: FormField[];
  check?: (v: Values) => string | null;
  apply: (v: Values) => void;
}

/**
 * Open the object's Properties form (see properties) and set the values
 * entered: one undo step.
 */
async function editProperties(editor: Editor, ref: ObjectRef): Promise<void> {
  const form = properties(editor, ref);
  if (!form) return;
  const lookup = (values: string[]): Values => (label) => values[form.fields.findIndex((f) => f.label === label)];
  const what = objectWhat(editor, ref);
  const values = await editor.askForm(`${what[0].toUpperCase()}${what.slice(1)} properties`, form.fields,
    form.check && ((vs) => form.check!(lookup(vs))));
  if (values) editor.asOneStep(() => form.apply(lookup(values)));
}

/**
 * The Properties form of the object, by its kind, or null if it has no
 * values but its name (see objectMenu): a street's name, width, Pedestrian
 * and Boulevard; a waterway's name and width; a quay's name, width and
 * Boulevard, a beach's name and width, a thicket's width; a square's name,
 * Pedestrian and Lawn; a building's name and landmark icon; a castle of
 * round towers, its name and tower protrusion; a district's name and color;
 * a grid's and a city block's numbers and toggles (see gridProperties,
 * blockProperties). A railway has none.
 */
function properties(editor: Editor, ref: ObjectRef): Properties | null {
  const map = editor.map;
  const st = map.style;
  switch (ref.kind) {
    case "street": {
      const s = map.get("street", ref.id)!;
      if (s.type === "railway") return null;
      if (isWater(s)) return merged(nameProperty(editor, s), widthProperty(editor, s, st));
      return merged(nameProperty(editor, s), widthProperty(editor, s, st), pedestrianProperty(editor, s, st),
        boulevardProperty(editor, s, st));
    }
    case "fringe": {
      const f = map.get("fringe", ref.id)!;
      if (f.type === "thicket") return widthProperty(editor, f, st);
      if (f.type === "beach") return merged(nameProperty(editor, f), widthProperty(editor, f, st));
      return merged(nameProperty(editor, f), widthProperty(editor, f, st), boulevardProperty(editor, f, st));
    }
    case "square": {
      const q = map.get("square", ref.id)!;
      const fits = lawnOutline(q.shape, q.points, st.streetWidth) !== null;
      return merged(nameProperty(editor, q), pedestrianProperty(editor, q, st), {
        fields: [{ label: "Lawn", type: "checkbox", value: q.lawn, disabled: !q.lawn && !fits }],
        apply: (v) => editor.setLawn(q, v("Lawn") === "true"),
      });
    }
    case "building": {
      const b = map.get("building", ref.id)!;
      return merged(nameProperty(editor, b), {
        fields: [{ label: "Landmark icon", type: "select", value: b.icon ?? NO_ICON, options: [NO_ICON, ...LANDMARK_KINDS] }],
        apply: (v) => {
          const icon = v("Landmark icon");
          editor.setBuildingIcon(b, icon === NO_ICON ? null : icon as LandmarkKind);
        },
      });
    }
    case "castle": {
      const c = map.get("castle", ref.id)!;
      if (c.towers !== "round") return null;
      const label = "Tower protrusion (% of tower width)";
      return merged(nameProperty(editor, c), {
        fields: [{ label, type: "number", value: c.protrusion, min: 0, max: 100 }],
        apply: (v) => editor.setCastle(c, { protrusion: Number(v(label)) }),
      });
    }
    case "district": {
      const d = map.get("district", ref.id)!;
      const names = DISTRICT_COLORS.map((c) => c.name);
      return merged(nameProperty(editor, d), {
        fields: [{ label: "Color", type: "select", value: names[d.color], options: names }],
        apply: (v) => {
          const color = names.indexOf(v("Color"));
          if (color !== d.color) editor.setDistrictColor(d, color);
        },
      });
    }
    case "grid": return gridProperties(editor, map.get("grid", ref.id)!);
    case "block": return blockProperties(editor, map.get("block", ref.id)!);
    default: return null;
  }
}

/** The properties of the parts, one form: their fields in order, all checks, set in order. */
function merged(...parts: Properties[]): Properties {
  return {
    fields: parts.flatMap((p) => p.fields),
    check: (v) => parts.reduce<string | null>((error, p) => error ?? p.check?.(v) ?? null, null),
    apply: (v) => parts.forEach((p) => p.apply(v)),
  };
}

function nameProperty(editor: Editor, obj: { name: string }): Properties {
  return {
    fields: [{ label: "Name", type: "text", value: obj.name }],
    apply: (v) => {
      const name = v("Name").trim();
      if (name !== obj.name) editor.setName(obj, name);
    },
  };
}

/**
 * The width field of a street, waterway, fringe or the streets of a grid
 * (`label`), in meters: from MIN_WIDTH, and for a street, quay or street grid
 * from MIN_STREET_METERS (see minStreetWidth), to MAX_WIDTH.
 */
function widthField(obj: { width: number } & ({ type: string } | Grid), st: MapStyle, label: string): FormField {
  const limited = "water" in obj ? !obj.water : obj.type === "auto" || obj.type === "pedestrian" || obj.type === "quay";
  const min = toMeters(MIN_WIDTH, st);
  return {
    label, type: "number", value: toMeters(obj.width, st),
    min: limited ? Math.max(min, MIN_STREET_METERS) : min, max: toMeters(MAX_WIDTH, st),
  };
}

/** The width the form gives, map px: left as shown, exactly as wide, with no rounding from meters. */
function enteredWidth(obj: { width: number }, st: MapStyle, entered: string): number {
  return entered === String(toMeters(obj.width, st)) ? obj.width : toPixels(Number(entered), st);
}

function widthProperty(editor: Editor, obj: Street | Fringe, st: MapStyle): Properties {
  const label = "Width (m)";
  return {
    fields: [widthField(obj, st, label)],
    apply: (v) => {
      const width = enteredWidth(obj, st, v(label));
      if (width !== obj.width) editor.setStreetWidth(obj, width);
    },
  };
}

/**
 * Pedestrian, of a street or square: a street narrower than
 * PEDESTRIAN_METERS, as entered, must be (see mustBePedestrian).
 */
function pedestrianProperty(editor: Editor, road: Street | Square, st: MapStyle): Properties {
  return {
    fields: [{ label: "Pedestrian", type: "checkbox", value: road.type === "pedestrian" }],
    check: (v) => ("controls" in road && v("Pedestrian") === "false"
      && mustBePedestrian(enteredWidth(road, st, v("Width (m)")), st)
      ? `A street narrower than ${PEDESTRIAN_METERS} m is pedestrian.` : null),
    apply: (v) => editor.setStreetType(road, v("Pedestrian") === "true" ? "pedestrian" : "auto"),
  };
}

/** Boulevard, of a street or quay: only one at least BOULEVARD_METERS wide, as entered (see mayBeBoulevard). */
function boulevardProperty(editor: Editor, way: Street | Fringe, st: MapStyle): Properties {
  return {
    fields: [{ label: "Boulevard", type: "checkbox", value: !!way.boulevard }],
    check: (v) => (v("Boulevard") === "true" && !mayBeBoulevard(enteredWidth(way, st, v("Width (m)")), st)
      ? `A boulevard is at least ${BOULEVARD_METERS} m wide.` : null),
    apply: (v) => editor.setBoulevard(way, v("Boulevard") === "true"),
  };
}

/**
 * A street or waterway grid's properties: its numbers of streets (an
 * irregular grid: its block size and dead end fraction; a braided grid:
 * number of streets and of turns), the width of its streets (a braided
 * grid's widest), whether they are pedestrian (not for a waterway grid;
 * streets narrower than PEDESTRIAN_METERS must be), their randomness (a
 * braided grid: its winding instead). The width is set first (see
 * setStreetWidth), then the rest (see setGrid).
 */
function gridProperties(editor: Editor, g: Grid): Properties {
  const st = editor.map.style;
  const ways = g.water ? "waterways" : "streets";
  const braided = g.type === "braided";
  const count = (label: string, i: 0 | 1, max = MAX_GRID_STREETS): FormField =>
    ({ label, type: "number", value: g.counts[i], min: 0, max, whole: true });
  // An irregular grid's block size is asked in whole meters, kept in whole map px.
  const counts = g.type === "rectangular"
    ? [count(`Number of horizontal ${ways}`, 0), count(`Number of vertical ${ways}`, 1)]
    : g.type === "radial" ? [count("Number of radii", 0), count("Number of rings", 1)]
      : braided ? [count(`Number of ${ways}`, 0), count("Number of turns", 1)]
        : [{
          label: "Block size (m)", type: "number" as const, value: Math.round(toMeters(g.counts[0], st)),
          min: 0, max: Math.round(toMeters(MAX_GRID_BLOCK, st)), whole: true,
        }, count("Dead end fraction (%)", 1, 100)];
  const width = `${braided ? "Max " : ""}${g.water ? "waterway" : "street"} width (m)`;
  const random = braided ? "Winding" : "Randomness";
  const fields: FormField[] = [
    ...counts,
    widthField(g, st, width[0].toUpperCase() + width.slice(1)),
    ...(g.water ? [] : [{ label: "Pedestrian", type: "checkbox" as const, value: g.pedestrian }]),
    { label: random, type: "number", value: braided ? g.winding : g.randomness, min: 0, max: 100, whole: true },
  ];
  const widthLabel = fields[2].label;
  return {
    fields,
    check: (v) => (!g.water && v("Pedestrian") === "false" && mustBePedestrian(enteredWidth(g, st, v(widthLabel)), st)
      ? `Streets narrower than ${PEDESTRIAN_METERS} m are pedestrian.` : null),
    apply: (v) => {
      const w = enteredWidth(g, st, v(widthLabel));
      if (w !== g.width) editor.setStreetWidth(g, w);
      const first = Number(v(counts[0].label));
      editor.setGrid(g, {
        counts: [g.type === "irregular" ? Math.round(toPixels(first, st)) : first, Number(v(counts[1].label))],
        ...(g.water ? {} : { pedestrian: v("Pedestrian") === "true" }),
        ...(braided ? { winding: Number(v(random)) } : { randomness: Number(v(random)) }),
      });
    },
  };
}

/**
 * A city block's properties: Chamfered (not suburban), Randomness, then by
 * pattern: perimeter, the number and depth of its buildings; open, these,
 * their spacing and Corners; sparse, its numbers of rows and columns and
 * the spacing; suburban, the number of houses, spacing and House offset.
 * Set all at once (see setBlock).
 */
function blockProperties(editor: Editor, b: Block): Properties {
  type Key = "count" | "rows" | "columns" | "depth" | "spacing" | "offset" | "randomness";
  const number = (label: string, key: Key, min: number, max: number): [FormField, Key] =>
    [{ label, type: "number", value: b[key], min, max, whole: true }, key];
  const count = number("Number of buildings", "count", 1, MAX_BLOCK_COUNT);
  const depth = number("Depth", "depth", 0, 100);
  const spacing = number("Spacing", "spacing", 0, 100);
  const numbers = [
    number("Randomness", "randomness", 0, 100),
    ...(b.pattern === "perimeter" ? [count, depth]
      : b.pattern === "open" ? [count, depth, spacing]
        : b.pattern === "suburban" ? [count, spacing, number("House offset", "offset", 0, 100)]
          : [number("Number of rows", "rows", 1, MAX_BLOCK_COUNT),
            number("Number of columns", "columns", 1, MAX_BLOCK_COUNT), spacing]),
  ];
  const toggles: (readonly [string, "chamfered" | "cornerBuildings"])[] = [
    ...(b.pattern === "suburban" ? [] : [["Chamfered", "chamfered"] as const]),
    ...(b.pattern === "open" ? [["Corners", "cornerBuildings"] as const] : []),
  ];
  return {
    fields: [
      ...toggles.map(([label, key]): FormField => ({ label, type: "checkbox", value: b[key] })),
      ...numbers.map(([field]) => field),
    ],
    apply: (v) => editor.setBlock(b, Object.fromEntries([
      ...toggles.map(([label, key]) => [key, v(label) === "true"]),
      ...numbers.map(([field, key]) => [key, Number(v(field.label))]),
    ])),
  };
}

/**
 * "Arrange layers": a submenu of the possible layers of the junction's ways
 * (see validLayers), top to bottom, all crossing first, greyed out where not
 * possible; layers that would contradict another junction of the same pair
 * of ways are greyed out too. With more than MAX_LAYER_ITEMS of them, or
 * more than MAX_LISTED_WAYS ways, a dialog instead.
 */
export function junctionMenu(editor: Editor, j: Junction): MenuItem[] {
  if (j.ways.length > MAX_LISTED_WAYS) {
    return [{ label: "Arrange layers…", action: () => void askLayers(editor, j) }];
  }
  const current = j.pairs.map(([a, b]) => editor.upper(a, b)).join();
  const all = possibleLayers(j.ways, j.pairs);
  const item = (label: string, layers: Layers): MenuItem => ({
    label,
    checked: j.pairs.map(([a, b]) => upperIn(layers, a, b)).join() === current,
    disabled: layersConflict(editor, j, layers),
    action: () => editor.setLayers(j, layers),
  });
  const crossing = all.find((layers) => layers.length === 1);
  const items: MenuItem[] = [
    crossing
      ? item(ALL_CROSSING, crossing)
      : { label: ALL_CROSSING, disabled: true },
    ...all.filter((layers) => layers !== crossing)
      .map((layers) => item(layersLabel(editor, layers), layers)),
  ];
  if (items.length > MAX_LAYER_ITEMS) {
    return [{ label: "Arrange layers…", action: () => void askLayers(editor, j) }];
  }
  return [{ label: "Arrange layers", submenu: items }];
}

/**
 * The layers top to bottom, in words: "Up Street over Down Street and High
 * Street crossing over Mid River".
 */
function layersLabel(editor: Editor, layers: Layers): string {
  return layers.map((level) => {
    const names = level.map((id) => wayName(editor.map.getWay(id)!));
    if (names.length === 1) return names[0];
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} crossing`;
  }).join(" over ");
}

/**
 * The layers would make another junction of the same pair of ways
 * impossible: a pair meets in one way wherever it meets.
 */
function layersConflict(editor: Editor, j: Junction, layers: Layers): boolean {
  const set = new Map<string, number | null>();
  for (const [a, b] of j.pairs) {
    const upper = upperIn(layers, a, b);
    if (upper !== editor.upper(a, b)) set.set(pairKey(a, b), upper);
  }
  if (set.size === 0) return false;
  const upper: UpperOf = (a, b) => {
    const key = pairKey(a, b);
    return set.has(key) ? set.get(key)! : editor.upper(a, b);
  };
  return editor.junctions.some((o) => o !== j
    && o.pairs.some(([a, b]) => set.has(pairKey(a, b)))
    && !validLayers(o.ways, o.pairs, upper));
}

/**
 * The dialog of a junction's layers: a level number per way, 1 on top,
 * ways of the same number crossing. Impossible layers are refused.
 */
export async function askLayers(editor: Editor, j: Junction): Promise<void> {
  const levels = wayLevels(j.ways, j.pairs, editor.upper);
  const rows = j.ways.map((w, i) => ({ name: wayName(w), level: (levels?.get(w.id) ?? i) + 1 }));
  const answer = await editor.askLevels(rows);
  if (!answer) return;
  const numbers = [...new Set(answer)].sort((p, q) => p - q);
  const layers = numbers.map((n) => j.ways.filter((_, i) => answer[i] === n).map((w) => w.id));
  if (!validLayers(j.ways, j.pairs, (a, b) => upperIn(layers, a, b))) {
    editor.tell("These layers are not possible: a railway or water cannot cross another way "
      + "on its level, water stays below squares, and only one way can go under water.");
  } else if (layersConflict(editor, j, layers)) {
    editor.tell("These layers contradict another junction of the same ways.");
  } else {
    editor.setLayers(j, layers);
  }
}

/**
 * Ask the width of a street, railway, waterway, fringe, or the streets of a
 * grid; or of several of them at once. A street or quay narrower than a
 * street may be is made that wide (see Editor.setStreetWidth).
 */
export async function askStreetWidth(
  editor: Editor, street: { width: number } | { width: number }[],
): Promise<void> {
  const st = editor.map.style;
  const first = [street].flat()[0].width;
  const shown = String(toMeters(first, st));
  const answer = await editor.ask("Width (m)", shown, true);
  if (answer === null) return;
  // Left as shown, exactly as wide: no rounding from meters.
  const width = answer === shown ? first : toPixels(Number(answer), st);
  const [min, max] = [toMeters(MIN_WIDTH, st), toMeters(MAX_WIDTH, st)];
  if (!Number.isFinite(width) || width < MIN_WIDTH || width > MAX_WIDTH) {
    editor.tell(`Width must be a number from ${min} to ${max}.`);
    return;
  }
  editor.setStreetWidth(street, width);
}
