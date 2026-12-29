import { fetchMarineTides, shouldAttemptTideFetch } from '../marineService';

// Whether there is tide data for a place. The coastal rectangles are rough (the North Sea box
// reaches into the Münsterland), so the fetch decides. The result is remembered per place,
// so that not every start asks again.

const STORAGE_KEY = 'wx-tide-availability';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 40;

type Memo = Record<string, { a: 0 | 1; t: number }>;
type MemoStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** One entry per 0.1° cell (about 10 km) */
const memoKey = (lat: number, lon: number) => `${lat.toFixed(1)},${lon.toFixed(1)}`;

function browserStorage(): MemoStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function load(storage: MemoStorage): Memo {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Memo) : {};
  } catch {
    return {};
  }
}

/** Remembered result, `null` without a (fresh) entry. */
export function readTideMemo(
  lat: number,
  lon: number,
  now = Date.now(),
  storage: MemoStorage | null = browserStorage(),
): boolean | null {
  if (!storage) return null;
  const entry = load(storage)[memoKey(lat, lon)];
  if (!entry || typeof entry.t !== 'number' || now - entry.t > TTL_MS) return null;
  return entry.a === 1;
}

export function writeTideMemo(
  lat: number,
  lon: number,
  available: boolean,
  now = Date.now(),
  storage: MemoStorage | null = browserStorage(),
): void {
  if (!storage) return;
  const memo = load(storage);
  memo[memoKey(lat, lon)] = { a: available ? 1 : 0, t: now };
  // Expired entries are dropped, beyond that the oldest ones
  const kept = Object.entries(memo)
    .filter(([, e]) => typeof e?.t === 'number' && now - e.t <= TTL_MS)
    .sort(([, x], [, y]) => y.t - x.t)
    .slice(0, MAX_ENTRIES);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage full or blocked: then just without the memo
  }
}

/**
 * `true`/`false` as soon as it is certain whether the place has tide data; `null` if the
 * fetch failed (then nothing is remembered and it is asked again later).
 */
export async function resolveTideAvailability(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<boolean | null> {
  if (!shouldAttemptTideFetch(lat, lon)) return false;
  const known = readTideMemo(lat, lon);
  if (known !== null) return known;

  const data = await fetchMarineTides(lat, lon, signal);
  if (!data.available && data.reason === 'error') return null;
  writeTideMemo(lat, lon, data.available);
  return data.available;
}
