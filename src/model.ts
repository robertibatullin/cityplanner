/** Map data model. */

export const DEFAULT_MAP_WIDTH = 1200;
export const DEFAULT_MAP_HEIGHT = 800;
export const DEFAULT_STREET_WIDTH = 20;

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

export class CityMap {
  width: number;
  height: number;
  streets: Street[] = [];

  constructor(width = DEFAULT_MAP_WIDTH, height = DEFAULT_MAP_HEIGHT) {
    this.width = width;
    this.height = height;
  }

  nextStreetId(): number {
    return this.streets.reduce((max, s) => Math.max(max, s.id), 0) + 1;
  }

  addStreet(x1: number, y1: number, x2: number, y2: number,
            width = DEFAULT_STREET_WIDTH): Street {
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

  getStreet(id: number): Street | undefined {
    return this.streets.find((s) => s.id === id);
  }

  /** Remove the street and the bridges other streets have over it. */
  deleteStreet(id: number): void {
    this.streets = this.streets.filter((s) => s.id !== id);
    for (const s of this.streets) s.over = s.over.filter((other) => other !== id);
  }
}
