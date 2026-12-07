# Manual changes since the last session

(None)

# TODOs

## Castle

Add new shape to Draw: Castle.

It has 2 types: Rectangle and Polygon, and each type has 2 subtypes: Bastions and Round towers.

The base shape is a polygon or rectangle, and bastions or towers are protrusions from its corners. See my sketch for a rough reference:

![](./temp/castle.jpeg)

Width of a bastion or diameter of a tower is 1/3 of average widths of adjacent wall segments (the value can be adjusted later), and the offset from the corner can be adjusted by users from the castle's context menu. By default, it is 1/4 of the width/diameter (the value can be adjusted later).

The castle is drawn like any other polygon (by placing vertices), filled with land color, and stroked by a thick black line. It is layered above waters and below streets, so that streets go over the walls (we treat it as gates).

The castle is named. On selection, it can be moved/rotated/reshaped like any other polygon. It can contain any objects inside. Two castles can't overlap, like 2 buildings.

## Green patch inside a square

A square can be rendered with a central green patch/lawn (name it properly). Its presense is set by a square's context menu. It is rendered as a light green patch, stroked as a street, aligned with the square and copying its shape. Its size is a square's size minus default street width*2 (so that the width of the square's white area is equal to the default street width). If the square's size is less than this value, a green patch is unavailable. It isn't a separate object, just a way to render a square.
