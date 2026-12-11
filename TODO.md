# Manual changes since the last session

(None)

# TODOs

## New type of City block: Suburban

Split a rectangle in half along its longer axis. Then split each half in rectangular plots of land, evenly on each side. Paint it green like a park. Inside each plot, place a rectangular house. 

Context menu options: Number of buildings (1 to 25), Spacing (0 to 100), House offset (0 to 100), Randomness (0 to 100), Separate. No "Chamfered" flag for this layout.

A house is always proportional to its plot (same aspect ratio). With spacing=0, houses fill their plots completely. With spacing=100, houses are zero size. Wist spacing=50, a house's width and depth are 50% of those of its plot.

Position of a house relative to its plot are: 50% of width (aligned to center) and (house offset * (plot depth - house depth)), aligned to the frontal (street-facing) wall; so with offset=0, the house's frontal wall stays on the edge of the street and with offset=100 its back wall stays on the back edge of the plot.

Randomness shifts spacing and all these positions randomly, like for other city block types.

Anchor rotation and moving don't work for this type.

## Absolute distance units

Currently, we measure all distances in pixels which contradict the zooming logic. Label font size should be measured in points (pt) and all object sizes should be measured in meters. The meter:pixel ratio is 1:1 by default, is adjustable via Settings menu and saved with the map. Title font size and border width should be measured in meters, too, since they don't scale with zoom.

## Measurements

In a toolbar, add a "Measure" menu with options: Distance (Alt-D), Area (Alt-A), Population (Alt-P).

* Distance: On two clicks, a ruler is drawn with the distance between 2 points in meters. On Esc or any other action (select, draw etc), the ruler disappears. It is not saved.

* Area: Dashed polygon is drawn in a normal way, and when complete, the area is shown (in square meters).

* Population: A polygon is drawn like for Area. When complete, a dialog appears with inputs: fraction of the area occupied by residential buildings (find a concise name for it), average number of storeys, average living space per person. After submit, the population is calculated as int(area * fraction * storeys / living space), and population density per square km as fraction * storeys / living space * 1e6.
