import { config } from '../config';
import { language } from '../i18n/language';

export interface OfficialWeatherWarning {
  id: string;
  headline: string;
  description: string;
  instruction?: string;
  event: string;
  severity: string;
  urgency: string;
  onset: string;
  expires: string;
  source: string;
  official: boolean;
  polygons?: number[][][];
  /** Region name, only for warnings from abroad */
  area?: string;
  /** Abroad: `local` matches the place, `country` only applies somewhere in the same country */
  scope?: 'local' | 'country';
}

/** Place for which warnings are searched. */
export interface WarningPlace {
  latitude: number;
  longitude: number;
  name?: string;
  region?: string;
  country?: string;
}

/** Without a known country it stays with the DWD, which finds nothing outside Germany. */
function isAbroad(country: string | undefined): boolean {
  if (!country) return false;
  return !['germany', 'deutschland', 'de'].includes(country.trim().toLowerCase());
}

/** Loading state of a place's warnings (for the warnings panel). */
export type OfficialWarningsStatus = 'loading' | 'ok' | 'failed';

/**
 * Official warnings for a point. Throws on HTTP errors, network errors,
 * abort (`signal`) and timeout, so that callers can tell "no warnings" from
 * "not loaded".
 */
export async function fetchOfficialWarnings(
  lat: number,
  lon: number,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<OfficialWeatherWarning[]> {
  const url = `${config.apiBaseUrl}/weather/warnings?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;

  // Combine signal and timeout without AbortSignal.any (older Safari).
  let fetchSignal = signal;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;
  if (timeoutMs != null && timeoutMs > 0) {
    const ctrl = new AbortController();
    if (signal?.aborted) ctrl.abort(signal.reason);
    else if (signal) {
      onAbort = () => ctrl.abort(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    }
    timer = setTimeout(() => ctrl.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
    fetchSignal = ctrl.signal;
  }

  try {
    const resp = await fetch(url, { signal: fetchSignal });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = await resp.json();
    return (data as { warnings?: OfficialWeatherWarning[] }).warnings ?? [];
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Warnings for a place: in Germany from the DWD, otherwise from Meteoalarm. Throws
 * like `fetchOfficialWarnings`, so that "none" and "not loaded" stay distinguishable.
 */
export async function fetchWarningsForPlace(
  place: WarningPlace,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<OfficialWeatherWarning[]> {
  if (!isAbroad(place.country)) {
    return fetchOfficialWarnings(place.latitude, place.longitude, signal, timeoutMs);
  }
  const params = new URLSearchParams({
    lat: String(place.latitude),
    lon: String(place.longitude),
    country: place.country ?? '',
    name: place.name ?? '',
    region: place.region ?? '',
    // Many weather services write in English as well
    lang: language,
  });
  const ctrl = new AbortController();
  const timer = timeoutMs ? setTimeout(() => ctrl.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs) : null;
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const resp = await fetch(`${config.apiBaseUrl}/weather/warnings/abroad?${params}`, { signal: ctrl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return (data as { warnings?: OfficialWeatherWarning[] }).warnings ?? [];
  } finally {
    if (timer !== null) clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Warnings around a point, for the layer on the radar. Errors count as "none". */
export async function fetchNearbyOfficialWarnings(
  lat: number,
  lon: number,
  km: number,
  signal?: AbortSignal,
): Promise<OfficialWeatherWarning[]> {
  const url = `${config.apiBaseUrl}/weather/warnings?lat=${encodeURIComponent(lat.toFixed(2))}&lon=${encodeURIComponent(lon.toFixed(2))}&near=${km}`;
  try {
    const resp = await fetch(url, { signal });
    if (!resp.ok) return [];
    const data = await resp.json();
    return (data as { warnings?: OfficialWeatherWarning[] }).warnings ?? [];
  } catch {
    return [];
  }
}

export async function fetchAllOfficialWarnings(): Promise<OfficialWeatherWarning[]> {
  const url = `${config.apiBaseUrl}/weather/warnings?all=true`;
  const resp = await fetch(url);
  if (!resp.ok) {
    return [];
  }
  const data = await resp.json();
  return (data as { warnings?: OfficialWeatherWarning[] }).warnings ?? [];
}
