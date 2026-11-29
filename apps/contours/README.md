# Contour Maker

Frame a place on a map and get a 3D-printable contour model of it, as a tile or a catch-all bowl.
Live at <https://contours.bristoljon.uk/>. The project write-up is on
[bristoljon.uk](https://bristoljon.uk/project/contours/).

The modelling all runs in the browser: it's a static app with no backend (yet; ordering prints
with Stripe will add Netlify functions in `netlify/functions/`).

```bash
npm install
npm run dev        # http://localhost:5173
npm run deploy     # build and deploy to Netlify (project contour-maker)
```

`npm run deploy` names the Netlify project explicitly. Deploys come from this machine with the
Netlify CLI; the GitHub repo isn't connected to Netlify.

## Maker mode

The 3MF and STL downloads and the cost estimate are hidden from the public. Open the app with
`?files=1` to show them on this device (it's remembered), and `?files=0` to hide them again.

## Cost estimate

`src/pricing.js` holds the rates (filament per kg, machine time per hour, handling, purge per
filament change, markup) and the material and time formulas. Those were fitted to Bambu Studio
slicing four models for a P1S (0.20 mm Standard, 20 % infill) and land within about 10 % of its
filament use and print time. The markup can be adjusted in maker mode and is remembered per device.

## How it works

| File | Role |
|---|---|
| `src/main.js` | UI: Leaflet map with a framed area, controls, three.js preview, URL-hash state, exports |
| `src/worker.js` | Web Worker: fetches terrain and builds solids with [manifold-3d](https://github.com/elalish/manifold) |
| `src/terrain.js` | AWS Terrain Tiles (Terrarium PNGs, CORS-enabled, no key), sampled in Web Mercator so the grid matches the frame exactly |
| `src/contours.js` | Marching squares, with crossings stitched into rings (outer CCW, holes CW) |
| `src/colouring.js` | Colour by step: schemes, palette, how a colouring is stored in the link |
| `src/pricing.js` | Cost estimate and price |
| `src/prompts.js` | Mobile install and rotate tips |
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
