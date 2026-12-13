# CityPlanner

A WYSIWYG editor for drawing city maps from scratch, in the browser. Maps are
saved as SVG files: open one in any browser or vector graphics program, or open
it again in CityPlanner to go on editing it.

## What you can draw

- **Streets**: straight, polyline, curved and ring streets, with their junctions,
  bridges and tunnels; street grids (rectangular, radial, irregular, braided);
  railways and railway networks with stations.
- **Water**: waterways, basins and bays, seashores, islands, peninsulas and hills;
  quays, beaches and thickets along shorelines.
- **Areas and buildings**: parks, squares, districts, buildings of several shapes,
  castles with bastions or round towers, and city blocks filled with buildings in
  one of several patterns.
- **Labels and map elements**: street and area names placed automatically,
  landmarks, area names and free text, a border, a title and a scale bar.
- **Measurements**: distance, polyline length, area and estimated population.

Sizes are entered in meters on the map's scale. Parts of a map can be cut out
as new maps (File > New from visible, New from selection).

## Running it

You need a current [Node.js](https://nodejs.org/) (an LTS version).

```
npm install
npm run dev
```

Then open the address it prints (usually http://localhost:5173) in a recent
Chrome, Edge or Firefox. In Chrome and Edge, files are opened and saved in
place; in other browsers they are uploaded and downloaded.

To build a static copy to host anywhere:

```
npm run build
```

The result is in `dist/`.

## Help

Help > Help (F1) in the app opens the help pages. They are still being written.

## For developers

The app is written in TypeScript with Vite, with no UI framework.
`docs/ARCHITECTURE.md` describes how the code is organised.

```
npm test            # run the tests (Vitest)
npm run typecheck   # check the types
npm run bench       # run the performance benchmark
```

## Authors

Robert Ibatullin and Claude.

## License

MIT: see [LICENSE](LICENSE).
