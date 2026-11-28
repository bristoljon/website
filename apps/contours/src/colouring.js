// Colour by step. Steps are numbered from the base: step 0 is the base (the sea, or the floor
// below the first contour) and step k is the k-th terrace up. Each step prints in one colour
// of a small palette (your filaments, numbered from 1 like the slots in Bambu Studio). A scheme
// fills the steps in; editing a step makes the colouring Custom, stored one digit per step.

export const MAX_COLOURS = 8;

const PRESETS = {
  // PLA Matte: Dark Green, Apple Green, Caramel, Bone White
  terrain: ['#68724d', '#c2e189', '#ae835b', '#cbc6b8'],
  // PLA Matte: Marine Blue, Bone White
  sea: ['#0078bf', '#cbc6b8'],
  accent: '#ff6a13', // PLA Basic Orange
};

export const SCHEMES = [
  { id: 'terrain', label: 'Terrain', hint: 'Your colours spread evenly from the base to the peaks, lowest first.' },
  { id: 'sea', label: 'Sea and land', hint: 'Colour 1 for the base (the sea, or the floor), colour 2 for everything above it.' },
  { id: 'single', label: 'One colour', hint: 'Everything in colour 1.' },
  { id: 'bands', label: 'Bands', hint: 'Colour 1 for the base. The steps above are split evenly between your other colours.' },
  { id: 'stripes', label: 'Stripes', hint: 'The steps cycle through your colours, a few steps at a time.' },
  { id: 'highlight', label: 'Highlight', hint: 'Everything in colour 1 except one step in colour 2.' },
  { id: 'custom', label: 'Custom', hint: 'Pick a colour, then tap or drag over the steps to paint them.' },
];

export function defaultColour() {
  return { scheme: 'terrain', pal: [...PRESETS.terrain], steps: '', every: 2, hl: 0 };
}

/**
 * Choosing a scheme. Terrain, Sea and land, One colour and Highlight start from their own
 * colours; Bands, Stripes and Custom work with the colours you have.
 */
export function applyScheme(c, id) {
  c.scheme = id;
  if (id === 'terrain') c.pal = [...PRESETS.terrain];
  if (id === 'sea') c.pal = [...PRESETS.sea];
  if (id === 'single') c.pal = [PRESETS.sea[1]];
  if (id === 'highlight') c.pal = [PRESETS.sea[1], PRESETS.accent];
}

/**
 * Palette index (0-based) for each of n steps. hl is the highlighted step for the Highlight
 * scheme, already resolved to a step that exists.
 */
export function stepIndices(c, n) {
  const N = c.pal.length, out = new Array(n).fill(0);
  if (n === 0) return out;
  switch (c.scheme) {
    case 'terrain':
      for (let k = 0; k < n; k++) out[k] = Math.min(N - 1, Math.floor((k * N) / n));
      break;
    case 'sea':
      for (let k = 1; k < n; k++) out[k] = Math.min(1, N - 1);
      break;
    case 'bands': {
      // as many even bands as there are colours after the first
      const bands = Math.min(N - 1, n - 1);
      for (let k = 1; k < n && bands > 0; k++) out[k] = 1 + Math.min(bands - 1, Math.floor(((k - 1) * bands) / (n - 1)));
      break;
    }
    case 'stripes':
      for (let k = 1; k < n; k++) out[k] = Math.floor((k - 1) / c.every) % N;
      break;
    case 'highlight':
      if (N > 1 && c.hl > 0 && c.hl < n) out[c.hl] = 1;
      break;
    case 'custom': {
      // steps beyond the stored digits keep the colour of the highest one stored
      const d = [...c.steps].map((ch) => Math.min(N, Math.max(1, +ch)) - 1);
      for (let k = 0; k < n; k++) out[k] = d.length ? d[Math.min(k, d.length - 1)] : 0;
      break;
    }
  }
  return out;
}

/** Where the filament changes: before step k, at the top of step k - 1. */
export function colourChanges(idx, topOf) {
  const out = [];
  for (let k = 1; k < idx.length; k++)
    if (idx[k] !== idx[k - 1]) out.push({ step: k, z: topOf(k - 1), from: idx[k - 1], to: idx[k] });
  return out;
}

const HEX = /^[0-9a-f]{6}$/;

/** Colouring from the address. Older links (colour=tint|single|bands|highlight) map onto schemes. */
export function readColour(h) {
  const c = defaultColour();
  if (h.has('scheme') && SCHEMES.some((s) => s.id === h.get('scheme'))) c.scheme = h.get('scheme');
  if (h.has('pal')) {
    const pal = h.get('pal').toLowerCase().split('.').filter((x) => HEX.test(x)).slice(0, MAX_COLOURS).map((x) => `#${x}`);
    if (pal.length) c.pal = pal;
  }
  if (h.has('steps')) c.steps = h.get('steps').replace(/[^1-8]/g, '');
  if (h.has('every')) c.every = Math.min(10, Math.max(1, Math.round(+h.get('every')) || 2));
  if (h.has('hl')) c.hl = Math.max(0, Math.round(+h.get('hl')) || 0);
  if (!h.has('scheme') && h.has('colour')) legacy(c, h);
  return c;
}

function legacy(c, h) {
  const get = (k, d) => (h.has(k) ? h.get(k).toLowerCase() : d);
  const mono = get('mono', '#cbc6b8'), sea = get('sea', '#0086d6'), hl = get('hl', '#ff6a13');
  switch (h.get('colour')) {
    case 'single':
      Object.assign(c, { scheme: 'single', pal: [mono] });
      break;
    case 'bands': {
      const n = Math.min(4, Math.max(2, +get('bands', 3) || 3));
      const defs = ['#7fa6b8', '#5d8a55', '#d2bd84', '#8b5a3c'];
      Object.assign(c, { scheme: 'bands', pal: defs.slice(0, n).map((d, i) => get(`c${i + 1}`, d)) });
      break;
    }
    case 'highlight': {
      const seaOn = h.get('seaOn') === '1';
      const elev = h.get('hlElev');
      if (elev === 'none' || elev === null) Object.assign(c, seaOn ? { scheme: 'sea', pal: [sea, mono] } : { scheme: 'single', pal: [mono] });
      // the step number for that contour height is only known once the model is built
      else Object.assign(c, { scheme: seaOn ? 'custom' : 'highlight', pal: seaOn ? [sea, mono, hl] : [mono, hl], legacyElev: +elev, legacySea: seaOn });
      break;
    }
  }
}

/** Finish an old highlight link once the contour heights are known. */
export function resolveLegacy(c, levelsM) {
  if (c.legacyElev === undefined) return false;
  let k = levelsM.indexOf(c.legacyElev);
  if (k < 0) k = levelsM.reduce((b, m, i) => (Math.abs(m - c.legacyElev) < Math.abs(levelsM[b] - c.legacyElev) ? i : b), 0);
  const step = k + 1;
  if (c.legacySea) c.steps = Array.from({ length: levelsM.length + 1 }, (_, i) => (i === 0 ? 1 : i === step ? 3 : 2)).join('');
  else c.hl = step;
  delete c.legacyElev;
  delete c.legacySea;
  return true;
}

export function writeColour(c, h) {
  const d = defaultColour();
  if (c.scheme !== d.scheme) h.set('scheme', c.scheme);
  if (c.pal.join() !== d.pal.join()) h.set('pal', c.pal.map((x) => x.slice(1)).join('.'));
  if (c.scheme === 'custom' && c.steps) h.set('steps', c.steps);
  if (c.scheme === 'stripes') h.set('every', c.every);
  if (c.scheme === 'highlight' && c.hl) h.set('hl', c.hl);
}
