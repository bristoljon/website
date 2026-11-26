// Contour-map catch-all bowl
// Terrain is baked in by make_bowl.mjs (it replaces the include line below), so the
// generated file is self-contained and works in OpenSCAD or MakerWorld's Parametric Model Maker.
//
// Every terrace is a flat layer with vertical sides: no overhangs, and with terrace_step a
// multiple of your layer height you can add a filament change per terrace in Bambu Studio.

/* [Bowl] */
// Outline of the bowl
shape = "rounded_square"; // [rounded_square:Rounded square / rectangle, circle:Circle / oval, hexagon:Rounded hexagon]
// Outer width (mm)
width = 140; // [60:1:256]
// Outer depth (mm)
depth = 140; // [60:1:256]
// Overall height (mm)
height = 30; // [12:1:100]
// Corner radius for rounded square / hexagon (mm)
corner_radius = 20; // [0:1:80]
// Wall thickness (mm)
wall = 2.4; // [1.2:0.2:6]
// Solid floor under the terrain (mm)
floor_thickness = 1.6; // [0.8:0.2:5]
// Top is this much bigger than the base (1 = straight walls)
flare = 1.06; // [1:0.01:1.3]

/* [Contours] */
// Terraces, raised contour lines on a flat floor, or both
style = "terraces"; // [terraces:Terraces, lines:Contour lines, terraces_and_lines:Terraces + contour lines]
// Density: metres of elevation between contours
contour_interval = 20; // [5:5:100]
// Depth: mm of height per contour step (use a multiple of your layer height)
terrace_step = 0.8; // [0.2:0.2:4]
// Contour line width for the line styles (mm)
line_width = 0.8; // [0.4:0.1:2]
// Contour line height above its terrace/floor (mm)
line_height = 0.6; // [0.2:0.2:3]
// Rounds off jaggies and removes slivers thinner than 2x this (mm)
smoothing = 0.5; // [0:0.1:2]

/* [Map placement] */
// 1 = area just fills the bowl floor; bigger zooms in
map_zoom = 1.0; // [1:0.05:3]
// Rotate the map (degrees, 0 = north up)
map_rotation = 0; // [0:5:355]
// Pan the map (mm)
map_offset_x = 0; // [-60:1:60]
map_offset_y = 0; // [-60:1:60]

/* [Label] */
// Engrave the area name on the underside
bottom_label = true;
// Override text (blank = area name)
label_text = "";
label_size = 7; // [3:0.5:16]

/* [Quality] */
$fa = 4;
$fs = 0.6;

include <terrain_data.scad> // @@TERRAIN@@

// ------------------------------------------------------------------ derived values
EPS = 0.01;
inner_w = width - 2 * wall;
inner_d = depth - 2 * wall;
NX = len(DEM[0]);
NY = len(DEM);
DX = AREA_W_M / (NX - 1);
DY = AREA_H_M / (NY - 1);
rot_quarter = round(map_rotation / 90) % 2 == 1;
// The map spans the flared outer footprint, so terraces reach under the walls at every
// height (the walls hide that strip). Contour Maker's export samples exactly this area.
mm_per_m = map_zoom * max(width * flare / (rot_quarter ? AREA_H_M : AREA_W_M),
                          depth * flare / (rot_quarter ? AREA_W_M : AREA_H_M));
first_level = floor(ELEV_MIN / contour_interval) + 1;
last_level = floor(ELEV_MAX / contour_interval);
LEVELS = [for (k = [first_level : last_level]) k * contour_interval];
relief = len(LEVELS) * terrace_step;

echo(str("Contours: ", len(LEVELS), " levels every ", contour_interval, " m (",
         ELEV_MIN, "-", ELEV_MAX, " m). Terrain relief ", relief, " mm. Map scale 1:",
         round(1000 / mm_per_m)));
if (style != "lines" && floor_thickness + relief > height - 2)
    echo("WARNING: terrain is taller than the bowl - raise height, or lower terrace_step / density");

// ------------------------------------------------------------------ outline
module outline(w, d) {
    r = min(corner_radius, w / 2 - EPS, d / 2 - EPS);
    if (shape == "circle")
        resize([w, d]) circle(d = 100, $fn = 180);
    else if (shape == "hexagon")
        offset(r = r) offset(delta = -r) resize([w, d]) circle(d = 100, $fn = 6);
    else if (r > 0)
        offset(r = r) square([w - 2 * r, d - 2 * r], center = true);
    else
        square([w, d], center = true);
}
module outer2d() outline(width, depth);
module inner2d() offset(delta = -wall) outer2d();
// outer outline at height z, following the wall's flare
module flared_outer2d(z) scale(1 + (flare - 1) * z / height) outer2d();

// ------------------------------------------------------------------ marching squares
// Region of the map at or above elevation t, in metres, centred on the origin.
function V(i, j) = DEM[j][i];
function P(i, j) = [i * DX - AREA_W_M / 2, j * DY - AREA_H_M / 2];
function cmin(i, j) = min(V(i, j), V(i + 1, j), V(i, j + 1), V(i + 1, j + 1));
function cmax(i, j) = max(V(i, j), V(i + 1, j), V(i, j + 1), V(i + 1, j + 1));
// crossing point on the edge between adjacent corners a and b, always interpolated from the
// lower-index corner so neighbouring cells produce bit-identical points
function edge_pt(a, b, t) =
    let(lo = (a[0] + a[1] <= b[0] + b[1]) ? a : b, hi = (lo == a) ? b : a,
        vl = V(lo[0], lo[1]), vh = V(hi[0], hi[1]),
        pl = P(lo[0], lo[1]), ph = P(hi[0], hi[1]))
    pl + (t - vl) / (vh - vl) * (ph - pl);
// walk the 4 corners: keep corners inside, add crossing points between in/out corners
function cell_pts(i, j, t) =
    let(c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]])
    [for (k = [0:3])
        let(a = c[k], b = c[(k + 1) % 4], ia = V(a[0], a[1]) >= t, ib = V(b[0], b[1]) >= t)
        each concat(ia ? [P(a[0], a[1])] : [], ia != ib ? [edge_pt(a, b, t)] : [])];
// last cell of a run of fully-inside cells starting at i (merged into one rectangle)
function run_end(i, j, t) = (i + 1 <= NX - 2 && cmin(i + 1, j) >= t) ? run_end(i + 1, j, t) : i;

module region_m(t) {
    union() for (j = [0:NY - 2], i = [0:NX - 2]) {
        if (cmin(i, j) >= t) {
            if (i == 0 || cmin(i - 1, j) < t)
                let(e = run_end(i, j, t) + 1)
                    polygon([P(i, j), P(e, j), P(e, j + 1), P(i, j + 1)]);
        } else if (cmax(i, j) >= t) {
            polygon(cell_pts(i, j, t));
        }
    }
}

// region in bowl millimetres, smoothed
module region(t) {
    s = smoothing;
    module placed() translate([map_offset_x, map_offset_y]) rotate(map_rotation)
        scale(mm_per_m) region_m(t);
    if (s > 0)
        offset(r = -s) offset(r = s)      // close: fill pinholes / notches
        offset(r = s) offset(r = -s)      // open: drop slivers thinner than 2s
            placed();
    else
        placed();
}

module contour_line(t) difference() { region(t); offset(delta = -line_width) region(t); }

// ------------------------------------------------------------------ bowl
module shell() {
    difference() {
        union() {
            linear_extrude(floor_thickness) outer2d();
            linear_extrude(height, scale = flare) difference() { outer2d(); inner2d(); }
        }
        if (bottom_label)
            translate([0, 0, -EPS]) linear_extrude(0.4 + EPS) mirror([1, 0])
                text(label_text == "" ? AREA_NAME : label_text, size = label_size,
                     halign = "center", valign = "center", font = "Liberation Sans:style=Bold");
    }
}

// hypsometric tint for the on-screen preview only (STL has no colour)
function tint(f) = f < 0.5 ? [0.35 + 0.5 * f, 0.6 + 0.3 * f, 0.35]
                           : [0.6 + 0.3 * (f - 0.5), 0.75 - 0.5 * (f - 0.5), 0.35 - 0.2 * (f - 0.5)];

module terrain() {
    for (k = [0:len(LEVELS) - 1]) {
        z = floor_thickness + k * terrace_step;
        if (style != "lines")
            color(tint(k / max(1, len(LEVELS) - 1)))
            translate([0, 0, z - EPS]) linear_extrude(terrace_step + EPS)
                offset(delta = -0.01)   // split outlines that touch at one point (non-manifold for CGAL)
                    intersection() { flared_outer2d(z); region(LEVELS[k]); }
        if (style != "terraces")
            color([0.45, 0.28, 0.15])
            translate([0, 0, (style == "lines" ? floor_thickness : z + terrace_step) - EPS])
                linear_extrude(line_height + EPS)
                    offset(delta = -0.01) intersection() { inner2d(); contour_line(LEVELS[k]); }
    }
}

shell();
terrain();
