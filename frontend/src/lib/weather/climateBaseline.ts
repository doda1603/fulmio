import { shareInFlight } from '../inFlight';

// Climate normal of the daily mean temperature (WMO reference period 1991-2020) as an
// orientation line in the ensemble chart and for the note on how unusual the day is
// (outlookNote.ts). Source is Open-Meteo's reanalysis archive
// (ERA5-Land, ERA5 where it has no value). Thirty years of one daily variable cost about
// 78 API calls (header X-RateLimit-Cost), so the result is kept per place for good: the
// normal of a past period never changes. Only the fitted annual cycle is stored.

export const CLIMATE_PERIOD = { start: '1991-01-01', end: '2020-12-31', label: '1991–2020' } as const;

const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
const HARMONICS = 3;
// Fewer than ten years of values would not make a normal
const MIN_VALUES = 3650;

/** Annual cycle as a0 followed by a cosine/sine pair per harmonic. */
export interface ClimateBaseline {
  c: number[];
}

const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Position in the year from 0 (1 Jan, 0 h) to 1 (31 Dec, 24 h) for a local date and hour. */
export function yearPhase(dateKey: string, hour = 12): number {
  const y = Number(dateKey.slice(0, 4));
  const m = Number(dateKey.slice(5, 7));
  const d = Number(dateKey.slice(8, 10));
  const dayIndex = (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000;
  return (dayIndex + hour / 24) / (isLeapYear(y) ? 366 : 365);
}

/**
 * Smooth annual cycle from daily means: the first three harmonics of the year. Thirty
 * values per calendar day are still noisy, the harmonics keep only the seasonal course.
 * Each daily mean counts at noon of its day.
 */
export function fitClimateBaseline(
  dates: readonly string[],
  values: readonly (number | null | undefined)[],
): ClimateBaseline | null {
  const phases: number[] = [];
  const temps: number[] = [];
  for (let i = 0; i < dates.length; i++) {
    const v = values[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    phases.push(yearPhase(dates[i], 12));
    temps.push(v);
  }
  if (temps.length < MIN_VALUES) return null;

  const n = temps.length;
  const c = [temps.reduce((s, v) => s + v, 0) / n];
  // Over whole years the days cover the cycle evenly, so projecting is a least-squares fit
  for (let k = 1; k <= HARMONICS; k++) {
    let a = 0;
    let b = 0;
    for (let i = 0; i < n; i++) {
      const w = 2 * Math.PI * k * phases[i];
      a += temps[i] * Math.cos(w);
      b += temps[i] * Math.sin(w);
    }
    c.push((2 * a) / n, (2 * b) / n);
  }
  // `|| 0` turns -0 into 0, which is what JSON gives back from the memo anyway
  return { c: c.map((x) => Math.round(x * 1000) / 1000 || 0) };
}

/** Normal daily mean temperature at a local date and hour. */
export function climateBaselineAt(normal: ClimateBaseline, dateKey: string, hour: number): number {
  const phase = yearPhase(dateKey, hour);
  let v = normal.c[0];
  for (let k = 1; 2 * k < normal.c.length; k++) {
    const w = 2 * Math.PI * k * phase;
    v += normal.c[2 * k - 1] * Math.cos(w) + normal.c[2 * k] * Math.sin(w);
  }
  return v;
}

// ---- Memo per place ----

const STORAGE_KEY = 'wx-climate-baseline-v1';
const MAX_ENTRIES = 60;

type Memo = Record<string, { c: number[]; t: number }>;
type MemoStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** One entry per 0.01° (about 1 km): the archive adjusts the temperature to the height of the place. */
const memoKey = (lat: number, lon: number) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

function browserStorage(): MemoStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isBaseline(value: unknown): value is ClimateBaseline {
  const c = (value as ClimateBaseline | null)?.c;
  return Array.isArray(c) && c.length === 1 + 2 * HARMONICS && c.every((x) => typeof x === 'number' && Number.isFinite(x));
}

function load(storage: MemoStorage): Memo {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Memo) : {};
  } catch {
    return {};
  }
}

export function readClimateBaselineMemo(
  lat: number,
  lon: number,
  storage: MemoStorage | null = browserStorage(),
): ClimateBaseline | null {
  if (!storage) return null;
  const entry = load(storage)[memoKey(lat, lon)];
  return isBaseline(entry) ? { c: entry.c } : null;
}

export function writeClimateBaselineMemo(
  lat: number,
  lon: number,
  normal: ClimateBaseline,
  now = Date.now(),
  storage: MemoStorage | null = browserStorage(),
): void {
  if (!storage) return;
  const memo = load(storage);
  memo[memoKey(lat, lon)] = { c: normal.c, t: now };
  // Only the most recently fetched places stay
  const kept = Object.entries(memo)
    .filter(([, e]) => isBaseline(e) && typeof e.t === 'number')
    .sort(([, x], [, y]) => y.t - x.t)
    .slice(0, MAX_ENTRIES);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage full or blocked: the next visit fetches again
  }
}

/** Normal for a place: from the memo, otherwise from the archive. `null` if neither works. */
export function loadClimateBaseline(
  lat: number,
  lon: number,
  fetcher: typeof fetch = (...args) => fetch(...args),
  storage: MemoStorage | null = browserStorage(),
): Promise<ClimateBaseline | null> {
  const cached = readClimateBaselineMemo(lat, lon, storage);
  if (cached) return Promise.resolve(cached);
  return shareInFlight(`climate-baseline:${memoKey(lat, lon)}`, async () => {
    try {
      const params = new URLSearchParams({
        latitude: lat.toFixed(2),
        longitude: lon.toFixed(2),
        start_date: CLIMATE_PERIOD.start,
        end_date: CLIMATE_PERIOD.end,
        daily: 'temperature_2m_mean',
        timezone: 'auto',
      });
      const response = await fetcher(`${ARCHIVE_URL}?${params}`);
      if (!response.ok) return null;
      const data = await response.json();
      const normal = fitClimateBaseline(data?.daily?.time ?? [], data?.daily?.temperature_2m_mean ?? []);
      // A failed fit is not kept, the next visit tries again
      if (normal) writeClimateBaselineMemo(lat, lon, normal, Date.now(), storage);
      return normal;
    } catch {
      return null;
    }
  });
}
