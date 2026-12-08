# Manual changes since the last session

(None)

# TODOs

## Coordinate grid

* New vertices: when the grid is on, a click within about 8 screen px of a grid node is moved onto the node. One place: where drawing clicks are handled (`onClick`).
* Moving vertices: drags are applied as mouse travel (from-to), so for a handle drag the editor would compute where the dragged vertex would land, snap that point to the nearest node if close enough, and adjust the travel accordingly (~15 lines in the drag handling).
* Existing snapping wins: shared district vertices, shoreline points of quays and beaches, the canvas edge of a sea ignore the grid. Moving a whole object by its centre: snap the centre, or nothing.
* Optional: hold Alt to turn snapping off for one click or drag.

## Railway network

Implement a new Draw object: Railway network, including a railway station (a rectangular building) with attached railways.

* Railway station is drawn and rendered like a named rectangular building. Then, a dialog appears with options: Railways from one side/both sides and Number of railways.

* After choices submitted, railways are drawn from left lide (if "one side") or left and right sides (if "both sides") of the rectangle. They are spaced evenly, with some offset from the corners. They are short and straight, each having one control point amid. Number of railways is treated as "number of railways from one side", that is, if "both sides" and number 3 is chosen, then 6 railways are drawn in total. These 2 settings cannot be changed later.

* After the Railway network is drawn, its handles are: center of the station (to move the whole network rigidly), corners of the station (to resize the station only, or to rotate the whole network rigidly), control points and free endpoints of the railways (to reshape each railway individually).

* The network's railways behave like normal railways but they can't be merged with other railways of the same network or other network. Each can be mmerged with a standalone railway, though. In this case, the merged railway becomes belonging to the network.
