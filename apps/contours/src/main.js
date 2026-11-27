import 'leaflet/dist/leaflet.css';
import './style.css';
import L from 'leaflet';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { download, toSTL, to3MF, toSCAD } from './export.js';
import { initPrompts } from './prompts.js';
import { BAMBU } from './bambu-colours.js';

// ------------------------------------------------------------------ parameters
const SCHEMA = [
  { group: 'Shape', items: [
    { key: 'shape', type: 'seg', def: 'rounded', options: [['rounded', 'Rounded'], ['rect', 'Square'], ['circle', 'Circle'], ['hex', 'Hexagon']] },
    { key: 'width', label: 'Width', unit: 'mm', min: 40, max: 256, step: 1, def: 140 },
    { key: 'depth', label: 'Depth', unit: 'mm', min: 40, max: 256, step: 1, def: 140, show: (p) => p.shape === 'rounded' || p.shape === 'rect' },
    { key: 'corner', label: 'Corner radius', unit: 'mm', min: 0, max: 60, step: 1, def: 16, show: (p) => p.shape === 'rounded' || p.shape === 'hex' },
    { key: 'base', label: 'Base thickness', unit: 'mm', min: 0.6, max: 6, step: 0.2, def: 1.6 },
  ] },
  { group: 'Contours', items: [
    { key: 'style', type: 'seg', def: 'terraces', options: [['terraces', 'Terraces'], ['lines', 'Lines'], ['both', 'Both']] },
    { key: 'interval', label: 'Contour interval', unit: 'm', min: 2, max: 200, step: 1, def: 20, hint: 'Density: height difference between contours' },
    { key: 'step', label: 'Step height', unit: 'mm', min: 0.2, max: 4, step: 0.2, def: 0.8, hint: 'Depth: keep to a multiple of your layer height', show: (p) => p.style !== 'lines' },
    { key: 'lineWidth', label: 'Line width', unit: 'mm', min: 0.4, max: 2, step: 0.1, def: 0.8, show: (p) => p.style !== 'terraces' },
    { key: 'lineHeight', label: 'Line height', unit: 'mm', min: 0.2, max: 3, step: 0.2, def: 0.6, show: (p) => p.style !== 'terraces' },
    { key: 'smoothing', label: 'Smoothing', unit: 'mm', min: 0, max: 2, step: 0.1, def: 0.5, hint: 'Rounds jaggies and drops slivers thinner than twice this' },
    { key: 'grid', label: 'Detail', unit: 'samples', min: 60, max: 320, step: 10, def: 180 },
    { key: 'seaClamp', type: 'check', label: 'Flatten below sea level', def: true },
    { key: 'coastline', type: 'check', label: 'Coastline as a contour', def: true, show: (p) => p.seaClamp, hint: 'Land starts one step above the sea. Turn off if the sea shows stray islands (noise in the elevation data near some coasts).' },
  ] },
  { group: 'Colour', items: [
    { key: 'colour', type: 'seg', def: 'tint', visual: true, options: [['tint', 'Height tint'], ['single', 'One colour'], ['bands', 'Filament bands'], ['highlight', 'One contour']] },
    { key: 'mono', type: 'color', label: 'Colour', def: '#cbc6b8', visual: true, show: (p) => p.colour === 'single' || p.colour === 'highlight' },
    { key: 'hlElev', type: 'level', label: 'Contour', def: 0, visual: true, show: (p) => p.colour === 'highlight' && p.style !== 'lines' },
    { key: 'hl', type: 'color', label: 'Highlight colour', def: '#ff6a13', visual: true, show: (p) => p.colour === 'highlight' && p.style !== 'lines' && p.hlElev !== 'none' },
    { key: 'hlThick', label: 'Highlight thickness', unit: 'mm', min: 0.2, max: 4, step: 0.2, def: 0.8, visual: true, show: (p) => p.colour === 'highlight' && p.style !== 'lines' && p.hlElev !== 'none',
      hint: 'At the full step height the whole terrace changes colour. Thinner colours just a stripe along the contour’s edge.' },
    { key: 'seaOn', type: 'check', label: 'Colour the sea / floor', def: false, visual: true, show: (p) => p.colour === 'highlight' },
    { key: 'sea', type: 'color', label: 'Sea / floor colour', def: '#0086d6', visual: true, show: (p) => p.colour === 'highlight' && p.seaOn },
    { key: 'bands', label: 'Number of colours', min: 2, max: 4, step: 1, def: 3, visual: true, show: (p) => p.colour === 'bands' && p.style !== 'lines' },
    { key: 'c1', type: 'color', label: 'Colour 1 (sea / floor)', def: '#7fa6b8', visual: true, show: (p) => p.colour === 'bands' },
    { key: 'c2', type: 'color', label: 'Colour 2', def: '#5d8a55', visual: true, show: (p) => p.colour === 'bands' },
    { key: 'c3', type: 'color', label: 'Colour 3', def: '#d2bd84', visual: true, show: (p) => p.colour === 'bands' && p.style !== 'lines' && p.bands >= 3 },
    { key: 'c4', type: 'color', label: 'Colour 4', def: '#8b5a3c', visual: true, show: (p) => p.colour === 'bands' && p.style !== 'lines' && p.bands >= 4 },
  ] },
  { group: 'Bowl', items: [
    { key: 'bowl', type: 'check', label: 'Make it a catch-all bowl', def: false },
    { key: 'height', label: 'Bowl height', unit: 'mm', min: 10, max: 100, step: 1, def: 30, show: (p) => p.bowl },
    { key: 'wall', label: 'Wall thickness', unit: 'mm', min: 1.2, max: 6, step: 0.2, def: 2.4, show: (p) => p.bowl },
    { key: 'flare', label: 'Flare', unit: '×', min: 1, max: 1.3, step: 0.01, def: 1.06, show: (p) => p.bowl },
  ] },
];
const FIELDS = SCHEMA.flatMap((g) => g.items);
const DEFAULTS = Object.fromEntries(FIELDS.map((f) => [f.key, f.def]));
const DEFAULT_VIEW = { lat: 51.745, lon: -2.215, zoom: 12 };

// state from URL hash
const hash = new URLSearchParams(location.hash.slice(1));
let pendingFit = true; // see fitToLink
const params = { ...DEFAULTS };
for (const f of FIELDS) {
  if (!hash.has(f.key)) continue;
  const v = hash.get(f.key);
  params[f.key] = f.type === 'check' ? v === '1'
    : f.type === 'seg' || f.type === 'color' || (f.type === 'level' && v === 'none') ? v : +v;
}
fitShape();

/**
 * Circles and hexagons stay regular: a circle's depth is its diameter, and a hexagon's is set by
 * its width (corner to corner). Only squares and rectangles use the Depth slider.
 */
function fitShape() {
  if (params.shape === 'circle') params.depth = params.width;
  else if (params.shape === 'hex') params.depth = Math.round(params.width * Math.sqrt(3) / 2 * 10) / 10;
}
const view = {
  lat: +(hash.get('lat') ?? DEFAULT_VIEW.lat),
  lon: +(hash.get('lon') ?? DEFAULT_VIEW.lon),
  zoom: +(hash.get('z') ?? DEFAULT_VIEW.zoom),
};
const $ = (id) => document.getElementById(id);
if (hash.has('name')) $('name').value = hash.get('name');

function saveHash() {
  if (pendingFit) return; // keep the incoming link until the map has been fitted to it
  const h = new URLSearchParams();
  // lat/lon is the centre of the frame and span its width in metres, so a link frames the same
  // area on any screen (the frame's size in pixels depends on the window)
  const a = currentArea();
  const c = a ? map.containerPointToLatLng([frameRect.x + frameRect.w / 2, frameRect.y + frameRect.h / 2]) : map.getCenter();
  h.set('lat', c.lat.toFixed(5));
  h.set('lon', c.lng.toFixed(5));
  h.set('z', map.getZoom().toFixed(2));
  if (a) h.set('span', Math.round(a.widthM));
  for (const f of FIELDS)
    if (params[f.key] !== f.def) h.set(f.key, f.type === 'check' ? (params[f.key] ? '1' : '0') : params[f.key]);
  h.set('name', $('name').value);
  history.replaceState(null, '', '#' + h.toString());
}

// ------------------------------------------------------------------ controls
const fmt = (f, v) => (f.step < 1 ? (+v).toFixed(String(f.step).split('.')[1].length) : v) + (f.unit ? ` ${f.unit}` : '');
function renderControls() {
  const root = $('controls');
  for (const g of SCHEMA) {
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.innerHTML = `<h2>${g.group}</h2>`;
    for (const f of g.items) {
      const el = document.createElement('div');
      el.dataset.key = f.key;
      if (f.type === 'seg') {
        el.className = 'field';
        el.innerHTML = `<div class="seg" role="radiogroup">${f.options.map(([v, l]) =>
          `<label><input type="radio" name="${f.key}" value="${v}" ${params[f.key] === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
        el.addEventListener('change', (e) => update(f.key, e.target.value));
      } else if (f.type === 'level') {
        // a slider over the built model's contour heights; the value kept is the height in metres
        el.className = 'field';
        el.innerHTML = `<label class="name" for="f-${f.key}">${f.label}</label><output>–</output>
          <input type="range" id="f-${f.key}" min="0" max="0" step="1" value="0">`;
        el.querySelector('input').addEventListener('input', (e) => {
          if (!lastBuild) return;
          const k = +e.target.value - 1; // stop 0 is "None"
          el.querySelector('output').textContent = k < 0 ? 'None' : levelLabel(lastBuild.stats, k);
          update(f.key, k < 0 ? 'none' : lastBuild.stats.levelsM[k]);
        });
      } else if (f.type === 'color') {
        el.className = 'field colour';
        el.innerHTML = `<label class="name" for="f-${f.key}">${f.label}</label>
          <span class="colour-inputs">
            <input type="color" id="f-${f.key}" value="${params[f.key]}">
            <button type="button" class="bambu-btn" aria-haspopup="dialog" aria-expanded="false">Bambu</button>
          </span>
          <span class="hint filament"></span>`;
        const input = el.querySelector('input');
        input.addEventListener('input', (e) => { update(f.key, e.target.value); showFilamentName(el, f.key); });
        el.querySelector('.bambu-btn').addEventListener('click', (e) => openBambuPicker(e.currentTarget, f.key, (hex) => {
          input.value = hex;
          update(f.key, hex);
          showFilamentName(el, f.key);
        }));
        showFilamentName(el, f.key);
      } else if (f.type === 'check') {
        el.className = 'field check';
        el.innerHTML = `<input type="checkbox" id="f-${f.key}" ${params[f.key] ? 'checked' : ''}><label class="name" for="f-${f.key}">${f.label}</label>
          ${f.hint ? `<span class="hint">${f.hint}</span>` : ''}`;
        el.querySelector('input').addEventListener('change', (e) => update(f.key, e.target.checked));
      } else {
        el.className = 'field';
        el.innerHTML = `<label class="name" for="f-${f.key}">${f.label}</label><output>${fmt(f, params[f.key])}</output>
          <input type="range" id="f-${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${params[f.key]}">
          ${f.hint ? `<span class="hint">${f.hint}</span>` : ''}`;
        const out = el.querySelector('output');
        el.querySelector('input').addEventListener('input', (e) => {
          out.textContent = fmt(f, e.target.value);
          update(f.key, +e.target.value);
        });
      }
      sec.append(el);
    }
    root.append(sec);
  }
  applyVisibility();
}
// ------------------------------------------------------------------ Bambu filament palette
const BAMBU_BY_HEX = new Map();
for (const g of BAMBU) for (const [name, hex] of g.colours) if (!BAMBU_BY_HEX.has(hex)) BAMBU_BY_HEX.set(hex, `${name} · ${g.type}`);
function showFilamentName(el, key) {
  el.querySelector('.filament').textContent = BAMBU_BY_HEX.get(params[key].toLowerCase()) ?? '';
}

let bambuType = 'PLA Basic';
let picker = null;
function closeBambuPicker() {
  if (!picker) return;
  picker.anchor.setAttribute('aria-expanded', 'false');
  picker.el.remove();
  document.removeEventListener('pointerdown', picker.outside, true);
  document.removeEventListener('keydown', picker.esc, true);
  picker = null;
}
function openBambuPicker(anchor, key, onPick) {
  const reopen = picker?.anchor === anchor;
  closeBambuPicker();
  if (reopen) return;
  const el = document.createElement('div');
  el.className = 'bambu-picker';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Bambu Lab filament colours');
  const swatch = (hexes) => hexes.length > 1 ? `linear-gradient(135deg, ${hexes.join(', ')})` : hexes[0];
  const render = () => {
    const group = BAMBU.find((g) => g.type === bambuType) ?? BAMBU[0];
    el.innerHTML = `<select aria-label="Filament material">${BAMBU.map((g) =>
        `<option ${g.type === group.type ? 'selected' : ''}>${g.type}</option>`).join('')}</select>
      <div class="swatches">${group.colours.map(([name, ...hexes]) =>
        `<button type="button" title="${name}" aria-label="${name}" data-hex="${hexes[0]}"
          class="${hexes[0] === params[key].toLowerCase() ? 'on' : ''}" style="background:${swatch(hexes)}"></button>`).join('')}</div>
      <div class="swatch-name" aria-live="polite">${group.colours.length} colours</div>`;
    el.querySelector('select').addEventListener('change', (e) => { bambuType = e.target.value; render(); });
    const nameEl = el.querySelector('.swatch-name');
    el.querySelectorAll('.swatches button').forEach((b) => {
      b.addEventListener('mouseenter', () => { nameEl.textContent = b.title; });
      b.addEventListener('focus', () => { nameEl.textContent = b.title; });
      b.addEventListener('click', () => { onPick(b.dataset.hex); closeBambuPicker(); anchor.focus(); });
    });
  };
  render();
  anchor.closest('.field').append(el);
  anchor.setAttribute('aria-expanded', 'true');
  const outside = (e) => { if (!el.contains(e.target) && e.target !== anchor) closeBambuPicker(); };
  const esc = (e) => { if (e.key === 'Escape') { closeBambuPicker(); anchor.focus(); } };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', esc, true);
  picker = { el, anchor, outside, esc };
  (el.querySelector('.swatches button.on') ?? el.querySelector('select')).focus();
}

function applyVisibility() {
  for (const f of FIELDS)
    document.querySelector(`[data-key="${f.key}"]`).hidden = f.show ? !f.show(params) : false;
  document.querySelector('[data-key="width"] .name').textContent =
    params.shape === 'circle' ? 'Diameter' : params.shape === 'hex' ? 'Width (corner to corner)' : 'Width';
}
const VISUAL = new Set(FIELDS.filter((f) => f.visual).map((f) => f.key));
function update(key, value) {
  params[key] = value;
  if (key === 'shape' || key === 'width') {
    fitShape();
    const depth = document.querySelector('[data-key="depth"]');
    depth.querySelector('input').value = params.depth;
    depth.querySelector('output').textContent = fmt(FIELDS.find((f) => f.key === 'depth'), params.depth);
  }
  applyVisibility();
  if (VISUAL.has(key) && lastBuild) {
    // colours only: no rebuild
    applyColours();
    showStats(lastBuild.stats);
    saveHash();
    return;
  }
  layoutFrame();
  scheduleBuild();
}

// ------------------------------------------------------------------ map + frame
const map = L.map('map', { zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 120 })
  .setView([view.lat, view.lon], view.zoom);
const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
  maxZoom: 17,
  attribution: 'Map: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM | Style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
}).addTo(map);
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});
L.control.layers({ Topographic: topo, Streets: osm }, null, { position: 'topright' }).addTo(map);

const mapDims = () => params.bowl
  ? [params.width - 2 * params.wall, params.depth - 2 * params.wall]
  : [params.width, params.depth];

let frameRect = null;
// On load, put the frame (not the map) on the saved centre and, for links with a span, zoom so
// the frame covers that width. Runs once, when the map first has a size.
function fitToLink() {
  pendingFit = false;
  const span = +hash.get('span');
  const snap = map.options.zoomSnap;
  map.options.zoomSnap = 0;
  if (span > 0) {
    const z = Math.log2((frameRect.w * 156543.03392 * Math.cos((view.lat * Math.PI) / 180)) / span);
    map.setView([view.lat, view.lon], Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), z)), { animate: false });
  }
  const target = map.latLngToContainerPoint([view.lat, view.lon]);
  map.panBy([target.x - (frameRect.x + frameRect.w / 2), target.y - (frameRect.y + frameRect.h / 2)], { animate: false });
  map.options.zoomSnap = snap;
  saveHash();
}
function layoutFrame() {
  const pane = map.getContainer();
  const W = pane.clientWidth, H = pane.clientHeight;
  const [mw, md] = mapDims();
  const aspect = mw / md, margin = 0.1;
  let fw = W * (1 - 2 * margin), fh = fw / aspect;
  if (fh > H * (1 - 2 * margin) - 30) { fh = H * (1 - 2 * margin) - 30; fw = fh * aspect; }
  const x = (W - fw) / 2, y = (H - fh) / 2 - 10;
  frameRect = { x, y, w: fw, h: fh };
  // footprint outline inside the frame (the map fills the frame's bounding box)
  const k = fw / mw;
  const r = Math.max(0, (params.corner - (params.bowl ? params.wall : 0))) * k;
  let shape;
  if (params.shape === 'circle') {
    const rx = fw / 2, ry = fh / 2, cx = x + rx, cy = y + ry;
    shape = `M${cx - rx},${cy}a${rx},${ry} 0 1,0 ${2 * rx},0a${rx},${ry} 0 1,0 ${-2 * rx},0Z`;
  } else if (params.shape === 'hex') {
    shape = `M${x},${y + fh / 2}L${x + fw / 4},${y}L${x + 3 * fw / 4},${y}L${x + fw},${y + fh / 2}L${x + 3 * fw / 4},${y + fh}L${x + fw / 4},${y + fh}Z`;
  } else {
    const rr = params.shape === 'rect' ? 0 : Math.min(r, fw / 2, fh / 2);
    shape = `M${x + rr},${y}H${x + fw - rr}A${rr},${rr} 0 0 1 ${x + fw},${y + rr}V${y + fh - rr}A${rr},${rr} 0 0 1 ${x + fw - rr},${y + fh}H${x + rr}A${rr},${rr} 0 0 1 ${x},${y + fh - rr}V${y + rr}A${rr},${rr} 0 0 1 ${x + rr},${y}Z`;
  }
  const svg = $('frame');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = `<path class="dim" d="M0,0H${W}V${H}H0Z ${shape}"/><path class="edge" d="${shape}"/>`;
  if (pendingFit && fw >= 20 && fh >= 20) fitToLink();
  updateFrameLabel();
}

function currentArea() {
  if (!frameRect || frameRect.w < 20 || frameRect.h < 20) return null;
  const { x, y, w, h } = frameRect;
  const nw = map.project(map.containerPointToLatLng([x, y]), 0);
  const se = map.project(map.containerPointToLatLng([x + w, y + h]), 0);
  const lat = map.containerPointToLatLng([x + w / 2, y + h / 2]).lat;
  const mPerPx = 156543.03392 * Math.cos((lat * Math.PI) / 180);
  return { x0: nw.x, y0: nw.y, x1: se.x, y1: se.y, lat,
           widthM: (se.x - nw.x) * mPerPx, heightM: (se.y - nw.y) * mPerPx };
}
function updateFrameLabel() {
  const a = currentArea();
  if (!a) return;
  const [mw] = mapDims();
  $('frameLabel').textContent = `${(a.widthM / 1000).toFixed(1)} × ${(a.heightM / 1000).toFixed(1)} km · 1:${Math.round(a.widthM * 1000 / mw).toLocaleString()}`;
}

map.on('move', updateFrameLabel);
map.on('moveend', () => { saveHash(); scheduleBuild(); });
new ResizeObserver(() => { map.invalidateSize(); layoutFrame(); }).observe(map.getContainer());

$('search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
    const [hit] = await r.json();
    if (!hit) return setStatus(`No place found for “${q}”`, true);
    const [s, n, w, e2] = hit.boundingbox.map(Number);
    map.fitBounds([[s, w], [n, e2]], { padding: [60, 60], maxZoom: 14 });
    $('name').value = hit.name || q;
  } catch {
    setStatus('Search failed', true);
  }
});
$('name').addEventListener('change', saveHash);

// ------------------------------------------------------------------ worker
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let buildId = 0, buildTimer = 0, lastBuild = null, pendingExport = null;

function scheduleBuild() {
  clearTimeout(buildTimer);
  buildTimer = setTimeout(requestBuild, 250);
}
// Size in mm the terrain grid covers. In a bowl it reaches under the flared walls, so the
// terraces meet the wall at every height (keep in step with sampleDims in worker.js).
const sampleDims = () => params.bowl
  ? [params.width * params.flare, params.depth * params.flare]
  : [params.width, params.depth];

/** The framed area, widened about its centre to cover sampleDims(). */
function sampleArea() {
  const a = currentArea();
  if (!a) return null;
  const [mw, md] = mapDims(), [sw, sd] = sampleDims();
  const kx = sw / mw, ky = sd / md;
  const cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2;
  const hx = ((a.x1 - a.x0) / 2) * kx, hy = ((a.y1 - a.y0) / 2) * ky;
  return { x0: cx - hx, y0: cy - hy, x1: cx + hx, y1: cy + hy, lat: a.lat,
           widthM: a.widthM * kx, heightM: a.heightM * ky };
}

let builtArea = null;
function requestBuild() {
  const area = sampleArea();
  if (!area) return;
  const [mw, md] = sampleDims();
  const nx = mw >= md ? params.grid : Math.max(8, Math.round((params.grid * mw) / md));
  const ny = mw >= md ? Math.max(8, Math.round((params.grid * md) / mw)) : params.grid;
  // round bounds so tiny float jitter doesn't refetch elevation
  for (const k of ['x0', 'y0', 'x1', 'y1']) area[k] = +area[k].toFixed(7);
  builtArea = area;
  worker.postMessage({ type: 'build', id: ++buildId, area, params: { ...params }, nx, ny });
  setStatus('Working…');
  saveHash();
}

worker.onmessage = ({ data }) => {
  if (data.type === 'exported') return finishExport(data.bands);
  if (data.id !== buildId) return;
  if (data.type === 'status') setStatus(data.text);
  else if (data.type === 'error') { setStatus(data.text, true); if (pendingExport) pendingExport = null; }
  else if (data.type === 'built') {
    lastBuild = data;
    syncLevelControl(data.stats);
    showParts(data.parts);
    showStats(data.stats);
    setStatus(`${data.stats.levels} contours · ${data.stats.triangles.toLocaleString()} triangles · ${data.stats.buildMs} ms`);
  }
};

function setStatus(text, error = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', error);
}

// ------------------------------------------------------------------ stats
function showStats(s) {
  const el = $('stats');
  el.hidden = false;
  const ve = s.exaggeration;
  el.innerHTML = `<h2>Model</h2>
    <dl>
      <dt>Elevation</dt><dd>${Math.round(s.min)}–${Math.round(s.max)} m</dd>
      <dt>Contours</dt><dd>${s.levels} (${s.coast ? 'coast, ' : ''}${s.levelsM[s.coast ? 1 : 0] ?? '–'}–${s.levelsM.at(-1) ?? '–'} m)</dd>
      <dt>Relief</dt><dd>${s.relief.toFixed(1)} mm</dd>
      <dt>Scale</dt><dd>1:${Math.round(s.scale).toLocaleString()}</dd>
      ${params.style !== 'lines' ? `<dt>Vertical</dt><dd>${ve.toFixed(1)}× exaggerated</dd>` : ''}
    </dl>
    ${s.tooTall ? '<div class="warn">Terrain is taller than the bowl. Raise the bowl height or lower the step height.</div>' : ''}
    ${filamentChanges(s)}`;
}

const filamentName = (hex) => BAMBU_BY_HEX.get(hex.toLowerCase())?.split(' · ')[0];
const changeChip = (z, hex, prefix = '', fallback = hex) =>
  `<span><i class="swatch" style="background:${hex}"></i>${z.toFixed(2)} → ${prefix}${filamentName(hex) ?? fallback}</span>`;

/**
 * The colour plan for the single-colour, band and one-contour modes: ascending heights (mm) where
 * the filament changes, and the colour below the first change then after each one (cols has one
 * more entry than zs). The shader and the filament-change list both use it.
 */
function colourPlan(s) {
  if (params.colour === 'bands') return { zs: bandChanges(s.levels), cols: [params.c1, params.c2, params.c3, params.c4] };
  if (params.colour !== 'highlight') return { zs: [], cols: [params.mono] };
  const zs = [], cols = [params.seaOn ? params.sea : params.mono];
  if (params.seaOn) { zs.push(params.base); cols.push(params.mono); }
  const hz = highlightZ(s);
  if (hz) { zs.push(hz[0], hz[1]); cols.push(params.hl, params.mono); }
  return { zs, cols };
}

/** The plan as a list of changes, merging changes at the same height and skipping no-ops. */
function planChanges({ zs, cols }) {
  const out = [];
  let cur = cols[0];
  zs.forEach((z, i) => {
    const next = cols[i + 1];
    if (out.length && Math.abs(out.at(-1).z - z) < 1e-6) out.at(-1).hex = next;
    else if (next !== cur) out.push({ z, hex: next });
    cur = next;
  });
  return out.filter((c, i) => c.hex !== (i ? out[i - 1].hex : cols[0]));
}

function filamentChanges(s) {
  if (params.colour === 'single') return '';
  if (params.colour === 'bands' || params.colour === 'highlight') {
    const note = params.colour === 'highlight' && params.style === 'lines' && params.hlElev !== 'none'
      ? '<p>A single contour needs terraces: in Lines style every contour prints at the same height.</p>' : '';
    const plan = colourPlan(s), changes = planChanges(plan);
    if (!changes.length) return note;
    const fallback = (hex) => params.colour === 'bands'
      ? `colour ${plan.cols.indexOf(hex) + 1}`
      : hex === params.hl ? 'highlight' : hex === params.sea ? 'sea colour' : 'main colour';
    const seen = new Set([plan.cols[0]]);
    const chips = changes.map(({ z, hex }) => {
      const chip = changeChip(z, hex, seen.has(hex) ? 'back to ' : '', fallback(hex));
      seen.add(hex);
      return chip;
    });
    return `${note}<p>Change filament at these heights (mm):</p><div class="chips">${chips.join('')}</div>`;
  }
  return s.colourChanges.length ? `<p>Filament-change heights (mm), one per terrace:</p>
    <div class="chips">${s.colourChanges.map((z) => `<span>${z}</span>`).join('')}</div>` : '';
}

/** [start, end] heights (mm) of the highlighted contour's layers. */
function highlightZ(s) {
  if (params.style === 'lines' || params.hlElev === 'none') return null;
  const k = s.levelsM.indexOf(params.hlElev);
  if (k < 0) return null;
  const z0 = params.base + k * params.step;
  return [z0, z0 + Math.min(params.hlThick, params.step)];
}

const levelLabel = (s, k) => (s.coast && k === 0 ? 'Coastline' : `${s.levelsM[k]} m`);

/** Point the contour slider at the built model's levels, snapping the chosen height to one. */
function syncLevelControl(s) {
  const el = document.querySelector('[data-key="hlElev"]');
  const input = el.querySelector('input');
  input.max = s.levels; // stop 0 is "None"
  if (params.hlElev === 'none' || !s.levels) {
    input.value = 0;
    el.querySelector('output').textContent = 'None';
    return;
  }
  let k = s.levelsM.indexOf(params.hlElev);
  if (k < 0) {
    // nearest level to the previous choice, or the middle contour the first time
    k = params.hlElev
      ? s.levelsM.reduce((best, m, i) => (Math.abs(m - params.hlElev) < Math.abs(s.levelsM[best] - params.hlElev) ? i : best), 0)
      : Math.floor(s.levels / 2);
    params.hlElev = s.levelsM[k];
    saveHash();
  }
  input.value = k + 1;
  el.querySelector('output').textContent = levelLabel(s, k);
}

/**
 * Heights (mm) where each filament band after the first starts. Colour 1 is the base: the sea,
 * or the floor below the first contour. The terraces are split evenly between the other colours.
 */
function bandChanges(levels) {
  if (params.style === 'lines') return [params.base]; // lines in colour 2 on a colour 1 base
  const n = Math.min(params.bands - 1, levels); // colours available for terraces
  if (n < 1) return [];
  const out = [params.base];
  for (let b = 1; b < n; b++) out.push(params.base + Math.round((b * levels) / n) * params.step);
  return out;
}

// ------------------------------------------------------------------ 3D preview
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue('--view-bg').trim());
const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(-120, -80, 200);
scene.add(sun);
const group = new THREE.Group();
scene.add(group);

const HYPSO = [[0, '#5d8a55'], [0.3, '#9bb067'], [0.55, '#d6c487'], [0.8, '#b98a5e'], [1, '#efe7d8']].map(([t, c]) => [t, new THREE.Color(c)]);
function hypso(t) {
  for (let i = 1; i < HYPSO.length; i++)
    if (t <= HYPSO[i][0]) {
      const [t0, c0] = HYPSO[i - 1], [t1, c1] = HYPSO[i];
      return c0.clone().lerp(c1, (t - t0) / (t1 - t0));
    }
  return HYPSO.at(-1)[1].clone();
}

// Single colour and filament bands colour by height in the shader, like a filament change:
// every layer above a change height, walls and base included, takes the new colour.
const colourUniforms = {
  uMode: { value: 0 },
  uZ: { value: new THREE.Vector3(1e9, 1e9, 1e9) },
  uC: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()] },
};
function zColourMaterial() {
  const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, colourUniforms);
    shader.vertexShader = 'varying float vZ;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n  vZ = (modelMatrix * vec4(transformed, 1.0)).z;');
    shader.fragmentShader = 'varying float vZ;\nuniform int uMode;\nuniform vec3 uZ;\nuniform vec3 uC[4];\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  if (uMode == 1) {
    // a top face sitting exactly on a change height belongs to the layer below it
    vec3 c = uC[0];
    if (vZ > uZ.x + 0.001) c = uC[1];
    if (vZ > uZ.y + 0.001) c = uC[2];
    if (vZ > uZ.z + 0.001) c = uC[3];
    diffuseColor.rgb = c;
  }`);
  };
  return mat;
}
function applyColours() {
  const u = colourUniforms;
  if (params.colour === 'tint') { u.uMode.value = 0; return; }
  u.uMode.value = 1;
  const { zs, cols } = lastBuild ? colourPlan(lastBuild.stats) : { zs: [], cols: [params.mono] };
  u.uZ.value.set(zs[0] ?? 1e9, zs[1] ?? 1e9, zs[2] ?? 1e9);
  u.uC.value.forEach((c, i) => c.set(cols[i] ?? cols.at(-1)));
}

let framedFor = '';
function showParts(parts) {
  for (const m of group.children) { m.geometry.dispose(); m.material.dispose(); }
  group.clear();
  const levels = lastBuild?.stats.levels || 1;
  for (const part of parts) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
    g.setIndex(new THREE.BufferAttribute(part.indices, 1));
    const mat = zColourMaterial();
    if (part.kind === 'terrain') {
      const P = part.positions, col = new Float32Array(P.length);
      for (let i = 0; i < P.length; i += 3) {
        const band = Math.round((P[i + 2] - params.base) / params.step);
        hypso(Math.min(1, band / levels)).toArray(col, i);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      mat.vertexColors = true;
    } else mat.color.set(part.kind === 'lines' ? '#4a3426' : '#d9d3c7');
    group.add(new THREE.Mesh(g, mat));
  }
  applyColours();
  const key = [params.width, params.depth, params.bowl, params.height].join();
  if (key !== framedFor) {
    framedFor = key;
    autoFit = true;
  }
  if (autoFit) fitCamera();
}

let autoFit = true; // follow pane size until the user orbits
controls.addEventListener('start', () => { autoFit = false; });
canvas.addEventListener('dblclick', () => { autoFit = true; fitCamera(); });

function fitCamera() {
  const size = Math.max(params.width, params.depth) * 1.5;
  const vfov = (camera.fov * Math.PI) / 180;
  const dist = size / 2 / Math.tan(vfov / 2) / Math.min(1, camera.aspect);
  controls.target.set(0, 0, params.bowl ? params.height * 0.3 : 2);
  camera.position.set(0, -dist * 0.72, dist * 0.7);
}

function resize() {
  const { clientWidth: w, clientHeight: h } = canvas.parentElement;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (autoFit) fitCamera();
}
new ResizeObserver(resize).observe(canvas.parentElement);
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

// ------------------------------------------------------------------ export
const slug = () => $('name').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'contour-map';
document.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', () => {
  if (!lastBuild) return;
  const fmt = b.dataset.export;
  if (fmt === 'scad') {
    const text = toSCAD(params, lastBuild.stats.dem, builtArea, $('name').value.trim() || 'Contour map');
    return download(text, `${slug()}.scad`, 'text/plain');
  }
  pendingExport = { fmt, bands: fmt === '3mf' ? filamentBands(lastBuild.stats) : null };
  setStatus('Preparing download…');
  worker.postMessage({ type: 'export', id: buildId, cuts: pendingExport.bands?.cuts ?? [] });
}));

/**
 * For a two-or-more colour plan: the heights to cut the model at, and the filament each band
 * between them prints in (1-based, numbered by first appearance from the bottom up).
 */
function filamentBands(s) {
  if (params.colour !== 'bands' && params.colour !== 'highlight') return null;
  const plan = colourPlan(s), changes = planChanges(plan);
  if (!changes.length) return null;
  const hexes = [plan.cols[0], ...changes.map((c) => c.hex)];
  const order = [...new Set(hexes)];
  const zs = [0, ...changes.map((c) => c.z)];
  const fmt = (z) => +z.toFixed(2);
  return {
    cuts: changes.map((c) => c.z),
    bands: hexes.map((hex, i) => {
      const filament = order.indexOf(hex) + 1;
      const span = i < changes.length ? `${fmt(zs[i])}–${fmt(zs[i + 1])} mm` : `from ${fmt(zs[i])} mm`;
      return { filament, hex, name: `Filament ${filament} · ${filamentName(hex) ?? hex} · ${span}` };
    }),
    filaments: order,
  };
}

function finishExport(bands) {
  const { fmt, bands: plan } = pendingExport;
  pendingExport = null;
  const title = $('name').value.trim() || 'Contour map';
  const tris = bands.reduce((n, b) => n + b.mesh.indices.length / 3, 0).toLocaleString();
  if (fmt === 'stl') download(toSTL(bands[0].mesh), `${slug()}.stl`, 'model/stl');
  else if (fmt === '3mf') {
    const parts = bands.map((b) => ({ mesh: b.mesh, ...(plan ? plan.bands[b.band] : { name: title, filament: 1 }) }));
    download(to3MF(parts, title), `${slug()}.3mf`, 'model/3mf');
    if (plan && parts.length > 1) {
      const used = [...new Set(parts.map((p) => p.filament))].sort();
      const list = used.map((f) => `${f} ${filamentName(plan.filaments[f - 1]) ?? plan.filaments[f - 1]}`).join(', ');
      return setStatus(`Downloaded ${slug()}.3mf · ${parts.length} parts on filaments ${list} · ${tris} triangles`);
    }
  }
  setStatus(`Downloaded ${slug()}.${fmt} · ${tris} triangles`);
}

// Share: the address holds every setting, so the link rebuilds this exact model. Phones get
// the share sheet (WhatsApp, Messages…); elsewhere the link goes on the clipboard.
$('share').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  saveHash();
  const url = location.href;
  const title = `${$('name').value.trim() || 'Contour map'} · Contour Maker`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title, url }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    btn.textContent = 'Link copied';
    setTimeout(() => { btn.textContent = 'Share link'; }, 2000);
  } catch {
    prompt('Copy this link:', url);
  }
});

renderControls();
layoutFrame();
scheduleBuild();
initPrompts();

// Installable app: the service worker only exists in the built site.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
