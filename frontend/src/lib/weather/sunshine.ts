import { config } from '../config';
import type { SunshineInfo, WeatherData } from './types';
import { finiteOrNull, getDailyDateKey } from './utils';

/*
 * Sunshine duration from the backend (/weather/sunshine): measured up to the last
 * satellite measurement (DWD/EUMETSAT MTG, every 10 min, ~20 min delay),
 * after that a calibrated mix of seven models. The models alone count
 * far too much sun (previous day: ICON +1.6 h, ECMWF +2.2 h, GFS +2.5 h per day);
 * the mix halves the error. All values: seconds of sun in the interval that
 * ends at the timestamp (as with Open-Meteo).
 */

export interface SunshineSeriesPayload {
  time: string[];
  sunshine: number[];
  possible: number[];
  observed: number[];
}

export interface SunshinePayload {
  available: boolean;
  message?: string;
  timezone?: string;
  issuedAt: string;
  observedUntil?: string;
  satellite?: string;
  now?: { time: string; sunFraction: number; clearSkyIndex?: number };
  hourly: SunshineSeriesPayload;
  minutely15: SunshineSeriesPayload;
  daily: Array<{ date: string; sunshine: number; observed: number; possible: number; models: number }>;
  calibration: { fitted: boolean; days: number };
}

const SUNSHINE_TIMEOUT_MS = 10_000;
/** Weather page and consensus ask shortly after one another: one fetch for both. */
const SUNSHINE_MEMORY_MS = 2 * 60 * 1000;
/** Older satellite data no longer describes "now". */
const NOW_MAX_AGE_MS = 75 * 60 * 1000;
/** The measurement for "now" covers the half hour before `now.time`. */
const NOW_WINDOW_MS = 30 * 60 * 1000;
/** Below this share of possible sun (low sun), sunshine says nothing about the clouds. */
const MIN_POSSIBLE_SHARE = 0.25;

const memory = new Map<string, { at: number; promise: Promise<SunshinePayload | null> }>();

function cacheKey(lat: number, lon: number): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

/** Loads the sunshine duration; null on error, timeout or without data. */
export function fetchSunshine(lat: number, lon: number, signal?: AbortSignal): Promise<SunshinePayload | null> {
  const key = cacheKey(lat, lon);
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < SUNSHINE_MEMORY_MS) return hit.promise;

  const url = `${config.apiBaseUrl}/weather/sunshine?lat=${encodeURIComponent(lat.toFixed(2))}&lon=${encodeURIComponent(lon.toFixed(2))}`;
  const promise = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SUNSHINE_TIMEOUT_MS);
    try {
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) return null;
      const body = (await resp.json()) as SunshinePayload;
      return body?.available ? body : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
  memory.set(key, { at: Date.now(), promise });
  // Do not remember failures, so that the next call tries again.
  void promise.then((r) => {
    if (!r && memory.get(key)?.promise === promise) memory.delete(key);
  });
  if (!signal) return promise;
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    void promise.then((r) => {
      signal.removeEventListener('abort', onAbort);
      resolve(r);
    });
  });
}

/** Sunshine hours per calendar day (YYYY-MM-DD) from the mix. */
export function sunshineHoursByDate(payload: SunshinePayload | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of payload?.daily ?? []) {
    if (Number.isFinite(d.sunshine)) out.set(d.date, d.sunshine / 3600);
  }
  return out;
}

function seriesByTime(series: SunshineSeriesPayload | undefined) {
  const map = new Map<number, { sunshine: number; possible: number; observed: number }>();
  if (!series?.time) return map;
  series.time.forEach((t, i) => {
    const ms = Date.parse(t);
    if (Number.isFinite(ms)) {
      map.set(ms, { sunshine: series.sunshine[i], possible: series.possible[i], observed: series.observed[i] });
    }
  });
  return map;
}

/**
 * Writes the mix into the hourly, 15-minute and daily values (copies) and
 * attaches `sunshine`. Points in time without a mix keep the model value; without
 * a payload, `data` is returned unchanged.
 */
export function applySunshine<T extends WeatherData>(data: T, payload: SunshinePayload | null | undefined): T {
  if (!payload?.available) return data;
  const hourly = seriesByTime(payload.hourly);
  const quarters = seriesByTime(payload.minutely15);
  const days = new Map(payload.daily.map((d) => [d.date, d]));

  const hourTimes = data.hourly?.time ?? [];
  const hourlySun = new Float32Array(hourTimes.length).fill(Number.NaN);
  const hourlyPossible = new Float32Array(hourTimes.length).fill(Number.NaN);
  let hourHits = 0;
  hourTimes.forEach((t, i) => {
    const v = hourly.get(t.getTime());
    if (!v) return;
    hourlySun[i] = v.sunshine;
    hourlyPossible[i] = v.possible;
    hourHits++;
  });

  let minutely15 = data.minutely15;
  let quarterPossible: Float32Array | null = null;
  if (minutely15?.time?.length) {
    const n = minutely15.time.length;
    const sun = minutely15.sunshineDuration ? Float32Array.from(minutely15.sunshineDuration) : new Float32Array(n).fill(Number.NaN);
    quarterPossible = new Float32Array(n).fill(Number.NaN);
    let hits = 0;
    minutely15.time.forEach((t, i) => {
      const v = quarters.get(t.getTime());
      if (v) {
        sun[i] = v.sunshine;
        quarterPossible![i] = v.possible;
        hits++;
        return;
      }
      // Outside the 15-minute values: a quarter of the hour in which the interval lies.
      const hourEnd = Math.ceil(t.getTime() / 3_600_000) * 3_600_000;
      const h = hourly.get(hourEnd);
      if (h) {
        sun[i] = h.sunshine / 4;
        quarterPossible![i] = h.possible / 4;
      }
    });
    if (hits > 0 || hourHits > 0) minutely15 = { ...minutely15, sunshineDuration: sun };
  }

  const n = data.daily?.time?.length ?? 0;
  const dailySun = data.daily.sunshineDuration ? Float32Array.from(data.daily.sunshineDuration) : new Float32Array(n).fill(Number.NaN);
  const possibleDaily: (number | null)[] = new Array(n).fill(null);
  let observedTodaySeconds: number | null = null;
  const todayKey = payload.daily[0]?.date;
  for (let i = 0; i < n; i++) {
    const key = getDailyDateKey(data, i);
    const d = key ? days.get(key) : undefined;
    if (!d) continue;
    dailySun[i] = d.sunshine;
    possibleDaily[i] = d.possible;
    if (key === todayKey) observedTodaySeconds = d.observed;
  }

  const observedUntil = payload.observedUntil ? new Date(payload.observedUntil) : null;
  const info: SunshineInfo = {
    issuedAt: new Date(payload.issuedAt),
    observedUntil: observedUntil && Number.isFinite(observedUntil.getTime()) ? observedUntil : null,
    nowTime: payload.now ? new Date(payload.now.time) : null,
    sunFractionNow: finiteOrNull(payload.now?.sunFraction),
    clearSkyIndexNow: finiteOrNull(payload.now?.clearSkyIndex),
    observedTodaySeconds,
    possibleHourly: hourlyPossible,
    possibleMinutely15: quarterPossible,
    possibleDaily,
    calibrated: !!payload.calibration?.fitted,
    calibrationDays: payload.calibration?.days ?? 0,
  };

  return {
    ...data,
    hourly: hourHits > 0 ? { ...data.hourly, sunshineDuration: hourlySun } : data.hourly,
    minutely15,
    daily: { ...data.daily, sunshineDuration: dailySun },
    sunshine: info,
  };
}

/** Share of the possible sun (0–1) in an hour; null without a mix or with a low sun. */
export function hourSunFraction(data: WeatherData, hourIndex: number): number | null {
  const sun = finiteOrNull(data.hourly?.sunshineDuration?.[hourIndex]);
  const possible = finiteOrNull(data.sunshine?.possibleHourly?.[hourIndex]);
  if (sun === null || possible === null || possible < 3600 * MIN_POSSIBLE_SHARE) return null;
  return Math.min(1, sun / possible);
}

/**
 * Attaches the sun mix per hour from `source` to data with its own time axis, so that icons
 * there show the same cloud cover (`hourSkyCloud`). Daily and quarter-hour values stay.
 */
export function carryHourlySun(target: WeatherData, source: WeatherData): WeatherData {
  const sun = source.hourly?.sunshineDuration;
  const possible = source.sunshine?.possibleHourly;
  if (!source.sunshine || !sun || !possible) return target;
  const indexOf = new Map(source.hourly.time.map((t, i) => [t.getTime(), i]));
  const n = target.hourly.time.length;
  const sunshineDuration = new Float32Array(n).fill(Number.NaN);
  const possibleHourly = new Float32Array(n).fill(Number.NaN);
  target.hourly.time.forEach((t, h) => {
    const i = indexOf.get(t.getTime());
    if (i === undefined) return;
    sunshineDuration[h] = sun[i];
    possibleHourly[h] = possible[i];
  });
  return {
    ...target,
    hourly: { ...target.hourly, sunshineDuration },
    sunshine: { ...source.sunshine, possibleHourly, possibleMinutely15: null, possibleDaily: [] },
  };
}

/** Like `hourSunFraction` for a 15-minute interval. */
export function quarterSunFraction(data: WeatherData, index: number): number | null {
  const sun = finiteOrNull(data.minutely15?.sunshineDuration?.[index]);
  const possible = finiteOrNull(data.sunshine?.possibleMinutely15?.[index]);
  if (sun === null || possible === null || possible < 900 * MIN_POSSIBLE_SHARE) return null;
  return Math.min(1, sun / possible);
}

/**
 * Measured share of sun of the last half hour for `now`, if `now` lies in
 * the half hour before it or up to 75 min after it.
 */
export function nowSunFraction(data: WeatherData, now: Date = new Date()): number | null {
  const s = data.sunshine;
  if (!s?.nowTime || s.sunFractionNow === null) return null;
  const age = now.getTime() - s.nowTime.getTime();
  return age >= -NOW_WINDOW_MS && age <= NOW_MAX_AGE_MS ? s.sunFractionNow : null;
}

/**
 * Cloud cover for icons and backgrounds, matching the sunshine duration: by
 * day, how much sun gets through counts for two thirds (thin veil clouds
 * let it shine, high fog does not), the model's cloud cover for one third.
 * Without a share of sun the model's cloud cover stays.
 */
export function skyCloudCover(modelCloud: number, sunFraction: number | null): number {
  const cloud = Number.isFinite(modelCloud) ? Math.max(0, Math.min(100, modelCloud)) : 0;
  if (sunFraction === null || !Number.isFinite(sunFraction)) return cloud;
  const fromSun = 100 * (1 - Math.max(0, Math.min(1, sunFraction)));
  return Math.round(Math.max(0, Math.min(100, cloud / 3 + (fromSun * 2) / 3)));
}

/** Model cloud cover of the hour, by day adjusted to its sun via `skyCloudCover`. */
export function hourSkyCloud(data: WeatherData, i: number, isDay?: boolean): number {
  const raw = finiteOrNull(data.hourly?.cloudCover?.[i]) ?? data.current.cloudCover;
  const day = isDay ?? finiteOrNull(data.hourly?.isDay?.[i]) === 1;
  return day ? skyCloudCover(raw, hourSunFraction(data, i)) : raw;
}
