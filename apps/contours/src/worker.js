// Geometry worker: terrain sampling, contour regions and solid building with manifold-3d.
import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { sampleDem } from './terrain.js';
import { levelRings, contourLevels } from './contours.js';

const ready = Module({ locateFile: () => wasmUrl }).then((w) => { w.setup(); return w; });

const COAST_M = 0.5; // land this far above sea level counts as land for the coastline contour

let latest = 0;
let demCache = { key: '', data: null };
let live = [];      // every wasm object from the last build (freed on the next build)
let lastParts = null;
let lastSolid = null; // union of lastParts: measured for the cost estimate, reused by export
let lastMeasure = null; // footprint area and bowl wall volume, for the cost estimate

self.onmessage = async ({ data: msg }) => {
  try {
    if (msg.type === 'build') {
      latest = msg.id;
      const { area, params } = msg;
      const key = JSON.stringify([area.x0, area.y0, area.x1, area.y1, msg.nx, msg.ny]);
      if (demCache.key !== key) {
        self.postMessage({ id: msg.id, type: 'status', text: 'Fetching elevation…' });
        const data = await sampleDem(area, msg.nx, msg.ny);
        demCache = { key, data };
      }
      const wasm = await ready;
      if (msg.id !== latest) return; // a newer request arrived while we were fetching
      self.postMessage({ id: msg.id, type: 'status', text: 'Building model…' });
      const t0 = performance.now();
      const result = build(wasm, demCache.data, area, params);
      result.stats.buildMs = Math.round(performance.now() - t0);
      self.postMessage({ id: msg.id, type: 'built', ...result },
        result.parts.flatMap((p) => [p.positions.buffer, p.indices.buffer]));
      // the printed solid, for the cost estimate (material and height)
      lastSolid = wasm.Manifold.union(lastParts.filter(Boolean));
      live.push(lastSolid);
      const box = lastSolid.boundingBox();
      self.postMessage({ id: msg.id, type: 'metrics', volume: lastSolid.volume(), area: lastSolid.surfaceArea(),
        height: box.max[2] - box.min[2], ...lastMeasure });
    } else if (msg.type === 'export') {
      const wasm = await ready;
      const solid = lastSolid;
      // Cut at each filament change (ascending z) so every colour band is its own part.
      const bands = [];
      let rest = solid;
      (msg.cuts || []).forEach((z, i) => {
        const [above, below] = rest.splitByPlane([0, 0, 1], z);
        if (rest !== solid) rest.delete();
        if (!below.isEmpty()) bands.push({ band: i, mesh: toMesh(below) });
        below.delete();
        rest = above;
      });
      if (!rest.isEmpty()) bands.push({ band: (msg.cuts || []).length, mesh: toMesh(rest) });
      if (rest !== solid) rest.delete();
      self.postMessage({ id: msg.id, type: 'exported', bands },
        bands.flatMap((b) => [b.mesh.positions.buffer, b.mesh.indices.buffer]));
    }
  } catch (err) {
    console.error(err);
    self.postMessage({ id: msg.id, type: 'error', text: String(err.message || err) });
  }
};

function toMesh(m) {
  const g = m.getMesh();
  const np = g.numProp, nv = g.vertProperties.length / np;
  const positions = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    positions[i * 3] = g.vertProperties[i * np];
    positions[i * 3 + 1] = g.vertProperties[i * np + 1];
    positions[i * 3 + 2] = g.vertProperties[i * np + 2];
  }
  return { positions, indices: new Uint32Array(g.triVerts) };
}

/** Size in mm of the area the terrain grid covers (see main.js extendArea). */
export function sampleDims(p) {
  return p.bowl ? [p.width * p.flare, p.depth * p.flare] : [p.width, p.depth];
}

export function footprintShape(CrossSection, p, w, d, r) {
  r = Math.max(0, Math.min(r, w / 2 - 0.01, d / 2 - 0.01));
  switch (p.shape) {
    case 'circle':
      return CrossSection.circle(0.5, 180).scale([w, d]);
    case 'hex': {
      const hex = CrossSection.circle(0.5, 6).scale([w, d / (Math.sqrt(3) / 2)]);
      return r > 0 ? hex.offset(-r, 'Round', 2, 64).offset(r, 'Round', 2, 64) : hex;
    }
    default:
      return r > 0
        ? CrossSection.square([w - 2 * r, d - 2 * r], true).offset(r, 'Round', 2, 96)
        : CrossSection.square([w, d], true);
  }
}

function build(wasm, terrain, area, p) {
  const { CrossSection, Manifold } = wasm;
  for (const o of live) o.delete();
  live = [];
  lastSolid = null;
  const keep = (o) => (live.push(o), o);

  const bowl = p.bowl;
  const outer = keep(footprintShape(CrossSection, p, p.width, p.depth, p.corner));
  const inner = bowl ? keep(outer.offset(-p.wall, 'Round', 2, 96)) : outer;
  // In a bowl the walls flare outwards as they rise, so the terrain is sampled out to the
  // flared outer footprint (main.js widens the area to match) and later clipped to the cup.
  const [mapW, mapD] = sampleDims(p);
  const mapRect = keep(CrossSection.square([mapW, mapD], true));

  let { dem, nx, ny, min, max } = terrain;
  if (p.seaClamp && min < 0) {
    dem = dem.map((v) => Math.max(0, v));
    min = 0;
    max = Math.max(0, max);
  }
  const levels = contourLevels(min, max, p.interval);
  // With sea in the area, the coastline is the first contour: the sea is the base and all land
  // stands at least one step above it, rather than land below the first interval sitting at sea level.
  const coast = p.seaClamp && p.coastline && terrain.min < 0 && max > COAST_M && !(levels[0] <= COAST_M);
  if (coast) levels.unshift(COAST_M);
  const s = p.smoothing;

  const terraces = [], lines = [];
  levels.forEach((t, k) => {
    const rings = levelRings(dem, nx, ny, t, mapW, mapD);
    let region = keep(new CrossSection(rings, 'Positive'));
    if (s > 0) region = keep(keep(keep(region.offset(-s, 'Round', 2, 24)).offset(2 * s, 'Round', 2, 24)).offset(-s, 'Round', 2, 24));
    region = keep(region.simplify(0.01));
    if (region.isEmpty()) return;
    const zTop = p.base + (k + 1) * p.step;
    if (p.style !== 'lines') {
      const slab = bowl ? region : keep(region.intersect(outer));
      if (!slab.isEmpty()) terraces.push(keep(keep(slab.extrude(p.step)).translate([0, 0, p.base + k * p.step])));
    }
    if (p.style !== 'terraces') {
      const ring = keep(region.subtract(keep(region.offset(-p.lineWidth, 'Round', 2, 24))));
      const clip = keep(keep(mapRect.offset(-p.lineWidth * 1.05, 'Miter')).intersect(inner));
      const line = keep(ring.intersect(clip));
      const z = p.style === 'lines' ? p.base : zTop;
      if (!line.isEmpty()) lines.push(keep(keep(line.extrude(p.lineHeight)).translate([0, 0, z])));
    }
  });

  let shell = keep(outer.extrude(p.base));
  lastMeasure = { footprint: outer.area(), wallVolume: 0 };
  if (bowl) {
    const walls = keep(keep(outer.subtract(inner)).extrude(p.height, 0, 0, [p.flare, p.flare]));
    shell = keep(Manifold.union(shell, walls));
    lastMeasure.wallVolume = walls.volume();
  }
  let terrainSolid = terraces.length ? keep(Manifold.compose(terraces)) : null;
  if (terrainSolid && bowl) {
    // clip to the middle of the flared wall: buried in the wall at every height, but clear of
    // its outer face (coincident faces would flicker in the preview)
    const mid = keep(outer.offset(-p.wall / 2, 'Round', 2, 96));
    const cup = keep(mid.extrude(p.height, 0, 0, [p.flare, p.flare]));
    terrainSolid = keep(terrainSolid.intersect(cup));
  }
  const lineSolid = lines.length ? keep(Manifold.compose(lines)) : null;
  lastParts = [shell, terrainSolid, lineSolid];

  const parts = [{ kind: 'shell', ...toMesh(shell) }];
  if (terrainSolid) parts.push({ kind: 'terrain', ...toMesh(terrainSolid) });
  if (lineSolid) parts.push({ kind: 'lines', ...toMesh(lineSolid) });

  const relief = (p.style === 'lines' ? 0 : levels.length * p.step) + (p.style === 'terraces' ? 0 : p.lineHeight);
  const scale = (area.widthM * 1000) / mapW;
  return {
    parts,
    stats: {
      levels: levels.length, levelsM: levels, coast, min, max, relief, scale,
      exaggeration: (p.step * area.widthM) / (p.interval * mapW),
      triangles: parts.reduce((n, q) => n + q.indices.length / 3, 0),
      tooTall: bowl && p.base + relief > p.height - 1,
      colourChanges: p.style === 'lines' ? [] : levels.slice(1).map((_, k) => +(p.base + (k + 1) * p.step).toFixed(2)),
      dem: { nx, ny, zoom: terrain.zoom, data: dem, min: terrain.min, max: terrain.max },
    },
  };
}
