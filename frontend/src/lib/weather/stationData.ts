import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { config } from '../config';
import { afterBackendWake } from '../net/backendWake';

/*
 * Measurements of the nearest DWD station and the calibration of the models against it.
 * Both come from the backend (/weather/station, /weather/calibration) and
 * are an extra: without a station or on errors the page runs as before.
 */

export interface StationInfo {
  name: string;
  distance_km: number;
  height_m: number;
}

export interface StationObservation {
  available: boolean;
  message?: string;
  station?: StationInfo;
  observed_at?: string;
  temperature?: number;
  dew_point?: number;
  humidity?: number;
  wind_speed?: number;
  wind_gust?: number;
  wind_direction?: number;
  pressure?: number;
  precipitation_60?: number;
  sunshine_60?: number;
  condition?: string;
}

export interface CalibrationSegment {
  from: number;
  to: number;
  bias_max: number;
  bias_min: number;
}

export interface CalibrationScore {
  model: string;
  temp_mae: number;
  rain_mae: number;
}

/** How close the blend of models was at the station, see lib/weather/forecastSkill.ts */
export interface CalibrationSkill {
  /** Mean error of high and low for the following day in °C */
  temp_mae: number;
  high_hits: number;
  high_days: number;
  /** A high counts as a hit up to this many °C off */
  hit_degrees: number;
  rain_hits: number;
  rain_days: number;
  leads: { lead: number; temp_mae: number }[];
  /** Highs of the most recent days, oldest first; `forecast` is from the day before */
  recent: { date: string; forecast: number; measured: number }[];
}

export interface CalibrationPayload {
  available: boolean;
  pending?: boolean;
  message?: string;
  station?: StationInfo;
  days?: number;
  segments?: CalibrationSegment[];
  scores?: CalibrationScore[];
  skill?: CalibrationSkill;
}

const STATION_TIMEOUT_MS = 6_000;
/** The consensus should not wait for the calibration: without it the values stay unchanged. */
const CALIBRATION_TIMEOUT_MS = 3_000;
const CALIBRATION_MEMORY_MS = 10 * 60 * 1000;

async function getJson<T>(path: string, lat: number, lon: number, timeoutMs: number, signal?: AbortSignal): Promise<T | null> {
  const url = `${config.apiBaseUrl}${path}?lat=${encodeURIComponent(lat.toFixed(2))}&lon=${encodeURIComponent(lon.toFixed(2))}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    return resp.ok ? ((await resp.json()) as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** The stations report about every ten minutes, so values five minutes old are still current */
const STATION_MEMORY_MS = 5 * 60 * 1000;
const stationMemory = new Map<string, { at: number; promise: Promise<StationObservation | null> }>();

/**
 * Latest measurement nearby; null without a station or on errors. The response is remembered
 * for five minutes (including "no station"): the line in the hero is rebuilt on every change of
 * view and would otherwise ask again each time. Failures are not remembered.
 * `signal` only aborts the caller's waiting, not the shared request.
 */
export function fetchStationObservation(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<StationObservation | null> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  let entry = stationMemory.get(key);
  if (!entry || Date.now() - entry.at >= STATION_MEMORY_MS) {
    const promise = afterBackendWake(() =>
      getJson<StationObservation>('/weather/station', lat, lon, STATION_TIMEOUT_MS),
    );
    entry = { at: Date.now(), promise };
    stationMemory.set(key, entry);
    void promise.then((body) => {
      if (!body && stationMemory.get(key)?.promise === promise) stationMemory.delete(key);
    });
  }
  return entry.promise.then((body) => (signal?.aborted || !body?.available ? null : body));
}

const calibrationMemory = new Map<string, { at: number; promise: Promise<CalibrationPayload | null> }>();

/**
 * Response of the backend, null on errors. Every finished response is remembered, including "no
 * station nearby". Failures and "still being computed" are not, so that the next
 * call tries again.
 */
function requestCalibration(lat: number, lon: number): Promise<CalibrationPayload | null> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = calibrationMemory.get(key);
  if (hit && Date.now() - hit.at < CALIBRATION_MEMORY_MS) return hit.promise;

  const promise = afterBackendWake(() =>
    getJson<CalibrationPayload>('/weather/calibration', lat, lon, CALIBRATION_TIMEOUT_MS),
  );
  calibrationMemory.set(key, { at: Date.now(), promise });
  void promise.then((body) => {
    if ((!body || body.pending) && calibrationMemory.get(key)?.promise === promise) calibrationMemory.delete(key);
  });
  return promise;
}

const usable = (body: CalibrationPayload | null) => (body?.available ? body : null);

/** Calibration of the models against the station; null without a result, also during the first computation. */
export function fetchCalibration(lat: number, lon: number): Promise<CalibrationPayload | null> {
  return requestCalibration(lat, lon).then(usable);
}

/** On the first call for a station the evaluation is still running in the background. */
const CALIBRATION_RETRY_MS = 4_000;

/**
 * Fetches the calibration and keeps asking while it is still being computed or the request fails.
 * Without a station nearby it stays at one request. `apply` gets every result, including
 * null. The return value cancels (for `useEffect`).
 */
export function watchCalibration(
  lat: number,
  lon: number,
  apply: (calibration: CalibrationPayload | null) => void,
  retries = 2,
): () => void {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const load = (left: number) => {
    void requestCalibration(lat, lon).then((body) => {
      if (!active) return;
      apply(usable(body));
      if ((!body || body.pending) && left > 0) timer = setTimeout(() => load(left - 1), CALIBRATION_RETRY_MS);
    });
  };
  load(retries);
  return () => {
    active = false;
    clearTimeout(timer);
  };
}

export function calibrationForDay(calibration: CalibrationPayload | null, day: number): CalibrationSegment | null {
  return calibration?.segments?.find((segment) => day >= segment.from && day <= segment.to) ?? null;
}

/**
 * Subtracts the measured deviation. With a small daily range, high and low
 * could cross, so their order is preserved.
 */
export function correctTemperatures(
  tempMax: number,
  tempMin: number,
  segment: CalibrationSegment | null,
): { tempMax: number; tempMin: number } {
  if (!segment) return { tempMax, tempMin };
  const correctedMax = tempMax - segment.bias_max;
  const correctedMin = tempMin - segment.bias_min;
  return { tempMax: Math.max(correctedMax, correctedMin), tempMin: Math.min(correctedMax, correctedMin) };
}

const oneDecimal = (value: number, digits = 1) =>
  value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Line for the "Jetzt" card: temperature, wind and rain of the last hour. */
export function stationReadings(obs: StationObservation): string[] {
  const parts: string[] = [];
  if (obs.temperature != null) parts.push(`${oneDecimal(obs.temperature)} °C`);
  if (obs.wind_speed != null) {
    const wind = Math.round(obs.wind_speed);
    const gusty = obs.wind_gust != null && obs.wind_gust >= obs.wind_speed + 10;
    parts.push(gusty ? t`Wind ${wind}, Böen ${Math.round(obs.wind_gust!)} km/h` : t`Wind ${wind} km/h`);
  }
  if (obs.precipitation_60 != null && obs.precipitation_60 > 0) parts.push(t`${oneDecimal(obs.precipitation_60)} mm in 1 h`);
  return parts;
}

export function stationTimeLabel(obs: StationObservation, timezone?: string): string | null {
  if (!obs.observed_at) return null;
  const at = new Date(obs.observed_at);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: timezone });
}

const MODEL_LABELS: Record<string, string> = { auto: t`Auto`, ecmwf: 'ECMWF', gfs: 'GFS' };

export function modelScoreRows(calibration: CalibrationPayload | null) {
  const scores = calibration?.scores ?? [];
  const bestTemp = Math.min(...scores.map((s) => s.temp_mae));
  const bestRain = Math.min(...scores.map((s) => s.rain_mae));
  return scores.map((s) => ({
    label: MODEL_LABELS[s.model] ?? s.model,
    temp: `±${oneDecimal(s.temp_mae)} °C`,
    rain: `±${oneDecimal(s.rain_mae)} mm`,
    bestTemp: s.temp_mae === bestTemp,
    bestRain: s.rain_mae === bestRain,
  }));
}

/** Sentence about the correction of the next days; null if nothing is corrected. */
export function correctionNote(calibration: CalibrationPayload | null): string | null {
  const first = calibration?.segments?.[0];
  if (!first || (first.bias_max === 0 && first.bias_min === 0)) return null;
    const parts: string[] = [];
  if (first.bias_max !== 0) {
    const by = oneDecimal(Math.abs(first.bias_max));
    parts.push(first.bias_max > 0 ? t`Höchstwerte ${by} °C zu warm` : t`Höchstwerte ${by} °C zu kühl`);
  }
  if (first.bias_min !== 0) {
    const by = oneDecimal(Math.abs(first.bias_min));
    parts.push(first.bias_min > 0 ? t`Tiefstwerte ${by} °C zu warm` : t`Tiefstwerte ${by} °C zu kühl`);
  }
  return t`Zuletzt lagen die Modelle hier: ${parts.join(', ')}. Die App gleicht das aus.`;
}
