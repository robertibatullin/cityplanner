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

export interface MapObjects {
  street: Street;
  landmark: Landmark;
  park: Park;
  district: District;
}

export type ObjectKind = keyof MapObjects;
export const OBJECT_KINDS: ObjectKind[] = ["street", "landmark", "park", "district"];

export interface ObjectRef {
  kind: ObjectKind;
  id: number;
}

/**
 * Id of the street on top at the junction of a and b, or null for a crossing.
 * A railway always meets by a bridge: unless set otherwise, a street passes
 * over a railway, and the later railway (higher id) over the earlier one.
 */
export function upperStreet(a: Street, b: Street): number | null {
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
export function setUpperStreet(a: Street, b: Street, upperId: number | null): void {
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
    return copy;
  }

  items<K extends ObjectKind>(kind: K): MapObjects[K][] {
    const lists: { [P in ObjectKind]: MapObjects[P][] } = {
      street: this.streets, landmark: this.landmarks, park: this.parks, district: this.districts,
    };
    return lists[kind];
  }

  get<K extends ObjectKind>(kind: K, id: number): MapObjects[K] | undefined {
    return this.items(kind).find((item) => item.id === id);
  }

  getStreet(id: number): Street | undefined {
    return this.get("street", id);
  }

  nextStreetId(): number {
    return nextId(this.streets);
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

  /** Add a copy of the object with a new id; a street copy passes over no other street. */
  addCopy<K extends ObjectKind>(kind: K, obj: MapObjects[K]): MapObjects[K] {
    const items = this.items(kind);
    const copy = { ...structuredClone(obj), id: nextId(items) };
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

  delete(ref: ObjectRef): void {
    const { kind, id } = ref;
    if (kind === "street") this.deleteStreet(id);
    else if (kind === "landmark") this.landmarks = this.landmarks.filter((l) => l.id !== id);
    else if (kind === "park") this.parks = this.parks.filter((p) => p.id !== id);
    else this.districts = this.districts.filter((d) => d.id !== id);
  }

  /** Remove the street and the bridges other streets have over it. */
  deleteStreet(id: number): void {
    this.streets = this.streets.filter((s) => s.id !== id);
    for (const s of this.streets) s.over = s.over.filter((other) => other !== id);
  }
}
