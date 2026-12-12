# Manual changes since the last session

(None)

# TODOs

## Hiding labels

When a landmark is hidden, its label should also be hidden

## New from screen

To File, add "New from screen" or "New from visible" or whatever sounds better. Hotkey Ctrl-Shift-N. This makes a new map from the visible part of the existing one (first, the app offers to save the existing map, if unsaved changes exist; the same for normal New).

The new map created from the selection inherits the source map's title, border and scale bar, which move to the respective positions of the new map. All objects that lie completely out of the mew map are deleted. All objects that have at least one point inside the new map, remain but their labels move to the centers of their new positions (visible in the new map).