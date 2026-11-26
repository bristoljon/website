# Contour Maker

Frame a place on a map and download a printable contour model, as a tile or a catch-all bowl.
Everything runs in the browser, so it's a static app with no backend. The site serves it at
`/projects/contours/`, and its project page is `content/projects/contours.md`.

```bash
npm install
npm run dev        # http://localhost:5173
```

## Publishing to the site

From the repo root:

```bash
npm run sync:contours
```

That builds this app and copies `dist/` into `static/projects/contours/`. Commit the result and
deploy as usual. Netlify doesn't build this app; it serves the committed files. The build uses
base `./`, so it works under any path.

## How it works

| File | Role |
|---|---|
| `src/main.js` | UI: Leaflet map with a framed area, controls, three.js preview, URL-hash state, exports |
| `src/worker.js` | Web Worker: fetches terrain and builds solids with [manifold-3d](https://github.com/elalish/manifold) |
| `src/terrain.js` | AWS Terrain Tiles (Terrarium PNGs, CORS-enabled, no key), sampled in Web Mercator so the grid matches the frame exactly |
| `src/contours.js` | Marching squares, with crossings stitched into rings (outer CCW, holes CW) |
| `src/export.js` | 3MF (indexed, keeps topology exact), binary STL, OpenSCAD file with terrain baked in |
| `src/contour_bowl.scad` | OpenSCAD customizer template, used by the OpenSCAD export and the CLI |

For each contour level, the rings become a manifold `CrossSection`. That is smoothed
(open then close: `offset(-s) → offset(2s) → offset(-s)`), clipped to the footprint, and
extruded `step` mm onto the level below. Bowl walls are a ring extruded with a `scaleTop` flare.

The browser calls these third-party services: AWS Terrain Tiles (elevation), OpenTopoMap and OSM
(map tiles), and Nominatim (place search). Check each one's usage policy if traffic grows.

## OpenSCAD CLI

`cli/make_bowl.mjs` (Node 18+, no dependencies) bakes an area into `src/contour_bowl.scad` and
writes a self-contained `.scad` file. That file works in OpenSCAD or in MakerWorld's Parametric
Model Maker.

```bash
npm run bowl -- --name "Stroud Five Valleys" --lat 51.745 --lon -2.215 --size-km 12
npm run bowl -- --name "Snowdon" --bbox 53.03,-4.12,53.11,-4.02 --stl --set 'shape="circle"'
```

Output goes to `cli/out/`. OpenSCAD 2021 renders the result with CGAL in about 15 minutes; a
2025 nightly (Manifold backend) takes seconds.
