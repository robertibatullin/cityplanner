# Manual changes since the last session

(None)

# TODOs

## Rotation

Add a function: In a selection mode, right button drag on a non-central control point (street endpoint or polygon vertex) enables rotation. Left button drag keep moving the control point, as now.

## Copy and paste

In Edit, add Copy (Ctrl-C) and Paste (Ctrl-V) active in a selection mode for any object (street, landmark, park, district). The label is copied with the object unchanged. On "paste", the copy of the object should be placed in some distance from the original.

## Landmark behavior

On "L" hotkey click, a landmark type selection submenu should appear. 

## Curved street

A Curved street (hotkey "C") is implemented as a quadratic Bezier curve polyline, built from control points. Make the label bend along the path. Otherwise, the curved street should behave the same as a straight one. 

## Pedestrian street

In a street edit menu (for both curved and straight streets), add an option for auto/pedestrian toggle; the derfault street is auto; a pedestrian one is filled with a yellowish color. The crossing between auto and pedestrian is auto. Besides the fill color, there is no difference.

## Railway

The railway (hotkey "R") is always curved, not named, cannot change width. It is rendered like in Google maps, as a thin gray line with transverse strokes: ---|---|---. They belong to the same layer as streets. A junction between a street and a railway is always a bridge, either "Railway above" or "Street above" (default). A junction between 2 railways is always a bridge, either "First railway above" (meaning what was drawn earlier) or "Second railway above" (default).

## View

In a Tool bar, add "View" with one option: "Hide/show districts". Later, we will add zoom and grid.