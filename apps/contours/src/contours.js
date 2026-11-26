// Marching squares with ring tracing: the region of the grid at or above elevation t, as closed
// rings in millimetres (centred on the origin). Outer rings are CCW and holes CW, so the result
// can go straight into a CrossSection with the Positive fill rule. The grid is padded with a very
// low border, so regions touching the map edge close along it.

const PAD = -1e9;

/**
 * @param {Float32Array} dem  row-major, row 0 = south
 * @param {number} t          contour elevation (m)
 * @param {number} w          width of the grid in mm
 * @param {number} d          depth of the grid in mm
 * @returns {[number, number][][]} rings
 */
export function levelRings(dem, nx, ny, t, w, d) {
  const NX = nx + 2, NY = ny + 2; // padded grid
  const dx = w / (nx - 1), dy = d / (ny - 1);
  const V = (i, j) => (i === 0 || j === 0 || i === NX - 1 || j === NY - 1 ? PAD : dem[(j - 1) * nx + (i - 1)]);
  // padded index -> mm; the pad sits exactly on the map edge, so crossings land on the border
  const X = (i) => Math.min(Math.max((i - 1) * dx, 0), w) - w / 2;
  const Y = (j) => Math.min(Math.max((j - 1) * dy, 0), d) - d / 2;

  // edge ids: horizontal edge (i,j)-(i+1,j) = 2*(j*NX+i); vertical edge (i,j)-(i,j+1) = +1
  const next = new Int32Array(2 * NX * NY).fill(-1);
  const pts = new Map(); // edge id -> [x, y]
  const point = (id) => {
    let p = pts.get(id);
    if (p) return p;
    const base = id >> 1, i = base % NX, j = (base / NX) | 0, vert = id & 1;
    const i2 = vert ? i : i + 1, j2 = vert ? j + 1 : j;
    const va = V(i, j), f = (t - va) / (V(i2, j2) - va);
    p = [X(i) + f * (X(i2) - X(i)), Y(j) + f * (Y(j2) - Y(j))];
    pts.set(id, p);
    return p;
  };

  const ci = [0, 1, 1, 0], cj = [0, 0, 1, 1];
  for (let j = 0; j < NY - 1; j++) {
    for (let i = 0; i < NX - 1; i++) {
      const v = [V(i, j), V(i + 1, j), V(i + 1, j + 1), V(i, j + 1)];
      const inside = v.map((x) => x >= t);
      if (inside[0] === inside[1] && inside[1] === inside[2] && inside[2] === inside[3]) continue;
      // cell edges in CCW order: bottom, right, top (reversed), left (reversed)
      const edgeId = [2 * (j * NX + i), 2 * (j * NX + i + 1) + 1, 2 * ((j + 1) * NX + i), 2 * (j * NX + i) + 1];
      // walk CCW: an in->out edge starts a boundary segment that ends at the next out->in edge
      for (let k = 0; k < 4; k++) {
        if (!(inside[k] && !inside[(k + 1) & 3])) continue;
        let m = (k + 1) & 3;
        while (!(!inside[m] && inside[(m + 1) & 3])) m = (m + 1) & 3;
        next[edgeId[k]] = edgeId[m];
      }
    }
  }

  const rings = [];
  for (let s = 0; s < next.length; s++) {
    if (next[s] < 0) continue;
    const ring = [];
    let e = s;
    while (e >= 0 && next[e] >= 0) {
      ring.push(point(e));
      const n = next[e];
      next[e] = -1;
      e = n;
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/** Contour elevations: multiples of the interval strictly above the lowest point. */
export function contourLevels(min, max, interval) {
  const out = [];
  for (let k = Math.floor(min / interval) + 1; k * interval <= max; k++) out.push(k * interval);
  return out;
}
