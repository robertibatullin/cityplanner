# Manual changes since the last session

(None)

# TODOs

Add more primitives to Draw: Building and Square

## Building

Building is a closed path, stroked (same color as street strokes) and filled (darker color than the background). It has a label. On choosing a "Draw/Building" option or clicking a hotkey B, a building type selection menu appears, with types: Rectangle, Ellipse, Stadium, Semi-Stadium (??? I don't know the proper name of this shape), and Polygon.

* Rectangle is drawn from 2 opposite vertices (top left and bottom right). After creation, all 4 vertices and the center become handles. Left-dragging the center moves the object, left-dragging any of the vertices moves this vertex and all others symmetrically (so that the rectangular shape is preserved), and right-dragging rotates it.

* Ellipse is drawn from 2 oposite corners of its bounding box. After creation, all 4 vertices of the bounding box and the center become handles. The behavior on select is the same as for the rectangle.

* Stadium (???) is a rectangle capped by semicircles. Its width is equal to the semicircle diameter. Its lengths cannot be smaller that width (if equal, it is a circle). Like ellipse, is drawn from 2 opposite corners of the bounding box, and its size and rotation are controlled the same way.

* Semi-stadium (???) is a rectangle capped by a semicircle on one side. On creation, the rounded side is the right one; then it can be changed by rotation.

* Polygon is a free-form polygon built from vertices like park or district.

A building context menu should include an "Add landmark icon" option; on selection, a landmark type selection menu should appear, and a respective landmark icon placed in the center of the building. It moves with the building and doesn't have a separate name.

## Square

Square is drawn like Building, in the same shapes, but is rendered differently and interacts with streets.

Square is stroked and filled with the same color as streets. It can be pedestrian.

Square/railway and square/street junction logic is the same as street/railwayand street/street. The default square/street junction is a crossing, and the default square/railway junction in a bridge with the square above. An intersection of two squares is impossible and should cause an alert mesage.