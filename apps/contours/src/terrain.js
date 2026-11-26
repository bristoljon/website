// Elevation from AWS Terrain Tiles (Terrarium encoding). Runs in the worker.
// Bounds are Web Mercator "world pixels" at zoom 0 (0..256), exactly what Leaflet shows,
// so the sampled grid lines up with the map frame.

const TILE_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const MAX_ZOOM = 15;
const MAX_TILES = 64;
const tileCache = new Map(); // "z/x/y" -> Promise<{bpp, px}>

// Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced). Exact bytes: no canvas colour management.
async function decodePng(buf) {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let pos = 8, w, h, bpp;
  const idat = [];
  while (pos < bytes.length) {
    const len = dv.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    if (type === 'IHDR') {
      w = dv.getUint32(pos + 8); h = dv.getUint32(pos + 12);
      bpp = bytes[pos + 17] === 6 ? 4 : 3;
      if (bytes[pos + 16] !== 8 || bytes[pos + 20]) throw new Error('unsupported PNG');
    } else if (type === 'IDAT') idat.push(bytes.subarray(pos + 8, pos + 8 + len));
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const stream = new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const stride = w * bpp, out = new Uint8Array(stride * h);
  for (let y = 0, i = 0; y < h; y++) {
    const f = raw[i++], row = y * stride, prev = row - stride;
    for (let x = 0; x < stride; x++, i++) {
      const a = x >= bpp ? out[row + x - bpp] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = x >= bpp && y > 0 ? out[prev + x - bpp] : 0;
      let p = raw[i];
      if (f === 1) p += a;
      else if (f === 2) p += b;
      else if (f === 3) p += (a + b) >> 1;
      else if (f === 4) {
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        p += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[row + x] = p & 255;
    }
  }
  return { bpp, px: out };
}

function loadTile(z, x, y) {
  const n = 2 ** z;
  x = ((x % n) + n) % n;
  y = Math.min(n - 1, Math.max(0, y));
  const key = `${z}/${x}/${y}`;
  if (!tileCache.has(key)) {
    const p = fetch(TILE_URL(z, x, y))
      .then((r) => { if (!r.ok) throw new Error(`elevation tile ${key}: HTTP ${r.status}`); return r.arrayBuffer(); })
      .then(decodePng);
    p.catch(() => tileCache.delete(key));
    tileCache.set(key, p);
  }
  return tileCache.get(key);
}

/**
 * Sample an nx * ny elevation grid over the bounds. Row 0 is the SOUTH edge.
 * @param {{x0:number,y0:number,x1:number,y1:number}} b  world px at z0 (y down)
 */
export async function sampleDem(b, nx, ny) {
  const spanX = b.x1 - b.x0, spanY = b.y1 - b.y0;
  const spacing = Math.min(spanX / (nx - 1), spanY / (ny - 1));
  // finest zoom where a DEM pixel is <= half a sample spacing, limited by tile count
  let z = Math.min(MAX_ZOOM, Math.max(0, Math.ceil(Math.log2(2 / spacing))));
  const tilesAt = (z) => {
    const s = 2 ** z;
    return (Math.floor((b.x1 * s) / 256) - Math.floor((b.x0 * s) / 256) + 2) *
           (Math.floor((b.y1 * s) / 256) - Math.floor((b.y0 * s) / 256) + 2);
  };
  while (z > 0 && tilesAt(z) > MAX_TILES) z--;

  const s = 2 ** z;
  const tx0 = Math.floor((b.x0 * s - 1) / 256), tx1 = Math.floor((b.x1 * s + 1) / 256);
  const ty0 = Math.floor((b.y0 * s - 1) / 256), ty1 = Math.floor((b.y1 * s + 1) / 256);
  const tiles = new Map();
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++)
      jobs.push(loadTile(z, tx, ty).then((t) => tiles.set(`${tx}_${ty}`, t)));
  await Promise.all(jobs);

  const pixel = (px, py) => {
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    const t = tiles.get(`${tx}_${ty}`);
    const o = ((py - ty * 256) * 256 + (px - tx * 256)) * t.bpp, d = t.px;
    return d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768;
  };
  const dem = new Float32Array(nx * ny);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < ny; j++) {
    const y = (b.y1 - (spanY * j) / (ny - 1)) * s - 0.5; // row 0 = south = max y
    const yi = Math.floor(y), fy = y - yi;
    for (let i = 0; i < nx; i++) {
      const x = (b.x0 + (spanX * i) / (nx - 1)) * s - 0.5;
      const xi = Math.floor(x), fx = x - xi;
      const e = pixel(xi, yi) * (1 - fx) * (1 - fy) + pixel(xi + 1, yi) * fx * (1 - fy)
              + pixel(xi, yi + 1) * (1 - fx) * fy + pixel(xi + 1, yi + 1) * fx * fy;
      dem[j * nx + i] = e;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
    }
  }
  return { dem, nx, ny, min: lo, max: hi, zoom: z };
}
