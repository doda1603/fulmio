import { config } from './config';

export interface DWDPollenForecast {
  today: string;
  tomorrow: string;
  dayafter_to: string;
  name_de: string;
}

export interface DWDPollenData {
  region_id: number;
  region_name: string;
  partregion_id: number;
  partregion_name: string;
  last_update: string;
  next_update: string;
  pollen: Record<string, DWDPollenForecast>;
}

export interface DWDPollenResponse {
  available: boolean;
  message?: string;
  data?: DWDPollenData;
}

// DWD uses a categorical scale: "0", "0-1", "1", "1-2", "2", "2-3", "3"
// Map to numeric midpoints for display consistency
const dwdValueMap: Record<string, number> = {
  '0': 0,
  '0-1': 0.5,
  '1': 1,
  '1-2': 1.5,
  '2': 2,
  '2-3': 2.5,
  '3': 3,
};

export function parseDWDValue(val: string): number {
  return dwdValueMap[val] ?? 0;
}

// DWD level labels (0-3 scale)
export function getDWDLevelInfo(val: string): {
  label: string;
  color: string;
  bgColor: string;
  level: number;
} {
  const num = parseDWDValue(val);
  if (num === 0) {
    return { label: 'Keine', color: 'text-green-500', bgColor: 'bg-green-400', level: 0 };
  }
  if (num <= 0.5) {
    return { label: 'Sehr gering', color: 'text-emerald-500', bgColor: 'bg-emerald-400', level: 1 };
  }
  if (num <= 1) {
    return { label: 'Gering', color: 'text-lime-500', bgColor: 'bg-lime-400', level: 2 };
  }
  if (num <= 1.5) {
    return { label: 'Gering–mittel', color: 'text-yellow-500', bgColor: 'bg-yellow-400', level: 3 };
  }
  if (num <= 2) {
    return { label: 'Mittel', color: 'text-orange-500', bgColor: 'bg-orange-400', level: 4 };
  }
  if (num <= 2.5) {
    return { label: 'Mittel–hoch', color: 'text-orange-600', bgColor: 'bg-orange-500', level: 5 };
  }
  return { label: 'Hoch', color: 'text-red-500', bgColor: 'bg-red-500', level: 6 };
}

// Pollen types that Open-Meteo already provides (we skip these from DWD to avoid duplicates)
const openMeteoCoveredTypes = new Set(['Erle', 'Birke', 'Graeser', 'Beifuss', 'Ambrosia']);

// The DWD-exclusive types we want to show
export const dwdExclusiveTypes = new Set(['Hasel', 'Esche', 'Roggen']);

export function isDWDExclusive(key: string): boolean {
  return dwdExclusiveTypes.has(key);
}

let cachedResult: { data: DWDPollenResponse; lat: number; lon: number; ts: number } | null = null;
const CACHE_TTL = 30 * 60 * 1000; // 30 min

export async function fetchDWDPollen(lat: number, lon: number): Promise<DWDPollenResponse | null> {
  // Check cache
  if (
    cachedResult &&
    Math.abs(cachedResult.lat - lat) < 0.1 &&
    Math.abs(cachedResult.lon - lon) < 0.1 &&
    Date.now() - cachedResult.ts < CACHE_TTL
  ) {
    return cachedResult.data;
  }

  try {
    const resp = await fetch(
      `${config.apiBaseUrl}/dwd-pollen?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`
    );
    if (!resp.ok) return null;

    const result: DWDPollenResponse = await resp.json();
    cachedResult = { data: result, lat, lon, ts: Date.now() };
    return result;
  } catch (e) {
    console.warn('[DWD Pollen] Fetch failed:', e);
    return null;
  }
}
