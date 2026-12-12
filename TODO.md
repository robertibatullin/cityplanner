# Manual changes since the last session

(None)

# TODOs

## Castle with rounded towers

Castle with rounded towers is drawn incorrectly. Here is an example with protrusion=0:

![castle](image.png)

Protrusion=0 means no pprotrusion. It should look like a rectangle (or polygon) with rounded corners. With protrusion=100, towers are circles detached from the polygon (touching it at one point only).

## Labels on curved or merged (mixed type) streets

![label upside down](image-1.png)

Labeld on curved or merged streets sometimes are drawn upside down, and "Add label" is refused despite there is plenty of free space.