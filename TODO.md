# Manual changes since the last session

(None)

# TODOs

Add water bodies. They are represented by 3 primitives: waterway, basin and sea. All are filled with light blue, stroked and labelled by dark blue. The shorelines of all 3 are implemented as a separate object that will share common methods in the future ("add beach", "add queue").

## Waterway

A waterway (hotkey W) is a river or a canal (selected from a dropdown menu). A canal is a full equivalent of a straight street, and a river a full equivalent of a curved street i.e. a quadratic Bezier polyline. Labelling and dragging behavior is the same as for streets. The default width of a canal is the same as for a street, and of a river, twice as it.

Junction and overlap behavior for both waterways:

* Waterway/street and waterway/railway: Bridge (default) or tunnel. A tunnel (for both street and railway) is rendered as a pair of dashed dark blue strokes.

* Waterway/waterway: Always a crossing. The shoreline objects should merge, so that later when we implement quays and beaches they would always follow actual shorelines.

* Waterway/square, park, building, landmark: A waterway lays below.

* Waterway/district: A waterway lays above.

## Basin

Basin is a closed body of water. Drawn like building or square, plus one more shape: a closed curve (find a proper name for it). The latter is drawn like a polygon but vertices serve control points for quadratic Bezier curves.

Junction and overlap behavior: same as waterway. Waterway/basin: always a crossing.

## Sea

A sea is a one-sided shoreline. It is drawn as an unclosed quadratic Bezier polyline. The starting point must belong to a canvas edge. When a point is placed on an another canvas edge, the shoreline is complete. Then one more point is needed to define which part of the canvas will be filled.

Junction and overlap behavior: same as waterway and basin. Sea/waterway and sea/basin: always a crossing. The shoreline objects should merge, so that later when we implement quays and beaches they would always follow actual shorelines.

