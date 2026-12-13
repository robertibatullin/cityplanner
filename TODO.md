# Manual changes since the last session

(None)

# TODOs

(None)

# Open questions and deferred work

- `docs/PLAN-ATLAS.md` (5 phases), to be carried out step by step: phase 1 (model and file format) done; next, phase 2 (`pageMap`). Its 3 questions are answered and recorded there as decisions.
- **Zoom is slow** (Robert, 2026-12-13; postponed to a later session). Each zoom step is a full `redraw()`: the whole map, off-screen parts included, is laid out (`mapLayout`: junctions, fringes) and rendered anew, labels decluttered, then the SVG is scaled (`applyZoom`). The earlier redraw optimization (cdfe1c9) sped up every redraw but never measured zoom: `bench/editor.bench.ts` has no zoom case. Plan: first add a zoom case to the benchmark and see where the time goes; then consider (a) reusing the layout across zoom steps when the set of shapes hidden as too small (`viewMap`, `MIN_SHOWN_SIZE`) does not change, (b) rendering only what touches the visible area (junctions and labels crossing its edge need care; scrolling would then need a redraw), (c) coalescing fast wheel steps into one redraw.