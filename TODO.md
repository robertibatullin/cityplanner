# Manual changes since the last session

(None)

# TODOs

## Bounding box resizing

Currently, box-bounded objects are resized from center which is not convenient (buildings are usualy aligned with streets sidewise, not centerwise). Change this behavior: on box corner drag, 2 opposite edges remain fixed.

On Ctrl-drag corners, the bounding box is forced to be square (so e.g. the ellipse remains a circle).

## Merger of streets/waterways

Currently, when 2 streets/waterways are merged to a commom endpoint, one of them slightly rotates. This is not convenient because I want streets to be aligned in direction. Don't rotate them; either keep fixed or shift without rotation.

## New building shapes

Add 3 new building (only) shapes: L-shape, T-shape and H-shape. All are drawn from bounding box. L-shape and T-shape have one more additional handle: an internal corner (T-shape is always symmetrical and one internal corner control both). For H-shape, 2 internal corners are needed beacuse such buildings are not always vertically symmetrical (can be e.g. like |_| figure).

## Border and title

Add new Draw objects: Border and Title. They overlay everything else. For Border, the only setting is width. For Title, the editable settingss are vertical placement (top or bottom), horizontal placement (left, center or right), border flag (enclosed or not), font size (scaled with zoom, unlike labels) and font color.