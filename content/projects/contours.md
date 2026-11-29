---
title: Contour Maker
date: 2026-11-26
excerpt: Frame any place on a map and download a 3D-printable contour model of it, as a terraced tile or a catch-all bowl. It all runs in the browser.
status: MVP
tags:
  - Vibe coded
  - Claude
  - JavaScript
  - WebAssembly
  - Three.js
  - 3D printing
  - OpenSCAD
  - Maps
images:
  - image: /img/projects/contours.jpg
    caption: The Five Valleys around Stroud at 15 m contours, framed on the map and previewed as a printable tile
links:
  - label: Make one
    url: https://contours.bristoljon.uk/
updates:
  - date: 2026-11-29
    type: update
    title: A home of its own
    body: Contour Maker now lives at [contours.bristoljon.uk](https://contours.bristoljon.uk/), and old links take you there. The colours are now Bambu Lab's PLA Basic and PLA Matte ranges.
  - date: 2026-11-28
    type: update
    title: Colour every step
    body: Colouring is now step by step. Pick your filaments, then paint each step, or start from a scheme such as Terrain, Sea and land or Stripes.
  - date: 2026-11-27
    type: update
    title: Colours come with the 3MF
    body: Multi-colour downloads now open in Bambu Studio with each band already on its own filament, so there are no filament changes to add by hand.
  - date: 2026-11-26
    type: new
    title: Contour Maker arrives
    body: Started as "how would I print a catch-all bowl with the Stroud Five Valleys in the bottom?" and ended up as a web app that does it for anywhere. [Make one](https://contours.bristoljon.uk/).
draft: false
---

I wanted a catch-all bowl with a contour map of the Stroud Five Valleys in the bottom, so I asked Claude how I might automate making one. The first version was an OpenSCAD model with a Node script that fetched the elevation data. It worked, but OpenSCAD took a quarter of an hour to render each bowl.

So we moved the whole thing into the browser. You pick the area on a map, and the model rebuilds in a second or so as you change the settings. Like [Slime Tray](/project/slime/) and [Trend Setter](/project/trends/), it was vibe coded with Claude.

## How to use it

[Open Contour Maker](https://contours.bristoljon.uk/), then pan and zoom the map until the area you want sits inside the frame. You can also search for a place by name. The frame matches the outline of your model, and the label above it shows the area and the scale.

-   **Shape:** square, circle or hexagon. Squares and circles take any width and depth up to 256 mm, so they can be rectangles and ovals, and the corner radius runs from sharp to fully rounded. Hexagons stay regular.
-   **Contour interval** sets the density: how many metres of height there are between contours.
-   **Step height** sets the depth: how many millimetres each contour adds. Keep it to a multiple of your layer height.
-   **Style:** stacked terraces, raised contour lines on a flat base, or lines on top of terraces.
-   **Make it a catch-all bowl** adds walls around the map, with a slight outward flare.

-   **Colour** works step by step. Step 0 is the base (the sea, or the floor below the first contour) and each terrace above it is the next step. Pick up to eight colours, numbered like the filament slots in Bambu Studio, then tap or drag down the list of steps to paint each one. Schemes fill the steps in for you: **Terrain** spreads earthy colours from the base to the peaks, **Sea and land** gives a blue sea under one colour, and **Bands**, **Stripes** and **Highlight** (one step in an accent colour) work from your colours. Change any step and the scheme becomes Custom. Near the sea, the coastline becomes the first contour, so the land stands one step proud of the water. Every colour can be picked from Bambu Lab's PLA Basic and PLA Matte ranges, and the preview shows exactly what each filament change prints, walls included.

The panel shows the elevation range, the relief in millimetres and how exaggerated the vertical scale is, and lists the height of each filament change.

**Share link** sends the exact model: the area, shape, contours and colours all travel in the link, and it frames the same area on any screen. **OpenSCAD** downloads the model with the terrain baked in. Its customizer settings also work in MakerWorld's Parametric Model Maker.

<div class="tech">

## Technical details

-   **No backend:** everything happens in the browser. The app is static files on its own Netlify project, the heavy lifting runs in a Web Worker so the map and preview stay smooth, and a service worker lets it install as an app.
-   **Elevation:** [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), which store heights as RGB values in PNG tiles and allow browsers to fetch them directly. The tiles are decoded byte for byte (not through a canvas, which can shift colours) and sampled in Web Mercator, so the grid lines up exactly with the frame on the map. The tile zoom is picked to suit the area and the detail setting.
-   **Contours:** marching squares over the height grid. The crossings are stitched into closed rings, with outer edges anticlockwise and holes clockwise, and the grid is padded so anything touching the edge closes along it.
-   **Solids:** [Manifold](https://github.com/elalish/manifold), compiled to WebAssembly. Each contour becomes a 2D cross-section, smoothed with an open-then-close offset that rounds off the stair-steps of the grid and drops slivers too thin to print. It's then clipped to the outline and extruded onto the layer below. Manifold guarantees a watertight solid, which is what slicers want.
-   **Preview:** three.js. Each step's colour sits in a one-row texture that a small shader patch looks up by height, so changing colours never rebuilds the model. A colouring is stored in the link as one digit per step, so `steps=122232222` means a colour-1 base, colour 2 above it and step 4 in colour 3.
-   **Exports:** 3MF is written by hand and zipped with fflate. It keeps the mesh's exact topology, which STL can't. For a multi-colour plan, Manifold splits the solid at each filament change, and each band becomes a part of one object. A `model_settings.config` file, the format Bambu Studio uses for its own projects, gives each part its filament. Bambu Studio and Orca Slicer read it even from a 3MF made elsewhere, without needing a full project and its printer settings. The OpenSCAD export fills a customizer template with your settings and the height grid.
-   **Filament colours:** the 63 colours of Bambu Lab's PLA Basic and PLA Matte, generated from the colour list that ships with Bambu Studio.
-   **Map:** Leaflet with OpenTopoMap tiles, and Nominatim for place search.

</div>
