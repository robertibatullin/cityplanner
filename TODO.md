# Manual changes since the last session

(None)

# TODOs

## Waterways renaming

For consistency, rename "River" and "Canal" into "Curved" and "Straight" (as for streets). Add 2 more types, "Polyline" and "Ring", exactly mirroring respective street types and reusing the same code as much as possible.

## Waterway grids

Add a new object, Waterway grid, being an exact counterpart of Street grid and reusing the same code as much as possible.

## Meandering (?)

Add a new type of a street/waterway grid (same geometry for both): randomly meandering curved lines, filling the outlined contour. Invent a proper name for it. Context menu parameters are: number of streets/waterways, meandering amplitude (?), meandering wavelength (?), street/waterway max width. For waterways, it should model a river delta or a flood plain; for streets, a labyrinth of trails. Intersections and curving off the outlined contour are fully acceptable.