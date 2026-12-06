# Manual changes since the last session

(None)

# TODOs

## Menu

Make a Windows-style main menu with options: File, Edit, Draw

* File: New (Ctrl-N), Open (Ctrl-O), Save (Ctrl-S)

* Edit: Select (Space), Undo (Ctrl-Z), Redo (Ctrl-Y), Canvas size, Colors, Settings (the latter 3 without hotkeys). Colors include color setters for all object currently hardcoded in `style`, and Settings include font size and default street width. Colors and Settings are saved with the svg file, remaining constant per map.

* Draw: Street, Landmark (L), Park (P), District (D). Street opens a submenu with one option: Straight (hotkey S); other type (curved street) will be added in the next session. For Landmark, Park and District, see below.

## Street control points

A street should be movable. On street selection, 3 control points are highlighted: 2 endpoints and a midpoint. Deletion works as is, with Delete hotkey. On mouse drag of an endpoint, this endpoint is moved, and the other stays. On mouse drag of the midpoint, the entire street moves, keeping its size and orientation. The street's label moves with it.

## Landmark

A submenu drops with options: Monument, Church, Museum, Theatre (the list will be expanded later). Each landmark is placed by a mouse right click and rendered as an icon. The landmark's label (defaults: "Monument #1", etc. like a street) are editable and movable, but can't be moved too far from the landmark's position. A landmark can be selected and moved or deleted; no other options. Landmarks are layered above streets but below street labels.

## Park

A park is an arbitrary closed poligon, created by placing vertices. It is rendered as a light green unstroked polygon. It is layered below streets, so that streets run over it. The park's label (default: "Park #1", editable and movable) is placed at the park's center and colored dark green. On selection, all vertices and the center point are highlighted. On mouse drag of a vertex, this vertex alone is moved, and the others stay. On mouse drag of the central point, the entire park moves, keeping its size and orientation. The parks's label moves with it.

## District

A district is an arbitrary closed poligon, created by placing vertices. It is rendered as a stroked polygon. The district's fill color is selected from a limited set of light colors. The stroke and the label font color is a darker hue of the same color. It is layered below parks, so that streets and parks overlay it. The district's label (default: "District #1", editable and movable) is placed at the district's center. Its font is larger and wider spaced than the main (street/park/landmark) font. On selection, all vertices and the center point are highlighted. On mouse drag of a vertex, this vertex alone is moved, and the others stay. On mouse drag of the central point, the entire district moves, keeping its size and orientation. The district's label moves with it.
