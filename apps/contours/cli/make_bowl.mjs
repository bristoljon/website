#!/usr/bin/env node
/**
 * make_bowl.mjs - fetch terrain for an area and bake it into the contour-bowl OpenSCAD template.
 *
 * Zero dependencies (Node 18+). Elevation comes from the free AWS Terrain Tiles
 * (Terrarium PNG encoding, ~30 m SRTM-class data, no API key).
 *
 *   node cli/make_bowl.mjs --name "Stroud Five Valleys" --lat 51.735 --lon -2.205 --size-km 12
 *   node cli/make_bowl.mjs --name "Snowdon" --bbox 53.03,-4.12,53.11,-4.02 --stl
 *   node cli/make_bowl.mjs --name "Stroud" --lat 51.735 --lon -2.205 --stl \
 *        --set 'shape="circle"' --set contour_interval=10 --set terrace_step=0.6
 *
 * Output: out/<slug>.scad  (self-contained template + elevation grid: open in OpenSCAD
 *         or upload to MakerWorld's Parametric Model Maker), optionally out/<slug>.stl/.png
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(HERE, "../src/contour_bowl.scad");
const CACHE = path.join(HERE, ".tile_cache");
const TILE_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

// ---------------------------------------------------------------- args
function parseArgs(argv) {
  const a = { set: [], sizeKm: 12, grid: 140, out: path.join(HERE, "out") };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => argv[++i];
    switch (k) {
      case "--name": a.name = v(); break;
      case "--lat": a.lat = +v(); break;
      case "--lon": a.lon = +v(); break;
      case "--size-km": a.sizeKm = +v(); break;
      case "--height-km": a.heightKm = +v(); break;
      case "--bbox": a.bbox = v(); break;
      case "--grid": a.grid = +v(); break;
      case "--zoom": a.zoom = +v(); break;
      case "--out": a.out = v(); break;
      case "--stl": a.stl = true; break;
      case "--png": a.png = true; break;
      case "--set": a.set.push(v()); break;
      default: throw new Error(`unknown argument ${k}`);
    }
  }
  if (!a.name) throw new Error("--name is required");
  return a;
}

// ---------------------------------------------------------------- PNG decode (8-bit RGB/RGBA)
function decodePng(buf) {
  let pos = 8, w, h, bpp;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString("ascii", pos + 4, pos + 8);
    const chunk = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      w = chunk.readUInt32BE(0); h = chunk.readUInt32BE(4);
      const depth = chunk[8], color = chunk[9];
      if (depth !== 8 || (color !== 2 && color !== 6) || chunk[12]) throw new Error("unsupported PNG");
      bpp = color === 2 ? 3 : 4;
    } else if (type === "IDAT") idat.push(chunk);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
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

// ---------------------------------------------------------------- terrarium sampler
class Sampler {
  constructor(z) { this.z = z; this.tiles = new Map(); }
  async load(tx, ty) {
    const key = `${tx}_${ty}`;
    if (this.tiles.has(key)) return;
    fs.mkdirSync(CACHE, { recursive: true });
    const file = path.join(CACHE, `${this.z}_${key}.png`);
    if (!fs.existsSync(file)) {
      const r = await fetch(TILE_URL(this.z, tx, ty), { headers: { "User-Agent": "contour-bowl/1.0" } });
      if (!r.ok) throw new Error(`tile ${this.z}/${tx}/${ty}: HTTP ${r.status}`);
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    this.tiles.set(key, decodePng(fs.readFileSync(file)));
  }
  merc(lat, lon) {
    const n = 256 * 2 ** this.z, lr = (lat * Math.PI) / 180;
    return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n];
  }
  pixel(px, py) {
    const t = this.tiles.get(`${Math.floor(px / 256)}_${Math.floor(py / 256)}`);
    const o = ((py % 256) * 256 + (px % 256)) * t.bpp, d = t.px;
    return d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768;
  }
  async prefetch(s, w, n, e) {
    const [x0, y0] = this.merc(n, w), [x1, y1] = this.merc(s, e);
    for (let ty = Math.floor((y0 - 1) / 256); ty <= Math.floor((y1 + 1) / 256); ty++)
      for (let tx = Math.floor((x0 - 1) / 256); tx <= Math.floor((x1 + 1) / 256); tx++)
        await this.load(tx, ty);
  }
  elevation(lat, lon) {
    const [x, y] = this.merc(lat, lon);
    const x0 = Math.floor(x - 0.5), y0 = Math.floor(y - 0.5), fx = x - 0.5 - x0, fy = y - 0.5 - y0;
    return this.pixel(x0, y0) * (1 - fx) * (1 - fy) + this.pixel(x0 + 1, y0) * fx * (1 - fy)
         + this.pixel(x0, y0 + 1) * (1 - fx) * fy + this.pixel(x0 + 1, y0 + 1) * fx * fy;
  }
}

function findOpenscad() {
  const cands = ["/usr/local/bin/openscad", "/opt/homebrew/bin/openscad",
    "/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD"];
  if (fs.existsSync("/Applications"))
    for (const app of fs.readdirSync("/Applications").filter((d) => /^openscad/i.test(d)).sort().reverse())
      cands.push(`/Applications/${app}/Contents/MacOS/OpenSCAD`);
  return cands.find((c) => fs.existsSync(c));
}

// ---------------------------------------------------------------- main
const a = parseArgs(process.argv.slice(2));
let s, w, n, e, clat, widthM, heightM;
if (a.bbox) {
  [s, w, n, e] = a.bbox.split(",").map(Number);
  clat = (s + n) / 2;
  widthM = (e - w) * 111320 * Math.cos((clat * Math.PI) / 180);
  heightM = (n - s) * 111320;
} else if (a.lat !== undefined && a.lon !== undefined) {
  clat = a.lat;
  widthM = a.sizeKm * 1000;
  heightM = (a.heightKm ?? a.sizeKm) * 1000;
  const dlat = heightM / 111320 / 2, dlon = widthM / (111320 * Math.cos((clat * Math.PI) / 180)) / 2;
  [s, n, w, e] = [a.lat - dlat, a.lat + dlat, a.lon - dlon, a.lon + dlon];
} else throw new Error("give --lat/--lon or --bbox");

const nx = widthM >= heightM ? a.grid : Math.max(2, Math.round((a.grid * widthM) / heightM));
const ny = widthM >= heightM ? Math.max(2, Math.round((a.grid * heightM) / widthM)) : a.grid;
const spacing = widthM / (nx - 1);
let zoom = a.zoom;
if (!zoom) {
  zoom = 15;
  for (let z = 8; z <= 15; z++)
    if ((156543.03 * Math.cos((clat * Math.PI) / 180)) / 2 ** z <= spacing / 2) { zoom = z; break; }
}
console.log(`area ${(widthM / 1000).toFixed(1)} x ${(heightM / 1000).toFixed(1)} km, grid ${nx}x${ny} ` +
  `(${spacing.toFixed(0)} m spacing), tile zoom ${zoom}`);

const sampler = new Sampler(zoom);
await sampler.prefetch(s, w, n, e);
const dem = [];
for (let j = 0; j < ny; j++) { // row 0 = south edge
  const lat = s + ((n - s) * j) / (ny - 1), row = [];
  for (let i = 0; i < nx; i++) row.push(sampler.elevation(lat, w + ((e - w) * i) / (nx - 1)));
  dem.push(row);
}
const flat = dem.flat(), lo = Math.min(...flat), hi = Math.max(...flat);
console.log(`elevation ${lo.toFixed(0)} m .. ${hi.toFixed(0)} m (${sampler.tiles.size} tiles)`);

const dataTxt = [
  "/* [Hidden] */",
  `// Terrain baked by make_bowl.mjs: ${a.name}`,
  `// bbox S,W,N,E = ${[s, w, n, e].map((v) => v.toFixed(5)).join(",")}  source: AWS Terrain Tiles (terrarium z${zoom})`,
  `AREA_NAME = ${JSON.stringify(a.name)};`,
  `AREA_W_M = ${widthM.toFixed(1)};`,
  `AREA_H_M = ${heightM.toFixed(1)};`,
  `ELEV_MIN = ${lo.toFixed(1)};`,
  `ELEV_MAX = ${hi.toFixed(1)};`,
  "DEM = [",
  dem.map((r) => "[" + r.map((v) => v.toFixed(1)).join(",") + "]").join(",\n"),
  "];",
  "",
].join("\n");

const tpl = fs.readFileSync(TEMPLATE, "utf8");
const marker = /^.*@@TERRAIN@@.*$/m;
if (!marker.test(tpl)) throw new Error("template is missing the @@TERRAIN@@ marker line");
const slug = a.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
fs.mkdirSync(a.out, { recursive: true });
const scadPath = path.join(a.out, `${slug}.scad`);
fs.writeFileSync(scadPath, tpl.replace(marker, () => dataTxt));
fs.writeFileSync(path.join(HERE, "../src/terrain_data.scad"), dataTxt); // lets the bare template open too
console.log(`wrote ${scadPath}`);

if (a.stl || a.png) {
  const exe = findOpenscad();
  if (!exe) throw new Error("OpenSCAD not found; open the .scad manually");
  const defs = a.set.flatMap((kv) => ["-D", kv]);
  const run = (args) => execFileSync(exe, args, { stdio: "inherit" });
  if (a.stl) {
    const stl = path.join(a.out, `${slug}.stl`);
    console.log(`rendering ${stl} ...`);
    run(["-o", stl, ...defs, scadPath]);
  }
  if (a.png) {
    const png = path.join(a.out, `${slug}.png`);
    run(["-o", png, "--render", "--imgsize=1200,1000", "--camera=0,0,0,55,0,25,0",
      "--viewall", "--autocenter", "--colorscheme=Tomorrow", ...defs, scadPath]);
    console.log(`wrote ${png}`);
  }
}
