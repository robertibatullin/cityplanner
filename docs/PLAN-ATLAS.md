# Plan: master map and atlas pages

Agreed on 2026-12-13. One file holds the whole city (the master map) and
its atlas pages: parts of the master, each with its own frame, title, scale
bar, label positions, and districts and icons shown or not. A page is never edited as a map:
it is derived from the master whenever it is shown, so pages cannot
contradict the master or each other. Pages are exported as plain map SVGs
for printing.

Five phases, each a session of its own. Phases 1–2 change no UI.

## Concepts

- **Page** (`model.ts`): `id`, `name`, `box` (canvas part of the master, map
  px), its own `border`, `title`, `scaleBar` (the same types as the map's),
  `districts` and `icons` (shown or not, as View > Hide/show, by the same
  rule: icons hidden, landmarks with an icon are left out, labels and all,
  and buildings lose their icons), `labels` (per object ref,
  the label values the page sets: `labels` positions of a street or fringe,
  `labelDx`/`labelDy` of an area or landmark, `labelMode`).
- `CityMap.pages: Page[]`, kept by `clone`, so undo covers pages too.
- Page overrides are kept in the object's own label terms (fractions along a
  street, offsets from an area's centre): `cropMap` shifts everything but
  keeps shapes whole, so they mean the same on the page as on the master.
- A page has the master's scale, colors and font size: only its part of the
  canvas differs.

## Phase 1. Model and file format (done 2026-12-13)

As built: `LabelOverride` per object (`labelMode: null` = automatic,
`auto` in the file); pages are written by `serializeMap` only, not drawn in
the editor's picture.

- `Page` and `CityMap.pages`; `clone` copies them.
- File: after the map's own elements, `<g class="pages" display="none">`
  (invisible in any viewer, so the master stays a normal map picture), one
  `<g class="page" data-id data-name data-box data-districts data-icons>`
  per page, holding its border, title and scale bar rendered as the map's
  (so `parseMap` reads them with the existing code) and one `<g
  class="label-override" data-ref="street:3" data-label-pos=… data-label-dx=…
  data-label-mode=…>` per override.
- Older files: no pages. Round-trip tests in `tests/svgio.test.ts`.
- **Ids.** A page's label overrides refer to master objects by id. Whenever
  the map changes (`Editor.changed`) and on loading, overrides of objects
  that no longer exist are dropped from all pages (`prunePages`), so a
  deleted object's id, if given again, does not inherit them. A split or
  merged way loses its pages' label positions, as it loses its own (its
  fractions no longer apply); its label mode stays.

## Phase 2. Deriving a page (`edits.ts`)

`pageMap(master, page): CityMap`, no DOM:

1. A clone of the master, its pages removed.
2. `cropMap(map, page.box)`: what lies outside goes, labels of cut objects
   are placed inside.
3. Label overrides applied (they win over `cropMap`'s placement).
4. Districts hidden: the copy's districts removed. Icons hidden: its
   landmarks with an icon removed, its buildings' icons cleared (as the
   editor's View > Hide/show > Icons draws them). Neither meets anything,
   so no shape is affected.
5. The page's border, title and scale bar replace the master's (not scaled:
   `cropMap`'s scaling is for maps cut once).

Tests: districts and icons hidden as set, overrides applied, page elements
in place, master unchanged.

## Phase 3. Page mode in the editor

- `Editor.page: Page | null`. With a page open, the editor shows
  `pageMap(map, page)` (recomputed at each redraw; its layout as now) and
  the editor's `map` stays the master.
- Allowed on a page, each written into the page, not the master: dragging a
  label (`moveLabel`), label mode, adding and removing a street's labels,
  Border/Title/Scale bar, districts and icons shown or hidden. Each is one
  undo step.
- Everything else is refused at its entry point: the tool stays Select
  (Draw and Measure disabled), control points and centres don't move, no
  Delete, Copy, Paste, Merge, nudge or rotation, junction menus not offered.
  The object menu on a page has only the label items.
- With a page open, View > Hide/show > Districts and Icons show and set the
  page's own `districts` and `icons` (saved with it), not the editor's.
- Tests drive page mode as the existing editor tests do: each refused
  action leaves the master unchanged, each allowed one changes only the page.

## Phase 4. Pages in the app

- **Pages** menu: Master map (radio, first), the pages (radio, by name), New
  page from visible, New page from selection (both replace File > New from
  visible / New from selection), Rename page…, Delete page, Export page…,
  Export all pages… (one SVG per page: `serializeMap(pageMap(…))`, a map
  file like any, opened on its own as an independent map).
- On the master, the pages' boxes are drawn as editor marks (dashed frame
  and name; not in the file's picture); a double-click on a frame opens the
  page.
- Status line and window title name the open page.
- Help page for the Pages menu.

## Phase 5. Moving and resizing a page

- With View > Page frames on, a frame on the master is dragged to move the
  page, its corners to resize it (as a box shape, Ctrl keeping its
  proportions). Label overrides stay; labels then out of the new box are
  left out when drawn, as now.

## Decisions (Robert, 2026-12-13)

1. File > New from visible / New from selection go away, replaced by the
   Pages menu's New page… and Export page….
2. No shape of a real-world object is ever hidden on a page. Only what is
   drawn over the map may be: labels (per object), icons and districts (per
   page, as View > Hide/show, by the same rule), the border, title and scale
   bar (the page's own). Editor aids (the coordinate grid) are never in a
   page anyway.
3. No other page overrides than these.
