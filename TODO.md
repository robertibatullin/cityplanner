# Manual changes since the last session

(None)

# TODOs

## Rearrange editor menus

* "Rotate in 15 degrees", "District opacity", and "Coordinate grid spacing" move under "Edit/Settings"

* In View, add a new option "Hide/show" opening a submenu of hide/show toggles. They include: Border, Title, Scale ruler (see below), Coordinate grid, Districts, Icons. Separate "View/Hide districts", "View/Coordinate grid" go to this submenu. New options appear to hide Border, Title and all icons at once (incl. landmarks and buildings attachments) without deleting them.

* Draw options tree (sorted alphabetically):

Map elements
- Border
- Title
- Scale ruler (new object, see below)
Building
- Castle
- ... other building shapes
- City block
Area
- District
- Park
- Island/peninsula/hill
- Square
Text (renamed from Label)
Landmark
Railways
- Single railway
- Railway network
Streets
- Street
- Street grid
Water
- Basin/bay (rename from Basin; see below)
- Seashore
- Shoreline fringe
- Waterway
- Waterway grid

## Basin/bay

A basin partially overlapping with a waterway or a sea should be autonamed "Bay #...". A basin overlapping other basin is still a basin.

## Basin/hill category change on move

A basin cannot be created fully inside other water body, but I can create a basin on land and move it into other water body. Also, when I draw a hill and move it on water, it is still drawn as a hill (shadowed). This is the same bug. Moving an object to another place should always cause same consequences as drawing it in that place.

## Scale ruler (?)

A scale ruler (? find a proper name, I'm not sure) is a new map element. Selecting it creates a dialog with 2 inputs: Length (meters) and Placement (options: same as Title). Both are changeable via the context menu. Scale ruler and Title can't occupy the same slot; if one of these element exists, an attempt to create the second at the same slot should be rejected.