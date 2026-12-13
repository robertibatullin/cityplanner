# Manual changes since the last session

(None)

# TODOs

# Open questions and deferred work

- **Zoom** (sped up 2026-12-13, options (a) and (c) of the plan): a zoom step scales the picture at once and redraws once the steps stop (150 ms); that redraw reuses the layout while the same shapes are shown. jsdom benchmark: a redraw at a zoom 260 → 150 ms; 5 fast steps in and out 2600 → 300 ms. Not done: (b) rendering only the visible area; the page picture on a partial page in Layout is still built anew at each redraw. Not yet tried in a browser: how the interim scaled picture looks, and whether 150 ms feels right.
- **Publishing on GitHub Pages** (Robert decided 2026-12-13, instead of a Windows .exe): to be done in the session after all help pages are written. Steps: make the repo public (it is private: Pages for a private repo needs GitHub Pro, and the site would be public anyway), set Vite's `base` to `"./"` (there is no vite config for the build yet, so assets would load from `/assets/` and break at `robertibatullin.github.io/cityplanner/`), add an Actions workflow building and deploying `dist/` on push to main.

# Discussion points