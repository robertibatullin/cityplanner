# Manual changes since the last session

* dev files to .gitignore

* repo made public

# TODOs

# For future sessions

- **Publishing on GitHub Pages** (Robert decided 2026-12-13, instead of a Windows .exe): to be done in the session after all help pages are written. Steps: make the repo public (it is private: Pages for a private repo needs GitHub Pro, and the site would be public anyway), set Vite's `base` to `"./"` (there is no vite config for the build yet, so assets would load from `/assets/` and break at `robertibatullin.github.io/cityplanner/`), add an Actions workflow building and deploying `dist/` on push to main.

# Discussion points