/** Map data model. */

import type { Point } from "./geometry";
import { DEFAULT_STYLE, DISTRICT_COLORS, type MapStyle } from "./style";

export const DEFAULT_MAP_WIDTH = 1200;
export const DEFAULT_MAP_HEIGHT = 800;

export interface Street {
  id: number;
  name: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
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

interface MapObjects {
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

export function streetLength(s: Street): number {
  return Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
}

/** Id of the street on top at the junction of a and b, or null for a crossing. */
export function upperStreet(a: Street, b: Street): number | null {
  if (a.over.includes(b.id)) return a.id;
  if (b.over.includes(a.id)) return b.id;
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

  addStreet(x1: number, y1: number, x2: number, y2: number,
            width = this.style.streetWidth): Street {
    if (x1 === x2 && y1 === y2) {
      throw new Error("A street needs two distinct end points");
    }
    const id = this.nextStreetId();
    const street: Street = {
      id, name: `Street #${id}`, x1, y1, x2, y2, width, labelPos: 0.5, over: [],
    };
    this.streets.push(street);
    return street;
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
