import { t } from '@lingui/core/macro';
import { config } from './config';

export type BathymetrySource = 'etopo1' | 'hydrolakes' | 'overpass';
export type BathymetryConfidence = 'high' | 'medium' | 'low';

export interface BathymetryResult {
  available: boolean;
  /** Why there is no depth: 'land' or 'unknown' */
  code?: string;
  message?: string;
  depth_m?: number;
  depth_avg_m?: number;
  source?: BathymetrySource;
  confidence?: BathymetryConfidence;
  label?: string;
  water_name?: string;
}

let cache: { lat: number; lon: number; ts: number; data: BathymetryResult } | null = null;
const CACHE_TTL = 60 * 60 * 1000;

export async function fetchBathymetry(
  lat: number,
  lon: number,
  signal?: AbortSignal
): Promise<BathymetryResult> {
  if (
    cache &&
    Math.abs(cache.lat - lat) < 0.02 &&
    Math.abs(cache.lon - lon) < 0.02 &&
    Date.now() - cache.ts < CACHE_TTL
  ) {
    return cache.data;
  }

  try {
    const resp = await fetch(
      `${config.apiBaseUrl}/bathymetry?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`,
      { signal }
    );
    if (!resp.ok) {
      return { available: false, message: t`Tiefendaten nicht verfügbar` };
    }
    const result = (await resp.json()) as BathymetryResult;
    cache = { lat, lon, ts: Date.now(), data: result };
    return result;
  } catch (e) {
    // A change of place aborts the request on purpose, that is not worth a warning
    if (!signal?.aborted) console.warn('[Bathymetry] Fetch failed:', e);
    return { available: false, message: t`Tiefendaten konnten nicht geladen werden` };
  }
}

export function depthDisplayLabel(result: BathymetryResult): string {
  if (!result.available || result.depth_m == null) {
    if (result.code === 'land') return t`Kein Gewässer an dieser Position (Land)`;
    // Without a code the sentence comes from this file
    return (!result.code && result.message) || t`Keine Tiefendaten für diese Position`;
  }
  const depth = result.depth_m.toFixed(0);
  switch (result.source) {
    case 'hydrolakes':
      return t`Max. See-Tiefe (Datenbank): ca. ${depth} m`;
    case 'etopo1':
      return result.confidence === 'low' ? t`Fjord (Modell, ca. ${depth} m – grobe Näherung)` : t`Modellierte Wassertiefe: ca. ${depth} m`;
    case 'overpass':
      return t`OSM-Tiefe: ca. ${depth} m`;
    default:
      return t`ca. ${depth} m Tiefe`;
  }
}
