# Manual changes since the last session

(None)

# TODOs

## Castle

Refine castle menu. The first menu level has options Rectangle and Polygon. Then, the second level has Plain corners (new), Bastions and Rounded towers. A "plain corners" (or name it better) castle is a simple rectangle or polygon without protrusions.

## Polygon resize

On Ctrl+drag of free-form polygon corners or control points, it should resize from the center, keeping its shape.

## New object: City block

A city block is a rectangle filled with buildings. It comes in several patterns described below. Context menu options common for all varietes are: Chamfered (flag), Randomness (0 to 100), Separate (as for Street grid: splits the object into separate building objects). If "Chamfered" is true, then corners of the original rectangle are cut out, so that buildings fill an octagon.

Specific patterns are:

* Perimeter. Buildings are densely packed along the perimeter, leaving an inner courtyard. Corner buildings are L-shape and non-corner ones are rectangular. With randomness=0, all buildings have the same width and depth. With randomness=100, both width and depth vary by 100% (the largest building possible is 2x as wide and deep as the smallest one). Context menu option specific for this pattern: Number of buildings (1 to 25), Depth (0-100 relative to the block's smaller dimension: if 0, buildings are zero depth; if 1, there is no courtyard). If randomness is >0, the depth varies around the set value.

![](./temp/blocks.jpeg)

* Open. Buildings are aligned to the polygon's perimeter but with free space between each other. Context menu options specific for this pattern: Number of buildings (1 to 25), Depth, Spacing (0-100, relative to a building width), Corners (flag).

* Sparse. Rectangular buildings are placed at the nodes of the rectangular grid. Context menu options specific for this pattern: Number of rows (1 to 25), Number of columns (1 to 25), Spacing (relative to the grid cell dimensions; if 0, buildings are densely packed; if 100, all buildings are zero points). With randomness > 0, buildings are shifted from the grid nodes and their sizes vary.

Controls:

* Central point. Left drag: move the block as a whole.

* Corners. Left drag: resize the block as a whole, scaling all buildings proportionally. Right drag: rotate the block as a whole. Ctrl+left drag: resize the block, keeping it a square (equal sizes).

* Anchor (as for street grid).

    * Perimeter and Open. Left drag, Ctrl+left drag: do nothing. Right drag: "rotate" buildings inside the fixed block by shifting their positions along the perimeter

    * Sparse. Left drag: shift all buildings at once inside the block. Ctrl+left drag: the same. Right drag: rotate all buildings at one inside the block, so that their centers stay fixed but orientation changes.
