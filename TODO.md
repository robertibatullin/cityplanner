# Manual changes since the last session

(None)

# TODOs

## Irregular street grid

Add a third street grid type, Irregular, next to Rectangular and Radial (Draw > Street grid, hotkey G). It imitates the irregular lanes of a medieval city by recursive splitting:

* The polygon is cut by a straight street near its middle, roughly across its longest side; the position and direction of the cut are shifted randomly.
* With some random chance (=Dead end fraction), the cut is cropped at one of its ends, making it a dead end.
* Each of the 2 resulting parts is cut the same way, and so on, until every part is smaller than the block size.
* The cuts are the grid's streets, each cropped by the part it cuts (giving T-junctions), as with the other grid types.

Context menu options: Block size (instead of the numbers of streets), Street width, Randomness, Dead end fraction, Separate. The anchor moves and rotates the streets as in the other grid types: it shifts the first cut, and turns the direction of all cuts.

## More landmarks

Science/Educational, rendered as a book