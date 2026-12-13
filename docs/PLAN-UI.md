# Plan: UI improvement

Agreed on 2026-12-13, from the UI/UX review of v0.2.3. Seven steps, each a
session of its own (one version each), in this order: later steps build on
earlier ones. Every step updates `docs/ARCHITECTURE.md`, the help pages it
touches (`public/help/`) and the tests it breaks.

## Step 1. Navigation: wheel zoom and panning

Problem: no wheel zoom, no pan tool; the scrollbars are the only way to pan.
Space selects the Select tool, where users expect "hold to pan".

- Mouse wheel zooms around the cursor: the map point under it stays put.
  `Editor.zoomBy(steps)` gets an optional screen point and corrects
  `scrollLeft`/`scrollTop` after `applyZoom`. Shift+wheel scrolls sideways,
  as browsers do.
- Pan by dragging with the middle button, or with the left button while
  Space is held (any tool; a drawing in progress keeps its points).
- The Select tool moves from Space to V. Esc with nothing to cancel also
  returns to Select.
- Tests: zoom anchor (stubbed sizes, as the existing zoom tests), pan by
  middle-drag, Space no longer changes the tool.

## Step 2. Draw menu, Map menu, tool families

Problem: menus sorted alphabetically (Straight last), items under the wrong
heading (Square under Area, City block under Building), uneven depth
(Streets > Street > Straight vs. Water > Waterway > Straight), dialogs mixed
with tools (Draw > Map elements), map settings and editor settings in one
dialog, one tool named two ways ("Railway network" / "Railway station").

New menu bar: File, Edit, View, Draw, Map, Measure, Help.

- **Draw**, in workflow order, not alphabetical (alphabetical only inside
  long lists of equals: landmark kinds):
  - Streets: Straight, Polyline, Curved, Ring · Street grid ▸ · Square ▸
  - Railways: Single railway · Railway network
  - Water: Waterway ▸ · Waterway grid ▸ · Basin/bay ▸ · Seashore ·
    Shoreline fringe ▸ · Island/peninsula/hill ▸
  - Buildings: Building ▸ · City block ▸ · Castle ▸
  - Areas: District · Park
  - Text ▸ · Landmark ▸
- **Map** (new): Canvas size…, Colors…, Map settings… (scale, font size,
  default street width, district opacity), then Border…, Title…, Scale bar….
- **Edit**: Select, Select all, Undo, Redo, Copy, Paste, Preferences… (the
  editor's own settings: coordinate grid spacing, 15° rotation steps).
- Names made consistent: "Railway network" everywhere (status hint
  included); every delete item "Delete <what the menu title says>"
  ("Delete street grid", not "Delete grid").
- The tool families (Street, Street grid, Square, Railway, Waterway, …: each
  a tool and its variants) are listed once and the Draw menu, the keys
  (step 3) and the palette (step 7) are built from that list, replacing the
  separate `…Items()` builders of `app.ts`. Approved by Robert on
  2026-12-13: `TOOL_FAMILIES` in `app.ts`. Done, with step 1.

## Step 3. One rule for tool keys

Problem: some letters select a tool (S, P, C, R, D, K), others open a
chooser at the mouse (L, T, W, F, G, B, Q), and the menus show both alike.

Rule: **a letter selects its tool family with the variant used last;
pressing it again while that family is active steps to its next variant.**
The status line names the variant; the menu shows the letter on the family
item. Chooser menus at the mouse go.

**Dropped** (Robert, 2026-12-13, after trying it): the keys stay as they
were, letters choosing a tool (S, P, C, R, D, K) or opening a chooser at
the mouse (G, Q, W, F, B, T, L); V selects. Castle moved into Draw >
Buildings > Building, so B's chooser offers it. The proposal was:

Keys: V select · S street (Straight → Polyline →
Curved → Ring) · G street grid (types) · Q square (shapes) · R railway
(single → network) · W waterway (shapes) · F shoreline fringe (Quay → Beach
→ Thicket) · I island (shapes) · E seashore · A basin (shapes) · B building
(shapes) · U city block (patterns) · C castle (shape and corners) · D
district · K park · T text (Area name → Label) · L landmark (kinds). Alt+
keys of File and Measure stay.

## Step 4. Messages that don't stop the work

Problem: the 27 `Editor.tell` messages (a clash, a width raised, a refused
merge) are modal: each must be clicked away.

- `Editor.tell` stays the editor's one way to inform; the app shows it as a
  notice in the status line, highlighted, gone after a few seconds or at the
  next click. Modal dialogs remain for what needs an answer or must not be
  missed: unsaved changes, file errors, About.
- Tests that spy on `tell` are unaffected; app-level behaviour by hand.

Done (2026-12-13): `App.notify`, shown until `NOTICE_TIME` (6 s) or the next mouse press.

## Step 5. Properties form per object

Problem: an object's values are edited by one-number dialogs (a grid has up
to six menu items), toggles by menu items, while border, title and scale
bar each have one full form.

- Context menu item **Properties…** opens one form (`showForm`, with groups) of all its values: name,
  width, Pedestrian, Boulevard, Lawn, district color, building icon, tower
  protrusion, a grid's numbers and randomness, a block's numbers and
  toggles. Limits are checked in the form (the width messages of step 4
  become form errors); OK applies all as one undo step through the existing
  setters.
- The fields of each kind are a function in `menus.ts`, next to today's
  menus, not a class per kind.
- The context menu keeps actions only: Properties…, label items, Split,
  Close/Open, Separate, Arrange layers, Delete. The single-value items and
  toggles leave it.

Done (2026-12-13), as decided by Robert: Properties… is opened from the
context menu only, not by double-click (which renames, step 6), and only
for objects with values other than the name; name-only objects have
Rename… alone.

## Step 6. Labels and renaming

Problem: Add, Remove, Show and Hide label differ subtly; a single click both
selects and starts renaming, so renaming happens by accident.

- One **Label** submenu: Automatic / Always shown / Hidden (the three
  `LabelMode` states, radio), and, for streets, waterways and fringes, Add a
  label here / Remove this label.
- A click only selects; **double-click** on an object or its label renames
  it (also Rename… in the menu, and the name in Properties). A district is
  still clicked by its label.

Done (2026-12-13). Changed by Robert: only a double click on a label
renames; on the object or a handle it does not. Later (v0.2.7) the name
left the Properties form: Rename… and the double click are the two ways.

## Step 7. Tool palette

Problem: every tool is two or three menus deep.

- A vertical bar of icon buttons left of the canvas, one per tool family in
  the Draw menu's order, built from the family list of step 2. A click
  selects the family; a click on the active one, or its corner arrow, shows
  its variants. Tooltips give name and key. View > Hide/show > Tool palette.
- Icons: small inline SVGs in the style of the landmark icons.

Done (2026-12-13), with a Select button first. Icons, the landmark icons
with them, in `src/icons.ts` (Robert). Help pages restructured: a page of
selecting, renaming and the right-click menus; the palette in Draw and View.

## Afterwards

The help pages get their content (still stubs), written against the
finished menus.
