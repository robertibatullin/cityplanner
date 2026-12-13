# Manual changes since the last session

(None)

# TODOs

(None)

# Open questions and deferred work

- Width limits (streets/quays ≥ 1 m, pedestrian under 3 m, buildings ≥ 5 m) are not re-checked when the map's scale (Edit > Settings > Meters per pixel) changes: existing sizes may then fall below them.
- Handle drags stop silently at the 5 m building limit; block corner drags leave narrow buildings out silently (messages only when drawing or setting values).
- A district with no name or a hidden label can be selected only by its border line or a selection box.
