import { plural, t } from '@lingui/core/macro';

/** Highs of yesterday, today and tomorrow, from the same model run and therefore comparable. */
export interface DayHighs {
  yesterday: number | null;
  today: number | null;
  tomorrow: number | null;
}

const FETCH_TIMEOUT_MS = 6_000;
/** Below this difference a day does not feel any different. */
const SAME_FEEL_C = 1.5;

/** Loads the three highs; null on errors. */
export async function fetchDayHighs(lat: number, lon: number, signal?: AbortSignal): Promise<DayHighs | null> {
  const params = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    daily: 'temperature_2m_max',
    past_days: '1',
    forecast_days: '2',
    timezone: 'auto',
  });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: ctrl.signal });
    if (!resp.ok) return null;
    const body = (await resp.json()) as { daily?: { temperature_2m_max?: (number | null)[] } };
    const highs = body.daily?.temperature_2m_max;
    if (!highs || highs.length < 2) return null;
    return { yesterday: highs[0] ?? null, today: highs[1] ?? null, tomorrow: highs[2] ?? null };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Warmer, colder or about the same as `base`, seen from `day` */
function difference(value: number, base: number, day: 'today' | 'tomorrow'): string {
  const delta = value - base;
  const degrees = Math.round(Math.abs(delta));
  if (Math.abs(delta) < SAME_FEEL_C) return day === 'today' ? t`ähnlich warm wie gestern` : t`ähnlich warm wie heute`;
  if (day === 'today') {
    return delta > 0
      ? plural(degrees, { one: '# Grad wärmer als gestern', other: '# Grad wärmer als gestern' })
      : plural(degrees, { one: '# Grad kälter als gestern', other: '# Grad kälter als gestern' });
  }
  return delta > 0
    ? plural(degrees, { one: '# Grad wärmer als heute', other: '# Grad wärmer als heute' })
    : plural(degrees, { one: '# Grad kälter als heute', other: '# Grad kälter als heute' });
}

/** „Heute 4 Grad kälter als gestern, morgen ähnlich warm wie heute.“ */
export function compareDays(highs: DayHighs | null): string | null {
  if (highs?.today == null || highs.yesterday == null) return null;
  const parts = [t`Heute ${difference(highs.today, highs.yesterday, 'today')}`];
  if (highs.tomorrow != null) parts.push(t`morgen ${difference(highs.tomorrow, highs.today, 'tomorrow')}`);
  return `${parts.join(', ')}.`;
}
