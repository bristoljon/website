// What a print costs to make, and what to charge for it.
//
// The material and time formulas were fitted to Bambu Studio 02.09 slicing four Contour Maker
// models for a P1S (0.4 mm nozzle, PLA Basic, 0.20 mm Standard: 2 walls, 4 top and 3 bottom
// layers, 20 % infill): two flat tiles, a tall Snowdon tile and a bowl, from 42 min to 2 h 48 min.
// The estimates land within about 10 % of the slicer's filament use and print time.

export const PRICING = {
  currency: 'GBP',
  filamentPerKg: 20, // £ per kg: Bambu PLA Basic and PLA Matte
  machinePerHour: 0.3, // £ per hour of printing: power, wear, nozzles and plates
  handling: 1, // £ per print: plate prep, packing, the odd failed print
  purgeGrams: 0.8, // filament flushed per filament change (purge and prime tower)
  changeSeconds: 100, // time per AMS filament change
  markup: 50, // % on top of cost (adjustable in maker mode)
};

const DENSITY = 1.24e-3; // g per mm³ of PLA
// Every point of the model prints solid near the top and bottom (about 1.9 mm in all, with the
// walls) and at 20 % infill in between. Bowl walls are thin, so mostly solid.
const INFILL = 0.2, SOLID_MM = 1.9, BOWL_WALL_EXTRA = 0.43;
// Print time: per mm³ extruded, per layer, plus warm-up and levelling.
const SEC_PER_MM3 = 0.1196, SEC_PER_LAYER = 0.19, SEC_FIXED = 670;

/**
 * m: measurements of the built solid (volume, footprint area and bowl wall volume in mm and mm³,
 * height in mm). changes: filament changes in the colouring.
 */
export function estimate(m, { changes = 0, layerHeight = 0.2, markup = PRICING.markup } = {}, cfg = PRICING) {
  const extruded = INFILL * m.volume + (1 - INFILL) * SOLID_MM * m.footprint + BOWL_WALL_EXTRA * m.wallVolume;
  const modelGrams = extruded * DENSITY;
  const purgeGrams = changes * cfg.purgeGrams;
  const layers = Math.ceil(m.height / layerHeight);
  const seconds = SEC_PER_MM3 * extruded + SEC_PER_LAYER * layers + SEC_FIXED + changes * cfg.changeSeconds;
  const filament = ((modelGrams + purgeGrams) / 1000) * cfg.filamentPerKg;
  const machine = (seconds / 3600) * cfg.machinePerHour;
  const cost = filament + machine + cfg.handling;
  // charge in steps of 50p
  const price = Math.ceil((cost * (1 + markup / 100)) * 2) / 2;
  return { modelGrams, purgeGrams, seconds, filament, machine, handling: cfg.handling, cost, markup, price };
}

export const money = (v) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: PRICING.currency }).format(v);
export function duration(s) {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
