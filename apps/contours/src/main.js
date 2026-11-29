import 'leaflet/dist/leaflet.css';
import './style.css';
import L from 'leaflet';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { download, toSTL, to3MF, toSCAD } from './export.js';
import { initPrompts } from './prompts.js';
import { PRICING, estimate, money, duration } from './pricing.js';
import { BAMBU } from './bambu-colours.js';
import { SCHEMES, MAX_COLOURS, applyScheme, stepIndices, colourChanges, readColour, writeColour, resolveLegacy } from './colouring.js';

// ------------------------------------------------------------------ parameters
const SCHEMA = [
  { group: 'Shape', items: [
    { key: 'shape', type: 'seg', def: 'rounded', options: [['rounded', 'Square'], ['circle', 'Circle'], ['hex', 'Hexagon']] },
    { key: 'width', label: 'Width', unit: 'mm', min: 40, max: 256, step: 1, def: 140 },
    { key: 'depth', label: 'Depth', unit: 'mm', min: 40, max: 256, step: 1, def: 140, show: (p) => p.shape !== 'hex' },
    { key: 'corner', label: 'Corner radius', unit: 'mm', min: 0, max: 60, step: 1, def: 16, show: (p) => p.shape !== 'circle', hint: 'Set to 0 for sharp corners' },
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
  { group: 'Colour', custom: true },
  { group: 'Bowl', items: [
    { key: 'bowl', type: 'check', label: 'Make it a catch-all bowl', def: false },
    { key: 'height', label: 'Bowl height', unit: 'mm', min: 10, max: 100, step: 1, def: 30, show: (p) => p.bowl },
    { key: 'wall', label: 'Wall thickness', unit: 'mm', min: 1.2, max: 6, step: 0.2, def: 2.4, show: (p) => p.bowl },
    { key: 'flare', label: 'Flare', unit: '×', min: 1, max: 1.3, step: 0.01, def: 1.06, show: (p) => p.bowl },
  ] },
];
const FIELDS = SCHEMA.flatMap((g) => g.items ?? []);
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
    : f.type === 'seg' ? v : +v;
}
const colour = readColour(hash);
// Square used to be two shapes: "rect" was a square with sharp corners
if (params.shape === 'rect') { params.shape = 'rounded'; params.corner = 0; }
fitShape();

/**
 * Hexagons stay regular: the width (corner to corner) sets the depth. Squares and circles take
 * both sliders, so they can be rectangles and ovals.
 */
function fitShape() {
  if (params.shape === 'hex') params.depth = Math.round(params.width * Math.sqrt(3) / 2 * 10) / 10;
}
const view = {
  lat: +(hash.get('lat') ?? DEFAULT_VIEW.lat),
  lon: +(hash.get('lon') ?? DEFAULT_VIEW.lon),
  zoom: +(hash.get('z') ?? DEFAULT_VIEW.zoom),
};
const $ = (id) => document.getElementById(id);

// Maker mode: the 3MF and STL downloads and the cost breakdown are for the maker, not the public.
// ?files=1 turns it on and this device remembers it; ?files=0 turns it off again.
const maker = (() => {
  const q = new URLSearchParams(location.search);
  try {
    if (q.has('files')) {
      if (q.get('files') === '0') localStorage.removeItem('contours.maker');
      else localStorage.setItem('contours.maker', '1');
    }
    return localStorage.getItem('contours.maker') === '1';
  } catch {
    return q.has('files') && q.get('files') !== '0';
  }
})();
for (const b of document.querySelectorAll('[data-export="3mf"], [data-export="stl"]')) b.hidden = !maker;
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
  writeColour(colour, h);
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
    if (g.custom) { renderColourGroup(sec); root.append(sec); continue; }
    for (const f of g.items) {
      const el = document.createElement('div');
      el.dataset.key = f.key;
      if (f.type === 'seg') {
        el.className = 'field';
        el.innerHTML = `<div class="seg" role="radiogroup">${f.options.map(([v, l]) =>
          `<label><input type="radio" name="${f.key}" value="${v}" ${params[f.key] === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
        el.addEventListener('change', (e) => update(f.key, e.target.value));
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
function openBambuPicker(anchor, current, onPick) {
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
          class="${hexes[0] === current.toLowerCase() ? 'on' : ''}" style="background:${swatch(hexes)}"></button>`).join('')}</div>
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
    params.shape === 'hex' ? 'Width (corner to corner)' : 'Width';
}
let depthBeforeHex = null; // a hexagon sets its own depth; leaving it gives yours back
function update(key, value) {
  if (key === 'shape' && value === 'hex' && params.shape !== 'hex') depthBeforeHex = params.depth;
  if (key === 'shape' && value !== 'hex' && params.shape === 'hex' && depthBeforeHex !== null) params.depth = depthBeforeHex;
  params[key] = value;
  if (key === 'shape' || key === 'width') {
    fitShape();
    const depth = document.querySelector('[data-key="depth"]');
    depth.querySelector('input').value = params.depth;
    depth.querySelector('output').textContent = fmt(FIELDS.find((f) => f.key === 'depth'), params.depth);
  }
  applyVisibility();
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
    const rr = Math.min(r, fw / 2, fh / 2);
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
let buildId = 0, buildTimer = 0, lastBuild = null, lastMetrics = null, pendingExport = null;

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
  if (data.type === 'metrics') { if (data.id === buildId) { lastMetrics = data; showCost(); } return; }
  if (data.id !== buildId) return;
  if (data.type === 'status') setStatus(data.text);
  else if (data.type === 'error') { setStatus(data.text, true); if (pendingExport) pendingExport = null; }
  else if (data.type === 'built') {
    lastBuild = data;
    if (resolveLegacy(colour, data.stats.levelsM)) saveHash();
    refreshColourUI();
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
    ${changeList(s)}`;
}

const filamentName = (hex) => BAMBU_BY_HEX.get(hex.toLowerCase())?.split(' · ')[0];

// ------------------------------------------------------------------ colour by step
// Step 0 is the base, step k the k-th terrace (in Lines style, step 1 is all the lines).
// See colouring.js for the schemes and how a colouring is stored in the link.
let brush = 0; // palette index that tapping a step paints with
const NEW_COLOURS = ['#ff6a13', '#0078bf', '#cbc6b8', '#68724d', '#ae835b', '#de4343', '#f7d959', '#000000', '#ffffff'];

const stepCount = (s) => (params.style === 'lines' ? 2 : s.levels + 1);
const topOf = (k) => (params.style === 'lines' ? params.base : params.base + k * params.step);
/** Palette index of each step of the built model. */
function currentSteps(s) {
  const n = stepCount(s);
  if (colour.scheme === 'highlight' && (colour.hl < 1 || colour.hl >= n)) colour.hl = Math.max(1, Math.floor(n / 2));
  return stepIndices(colour, n);
}
const colourName = (i) => filamentName(colour.pal[i]) ?? colour.pal[i];

function renderColourGroup(sec) {
  sec.insertAdjacentHTML('beforeend', `
    <div class="field">
      <div class="seg" role="radiogroup" aria-label="Colour scheme">${SCHEMES.map((sc) =>
        `<label><input type="radio" name="scheme" value="${sc.id}"><span>${sc.label}</span></label>`).join('')}</div>
      <span class="hint" id="schemeHint"></span>
    </div>
    <div class="field" id="everyField">
      <label class="name" for="f-every">Stripe width</label><output></output>
      <input type="range" id="f-every" min="1" max="6" step="1">
    </div>
    <div class="field" id="hlField">
      <label class="name" for="f-hl">Highlighted step</label><output></output>
      <input type="range" id="f-hl" min="1" max="1" step="1">
    </div>
    <div class="field palette-field">
      <span class="name">Colours</span>
      <div class="palette" id="palette"></div>
      <div class="pal-edit">
        <span class="pal-label" id="palLabel"></span>
        <span class="colour-inputs">
          <input type="color" id="palInput" aria-label="Colour">
          <button type="button" class="bambu-btn" id="palBambu" aria-haspopup="dialog" aria-expanded="false">Bambu</button>
          <button type="button" id="palRemove">Remove</button>
        </span>
        <span class="hint filament" id="palName"></span>
      </div>
    </div>
    <div class="field strip-field">
      <span class="name">Steps</span>
      <span class="hint">Tap or drag down the colours to paint steps with the selected colour.</span>
      <div class="strip" id="strip"><p class="hint">Steps appear once the model is built.</p></div>
      <div class="strip-summary" id="stripSummary"></div>
    </div>`);

  sec.querySelector('.seg').addEventListener('change', (e) => {
    applyScheme(colour, e.target.value);
    if (colour.scheme === 'custom' && !colour.steps && lastBuild) colour.steps = digits(currentSteps(lastBuild.stats));
    brush = Math.min(brush, colour.pal.length - 1);
    colourChanged();
  });
  const every = sec.querySelector('#f-every');
  every.addEventListener('input', () => { colour.every = +every.value; colourChanged(); });
  const hl = sec.querySelector('#f-hl');
  hl.addEventListener('input', () => { colour.hl = +hl.value; colourChanged(); });

  sec.querySelector('#palette').addEventListener('click', (e) => {
    const chip = e.target.closest('button');
    if (!chip) return;
    if (chip.dataset.add !== undefined) {
      const hex = NEW_COLOURS.find((c) => !colour.pal.includes(c)) ?? '#808080';
      colour.pal.push(hex);
      brush = colour.pal.length - 1;
      colourChanged();
    } else { brush = +chip.dataset.i; refreshColourUI(); }
  });
  const input = sec.querySelector('#palInput');
  input.addEventListener('input', () => { colour.pal[brush] = input.value.toLowerCase(); colourChanged(); });
  sec.querySelector('#palBambu').addEventListener('click', (e) => openBambuPicker(e.currentTarget, colour.pal[brush], (hex) => {
    colour.pal[brush] = hex.toLowerCase();
    colourChanged();
  }));
  sec.querySelector('#palRemove').addEventListener('click', () => {
    if (colour.pal.length < 2) return;
    // steps in the removed colour take the one before it; later colours move down a number
    colour.steps = [...colour.steps].map((d) => { const i = +d - 1; return i < brush ? d : String(Math.max(1, i)); }).join('');
    colour.pal.splice(brush, 1);
    brush = Math.max(0, brush - 1);
    colourChanged();
  });

  const strip = sec.querySelector('#strip');
  let painting = false;
  const paintAt = (x, y) => {
    const row = document.elementFromPoint(x, y)?.closest('.step');
    if (row && strip.contains(row)) paintStep(+row.dataset.k);
  };
  // dragging starts on a colour bar (labels scroll the list on touch); a tap anywhere on a row paints it
  strip.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.step i')) return;
    e.preventDefault();
    painting = true;
    strip.setPointerCapture(e.pointerId);
    paintAt(e.clientX, e.clientY);
  });
  strip.addEventListener('pointermove', (e) => { if (painting) paintAt(e.clientX, e.clientY); });
  for (const t of ['pointerup', 'pointercancel']) strip.addEventListener(t, () => { painting = false; });
  strip.addEventListener('click', (e) => { const row = e.target.closest('.step'); if (row) paintStep(+row.dataset.k); });
}

const digits = (idx) => idx.map((i) => i + 1).join('');

function paintStep(k) {
  if (!lastBuild) return;
  const idx = currentSteps(lastBuild.stats);
  if (idx[k] === brush) return;
  idx[k] = brush;
  colour.scheme = 'custom';
  colour.steps = digits(idx);
  colourChanged();
}

function colourChanged() {
  refreshColourUI();
  applyColours();
  if (lastBuild) showStats(lastBuild.stats);
  showCost();
  saveHash();
}

function refreshColourUI() {
  const sec = $('strip')?.closest('.group');
  if (!sec) return;
  for (const r of sec.querySelectorAll('input[name="scheme"]')) r.checked = r.value === colour.scheme;
  $('schemeHint').textContent = SCHEMES.find((sc) => sc.id === colour.scheme).hint;

  $('everyField').hidden = colour.scheme !== 'stripes';
  $('f-every').value = colour.every;
  $('everyField').querySelector('output').textContent = `${colour.every} step${colour.every > 1 ? 's' : ''}`;

  const s = lastBuild?.stats;
  const n = s ? stepCount(s) : 0;
  const idx = s ? currentSteps(s) : [];
  $('hlField').hidden = colour.scheme !== 'highlight' || n < 2;
  if (n >= 2) {
    $('f-hl').max = n - 1;
    $('f-hl').value = colour.hl;
    $('hlField').querySelector('output').textContent = stepLabel(s, colour.hl);
  }

  brush = Math.min(brush, colour.pal.length - 1);
  $('palette').innerHTML = colour.pal.map((hex, i) =>
    `<button type="button" class="pal-chip${i === brush ? ' on' : ''}" data-i="${i}" style="--c:${hex}"
      aria-pressed="${i === brush}" aria-label="Colour ${i + 1}: ${colourName(i)}" title="${i + 1}: ${colourName(i)}"><span>${i + 1}</span></button>`).join('')
    + (colour.pal.length < MAX_COLOURS ? '<button type="button" class="pal-add" data-add aria-label="Add a colour" title="Add a colour">+</button>' : '');
  $('palLabel').textContent = `Colour ${brush + 1}`;
  if (document.activeElement !== $('palInput')) $('palInput').value = colour.pal[brush];
  $('palName').textContent = filamentName(colour.pal[brush]) ? `${filamentName(colour.pal[brush])} · ${BAMBU_BY_HEX.get(colour.pal[brush]).split(' · ')[1]}` : '';
  $('palRemove').hidden = colour.pal.length < 2;

  if (!s) return;
  const rows = [];
  for (let k = n - 1; k >= 0; k--) {
    const i = idx[k], z = k === 0 ? `0–${params.base.toFixed(1)}` : `${topOf(k - 1).toFixed(1)}–${topOf(k).toFixed(1)}`;
    rows.push(`<button type="button" class="step" data-k="${k}" style="--c:${colour.pal[i]}"
      aria-label="${stepLabel(s, k)}, colour ${i + 1}">
      <b>${k === 0 ? 'Base' : k}</b><i></i><span class="m">${stepContour(s, k)}</span><span class="z">${params.style === 'lines' && k ? '' : `${z} mm`}</span><span class="f">${i + 1}</span></button>`);
  }
  $('strip').innerHTML = rows.join('');
  const used = new Set(idx).size, changes = colourChanges(idx, topOf).length;
  $('stripSummary').innerHTML = `${used} colour${used > 1 ? 's' : ''} · ${changes} filament change${changes === 1 ? '' : 's'}`
    + (Math.max(...idx) >= 4 ? '<span class="warn">More than 4 filaments needs a second AMS, or manual swaps.</span>' : '');
}

const stepContour = (s, k) => (k === 0 ? (s.coast ? 'Sea' : 'Floor') : params.style === 'lines' ? 'All contours' : levelLabel(s, k - 1));
const stepLabel = (s, k) => (k === 0 ? 'Base' : `Step ${k} · ${stepContour(s, k)}`);
const levelLabel = (s, k) => (s.coast && k === 0 ? 'Coastline' : `${s.levelsM[k]} m`);

const changeChip = (z, i) =>
  `<span><i class="swatch" style="background:${colour.pal[i]}"></i>${z.toFixed(2)} → ${i + 1} ${filamentName(colour.pal[i]) ?? ''}</span>`;
function changeList(s) {
  const ch = colourChanges(currentSteps(s), topOf);
  if (!ch.length) return '';
  return `<p>Filament changes (mm). The 3MF download has them built in; for an STL, add them in the slicer:</p>
    <div class="chips">${ch.map((c) => changeChip(c.z, c.to)).join('')}</div>`;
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

// Each step's colour comes from a one-row texture, looked up by height in the shader, like a
// filament change: everything printed within a step's layers, walls and lines included, takes
// its colour. Anything above the top step keeps the top step's colour.
const STEP_TEX = 1024;
const stepTex = new THREE.DataTexture(new Float32Array(STEP_TEX * 4), STEP_TEX, 1, THREE.RGBAFormat, THREE.FloatType);
stepTex.magFilter = stepTex.minFilter = THREE.NearestFilter;
const colourUniforms = {
  uSteps: { value: stepTex },
  uBase: { value: 1.6 },
  uStep: { value: 0.8 },
  uN: { value: 1 },
};
function zColourMaterial() {
  const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, colourUniforms);
    shader.vertexShader = 'varying float vZ;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n  vZ = (modelMatrix * vec4(transformed, 1.0)).z;');
    shader.fragmentShader = 'varying float vZ;\nuniform sampler2D uSteps;\nuniform float uBase, uStep, uN;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  // a top face sitting exactly on a step's top belongs to that step
  float k = vZ <= uBase + 0.001 ? 0.0 : ceil((vZ - uBase) / uStep - 0.001);
  k = clamp(k, 0.0, uN - 1.0);
  diffuseColor.rgb = texture2D(uSteps, vec2((k + 0.5) / ${STEP_TEX}.0, 0.5)).rgb;`);
  };
  return mat;
}
function applyColours() {
  const u = colourUniforms, data = stepTex.image.data, c = new THREE.Color();
  const idx = lastBuild ? currentSteps(lastBuild.stats) : [0];
  const n = Math.min(STEP_TEX, idx.length);
  for (let k = 0; k < n; k++) { c.set(colour.pal[idx[k]]); data.set([c.r, c.g, c.b, 1], k * 4); }
  stepTex.needsUpdate = true;
  u.uBase.value = params.base;
  u.uStep.value = params.style === 'lines' ? 1e6 : params.step;
  u.uN.value = n;
}

let framedFor = '';
function showParts(parts) {
  for (const m of group.children) { m.geometry.dispose(); m.material.dispose(); }
  group.clear();
  for (const part of parts) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
    g.setIndex(new THREE.BufferAttribute(part.indices, 1));
    const mat = zColourMaterial();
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
 * between them prints in: its colour's number in the palette, so filament 2 here is filament 2 in the slicer.
 */
function filamentBands(s) {
  const idx = currentSteps(s), ch = colourChanges(idx, topOf);
  if (!ch.length) return null;
  const runs = [idx[0], ...ch.map((c) => c.to)];
  const zs = [0, ...ch.map((c) => c.z)];
  const fmt = (z) => +z.toFixed(2);
  return {
    cuts: ch.map((c) => c.z),
    bands: runs.map((i, r) => ({
      filament: i + 1,
      hex: colour.pal[i],
      name: `Filament ${i + 1} · ${colourName(i)} · ${r < ch.length ? `${fmt(zs[r])}–${fmt(zs[r + 1])} mm` : `from ${fmt(zs[r])} mm`}`,
    })),
    filaments: colour.pal,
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
  const url = location.origin + location.pathname + location.hash; // never the ?files flag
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

// ------------------------------------------------------------------ cost (maker mode)
const storedMarkup = () => { try { const v = localStorage.getItem('contours.markup'); return v === null ? PRICING.markup : +v; } catch { return PRICING.markup; } };
let markup = storedMarkup();
function showCost() {
  const el = $('cost');
  if (!maker || !lastMetrics || !lastBuild) { el.hidden = true; return; }
  const changes = colourChanges(currentSteps(lastBuild.stats), topOf).length;
  const e = estimate(lastMetrics, { changes, markup });
  el.hidden = false;
  el.innerHTML = `<h2>Cost to print</h2>
    <dl>
      <dt>Filament</dt><dd>${Math.round(e.modelGrams)} g${e.purgeGrams ? ` + ${Math.round(e.purgeGrams)} g purge` : ''} · ${money(e.filament)}</dd>
      <dt>Print time</dt><dd>${duration(e.seconds)}${changes ? ` (${changes} filament change${changes > 1 ? 's' : ''})` : ''} · ${money(e.machine)}</dd>
      <dt>Handling</dt><dd>${money(e.handling)}</dd>
      <dt>Cost</dt><dd>${money(e.cost)}</dd>
    </dl>
    <div class="field">
      <label class="name" for="f-markup">Markup</label><output>${markup}%</output>
      <input type="range" id="f-markup" min="0" max="300" step="5" value="${markup}">
    </div>
    <div class="price"><span>Price</span><b>${money(e.price)}</b></div>
    <p class="hint">Estimated for a P1S at 0.20 mm layers and 20% infill, within about 10% of Bambu Studio. Rates are in src/pricing.js.</p>`;
  el.querySelector('#f-markup').addEventListener('input', (ev) => {
    markup = +ev.target.value;
    try { localStorage.setItem('contours.markup', String(markup)); } catch { /* private mode */ }
    const f = estimate(lastMetrics, { changes, markup });
    el.querySelector('.field output').textContent = `${markup}%`;
    el.querySelector('.price b').textContent = money(f.price);
  });
}
