# Manual changes since the last session

(None)

# TODOs

## Quay/street junction

Quay may cross a normal street as a normal street, idedependent of its water body: crossing and both bridge options should be available. For a beach, the existing logic remains.

## Zoom

In toolbar/View, add a Zoom option opening a submenu: Full canvas, Zoom in (hotkey "+"), Zoom out (hotkey "-"). The maximal zoom is the full canvas and the minimal one is normal size * 10. Objects behavior on zoom:

* All shapes (streets, districts, buildings, shorelines, ...) scale. If their minimal size drops below 5px, they disapear with their attached labels and icons.

* Icons and labels themselves don't scale.

## Polyline streets

* Add a new type of the street, Polyline (hotkey "P"). Place it above Curved in the street type menu. It is drawn in the same way as Curved, but all segments are straight and angles are not curved.

## Merger

* Add a possibility to select multiple streets on Ctrl+click. Multiple selection does not highlight control points and doesn't allow to move/rotate/reshape. Context menu options are: "Set width" (for all selected streets at once) and "Merge". Only streets with equal width can be merged. On "Merge" selected, the closest endpoints of selected streets are connected by curved lines (quadratic Bezier). A menu pops up, offering to choose a name for the merged street; options are names or constituent streets and "Other" (freeform text).

* Railways and waterways can be multiselected and merged the same way.

* A quay cannot be merged with a street or a quay of another shoreline. But quays of the same shoreline can be multiselected and merged the same way.

* Beaches of the same shoreline can be multiselected and merged the same way.
