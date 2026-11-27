import { zipSync, strToU8 } from 'fflate';
import scadTemplate from './contour_bowl.scad?raw';

export function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function toSTL({ positions: P, indices: I }) {
  const n = I.length / 3, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  dv.setUint32(80, n, true);
  for (let t = 0, o = 84; t < n; t++, o += 50) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    for (const [k, v] of [a, b, c].entries())
      for (let q = 0; q < 3; q++) dv.setFloat32(o + 12 + k * 12 + q * 4, P[v + q], true);
  }
  return buf;
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

function meshXML({ positions: P, indices: I }) {
  const f = (v) => +v.toFixed(4);
  const verts = [], tris = [];
  for (let i = 0; i < P.length; i += 3) verts.push(`<vertex x="${f(P[i])}" y="${f(P[i + 1])}" z="${f(P[i + 2])}"/>`);
  for (let i = 0; i < I.length; i += 3) tris.push(`<triangle v1="${I[i]}" v2="${I[i + 1]}" v3="${I[i + 2]}"/>`);
  return `<mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh>`;
}

/**
 * 3MF of one object. With several parts ({mesh, name, filament}) the object is built from
 * components, one per part, and Metadata/model_settings.config gives each part its filament.
 * Bambu Studio (and Orca) read that file even from a non-Bambu 3MF, so each colour band lands on
 * its own filament with no manual colour changes.
 */
export function to3MF(parts, title) {
  const id = parts.length + 1; // the object; parts are 1..n
  const resources = parts.length === 1
    ? `<object id="1" type="model" name="${esc(title)}">${meshXML(parts[0].mesh)}</object>`
    : parts.map((p, i) => `<object id="${i + 1}" type="model" name="${esc(p.name)}">${meshXML(p.mesh)}</object>`).join('\n')
      + `\n<object id="${id}" type="model" name="${esc(title)}"><components>`
      + parts.map((_, i) => `<component objectid="${i + 1}"/>`).join('') + '</components></object>';
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${esc(title)}</metadata>
<metadata name="Application">Contour Maker</metadata>
<resources>
${resources}
</resources>
<build><item objectid="${parts.length === 1 ? 1 : id}"/></build>
</model>`;
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model),
  };
  if (parts.length > 1) {
    const identity = '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1';
    files['Metadata/model_settings.config'] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="${id}">
    <metadata key="name" value="${esc(title)}"/>
    <metadata key="extruder" value="${parts[0].filament}"/>
${parts.map((p, i) => `    <part id="${i + 1}" subtype="normal_part">
      <metadata key="name" value="${esc(p.name)}"/>
      <metadata key="matrix" value="${identity}"/>
      <metadata key="extruder" value="${p.filament}"/>
    </part>`).join('\n')}
  </object>
</config>
`);
  }
  return zipSync(files, { level: 6 });
}

/** OpenSCAD file with the terrain baked in and the customizer defaults set to the current params. */
export function toSCAD(p, dem, area, name) {
  const set = (src, key, val) => src.replace(new RegExp(`^(${key}\\s*=\\s*)[^;]+;`, 'm'), `$1${val};`);
  const shape = { rounded: 'rounded_square', rect: 'rounded_square', circle: 'circle', hex: 'hexagon' }[p.shape];
  const style = { terraces: 'terraces', lines: 'lines', both: 'terraces_and_lines' }[p.style];
  let s = scadTemplate;
  for (const [k, v] of Object.entries({
    shape: `"${shape}"`, width: p.width, depth: p.depth, height: p.height,
    corner_radius: p.shape === 'rect' ? 0 : p.corner, wall: p.wall, floor_thickness: p.base,
    flare: p.flare, style: `"${style}"`, contour_interval: p.interval, terrace_step: p.step,
    line_width: p.lineWidth, line_height: p.lineHeight, smoothing: p.smoothing,
  })) s = set(s, k, v);
  const rows = [];
  for (let j = 0; j < dem.ny; j++)
    rows.push('[' + Array.from(dem.data.subarray(j * dem.nx, (j + 1) * dem.nx), (v) => v.toFixed(1)).join(',') + ']');
  const data = [
    '/* [Hidden] */',
    `// Terrain from Contour Maker (AWS Terrain Tiles, terrarium z${dem.zoom})`,
    `AREA_NAME = ${JSON.stringify(name)};`,
    `AREA_W_M = ${area.widthM.toFixed(1)};`,
    `AREA_H_M = ${area.heightM.toFixed(1)};`,
    `ELEV_MIN = ${dem.data.reduce((a, b) => Math.min(a, b)).toFixed(1)};`,
    `ELEV_MAX = ${dem.data.reduce((a, b) => Math.max(a, b)).toFixed(1)};`,
    'DEM = [', rows.join(',\n'), '];', '',
  ].join('\n');
  return s.replace(/^.*@@TERRAIN@@.*$/m, () => data);
}
