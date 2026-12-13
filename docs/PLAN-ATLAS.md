# Plan: master map and atlas pages

Agreed on 2026-12-13. One file holds the whole city (the master map) and
its atlas pages: parts of the master, each with its own frame, title, scale
bar, label positions and hidden objects. A page is never edited as a map:
it is derived from the master whenever it is shown, so pages cannot
contradict the master or each other. Pages are exported as plain map SVGs
for printing.

Five phases, each a session of its own. Phases 1–2 change no UI.

## Concepts

- **Page** (`model.ts`): `id`, `name`, `box` (canvas part of the master, map
  px), its own `border`, `title`, `scaleBar` (the same types as the map's),
  `hidden` (refs of master objects left out on it), `labels` (per object ref,
  the label values the page sets: `labels` positions of a street or fringe,
  `labelDx`/`labelDy` of an area or landmark, `labelMode`).
- `CityMap.pages: Page[]`, kept by `clone`, so undo covers pages too.
- Page overrides are kept in the object's own label terms (fractions along a
  street, offsets from an area's centre): `cropMap` shifts everything but
  keeps shapes whole, so they mean the same on the page as on the master.
- A page has the master's scale, colors and font size: only its part of the
  canvas differs.

## Phase 1. Model and file format

- `Page` and `CityMap.pages`; `clone` copies them.
- File: after the map's own elements, `<g class="pages" display="none">`
  (invisible in any viewer, so the master stays a normal map picture), one
  `<g class="page" data-id data-name data-box data-hidden="street:3 park:5">`
  per page, holding its border, title and scale bar rendered as the map's
  (so `parseMap` reads them with the existing code) and one `<g
  class="label-override" data-ref="street:3" data-label-pos=… data-label-dx=…
  data-label-mode=…>` per override.
- Older files: no pages. Round-trip tests in `tests/svgio.test.ts`.
- **Ids.** A page refers to master objects by id. Whenever the map changes
  (`Editor.changed`), refs to objects that no longer exist are dropped from
  all pages (`prunePages`), so a deleted object's id, if given again, does
  not inherit its overrides. A split street's pieces lose its label
  overrides (its fractions no longer apply); a merge keeps those of the
  first way, as merging keeps its values.

## Phase 2. Deriving a page (`edits.ts`)

`pageMap(master, page): CityMap`, no DOM:

1. A clone of the master, its pages removed.
2. Hidden objects deleted, as Delete would (a grid with its streets, a
   station with its railways, fringes with their water).
3. `cropMap(map, page.box)`: what lies outside goes, labels of cut objects
   are placed inside.
4. Label overrides applied (they win over `cropMap`'s placement).
5. The page's border, title and scale bar replace the master's (not scaled:
   `cropMap`'s scaling is for maps cut once).

Tests: hidden objects absent, overrides applied, page elements in place,
master unchanged.

## Phase 3. Page mode in the editor

- `Editor.page: Page | null`. With a page open, the editor shows
  `pageMap(map, page)` (recomputed at each redraw; its layout as now) and
  the editor's `map` stays the master.
- Allowed on a page, each written into the page, not the master: dragging a
  label (`moveLabel`), label mode, adding and removing a street's labels,
  Hide on this page, Border/Title/Scale bar. Each is one undo step.
- Everything else is refused at its entry point: the tool stays Select
  (Draw and Measure disabled), control points and centres don't move, no
  Delete, Copy, Paste, Merge, nudge or rotation, junction menus not offered.
  The object menu on a page has only the label items and Hide on this page.
- Hidden objects: View > Hide/show > Hidden objects (page mode only) shows
  them pale and clickable, with Show on this page in their menu.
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

## Open questions for Robert

1. File > New from visible / New from selection go away (replaced by New
   page…, plus Export page… for a separate file). Agreed?
2. A hidden object is absent from its page: a hidden street no longer
   breaks other streets' side lines or boulevards there. Agreed, or should
   it be invisible but still meet others?
3. Should a page offer any other override than labels and visibility (for
   example the font size, for a page printed smaller)?
