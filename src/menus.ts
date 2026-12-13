/** The context menus of map objects and junctions, and the questions they ask. */

import { type MenuItem } from "./contextMenu";
import { type Editor } from "./editor";
import { type Junction, lawnOutline, type Point, splitLine } from "./geometry";
import {
  type Block, type Castle, type Fringe, type Grid, isWater, LANDMARK_KINDS, type LandmarkKind, type Layers,
  MAX_BLOCK_COUNT, mayBeBoulevard, mustBePedestrian, type ObjectRef, pairKey, possibleLayers, type Square, type Street, upperIn, type UpperOf,
  validLayers, wayLevels, wayName,
} from "./model";
import { DISTRICT_COLORS, toMeters, toPixels } from "./style";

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

/** The numbers of a city block its menu asks. */
type BlockNumber = "count" | "rows" | "columns" | "depth" | "spacing" | "offset" | "randomness";

/**
 * The object's menu; a nameless object other than a railway or thicket, which have no
 * name, offers "Add label" first, opening the name editor at window point
 * `at`. A named street, waterway, quay or beach offers "Add label" too:
 * another label of its name, at the point of it nearest `at`, or the
 * nearest place with room for it (see addLabel); and,
 * right-clicked on one of its labels (`label`, its index), if it has more,
 * "Remove label". A named object, other than a landmark with no icon, which is only its
 * label, offers "Show label" if any of its labels is not shown, hidden or left out by
 * decluttering (see LabelMode), and "Hide label" if any is; hidden, only "Show label".
 */
export function objectMenu(editor: Editor, ref: ObjectRef, at: Point, label?: number): MenuItem[] {
  const obj = editor.map.get(ref.kind, ref.id)!;
  if (ref.kind === "grid") return gridMenu(editor, obj as Grid);
  if (ref.kind === "block") return blockMenu(editor, obj as Block);
  const items = objectItems(editor, ref);
  if (!("name" in obj) || ("type" in obj && (obj.type === "railway" || obj.type === "thicket"))) {
    return items;
  }
  if (!obj.name) return [{ label: "Add label", action: () => editor.editName(ref, at) }, ...items];
  if (editor.isIconless(ref)) return items;
  const show: MenuItem = { label: "Show label", action: () => editor.setLabelMode(obj, "shown") };
  if (obj.labelMode === "hidden") return [show, ...items];
  const labels: MenuItem[] = [];
  // Its labels on screen, by index (a ring's label is 2 texts of one index).
  const onScreen = editor.labelsOnScreen(ref);
  const count = ref.kind === "street" || ref.kind === "fringe" ? (obj as Street | Fringe).labels.length : 1;
  if (ref.kind === "street" || ref.kind === "fringe") {
    const way = obj as Street | Fringe;
    labels.push({
      label: "Add label",
      action: () => {
        const p = editor.toMapPoint(...at);
        if (p) editor.addLabel(way, p);
      },
    });
    if (label !== undefined && way.labels.length > 1) {
      labels.push({ label: "Remove label", action: () => editor.removeLabel(way, label) });
    }
  }
  if (onScreen.size < count) labels.push(show);
  if (onScreen.size > 0) labels.push({ label: "Hide label", action: () => editor.setLabelMode(obj, "hidden") });
  return [...labels, ...items];
}

function objectItems(editor: Editor, ref: ObjectRef): MenuItem[] {
  const street = ref.kind === "street" ? editor.map.get("street", ref.id)! : null;
  const fringe = ref.kind === "fringe" ? editor.map.get("fringe", ref.id)! : null;
  const special = street && (street.type === "railway" || isWater(street));
  const what = special ? (street.type === "railway" ? "railway" : "waterway") : fringe ? fringe.type
    : ref.kind === "island" ? editor.map.get("island", ref.id)!.type
      : ref.kind === "sea" ? editor.map.get("sea", ref.id)!.type // sea, or land on a sea map
      : ref.kind === "station" ? "railway network" : editor.isIconless(ref) ? "label" : ref.kind;
  const del: MenuItem = { label: `Delete ${what}`, action: () => editor.deleteSelected() };
  // A polyline or curve, not of a railway network, can be closed; a closed one opened.
  const closable = street && !street.ring && street.points.length >= 3 && !editor.map.stationOf(street.id);
  const split: MenuItem[] = [
    ...(street && !street.ring && splitLine(street).length > 1
      ? [{ label: "Split", action: () => editor.split(street) }] : []),
    ...(closable ? [street.closed ? { label: "Open", action: () => editor.open(street) }
      : { label: "Close", action: () => editor.close(street) }] : []),
  ];
  if (street?.type === "railway") return [...split, del];
  // A street or quay too narrow for a boulevard has the toggle greyed out.
  const boulevard = (way: Street | Fringe): MenuItem => ({
    label: "Boulevard", checked: !!way.boulevard,
    disabled: !way.boulevard && !mayBeBoulevard(way.width, editor.map.style),
    action: () => editor.setBoulevard(way, !way.boulevard),
  });
  const banded = fringe ?? (street && isWater(street) ? street : null);
  if (banded) {
    return [{ label: "Set width…", action: () => askStreetWidth(editor, banded) },
      ...(fringe?.type === "quay" ? [boulevard(fringe)] : []), ...split, del];
  }
  const road = street ?? (ref.kind === "square" ? editor.map.get("square", ref.id)! : null);
  if (road) {
    // One toggle: a street or square is open to traffic unless pedestrian; frozen on a street too narrow.
    const pedestrian = road.type === "pedestrian";
    const types: MenuItem[] = [{
      label: "Pedestrian", checked: pedestrian,
      disabled: street !== null && pedestrian && mustBePedestrian(street.width, editor.map.style),
      action: () => editor.setStreetType(road, pedestrian ? "auto" : "pedestrian"),
    }];
    if (street) {
      return [{ label: "Set width…", action: () => askStreetWidth(editor, street) }, ...types,
        boulevard(street), ...split, del];
    }
    const q = road as Square;
    const fits = lawnOutline(q.shape, q.points, editor.map.style.streetWidth) !== null;
    return [
      ...types,
      {
        label: "Lawn", checked: q.lawn, disabled: !q.lawn && !fits,
        action: () => editor.setLawn(q, !q.lawn),
      },
      del,
    ];
  }
  if (ref.kind === "building") {
    const b = editor.map.get("building", ref.id)!;
    const icon = (label: string, kind: LandmarkKind | null): MenuItem => ({
      label, checked: b.icon === kind, action: () => editor.setBuildingIcon(b, kind),
    });
    const icons = LANDMARK_KINDS.map((kind) => icon(kind, kind));
    return [
      b.icon
        ? { label: "Landmark icon", submenu: [icon("None", null), ...icons] }
        : { label: "Add landmark icon", submenu: icons },
      del,
    ];
  }
  if (ref.kind === "castle" && editor.map.get("castle", ref.id)!.towers === "round") {
    const c = editor.map.get("castle", ref.id)!;
    return [{ label: "Tower protrusion…", action: () => askProtrusion(editor, c) }, del];
  }
  if (ref.kind === "district") {
    const d = editor.map.get("district", ref.id)!;
    const colors = DISTRICT_COLORS.map((c, i): MenuItem => ({
      label: c.name, checked: d.color === i, action: () => editor.setDistrictColor(d, i),
    }));
    return [{ label: "Color", submenu: colors }, del];
  }
  return [del];
}

/**
 * A street or waterway grid's menu: its numbers of streets (an irregular
 * grid: its block size and dead end fraction; a braided grid: number of
 * streets and of turns), the width of its streets (a braided grid's
 * widest), whether they are pedestrian (not for a waterway grid), their
 * randomness (a braided grid: its winding instead); Separate, which leaves
 * its streets as streets of their own.
 */
function gridMenu(editor: Editor, g: Grid): MenuItem[] {
  const ask = (label: string, value: number, max: number, set: (n: number) => Partial<Grid>): MenuItem => ({
    label: `${label}…`, action: () => askGridNumber(editor, g, label, value, max, set),
  });
  const count = (label: string, i: 0 | 1, max = MAX_GRID_STREETS): MenuItem =>
    ask(label, g.counts[i], max, (n) => ({ counts: i === 0 ? [n, g.counts[1]] : [g.counts[0], n] }));
  const ways = g.water ? "waterways" : "streets";
  const braided = g.type === "braided";
  // An irregular grid's block size is asked in whole meters, kept in whole map px.
  const st = editor.map.style;
  const blockSize = ask("Block size (m)", Math.round(toMeters(g.counts[0], st)),
    Math.round(toMeters(MAX_GRID_BLOCK, st)), (n) => ({ counts: [Math.round(toPixels(n, st)), g.counts[1]] }));
  const counts = g.type === "rectangular"
    ? [count(`Number of horizontal ${ways}`, 0), count(`Number of vertical ${ways}`, 1)]
    : g.type === "radial"
      ? [count("Number of radii", 0), count("Number of rings", 1)]
      : braided ? [count(`Number of ${ways}`, 0), count("Number of turns", 1)]
        : [blockSize, count("Dead end fraction", 1, 100)];
  const pedestrian: MenuItem[] = g.water ? [] : [{
    label: "Pedestrian", checked: g.pedestrian,
    disabled: g.pedestrian && mustBePedestrian(g.width, editor.map.style), // frozen on streets too narrow
    action: () => editor.setGridPedestrian(g, !g.pedestrian),
  }];
  const width = `${braided ? "Max " : ""}${g.water ? "waterway" : "street"} width…`;
  return [
    ...counts,
    { label: width[0].toUpperCase() + width.slice(1), action: () => askStreetWidth(editor, g) },
    ...pedestrian,
    braided
      ? ask("Winding", g.winding, 100, (n) => ({ winding: n }))
      : ask("Randomness", g.randomness, 100, (n) => ({ randomness: n })),
    { label: "Separate", action: () => editor.separateGrid(g) },
    { label: `Delete ${g.water ? "waterway" : "street"} grid`, action: () => editor.deleteSelected() },
  ];
}

/**
 * Ask a number from min to max, a whole one if `whole`, starting from
 * `value`: null if cancelled, or refused with a message.
 */
async function askNumber(
  editor: Editor, label: string, value: number, min: number, max: number, whole = false,
): Promise<number | null> {
  const answer = await editor.ask(`${label} (${min} to ${max})`, String(value), true);
  if (answer === null) return null;
  const n = Number(answer);
  if (!Number.isFinite(n) || (whole && !Number.isInteger(n)) || n < min || n > max) {
    editor.tell(`${label} must be a ${whole ? "whole " : ""}number from ${min} to ${max}.`);
    return null;
  }
  return n;
}

/** Ask a whole number from 0 to max for the grid, and set the values it gives (see Editor.setGrid). */
async function askGridNumber(
  editor: Editor, g: Grid, label: string, value: number, max: number, set: (n: number) => Partial<Grid>,
): Promise<void> {
  const n = await askNumber(editor, label, value, 0, max, true);
  if (n !== null && n !== value) editor.setGrid(g, set(n));
}

/** Ask a castle's tower protrusion (see Castle.protrusion), 0 to 100, and set it (see setCastle). */
async function askProtrusion(editor: Editor, c: Castle): Promise<void> {
  const n = await askNumber(editor, "Tower protrusion, % of tower width", c.protrusion, 0, 100);
  if (n !== null) editor.setCastle(c, { protrusion: n });
}

/**
 * A city block's menu: Chamfered, Randomness, then by pattern: perimeter,
 * the number and depth of its buildings; open, these, their spacing and
 * Corners; sparse, its numbers of rows and columns and the spacing;
 * suburban, not chamfered, the number of houses, spacing and House offset.
 * Then Separate, which leaves its buildings as buildings of their own.
 */
function blockMenu(editor: Editor, b: Block): MenuItem[] {
  const ask = (label: string, key: BlockNumber, min: number, max: number): MenuItem => ({
    label: `${label}…`, action: () => askBlockNumber(editor, b, label, key, min, max),
  });
  const toggle = (label: string, key: "chamfered" | "cornerBuildings"): MenuItem => ({
    label, checked: b[key], action: () => editor.setBlock(b, { [key]: !b[key] }),
  });
  const count = ask("Number of buildings", "count", 1, MAX_BLOCK_COUNT);
  const depth = ask("Depth", "depth", 0, 100);
  const spacing = ask("Spacing", "spacing", 0, 100);
  const pattern = b.pattern === "perimeter" ? [count, depth]
    : b.pattern === "open" ? [count, depth, spacing, toggle("Corners", "cornerBuildings")]
      : b.pattern === "suburban" ? [count, spacing, ask("House offset", "offset", 0, 100)]
        : [ask("Number of rows", "rows", 1, MAX_BLOCK_COUNT),
          ask("Number of columns", "columns", 1, MAX_BLOCK_COUNT), spacing];
  return [
    ...(b.pattern === "suburban" ? [] : [toggle("Chamfered", "chamfered")]),
    ask("Randomness", "randomness", 0, 100),
    ...pattern,
    { label: "Separate", action: () => editor.separateBlock(b) },
    { label: "Delete city block", action: () => editor.deleteSelected() },
  ];
}

/** Ask a whole number from min to max for the block and set it (see setBlock). */
async function askBlockNumber(
  editor: Editor, b: Block, label: string, key: BlockNumber, min: number, max: number,
): Promise<void> {
  const n = await askNumber(editor, label, b[key], min, max, true);
  if (n !== null) editor.setBlock(b, { [key]: n });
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
  const [min, max] = [toMeters(1, st), toMeters(1000, st)];
  if (!Number.isFinite(width) || width < 1 || width > 1000) {
    editor.tell(`Width must be a number from ${min} to ${max}.`);
    return;
  }
  editor.setStreetWidth(street, width);
}
