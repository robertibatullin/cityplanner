# CityPlanner architecture

A browser app (TypeScript, Vite, no framework) for drawing city maps, saved as
SVG files. This note says where things live and which ideas hold the code
together. Each module's own doc comments give the details.

## Modules

| File | Role |
|---|---|
| `src/main.ts` | Entry point: creates the `App`. |
| `src/app.ts` | Application shell: menu bar (File, Edit, Draw, View), hotkeys, dialogs, status line, open/save. View holds editor-only settings (zoom, hide districts, coordinate grid) and the district opacity, which is kept in the map. |
| `src/editor.ts` | The drawing area: tools, mouse handling, selection, control points, context menus, undo/redo, copy/paste, zoom, merging. All changes to the map go through it. Selections: one object, a label, a junction, `multi` (ways picked by Ctrl+click, to merge) and `group` (Select all or a box dragged over empty canvas; moved together, copied, pasted as a group, deleted; it has no menu; seas and fringes are never in it, fringes follow their water). |
| `src/model.ts` | Data model (`CityMap` and its object types) and the rules of junctions: how two ways meet (`upperStreet`) and which layerings are possible (`validLayers`, `possibleLayers`). No geometry, no DOM. |
| `src/geometry.ts` | Pure geometry: curves, street outlines and pieces, junctions, shorelines and fringes, street grids, label placement, joining lines. No DOM. |
| `src/render.ts` | Builds the SVG picture of a map. The same element tree is shown in the editor and written to the file. |
| `src/labels.ts` | Label visibility in the editor: the boxes a label's text covers, and which labels to show so that none overlaps another (`declutterLabels`). No DOM. |
| `src/svgio.ts` | File format: `serializeMap` (via `renderMap`) and `parseMap`, including reading files of older versions. |
| `src/style.ts` | `MapStyle` (colors, font size, default street width: kept per map, in the file) and fixed drawing constants. |
| `src/contextMenu.ts` | The popup menu used for right-click menus and the menu bar. |
| `src/files.ts` | Open/save through the File System Access API, with an upload/download fallback. |
| `src/ui.css` | Editor page layout and editor-only marks (selection, handles, previews). Map styling is not here: it is in the SVG itself. |

Dependencies run one way: `app` → `editor` → `render`/`svgio` → `labels` → `geometry` → `model` (and `style`).

## Data flow

- `CityMap` holds plain objects in lists per kind (`streets`, `squares`, `basins`, `seas`, `islands`, `fringes`, `grids`, `stations`, `parks`, `districts`, `buildings`, `castles`, `landmarks`), plus `width`, `height`, `style` and `openSea` (see Background). Objects are plain data: no methods, no cached geometry. Everything drawn is recomputed from them.
- After every change the editor calls `redraw()`. It renders the whole map anew (`renderMap`), adds editor-only shapes (junction hit areas, selection marks, handles, previews), and replaces the SVG in the page. There is no incremental update.
- Undo keeps whole copies of the map (`CityMap.clone`): `saveUndo()` before a change. A drag is one undo step.
- The file is the rendered SVG. Each object's main shape carries its model values in `data-*` attributes, and `parseMap` reads only those; the visible geometry is never parsed back. Every shape and label of an object carries `data-<kind>="<id>"`, which is how clicks find objects (`Editor.objectAt`).

## Core ideas

**Ways and roads.** A `Road` is anything that meets others by crossings, bridges and tunnels: streets (including railways and waterways, which are streets of their own `type`), squares, basins and seas. A `Way` is a road or a quay. A `Shore` is water or an island: what has shorelines (`CityMap.shores`). Streets, squares, water, islands and fringes share **one id numbering** (`nextStreetId`), so `over` lists and shoreline ends can refer to any of them.

**Street geometry.** A street has `points` and `controls`, the indexes of the inner points that are curve controls. The line passes through every other point, bending sharply there. A run of controls between two such points is a chain of quadratic Beziers joined at the midpoints between controls (`curvePoints`, `streetLine`). The drawing tool only decides the roles of the points:

- Straight: 2 points.
- Polyline: no controls.
- Curved: all inner points are controls.
- Merged: a mix (`joinLines`). Each line runs on along its end tangent to where the tangents meet, the corner rounded by a circular arc of 1.5 widths (railways 10), shrunk to fit; straight if the tangents do not meet ahead of both ends.

Split (in the menu of a polyline or curve) cuts the line at once into all its pieces (`splitLine`): its straight segments and its Beziers, each a curve of one control, keeping its shape. Ctrl+drag of a line's end or centre keeps it in line (`Editor.moveAlong`).

A waterway (type `water`) has the same four shapes: the waterway tool draws as the street tool of its `waterwayShape` (`Editor.shapeTool`), and the street drawn is made a waterway (`CityMap.asWaterway`: named "Waterway #n", numbered apart from streets and from waterway grids). A ring is different: its points are the corners of a box, and its line is the ellipse inscribed in it. A street's band is cut into convex pieces, one per segment of its centre line. Overlaps, hidden side lines and junctions are all found by convex polygon clipping of these pieces.

**Junctions and layers.** `findJunctions` groups the places where pairs of ways overlap into junctions. How a pair meets is stored as `over` lists: `a.over` holds `b.id` if `a` passes over `b`; neither means a crossing, or the default. `upperStreet` gives the defaults:

- Water meets water by a crossing, and passes under squares. These pairs are fixed.
- A street passes over water by a bridge.
- Railways always meet by bridges.
- Ways that meet in water cannot cross there.

A junction's ways are arranged in layers (`Layers`), and `validLayers` rejects impossible arrangements. A pair meets the same way everywhere it meets.

**Shorelines and fringes.** Water outlines merge where waters meet (`shoreRuns`). A fringe (quay or beach) follows the merged shoreline between two `ShoreEnd`s, but only along the water shorelines listed in its `via`. It runs with land on its right on screen. Side 0 of a waterway is offset along the normal (−dy, dx), so for a waterway drawn left to right it is the lower bank, on screen. `fringeLayout` computes the shoreline stretches and bands of all fringes; `render` and `editor` share it. When waterways are merged, their fringes are kept in place by map points: put on the nearest shoreline of the merged waterway, then laid out anew (`Editor.fringesAlong`). A quay meets streets, railways and squares as a street does, independent of its water (default: a crossing). A quay counts as auto: a pedestrian way crossing it gets an auto-filled patch. A quay passes over other water than its own by a bridge.

**Islands.** An island is land drawn over water, in a basin's shapes; it is not a road. Water and islands lie in **layers by id**: one drawn later lies over those drawn before. An island covers the water drawn before it; water drawn after it lies on it as on the mainland (a lake, a canal across it). Everything about them follows from what lies topmost (`partsByLayer`):

- Shorelines (`shoreLayers`, `shoreRuns`): an outline shows where nothing later covers it and the topmost earlier shore outside it is of the other surface (water against land; none counts as land). Quays and beaches follow islands' shorelines as any; a quay needs an island wider than 2 default street widths (`minWidth`).
- Junctions (`findJunctions`, given the islands): water meets nothing where an island drawn after it covers it, so streets crossing there meet as on land.
- Tunnels: a street in a tunnel comes up where an island lies over its water: filled there (its mask paints the waters black and the islands white, in id order), with solid sides; dashed where its water is topmost.
- Quay bridges: a quay passes over water where that water is topmost just inside the quay's land side, on islands as on the mainland.

**Background.** A map's background is land or sea, chosen in File > New and fixed from then on. A sea map has its `openSea`: a `Sea` of id 0 with no shoreline (its outline is the canvas), first of `roads()`, under all else. Being real water, it gives bridges, tunnels, junctions and island shorelines through the rules above; it is not an object of the editor (rendered as `polygon.open-sea`, without `data-sea`, clicks passing through). The Seashore tool (`Sea`, kind `sea`) makes water on a land map and land on a sea map (`type: "land"`, "Land #n"): that land is in `seas` but counts as an island everywhere (`isIsland`, `CityMap.lands()`), not as a road. New water may not have all its points on water, nor new land (islands, Land) all on land; partly is allowed (`Editor.wrongSurface`, on creation only).

**Rendering layers**, bottom to top: land, editor-only click areas of districts, parks, water and islands in id order (each island followed by the parks on it, drawn again, clipped to it), castles, fringes, street and square fills (pedestrian under auto; a square's lawn right over its fill), side lines, shorelines, railways, tunnel sides, buildings and railway stations, landmarks, districts (fills see-through, at `MapStyle.districtOpacity`; clicks pass through them to the click areas at the bottom), labels. Side lines are hidden where another way covers them (`hiders`); shorelines are hidden under castles too. A way under water or under a quay has its fill cut out by an SVG mask (`cutMask`).

**Castles.** A castle is a rectangle or polygon with a bastion or round tower at each corner. Bastions are made part of the castle's polygon once, when it is drawn (`bastionOutline`): from then on it is a plain polygon, its bastions reshaped vertex by vertex. Round towers are generated at the corners whenever it is drawn (`castleParts`). It is drawn as the fills of all its parts in the land color, covering water, parks and districts, then its walls: the parts' outlines where no other part covers them (`castleWalls`). Castles may not overlap one another, towers included. One overlap test serves castles, squares, buildings and railway stations (`Editor.clashTest`, `clashing`): each kind may not overlap its own, and buildings and stations may not overlap each other either. Drawing, handle moves, rotation, group moves and paste all use it; a paste moves all its copies together to the nearest free place (`freeMove`).

**Districts** tile the map by sharing borders. While a district is drawn, the vertices of others that lie on an edge bordering no district are marked; a click near one takes it exactly. Shared vertices of one district are taken only in their order along it (`districtStepAllowed`), and new vertices only off all districts. A shared vertex is one vertex: moving or rotating a district, alone or in a group, moves it in every district having it (`moveSharedVertices`).

**Railway networks.** A `Station` is a named rectangle (box corners, drawn as a building) with `sides` (1: left side, 2: left and right) and the ids of its `railways`, real railways of the map: left side ones top to bottom, then right side ones. Each railway's `points[0]` is its end attached to the station, where `stationEnds` puts it; the sides and number of railways never change. A click on a railway selects the station; its handles are the corners, the railways' other points and the centre (`controlPoints`). The centre moves the whole network, right-dragging turns it; a corner resizes the station only, the attached ends following its sides (`fitStation`). Ctrl+click picks a railway itself, to be merged with railways of no network: the merged railway takes its place in the network, still starting at the station (`mergeRefusal`, `merge`). A network's railways are deleted only with it, and stay out of groups (they move with the station). A copied station carries copies of its railways (`Copied`). A station may not overlap buildings or other stations; its railways overlap anything, meeting as railways do.

**Coordinate grid snapping.** While the coordinate grid is shown, a drawing click or a dragged control point within 8 screen px of a grid node lands on it (`gridSnap`); Alt turns it off. Other snapping wins (`drawingPoint`, `snapsToGrid`): fringe ends, a sea's shoreline ends, a district's shared vertices, closing a polygon. A centre snaps too (the object moves so that its centre lands on a node); groups do not. A dragged point snaps where the mouse travel since the drag began takes it, so snapping never makes it lag behind the mouse. The arrow keys move the control point under the mouse (`Editor.nudge`) by one grid cell, or by 1 px without the grid, so steps back undo steps forth; a held key's repeats are one undo step. With Edit > Rotate in 15° steps, a right-drag turns a straight street, a rectangular or braided grid's streets, or a shape drawn by its box (ring, station, box-shaped building, castle, square, basin, island) to compass directions, whole steps from upright (`compassAngle`); curves, polylines, polygons, radial and irregular grids, which have no direction to align, turn by whole steps of the angle turned since the drag began (`steppedRotation`).

**Street and waterway grids.** A grid is a polygon plus parameters. Its streets are real streets of the map, listed in `grid.streets`, and rebuilt by `Editor.fitGrid` whenever the grid changes. They keep their ids in order, so their junction settings survive. A click on a grid street selects the grid. A waterway grid is the same `Grid` with `water` set when drawn (`Editor.gridWater`): its streets are unnamed waterways, and its menu has no Pedestrian toggle. Grid types: rectangular, radial, irregular (`splitStreets`) and braided (`braidedStreets`: curved streets winding across the polygon, not cropped by it, random by its seed, with branches splitting off round islands or over to the next street; its `counts` are streets and turns, and `winding` replaces randomness).

**The editor's view vs. the file.** `Editor.viewMap()` is a shallow copy of the map used only for drawing. It has the font size and landmark label offsets divided by the zoom (labels keep their size and distance on screen), and it leaves out shapes that zooming out shrinks below 5 px, so they meet nothing either. The editor renders it with `renderMap(…, zoom)`: labels are ranked (districts, water, parks, streets and fringes, squares and castles, buildings and landmarks; streets by width × length), and a label that would overlap a more important one is left out, as is a street label longer than its street or smaller than `MIN_LABEL_SIZE` (8 px) on screen.

**Labels of no object** (Draw > Label) are landmarks with no icon (`ICONLESS_KINDS`), their label on them: an Area name, of a part of the city with no borders, drawn as a smaller district label (`AREA_FONT_SCALE`, `AREA_LETTER_SPACING`) in the color of the district it lies in, black outside districts, ranked right after districts; a Label, of what the map does not keep (a bridge, a tunnel), drawn as a landmark's label. Like all labels, their look follows rules, not values kept per object. Dragging the label moves the landmark, snapping to the coordinate grid; emptying its name deletes it (a landmark with an icon only loses its label).

**Labels of streets, waterways and fringes** always lie inside them, on the centre line, in the map's font size or smaller so as to fit the width (`labelFontSize`). A street, waterway, quay or beach may have several labels of its name (`labels`: positions along it, a fringe's along its label line; a ring's label is a pair on opposite sides), each drawn, decluttered, selected and dragged on its own (`data-label` holds its index); they are kept a label's length apart along it (`Editor.labelsApart`). Added and removed from its menu. `applyZoom` then scales the SVG and counter-scales icons. The saved file is always rendered from the map itself, at its own style, with all labels.

## Conventions

- **File compatibility.** `parseMap` must keep reading files of all older versions. New fields get defaults when missing; older encodings are converted on load. For example, `data-curved` becomes `controls`, street types `canal` and `river` become `water`, and fringe ids that clash with street ids are renumbered. Add such conversions there, with a test in `tests/svgio.test.ts`.
- **Units.** Coordinates are map px, y grows downwards, angles are clockwise on screen. Sizes meant to stay in proportion to a label (its padding inside a street) are fractions of its font size.
- **Doc comments** describe behaviour in plain words, as the user sees it. Constants carry their meaning and unit.
- **Tests** (Vitest with jsdom) live in `tests/`, one file per module: `contextMenu`, `editor`, `geometry`, `labels`, `model`, `svgio`. Editor tests drive the editor through its public methods and synthetic DOM events. jsdom gives elements no size, so zoom tests stub `clientWidth`/`clientHeight`.
- **Commands**: `npm test`, `npm run typecheck` (also try `npx tsc --noEmit --noUnusedLocals`), `npm run build`, `npm run dev`.
- **Files** use LF line endings, with no BOM.
