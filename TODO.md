# Manual changes since the last session

(None)

# TODOs

## Districts

* Instead of the lowest layer, place districts above all geometries (just below labels) but male their fill color transparent. The default opacity is 10% but can be adjusted for all districts via View menu.

* Neighboring districts are expected to share the common border. On drawing a new district, existing district vertices are highlighted (external only, i.e. bordering a non-district area). They can be selected, and become shared vertices of the new district. Existing vertices can be selected only in their existing order, e.g. if the sequence of vertices is [A B C D], we can select [A B C D] or [A B C] or [D C B A] etc but not [A C D] or [A D C] etc. We can also add new vertices in a non-district area.

## Islands

* Islands can be drawn on water bodies, the same way as basins and with the same shapes. An islands gets a shoreline which can have a fringe. A quay is available if the island's min size is larger than 2*default street width. Overlapping islands can be multi-selected and merged the same way as overlapping parks (and for basins, this logic should be implemented too). Islands can overlap each other and the mainland, the same way as basins can overlap each other and other water bodies. 

* A street running through an island is treated as a street on the same level, like a mainland street. E.g. if a street runs below water as a tunnel and intersects an islands, it is exposed as a normal street on it.

## Coordinate grid

In View menu, add a "Coordinate grid" toggle and "Coordinate grid spacing" (default 50 px). The coordinate grid (CG) is rendered at the topmost layer as a thin gray square grid.

# Discussion points

I'd like the CG nodes to "magnetically attract" the cursor, so that creation of new vertices or moving existing ones tend to align with the grid (when turned on). The question is, how hard is it to implement? If this requires installation of some libraries or hundreds of code lines, skip it.

Claude's ideas (not implemented; Robert noted they are not quite what he asked for, to be revisited):

* Feasible without libraries, roughly 30 lines in `editor.ts`.
* New vertices: when the grid is on, a click within about 8 screen px of a grid node is moved onto the node. One place: where drawing clicks are handled (`onClick`).
* Moving vertices: drags are applied as mouse travel (from-to), so for a handle drag the editor would compute where the dragged vertex would land, snap that point to the nearest node if close enough, and adjust the travel accordingly (~15 lines in the drag handling).
* Existing snapping wins: shared district vertices, shoreline points of quays and beaches, the canvas edge of a sea ignore the grid. Moving a whole object by its centre: snap the centre, or nothing.
* Optional: hold Alt to turn snapping off for one click or drag.
