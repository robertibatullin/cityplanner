# Manual changes since the last session

(None)

# TODOs

(None)

# Open questions and deferred work

- **Atlas pages** (`docs/PLAN-ATLAS.md`): all 5 phases done (3–5 on 2026-12-13; choices made where the plan left them open, and the changes after Robert's review, are under each phase's "As built"). Open:
  - Should **New page from selection** leave the Pages menu, staying only in the selection box's right-click menu and Alt+S (as Delete page and Export page… did)? Asked, not yet answered.
  - **Remove this label** is offered only when the street has more than one label on the active page (the only one is never removed; Hidden hides it). Robert may want the only label removable too: offered, not decided.
  - Not yet tried by Claude in a browser (jsdom only): Export all pages' folder picker in particular.
- **Zoom is slow** (Robert, 2026-12-13; postponed to a later session). Each zoom step is a full `redraw()`: the whole map, off-screen parts included, is laid out (`mapLayout`: junctions, fringes) and rendered anew, labels decluttered, then the SVG is scaled (`applyZoom`). The earlier redraw optimization (cdfe1c9) sped up every redraw but never measured zoom: `bench/editor.bench.ts` has no zoom case. Plan: first add a zoom case to the benchmark and see where the time goes; then consider (a) reusing the layout across zoom steps when the set of shapes hidden as too small (`viewMap`, `MIN_SHOWN_SIZE`) does not change, (b) rendering only what touches the visible area (junctions and labels crossing its edge need care; scrolling would then need a redraw), (c) coalescing fast wheel steps into one redraw. In Layout on a partial page a redraw also renders the page's picture (`pageMap`: a clone and crop of the whole map), which adds to it.
