/** Map data model. */

import type { Point } from "./geometry";
import { DEFAULT_STYLE, DISTRICT_COLORS, type MapStyle } from "./style";

export const DEFAULT_MAP_WIDTH = 1200;
export const DEFAULT_MAP_HEIGHT = 800;

/** A railway is a street of its own type: unnamed, of fixed width, always curved. */
export const STREET_TYPES = ["auto", "pedestrian", "railway"] as const;
export type StreetType = (typeof STREET_TYPES)[number];

/** Width of a railway's band: its junctions with streets, and the gap a railway bridge cuts. */
export const RAILWAY_WIDTH = 10;

export interface Street {
  id: number;
  name: string;
  type: StreetType;
  /** Control points: a straight street has its two ends. */
  points: Point[];
  /** A curved street runs from the first to the last point, pulled toward those between. */
  curved: boolean;
  width: number;
  /** Position of the label centre along the street: 0 = start, 1 = end. */
  labelPos: number;
  /** Ids of the streets this one passes over by a bridge. */
  over: number[];
}

export const LANDMARK_KINDS = ["Monument", "Church", "Museum", "Theatre"] as const;
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];

/** Where a new landmark's label goes: this far below the landmark. */
export const LANDMARK_LABEL_OFFSET = 20;
/** Farthest a landmark's label can be moved from the landmark. */
export const LANDMARK_LABEL_RANGE = 50;

export interface Landmark {
  id: number;
  kind: LandmarkKind;
  name: string;
  x: number;
  y: number;
  /** Label centre relative to the landmark. */
  labelDx: number;
  labelDy: number;
}

/** A park: a closed polygon. */
export interface Park {
  id: number;
  name: string;
  points: Point[];
  /** Label centre relative to the polygon centre. */
  labelDx: number;
  labelDy: number;
}

export interface District extends Park {
  /** Index in DISTRICT_COLORS. */
  color: number;
}

/**
 * Shapes of buildings and squares. A polygon is kept by its vertices; the
 * others by the corners of their bounding box, in the order top left, top
 * right, bottom right, bottom left before any rotation. A capsule is a box,
 * at least as wide as high, capped by semicircles at its left and right sides
 * before rotation; a D-shape, at least half as wide as high, has one cap, on
 * its right side.
 */
export const SHAPE_KINDS = ["rectangle", "ellipse", "capsule", "dshape", "polygon"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export const SHAPE_NAMES: Record<ShapeKind, string> = {
  rectangle: "Rectangle", ellipse: "Ellipse", capsule: "Capsule", dshape: "D-shape",
  polygon: "Polygon",
};

export interface Building extends Park {
  shape: ShapeKind;
  /** Landmark icon in the centre of the building, if any. */
  icon: LandmarkKind | null;
}

export type SquareType = Exclude<StreetType, "railway">;

/**
 * A square meets streets and railways as a street does. It shares the id
 * numbering of streets, so `over` lists may hold the ids of both.
 */
export interface Square extends Park {
  shape: ShapeKind;
  type: SquareType;
  /** Ids of the streets this square passes over by a bridge. */
  over: number[];
}

/** Streets, railways and squares: what meets by crossings and bridges. */
export type Road = Street | Square;

export function isSquare(r: Road): r is Square {
  return "shape" in r;
}

export interface MapObjects {
  street: Street;
  landmark: Landmark;
  park: Park;
  district: District;
  building: Building;
  square: Square;
}

export type ObjectKind = keyof MapObjects;
export const OBJECT_KINDS: ObjectKind[] = [
  "street", "landmark", "park", "district", "building", "square",
];

export interface ObjectRef {
  kind: ObjectKind;
  id: number;
}

/**
 * Id of the street (or square) on top at the junction of a and b, or null for
 * a crossing. A railway always meets by a bridge: unless set otherwise, a
 * street or square passes over a railway, and the later railway (higher id)
 * over the earlier one.
 */
export function upperStreet(a: Road, b: Road): number | null {
  if (a.over.includes(b.id)) return a.id;
  if (b.over.includes(a.id)) return b.id;
  const railA = a.type === "railway";
  const railB = b.type === "railway";
  if (railA && railB) return Math.max(a.id, b.id);
  if (railA) return b.id;
  if (railB) return a.id;
  return null;
}

/** Make the junction of a and b a crossing (upperId null) or a bridge of upperId. */
export function setUpperStreet(a: Road, b: Road, upperId: number | null): void {
  a.over = a.over.filter((id) => id !== b.id);
  b.over = b.over.filter((id) => id !== a.id);
  if (upperId === a.id) a.over.push(b.id);
  else if (upperId === b.id) b.over.push(a.id);
}

function nextId(items: { id: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

export class CityMap {
  width: number;
  height: number;
  style: MapStyle = { ...DEFAULT_STYLE };
  streets: Street[] = [];
  landmarks: Landmark[] = [];
  parks: Park[] = [];
  districts: District[] = [];
  buildings: Building[] = [];
  squares: Square[] = [];

  constructor(width = DEFAULT_MAP_WIDTH, height = DEFAULT_MAP_HEIGHT) {
    this.width = width;
    this.height = height;
  }

  /** A deep copy, e.g. to undo changes to this one. */
  clone(): CityMap {
    const copy = new CityMap(this.width, this.height);
    copy.style = { ...this.style };
    copy.streets = structuredClone(this.streets);
    copy.landmarks = structuredClone(this.landmarks);
    copy.parks = structuredClone(this.parks);
    copy.districts = structuredClone(this.districts);
    copy.buildings = structuredClone(this.buildings);
    copy.squares = structuredClone(this.squares);
    return copy;
  }

  items<K extends ObjectKind>(kind: K): MapObjects[K][] {
    const lists: { [P in ObjectKind]: MapObjects[P][] } = {
      street: this.streets, landmark: this.landmarks, park: this.parks, district: this.districts,
      building: this.buildings, square: this.squares,
    };
    return lists[kind];
  }

  get<K extends ObjectKind>(kind: K, id: number): MapObjects[K] | undefined {
    return this.items(kind).find((item) => item.id === id);
  }

  getStreet(id: number): Street | undefined {
    return this.get("street", id);
  }

  /** Streets, railways and squares. */
  roads(): Road[] {
    return [...this.streets, ...this.squares];
  }

  /** The street, railway or square of the id. */
  getRoad(id: number): Road | undefined {
    return this.getStreet(id) ?? this.get("square", id);
  }

  /** Next id of a street or square: they share one numbering. */
  nextStreetId(): number {
    return nextId(this.roads());
  }

  /** A straight street has 2 points; a curved one may have more. */
  addStreet(points: Point[], curved = false, width = this.style.streetWidth): Street {
    if (points.length < 2 || (!curved && points.length > 2)) {
      throw new Error("A straight street needs 2 points, a curved one at least 2");
    }
    if (points.slice(1).every(([x, y]) => x === points[0][0] && y === points[0][1])) {
      throw new Error("A street needs distinct points");
    }
    const id = this.nextStreetId();
    const street: Street = {
      id, name: `Street #${id}`, type: "auto", points, curved, width, labelPos: 0.5, over: [],
    };
    this.streets.push(street);
    return street;
  }

  addRailway(points: Point[]): Street {
    const railway = this.addStreet(points, true, RAILWAY_WIDTH);
    railway.type = "railway";
    railway.name = "";
    return railway;
  }

  /** Add a copy of the object with a new id; a street or square copy passes over nothing. */
  addCopy<K extends ObjectKind>(kind: K, obj: MapObjects[K]): MapObjects[K] {
    const items = this.items(kind);
    const road = kind === "street" || kind === "square";
    const copy = { ...structuredClone(obj), id: road ? this.nextStreetId() : nextId(items) };
    if ("over" in copy) copy.over = [];
    items.push(copy);
    return copy;
  }

  /** Landmarks are named and numbered per kind: "Church #1", "Church #2", ... */
  addLandmark(kind: LandmarkKind, x: number, y: number): Landmark {
    const number = this.landmarks.filter((l) => l.kind === kind).length + 1;
    const landmark: Landmark = {
      id: nextId(this.landmarks), kind, name: `${kind} #${number}`,
      x, y, labelDx: 0, labelDy: LANDMARK_LABEL_OFFSET,
    };
    this.landmarks.push(landmark);
    return landmark;
  }

  addPark(points: Point[]): Park {
    const id = nextId(this.parks);
    const park: Park = { id, name: `Park #${id}`, points, labelDx: 0, labelDy: 0 };
    this.parks.push(park);
    return park;
  }

  /** A new district takes the color after the latest district's. */
  addDistrict(points: Point[]): District {
    const id = nextId(this.districts);
    const last = this.districts.at(-1);
    const color = last ? (last.color + 1) % DISTRICT_COLORS.length : 0;
    const district: District = {
      id, name: `District #${id}`, points, labelDx: 0, labelDy: 0, color,
    };
    this.districts.push(district);
    return district;
  }

  /** points: see SHAPE_KINDS. */
  addBuilding(shape: ShapeKind, points: Point[]): Building {
    const id = nextId(this.buildings);
    const building: Building = {
      id, name: `Building #${id}`, shape, points, labelDx: 0, labelDy: 0, icon: null,
    };
    this.buildings.push(building);
    return building;
  }

  /** points: see SHAPE_KINDS. Squares are numbered by name apart from streets. */
  addSquare(shape: ShapeKind, points: Point[]): Square {
    const number = this.squares.length + 1;
    const square: Square = {
      id: this.nextStreetId(), name: `Square #${number}`, shape, points,
      labelDx: 0, labelDy: 0, type: "auto", over: [],
    };
    this.squares.push(square);
    return square;
  }

  delete(ref: ObjectRef): void {
    const { kind, id } = ref;
    if (kind === "street" || kind === "square") this.deleteStreet(id);
    else if (kind === "landmark") this.landmarks = this.landmarks.filter((l) => l.id !== id);
    else if (kind === "park") this.parks = this.parks.filter((p) => p.id !== id);
    else if (kind === "building") this.buildings = this.buildings.filter((b) => b.id !== id);
    else this.districts = this.districts.filter((d) => d.id !== id);
  }

  /** Remove the street or square and the bridges others have over it. */
  deleteStreet(id: number): void {
    this.streets = this.streets.filter((s) => s.id !== id);
    this.squares = this.squares.filter((s) => s.id !== id);
    for (const r of this.roads()) r.over = r.over.filter((other) => other !== id);
  }
}
