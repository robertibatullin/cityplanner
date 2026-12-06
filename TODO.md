# Manual changes since the last session

(None)

# TODOs

## Shoreline fringe

To Draw, add 2 kinds of Shoreline Fringe (hotkey "F"): Quay and Beach.

Their common traits:

* They follow the shoreline and cannot be separately rotated or moved. When the shoreline is moved or rotated or otherwise altered, the fringe follows it.

* They are created by placing 2 endpoints, both belonging to the same shoreline.

* These endpoints can be moved along the shoreline, and the width can be altered the same way as street/waterway. It can also be renamed and deleted in the same way.

* When 2 water objects intersect, the shorelines are not preserved, but recalculated as mergers of both components. A fringe should follow the actual shoreline.

* The fringe is always the same layer as water objects. When e.g. a street crosses a river with a fringe as a bridge, it crosses the fringe as a bridge, too. There is no individual street/fringe junctions.

* When a water object has a fringe, and an overlapping water object is added, the fringe is split into 2 objects, sharing the same name.

## Quay

* A quay is rendered as a street, but only its land-facing border is stroked. The water-facing border is the shoreline, stroked with the shoreline color.

* On width change, only land-facing border moves. The shoreline stays.

## Beach

* A beach is rendered as a stripe filled with light yellow and stroked with dark yellow. Only its water-facing border is stroked. The land-facing border is the shoreline, stroked with the shoreline color.

* On width change, only water-facing border moves. The shoreline stays.

* The stripe is capped as shown in this image: ![](./temp/sketch_beach_capping.png)
