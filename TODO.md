# Manual changes since the last session

(None)

# TODOs

(None)

# Open questions and deferred work

- The help pages (`public/help/`) are stubs: one page per menu bar menu, a section per item, "To be written". No pages yet for the right-click menus of map objects.
- F1 is taken from the browser (its own help suppressed): checked in Chromium only by reasoning, not yet tried in Firefox. In a standalone app (Electron, Tauri) F1 is free; `window.open` of the help may need the wrapper's handling.
- Labels sticking out of the canvas are now left out everywhere (editor and file), not only after cropping: a label near the edge of an existing map may disappear. Show label from its menu forces it.
- The subtitle is now 0.75 of the title's font size; its gap (`SUBTITLE_GAP` 0.2) is unchanged and still a first guess.
