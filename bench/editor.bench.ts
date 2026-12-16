/**
 * Performance benchmark: drawing, saving, opening, block selection, editing and zooming a big map.
 * Not part of the test suite: run by `npm run bench`, which prints the
 * median time of each operation, in ms.
 */

import { it, vi } from "vitest";
import { Editor } from "../src/editor";
import { enclosureAt } from "../src/enclosure";
import { CityMap } from "../src/model";
import { mapLayout, renderMap } from "../src/render";
import { parseMap, serializeMap } from "../src/svgio";

/** Times each operation is run; its median is reported. */
const RUNS = 5;

/** A big map: 40 curved streets, 8 curved basins with islands, squares, buildings, parks, blocks, landmarks. */
function bigMap(): CityMap {
  const map = new CityMap(3000, 3000);
  for (let i = 0; i < 20; i++) {
    map.addStreet([[0, 50 + i * 140], [1500, 80 + i * 140], [3000, 50 + i * 140]], [1]);
    map.addStreet([[50 + i * 140, 0], [80 + i * 140, 1500], [50 + i * 140, 3000]], [1]);
  }
  for (let i = 0; i < 8; i++) {
    const [x, y] = [200 + (i % 4) * 700, 200 + Math.floor(i / 4) * 900];
    map.addBasin("curved", [[x, y], [x + 300, y + 40], [x + 340, y + 300], [x + 150, y + 380], [x - 20, y + 250]]);
    map.addIsland("curved", [[x + 100, y + 100], [x + 200, y + 110], [x + 210, y + 200], [x + 90, y + 210]]);
    map.addSquare("ellipse", [[x + 400, y], [x + 500, y], [x + 500, y + 80], [x + 400, y + 80]]);
    map.addBuilding("rectangle", [[x + 420, y + 120], [x + 470, y + 120], [x + 470, y + 160], [x + 420, y + 160]]);
    map.addPark([[x + 400, y + 400], [x + 520, y + 410], [x + 500, y + 520]]);
    map.addBlock(i % 2 ? "perimeter" : "sparse", [[x + 550, y + 550], [x + 650, y + 550], [x + 650, y + 630],
      [x + 550, y + 630]], 14);
    map.addLandmark("Church", x + 600, y + 300);
  }
  return map;
}

/** Median time of RUNS runs of f, ms, rounded. */
function time(f: () => void): number {
  const ts: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    f();
    ts.push(performance.now() - t0);
  }
  return Math.round(ts.sort((a, b) => a - b)[Math.floor(RUNS / 2)]);
}

it("benchmark", () => {
  const map = bigMap();
  renderMap(document, map, 1, mapLayout(map)); // warm up
  const ms: Record<string, number> = {};
  ms["layout (junctions, fringes)"] = time(() => mapLayout(map));
  ms["render"] = time(() => renderMap(document, map, 1, mapLayout(map)));
  const text = serializeMap(map);
  ms["save"] = time(() => serializeMap(map));
  ms["open"] = time(() => parseMap(text));
  ms["block selection (enclosureAt)"] = time(() => {
    if (!enclosureAt(map, [1570, 850])) throw new Error("no block");
  });

  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor(host);
  editor.setMap(map);
  editor.tool = "select";
  ms["editor redraw"] = time(() => editor.redraw());
  const refs = map.streets.slice(0, 3).map((s) => ({ kind: "street" as const, id: s.id }));
  ms["select 3 streets in turn"] = time(() => refs.forEach((r) => editor.select(r)));
  let dx = 1;
  ms["move a street's end"] = time(() => {
    editor.moveControlPoint({ kind: "street", id: 1 }, 0, [0, 50], [dx, 50]);
    dx = -dx;
  });
  let w = 0;
  ms["set a street's width"] = time(() => editor.setStreetWidth(map.streets[0], 20 + (w = 1 - w)));
  ms["undo and redo"] = time(() => {
    editor.undo();
    editor.redo();
  });
  // jsdom gives elements no size: a workspace of 1000 × 800 px, the full canvas at about 26 %.
  Object.defineProperty(host, "clientWidth", { value: 1000 });
  Object.defineProperty(host, "clientHeight", { value: 800 });
  // A zoom step redraws once the steps stop (Editor.setZoom): each step here drawn at once.
  vi.useFakeTimers();
  const zoomBy = (steps: number) => {
    editor.zoomBy(steps);
    vi.runAllTimers();
  };
  ms["zoom a step in and out, at 100 %"] = time(() => {
    zoomBy(1);
    zoomBy(-1);
  });
  zoomBy(-6);
  ms["zoom a step in and out, at 40 %"] = time(() => {
    zoomBy(1);
    zoomBy(-1);
  });
  ms["zoom 5 fast steps in and out"] = time(() => {
    for (let i = 0; i < 5; i++) editor.zoomBy(1);
    vi.runAllTimers();
    for (let i = 0; i < 5; i++) editor.zoomBy(-1);
    vi.runAllTimers();
  });
  vi.useRealTimers();
  console.table(Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, { "median ms": v }])));
});
