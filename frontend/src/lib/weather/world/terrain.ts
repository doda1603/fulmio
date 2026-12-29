// Mountain silhouettes of the weather landscape: first from noise per place, then (if loadable) from
// real elevation data. A profile is one contour line from left to right per layer.

/** Columns per contour line */
export const RIDGE_COLUMNS = 512;
/** Layers from far to near */
export const RIDGE_LAYERS = 4;
/** Highest peak in the image, as a share of the sky height */
export const MAX_RIDGE = 0.46;

export interface Terrain {
  /** RIDGE_LAYERS × RIDGE_COLUMNS heights, 0 = waterline, layer by layer */
  heights: Float32Array;
  /** Height above sea level in meters at the waterline and per image unit, for the snow line */
  baseMeters: readonly number[];
  metersPerUnit: readonly number[];
  /** 0 = wooded hilltops, 1 = rock */
  rock: number;
  /** Computed from real elevation data */
  real: boolean;
}

/** Small, fixed random generator (mulberry32) */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A place keeps its landscape, even if the coordinates vary slightly */
export function placeSeed(latitude: number, longitude: number): number {
  return Math.imul(Math.round(latitude * 10) + 9001, 73856093) ^ Math.imul(Math.round(longitude * 10) + 18001, 19349663);
}

function noise1d(random: () => number): (x: number) => number {
  const values = Float32Array.from({ length: 256 }, random);
  return (x) => {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return values[i & 255] * (1 - u) + values[(i + 1) & 255] * u;
  };
}

/** Jagged ridges: folded noise, fine octaves only where it is already high */
function ridged(noise: (x: number) => number, x: number, octaves: number): number {
  let sum = 0;
  let amplitude = 0.5;
  let weight = 1;
  let frequency = 1;
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(2 * noise(x * frequency + o * 37.7) - 1);
    const v = n * n * weight;
    sum += v * amplitude;
    weight = Math.min(1, v * 1.6 + 0.25);
    amplitude *= 0.5;
    frequency *= 2.13;
  }
  return sum;
}

/**
 * Landscape from noise. `relief` 0 = lowland with gentle hills, 1 = high mountains.
 */
export function proceduralTerrain(seed: number, relief: number, elevation: number): Terrain {
  const random = seededRandom(seed);
  const heights = new Float32Array(RIDGE_LAYERS * RIDGE_COLUMNS);
  const r = Math.max(0, Math.min(1, relief));
  for (let layer = 0; layer < RIDGE_LAYERS; layer++) {
    const noise = noise1d(random);
    const swell = noise1d(random);
    const near = layer / (RIDGE_LAYERS - 1);
    // Near layers are lower and rounder, so that the distant ones rise above them
    const top = (0.09 + 0.33 * r) * (1 - 0.62 * near);
    const base = 0.02 + 0.03 * r * (1 - near);
    for (let c = 0; c < RIDGE_COLUMNS; c++) {
      const x = c / RIDGE_COLUMNS;
      const jagged = ridged(noise, x * (3.2 + layer * 1.3) + layer * 11, 6);
      const soft = swell(x * (2.4 + layer * 1.7) + 5);
      const shape = jagged * r + soft * (1 - r) * 0.75;
      const mass = 0.55 + 0.45 * swell(x * 3 + 40 + layer * 9);
      heights[layer * RIDGE_COLUMNS + c] = Math.min(MAX_RIDGE, base + top * shape * mass * 1.35);
    }
  }
  const span = 900 + 3200 * r;
  return {
    heights,
    baseMeters: Array.from({ length: RIDGE_LAYERS }, () => elevation),
    metersPerUnit: Array.from({ length: RIDGE_LAYERS }, (_, i) => (span / MAX_RIDGE) * (1 - 0.35 * (i / RIDGE_LAYERS))),
    rock: r,
    real: false,
  };
}

/** Height above sea level in meters at a point east/north of the place (in meters) */
export type ElevationSampler = (east: number, north: number) => number;

/** Distance range per layer in km, from far to near */
export const PANORAMA_BANDS: readonly (readonly [number, number])[] = [
  [32, 85],
  [14, 32],
  [6, 14],
  [1.6, 6],
];
/** Field of view of the whole profile; the phone shows the middle of it */
export const PANORAMA_FOV = 130;
const EARTH_RADIUS = 6_371_000;
/** A bit above the ground, otherwise the first slope hides everything */
const EYE_LIFT = 90;

export interface Panorama {
  /** Elevation angle in degrees per layer and column */
  angles: Float32Array;
  eye: number;
}

/** View in direction `bearing` (degrees, 0 = north): the highest angle per layer and column */
export function panorama(sample: ElevationSampler, bearing: number, columns = RIDGE_COLUMNS): Panorama {
  const eye = Math.max(0, sample(0, 0)) + EYE_LIFT;
  const angles = new Float32Array(RIDGE_LAYERS * columns).fill(-90);
  for (let c = 0; c < columns; c++) {
    const direction = ((bearing + (c / (columns - 1) - 0.5) * PANORAMA_FOV) * Math.PI) / 180;
    const east = Math.sin(direction);
    const north = Math.cos(direction);
    for (let layer = 0; layer < RIDGE_LAYERS; layer++) {
      const [from, to] = PANORAMA_BANDS[layer];
      const steps = 56;
      let best = -90;
      for (let s = 0; s <= steps; s++) {
        // Sample more finely nearby than in the distance
        const d = 1000 * from * (to / from) ** (s / steps);
        const drop = (d * d) / (2 * EARTH_RADIUS * 1.16);
        const h = sample(east * d, north * d) - drop - eye;
        const angle = (Math.atan2(h, d) * 180) / Math.PI;
        if (angle > best) best = angle;
      }
      angles[layer * columns + c] = best;
    }
  }
  return { angles, eye };
}

/** Nothing this narrow (columns per side) is a mountain, only a measurement error or a high-rise */
const NEEDLE_COLUMNS = 8;

/**
 * Cuts off single needles. The elevation data has outliers: in Sydney a 1,000 m high
 * spike stood in the flat bay. Real summits are wider and lose their tip at most.
 */
export function withoutNeedles(view: Panorama): Panorama {
  const columns = view.angles.length / RIDGE_LAYERS;
  const angles = Float32Array.from(view.angles);
  const slide = (row: Float32Array, pick: (a: number, b: number) => number) =>
    row.map((_, c) => {
      let best = row[c];
      for (let d = -NEEDLE_COLUMNS; d <= NEEDLE_COLUMNS; d++) {
        best = pick(best, row[Math.max(0, Math.min(columns - 1, c + d))]);
      }
      return best;
    });
  for (let layer = 0; layer < RIDGE_LAYERS; layer++) {
    const start = layer * columns;
    const broad = slide(slide(angles.slice(start, start + columns), Math.min), Math.max);
    for (let c = 0; c < columns; c++) {
      // Over flat land almost nothing, in high mountains summits may be pointed
      const height = Math.max(0, broad[c]);
      const spare = 0.1 + 0.4 * height * Math.max(0, Math.min(1, (height - 0.8) / 3));
      angles[start + c] = Math.min(angles[start + c], broad[c] + spare);
    }
  }
  return { ...view, angles };
}

/** How impressive a view is: the top quarter of the angles across all layers */
export function panoramaScore(view: Panorama): number {
  const positive = Array.from(view.angles, (a) => Math.max(0, a)).sort((a, b) => b - a);
  const top = positive.slice(0, Math.max(1, Math.floor(positive.length / 4)));
  return top.reduce((sum, a) => sum + a, 0) / top.length;
}

/** From here on, forest turns into rock */
const TREELINE_METERS = 1500;

/** Below this angle the area counts as flat, then it stays at gentle hills */
const FLAT_DEGREES = 0.45;

/**
 * Elevation angles to image heights: exaggerated, so that low mountain ranges have an effect too, and compressed
 * toward the top, so that a nearby wall does not fill the sky. `null` for flat land.
 */
export function terrainFromPanorama(view: Panorama, fallback: Terrain): Terrain | null {
  const peak = Math.max(...view.angles);
  if (!(peak >= FLAT_DEGREES)) return null;
  const columns = view.angles.length / RIDGE_LAYERS;
  const reach = MAX_RIDGE * (0.45 + 0.55 * Math.min(1, peak / 6));
  const heights = new Float32Array(view.angles.length);
  const curve = (angle: number) => reach * (Math.max(0, angle) / peak) ** 0.72;
  const metersPerUnit: number[] = [];
  let summit = 0;
  for (let layer = 0; layer < RIDGE_LAYERS; layer++) {
    for (let c = 0; c < columns; c++) {
      const i = layer * columns + c;
      // Near slopes a bit lower, the gentle hills from the noise fill gaps
      const real = curve(view.angles[i]) * (1 - 0.1 * layer);
      heights[i] = Math.max(real, fallback.heights[i] * 0.3);
    }
    const [from, to] = PANORAMA_BANDS[layer];
    const distance = Math.sqrt(from * to) * 1000;
    const highest = Math.max(...view.angles.subarray(layer * columns, (layer + 1) * columns));
    summit = Math.max(summit, view.eye + Math.tan((highest * Math.PI) / 180) * distance);
    metersPerUnit.push((Math.tan((peak * Math.PI) / 180) * distance) / reach);
  }
  return {
    heights,
    baseMeters: Array.from({ length: RIDGE_LAYERS }, () => view.eye),
    metersPerUnit,
    rock: Math.max(0, Math.min(1, (summit - TREELINE_METERS) / 800)),
    real: true,
  };
}

/** Image height per layer from which snow lies; without a known line, outside the image */
export function snowLineHeights(terrain: Terrain, snowLineMeters: number | null): number[] {
  if (snowLineMeters === null) return terrain.baseMeters.map(() => 9);
  return terrain.baseMeters.map((base, i) => (snowLineMeters - base) / terrain.metersPerUnit[i]);
}

/** Highest point of all layers between two positions in the profile (0–1), for the placement of the number */
export function highestBetween(terrain: Terrain, from: number, to: number): number {
  const a = Math.max(0, Math.floor(from * (RIDGE_COLUMNS - 1)));
  const b = Math.min(RIDGE_COLUMNS - 1, Math.ceil(to * (RIDGE_COLUMNS - 1)));
  let best = 0;
  for (let layer = 0; layer < RIDGE_LAYERS; layer++) {
    for (let c = a; c <= b; c++) best = Math.max(best, terrain.heights[layer * RIDGE_COLUMNS + c]);
  }
  return best;
}
