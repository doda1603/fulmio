import { cacheKey } from '../native/shell';
import { ACCOUNT_PAGE_CACHES } from '../pwa/accountData';
import type { FavoriteLocation } from '../favoritesService';
import type { Location } from '../geocodingService';
import type { WeatherData } from '../weatherService';
import { prepareWeatherDataForCache, restoreWeatherDataFromCache } from './cacheSerialization';
import { detectHazards } from './hazards';
import { findDailyIndexByDateKey, getDateKeyInTimezone } from './utils';
import { currentFromForecast } from './virtualCurrent';

// Last weather of the start place on this device. The weather page shows it immediately on opening
// and updates behind it instead of waiting for the backend: that sleeps on Render and
// needed up to a minute to wake up, and for that long only the skeleton was there.
//
// Only the model's forecast is stored, without radar and warnings: those only apply for
// the moment and come anew with the update. The data is kept in Cache Storage, at around
// 400 KB it is too big for localStorage.

const VERSION = 1;
const ENTRY = '/weather-start';
/** The page no longer shows older data */
export const START_MAX_AGE_MS = 48 * 60 * 60 * 1000;
/** From this age on "Jetzt" comes from the forecast instead of the values from back then */
const CURRENT_MAX_AGE_MS = 45 * 60 * 1000;

export interface StartSnapshot {
  /** Account the start place belongs to */
  userId: string;
  model: string;
  /** Start place is the GPS location, otherwise the default favorite */
  gps: boolean;
  location: Location;
  favorite: FavoriteLocation | null;
  data: WeatherData;
}

/** One text per account in Cache Storage, cleared on logout (`ACCOUNT_PAGE_CACHES`) */
export interface StartStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  clear(): Promise<void>;
}

export function browserStore(path: string = ENTRY): StartStore | null {
  if (typeof caches === 'undefined') return null;
  const entry = cacheKey(path);
  const name = ACCOUNT_PAGE_CACHES.weatherStart;
  return {
    read: async () => (await (await (await caches.open(name)).match(entry))?.text()) ?? null,
    write: async (text) =>
      (await caches.open(name)).put(
        entry,
        new Response(text, { headers: { 'Content-Type': 'application/json' } }),
      ),
    clear: async () => void (await (await caches.open(name)).delete(entry)),
  };
}

/** Values per point in time from `from` to before `to`; everything else (units, missing series) stays */
export function sliceSeries<T extends { time: Date[] }>(series: T, from: number, to?: number): T {
  if (from <= 0 && (to === undefined || to >= series.time.length)) return series;
  const length = series.time.length;
  return Object.fromEntries(
    Object.entries(series).map(([key, value]) => {
      const list = value as { length?: number; slice?: (start: number, end?: number) => unknown } | null;
      return [key, list?.length === length && typeof list.slice === 'function' ? list.slice(from, to) : value];
    }),
  ) as T;
}

export const firstFrom = (times: Date[], start: Date): number => {
  const i = times.findIndex((t) => t >= start);
  return i < 0 ? times.length : i;
};

/**
 * Brings a stored forecast up to `now`: past days are dropped, as with a
 * fresh fetch it starts today, and with older data "Jetzt" comes from the
 * forecast. `fetchedAt` stays, so the page still shows the real data time. Null if the
 * data is too old or does not cover today.
 */
export function bringForward(data: WeatherData, now: Date): WeatherData | null {
  const fetchedAt = data.fetchedAt;
  if (typeof fetchedAt !== 'number') return null;
  const age = now.getTime() - fetchedAt;
  if (age > START_MAX_AGE_MS || !data.hourly.time.length) return null;

  const today = findDailyIndexByDateKey(data, getDateKeyInTimezone(now, data.location.timezone));
  if (today < 0) return null;

  let next = data;
  if (today > 0) {
    const dayStart = data.daily.time[today];
    next = {
      ...data,
      daily: sliceSeries(data.daily, today),
      hourly: sliceSeries(data.hourly, firstFrom(data.hourly.time, dayStart)),
    };
    if (data.minutely15) {
      next.minutely15 = sliceSeries(data.minutely15, firstFrom(data.minutely15.time, dayStart));
    }
  }
  if (!next.hourly.time.length || next.hourly.time[0] > now) return null;
  // If the quarter hours no longer reach now, they are missing as with models without them
  const quarters = next.minutely15?.time;
  if (quarters && !(quarters[quarters.length - 1] > now)) next = { ...next, minutely15: undefined };

  if (now.getTime() - next.current.time.getTime() >= CURRENT_MAX_AGE_MS) {
    next = { ...next, current: { ...next.current, ...currentFromForecast(next, now) } };
    next.hazards = detectHazards(next);
  }
  return next;
}

/** Remembers the weather of the start place. Never throws, without storage the page starts as before. */
export async function saveStartSnapshot(
  snapshot: StartSnapshot,
  store: StartStore | null = browserStore(),
): Promise<void> {
  if (!store) return;
  try {
    // The page reloads air quality anyway, an old one would stay if that failed
    const data = prepareWeatherDataForCache({ ...snapshot.data, airQuality: undefined });
    await store.write(JSON.stringify({ ...snapshot, version: VERSION, data }));
  } catch (err) {
    console.warn('Startwetter nicht gespeichert:', err);
  }
}

/**
 * Stored weather if it matches account, model and start type and is still usable, otherwise null.
 */
export async function loadStartSnapshot(
  wanted: Pick<StartSnapshot, 'userId' | 'model' | 'gps'>,
  now: Date = new Date(),
  store: StartStore | null = browserStore(),
): Promise<StartSnapshot | null> {
  if (!store) return null;
  try {
    const text = await store.read();
    if (!text) return null;
    const saved = JSON.parse(text);
    if (
      saved.version !== VERSION ||
      saved.userId !== wanted.userId ||
      saved.model !== wanted.model ||
      saved.gps !== wanted.gps ||
      !saved.location
    ) {
      return null;
    }
    const data = bringForward(restoreWeatherDataFromCache(saved.data) as WeatherData, now);
    if (!data) return null;
    const favorite: FavoriteLocation | null = saved.favorite
      ? { ...saved.favorite, addedAt: new Date(saved.favorite.addedAt) }
      : null;
    return { userId: saved.userId, model: saved.model, gps: saved.gps, location: saved.location, favorite, data };
  } catch (err) {
    console.warn('Startwetter nicht gelesen:', err);
    return null;
  }
}

/** The stored place is no longer the start place. */
export async function dropStartSnapshot(store: StartStore | null = browserStore()): Promise<void> {
  try {
    await store?.clear();
  } catch {
    // Without storage there is nothing to delete
  }
}
