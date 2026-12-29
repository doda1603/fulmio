import {
  panorama,
  panoramaScore,
  RIDGE_COLUMNS,
  RIDGE_LAYERS,
  terrainFromPanorama,
  type ElevationSampler,
  type Terrain,
  withoutNeedles,
} from './terrain';

// The real horizon of a place from the Terrarium elevation tiles.
// It is computed once per place, after that only the finished profile is kept on the device.

const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const TILE_SIZE = 256;
const FAR_ZOOM = 8;
const NEAR_ZOOM = 10;
const NEAR_METERS = 15_000;
const FAR_METERS = 80_000;
const METERS_PER_DEGREE = 111_320;
const TILE_TIMEOUT_MS = 12_000;

const STORAGE_KEY = 'wx-world-terrain-v2';
const MAX_PLACES = 30;

interface StoredTerrain {
  /** Heights as bytes (0–255 for 0–0.5), Base64; empty = flat land */
  h: string;
  base: number[];
  mpu: number[];
  rock?: number;
}

const cellKey = (lat: number, lon: number) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

export function encodeHeights(heights: Float32Array): string {
  let binary = '';
  for (const h of heights) binary += String.fromCharCode(Math.max(0, Math.min(255, Math.round(h * 510))));
  return btoa(binary);
}

export function decodeHeights(encoded: string): Float32Array | null {
  try {
    const binary = atob(encoded);
    if (binary.length !== RIDGE_COLUMNS * RIDGE_LAYERS) return null;
    return Float32Array.from(binary, (c) => c.charCodeAt(0) / 510);
  } catch {
    return null;
  }
}

function readStore(): Record<string, StoredTerrain> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredTerrain>) : {};
  } catch {
    return {};
  }
}

function store(key: string, entry: StoredTerrain): void {
  const all = readStore();
  delete all[key];
  const kept = Object.entries(all).slice(-(MAX_PLACES - 1));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries([...kept, [key, entry]])));
  } catch {
    // Storage full: the app computes it again next time
  }
}

/** Stored profile; `undefined` = unknown, `null` = flat land */
export const storedTerrain = (lat: number, lon: number): Terrain | null | undefined =>
  toTerrain(readStore()[cellKey(lat, lon)]);

/** This far off (degrees) the stored profile may be */
const NEARBY_DEGREES = 0.13;

/**
 * Like `storedTerrain`, but with the nearest profile around: Open-Meteo moves the place onto its
 * grid, so the stored favorite has slightly different coordinates than the loaded weather.
 */
export function nearbyTerrain(lat: number, lon: number): Terrain | null | undefined {
  let best: StoredTerrain | undefined;
  let nearest = NEARBY_DEGREES;
  for (const [key, entry] of Object.entries(readStore())) {
    const [y, x] = key.split(',').map(Number);
    const distance = Math.max(Math.abs(y - lat), Math.abs(x - lon) * Math.cos((lat * Math.PI) / 180));
    if (distance > nearest) continue;
    nearest = distance;
    best = entry;
  }
  return toTerrain(best);
}

function toTerrain(entry: StoredTerrain | undefined): Terrain | null | undefined {
  if (!entry) return undefined;
  if (!entry.h) return null;
  const heights = decodeHeights(entry.h);
  if (!heights || entry.base?.length !== RIDGE_LAYERS || entry.mpu?.length !== RIDGE_LAYERS) return undefined;
  return { heights, baseMeters: entry.base, metersPerUnit: entry.mpu, rock: entry.rock ?? 0, real: true };
}

function tilePosition(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const n = 2 ** zoom;
  const latRad = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  };
}

async function loadTile(zoom: number, x: number, y: number): Promise<Float32Array> {
  const n = 2 ** zoom;
  const response = await fetch(`${TILE_URL}/${zoom}/${((x % n) + n) % n}/${y}.png`, {
    signal: AbortSignal.timeout(TILE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Höhenkachel ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Kein 2D-Canvas');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
  const meters = new Float32Array(TILE_SIZE * TILE_SIZE);
  for (let i = 0; i < meters.length; i++) {
    meters[i] = pixels[i * 4] * 256 + pixels[i * 4 + 1] + pixels[i * 4 + 2] / 256 - 32768;
  }
  return meters;
}

/** Heights around the place at one zoom level, bilinear between the pixels */
async function loadArea(lat: number, lon: number, zoom: number, radius: number): Promise<ElevationSampler> {
  const dLat = radius / METERS_PER_DEGREE;
  const dLon = radius / (METERS_PER_DEGREE * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const topLeft = tilePosition(Math.min(84, lat + dLat), lon - dLon, zoom);
  const bottomRight = tilePosition(Math.max(-84, lat - dLat), lon + dLon, zoom);
  const tiles = new Map<string, Float32Array>();
  const jobs: Promise<void>[] = [];
  for (let x = Math.floor(topLeft.x); x <= Math.floor(bottomRight.x); x++) {
    for (let y = Math.floor(topLeft.y); y <= Math.floor(bottomRight.y); y++) {
      jobs.push(loadTile(zoom, x, y).then((tile) => void tiles.set(`${x}/${y}`, tile)));
    }
  }
  await Promise.all(jobs);

  const pixel = (px: number, py: number): number => {
    const tile = tiles.get(`${Math.floor(px / TILE_SIZE)}/${Math.floor(py / TILE_SIZE)}`);
    if (!tile) return 0;
    const x = ((px % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;
    const y = ((py % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;
    // The sea floor counts as water
    return Math.max(0, tile[y * TILE_SIZE + x]);
  };
  const lonScale = METERS_PER_DEGREE * Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return (east, north) => {
    const p = tilePosition(lat + north / METERS_PER_DEGREE, lon + east / lonScale, zoom);
    const fx = p.x * TILE_SIZE - 0.5;
    const fy = p.y * TILE_SIZE - 0.5;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    const tx = fx - x;
    const ty = fy - y;
    return (
      (pixel(x, y) * (1 - tx) + pixel(x + 1, y) * tx) * (1 - ty) +
      (pixel(x, y + 1) * (1 - tx) + pixel(x + 1, y + 1) * tx) * ty
    );
  };
}

/**
 * Computes the horizon toward the midday sun, turned up to 50° to the side if the higher
 * mountains are there. `null` for flat land; throws if the tiles do not load.
 */
export async function loadRealTerrain(lat: number, lon: number, fallback: Terrain): Promise<Terrain | null> {
  const [near, far] = await Promise.all([
    loadArea(lat, lon, NEAR_ZOOM, NEAR_METERS),
    loadArea(lat, lon, FAR_ZOOM, FAR_METERS),
  ]);
  const sample: ElevationSampler = (east, north) =>
    Math.abs(east) < NEAR_METERS && Math.abs(north) < NEAR_METERS ? near(east, north) : far(east, north);

  const toSun = lat >= 0 ? 180 : 0;
  let bearing = toSun;
  let bestScore = -1;
  for (const turn of [0, -25, 25, -50, 50]) {
    // The turn costs points, so that the sun stands as correctly as possible
    const score = panoramaScore(panorama(sample, toSun + turn, 64)) * (1 - Math.abs(turn) / 200);
    if (score > bestScore) {
      bestScore = score;
      bearing = toSun + turn;
    }
  }
  const terrain = terrainFromPanorama(withoutNeedles(panorama(sample, bearing)), fallback);
  store(cellKey(lat, lon), {
    h: terrain ? encodeHeights(terrain.heights) : '',
    base: terrain ? terrain.baseMeters.map(Math.round) : [],
    mpu: terrain ? terrain.metersPerUnit.map(Math.round) : [],
    rock: terrain ? Math.round(terrain.rock * 100) / 100 : 0,
  });
  return terrain;
}
