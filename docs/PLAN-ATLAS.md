# Plan: master map and atlas pages

Agreed on 2026-12-13, corrected the same day (two modes). One file holds
the whole city (the master map) and its atlas pages: parts of the master,
each with its own frame, title, scale bar and labels (positions, and shown
or hidden). A page is never edited as a map: it is derived from the master
whenever it is shown, so pages cannot contradict the master or each other.
A page is exported as a plain map SVG.

Five phases. Phases 1–2 change no UI. All done (phases 3–5 in one session).

## Concepts

- **Two modes.** *Draw*: the map's shapes and names, and the settings of
  the whole map, everything the editor offers now except what is per page
  (below). *Layout*: one page at a time, the active one; only what is per
  page can be changed, nothing is drawn.
- **Per page** (Layout only): the border, title and scale bar (added,
  changed, deleted), each object's labels (mode: Automatic, Always shown,
  Hidden; dragged; added and removed along a street or fringe), and the
  page's box.
- **Of the whole map** (Draw): districts and icons shown or not (View >
  Hide/show), saved with the map, the same on every page.
- **The whole-canvas page** is the map itself: its own `border`, `title`,
  `scaleBar` and its objects' label values are this page's. It always
  exists, cannot be deleted, is always first among the pages, and its box
  is always the whole canvas (changed in Draw by Map > Canvas size… only).
  So the file format stays: the master picture is the whole-canvas page.
- **Partial pages** (`Page`, `CityMap.pages`): `id`, `name`, `box` (canvas
  part of the master, map px), its own `border`, `title`, `scaleBar`, and
  `labels` (per object ref, the label values the page sets over the
  master's: `labels` positions of a street or fringe, `labelDx`/`labelDy`
  of an area or landmark, `labelMode`). Made from a rectangle selected in
  Layout.
- `CityMap.pages` is kept by `clone`, so undo covers pages too.
- Page overrides are kept in the object's own label terms (fractions along a
  street, offsets from an area's centre): `cropMap` shifts everything but
  keeps shapes whole, so they mean the same on the page as on the master.
  What a partial page does not set, it takes from the whole-canvas page.
- A page has the master's scale, colors and font size: only its part of the
  canvas differs.

## Phase 1. Model and file format (done 2026-12-13)

As built: `LabelOverride` per object (`labelMode: null` = automatic,
`auto` in the file); pages are written by `serializeMap` only, not drawn in
the editor's picture. After the correction: `pages` hold the partial pages
only, and a page no longer has districts and icons shown of its own (its
`districts`, `icons`, `data-districts`, `data-icons` removed; no file had
them but the day's tests).

- `Page` and `CityMap.pages`; `clone` copies them.
- File: after the map's own elements, `<g class="pages" display="none">`
  (invisible in any viewer, so the master stays a normal map picture), one
  `<g class="page" data-id data-name data-box>` per page, holding its
  border, title and scale bar rendered as the map's (so `parseMap` reads
  them with the existing code) and one `<g class="label-override"
  data-ref="street:3" data-label-pos=… data-label-dx=… data-label-mode=…>`
  per override.
- Older files: no pages. Round-trip tests in `tests/svgio.test.ts`.
- **Ids.** A page's label overrides refer to master objects by id. Whenever
  the map changes (`Editor.changed`) and on loading, overrides of objects
  that no longer exist are dropped from all pages (`prunePages`), so a
  deleted object's id, if given again, does not inherit them. A split or
  merged way loses its pages' label positions, as it loses its own (its
  fractions no longer apply); its label mode stays.

## Phase 2. Deriving a page (`edits.pageMap`; done 2026-12-13)

`pageMap(master, page): CityMap`, no DOM, the master unchanged:

1. A clone of the master, its pages removed (districts and icons shown or
   not as the master's: see phase 3).
2. The page's label modes applied, so that cropping places the labels the
   page shows.
3. `cropMap(map, page.box)`: what lies outside goes, labels of cut objects
   are placed inside.
4. The page's label positions applied: they win over `cropMap`'s placement.
5. The page's border, title and scale bar (copies) replace the master's
   (not scaled: `cropMap`'s scaling is for maps cut once).

Tests in `tests/edits.test.ts`: overrides applied and winning over
cropping, overrides of absent objects ignored, page elements in place,
master unchanged.

## Phase 3. Draw and Layout in the editor (done 2026-12-13)

As built: the active page is kept by id (`Editor.page` reads it from the
map), so undo never leaves a stale page. Measuring stays offered in Layout
(it changes nothing; phase 4 left Measure enabled). On a partial page, label
changes act on the page's picture as drawn (`pageMap`) and are kept as its
overrides. In Layout a press on a label drags it; any other click makes the
page under it active (the smallest, if several); a drag elsewhere sets the
selection box for New page from selection. A landmark with no icon (only
its label) is only selected in Layout. The districts and icons settings are
written on the root only when false (`data-districts-shown`,
`data-icons-shown`).

- `Editor.mode: "draw" | "layout"`; `Editor.page: Page | null`, the active
  page, null for the whole-canvas page. The editor's `map` is always the
  master.
- **Districts and icons shown, of the whole map.** `CityMap` keeps them
  (saved in the file; older files: both shown). View > Hide/show >
  Districts and Icons set them in Draw, as one undo step, replacing the
  editor's `icons` and the workspace's `hide-districts` class. The file
  keeps hidden districts and landmarks as data (they must load back) but
  does not show them: drawn with `display="none"`, their labels taking no
  room in decluttering; buildings' icons likewise. So the master picture,
  every page and every export show the same. Tests: a round trip, the
  file's picture without them, undo.
- **Draw** refuses, at their entry points: Border/Title/Scale bar (dialogs
  and their right-click menus), the Label submenu, dragging a label (a
  press on a label selects its object, as a click does now). Everything
  else as now. Labels are drawn as the whole-canvas page sets them.
- **Layout** refuses everything that changes the master's shapes, names or
  whole-map settings: the tool stays Select or a measuring tool (Draw disabled),
  control points and centres don't move, no Delete, Copy, Paste, Merge,
  Rename, nudge or rotation, no Properties, junction menus not offered.
  The coordinate grid is not drawn. The object menu has only the Label
  submenu. Allowed, each one undo step: dragging a label, its mode, adding
  and removing a street's labels, Border/Title/Scale bar. On the
  whole-canvas page they change the map's own values (as now); on a
  partial page, the page's.
- **Picture in Layout.** The whole master canvas is shown. The active page
  is drawn with its border, title and scale bar and its labels as it sets
  them (a partial page: `pageMap(map, page)`, shifted back to its box);
  the canvas outside it is dimmed. Every other page is a dashed rectangle
  (editor marks, not in the file); a click inside one makes it the active
  page (the smallest one containing the click, if several do; a click
  outside every partial page makes the whole-canvas page active).
- Tests drive both modes as the existing editor tests do: each refused
  action leaves map and pages unchanged, each allowed one changes only the
  active page (or, on the whole-canvas page, the map's label values and
  frame); a click inside a page's rectangle activates it.

## Phase 4. Modes and pages in the app (done 2026-12-13)

As built: the key is M; the switch is two buttons (Draw, Layout) at the top
of the palette, and Draw/Layout items at the top of the View menu. In
Layout, Edit > Select all and View > Hide/show > Districts and Icons are
disabled too, and the plain tool keys do nothing. Pages are named "Page n"
by their id; the whole-canvas page is "Whole canvas". Exported files are
named after the map's file and the page ("town-Page 2.svg"); Export all
pages writes them into a folder chosen (`showDirectoryPicker`), or, where
the browser cannot ask for one, downloads them.

Changed after Robert's review (same day): New page from selection is also
in the selection box's right-click menu, and has a key, Alt+S; a new page
takes copies of the map's border, title and scale bar, scaled to its width
as cropping scales them (`partFrame`), not none; right-click in the active
page offers its Border…, Title…, Scale bar…, Delete page and Export page…
after the label items (Delete page and Export page… only there, no longer
in the Pages menu), which
are no longer in a Label submenu; on a partial page the master is drawn
without its labels, which showed again in the dimmed canvas.

- Switching mode: a Draw/Layout switch at the top of the tool palette and
  in the View menu (key to be chosen); in Layout the Draw menu,
  the tool palette's tools and Map's drawing dialogs are disabled, and Map >
  Border…, Title…, Scale bar… enabled (disabled in Draw).
- **Pages** menu (enabled in Layout): the pages (radio, the whole-canvas
  page first, by name), New page from selection (a box dragged over the
  canvas, in master coordinates, with no frame and no label values of its
  own), Delete page (not the whole-canvas one), Export page…
  (`serializeMap(pageMap(…))`; the whole-canvas page: the master without
  pages), Export all pages… (one SVG per page). File > New from visible /
  New from selection go away.
- PgUp/PgDown make the previous/next page active, the whole-canvas page
  first.
- Window title names the mode and the active page.
- Help: a page for Layout and the Pages menu; Draw's pages updated.

## Phase 5. Resizing a page (done 2026-12-13)

As built: a page is no smaller than 50 map px either way (`MIN_PAGE_SIZE`),
as is a new one; on the way only the outline and corners move, the page is
drawn anew when the drag ends.

- In Layout, the active partial page's box has handles at its corners:
  dragging one resizes it, the opposite corner fixed (as a box shape, Ctrl
  keeping its proportions), out over the dimmed canvas as well. Label
  overrides stay; labels then out of the new box are left out when drawn,
  as now. One undo step.

## Decisions (Robert, 2026-12-13)

1. File > New from visible / New from selection go away, replaced by the
   Pages menu's New page from selection and Export page….
2. No shape of a real-world object is ever hidden on a page. Only what is
   drawn over the map may be: labels (per object, per page), and the
   border, title and scale bar (the page's own). Editor aids (the
   coordinate grid) are never in a page anyway.
3. No other page overrides than these.
4. Two modes, Draw and Layout (correction of the same day). Map elements
   (border, title, scale bar) and individual labels (modes, positions,
   adding and removing) are changed in Layout only, per page.
5. The whole-canvas page is the map's own fields, not a `Page`: the file
   format stays, and its picture is the master's.
6. Districts and icons shown or not is a setting of the whole map, set in
   Draw (View > Hide/show), saved with the map, the same on every page.
   (Robert left the choice between this and per-page flags to Claude, for
   simplicity; it replaces the per-page flags of phase 1.)
7. In Layout, the other pages are dashed rectangles, a click inside one
   activates it; the active page is shown with its border, title and scale
   bar, the outside dimmed.
