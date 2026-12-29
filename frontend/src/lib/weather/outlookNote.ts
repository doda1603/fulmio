import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { shareInFlight } from '../inFlight';
import { climateBaselineAt, type ClimateBaseline } from './climateBaseline';
import type { WeatherData } from './types';
import { addDaysToDateKey, finiteOrNull, getDateKeyInTimezone, getHourInTimezone } from './utils';

// Two assessments below the header of the weather page: how far the day deviates from the usual and
// whether the forecast for it has just been changed. From the evening on it is about tomorrow.

const EVENING_HOUR = 18;
/** If more hours are missing, the daily mean is skewed (only the warm or only the cold part) */
const MIN_HOURS = 20;
const CLIMATE_MIN_DELTA = 3;
const SHIFT_MIN_DELTA = 2;

export interface NoteDay {
  dateKey: string;
  tomorrow: boolean;
}

export function noteDay(now: Date, timezone: string): NoteDay {
  const today = getDateKeyInTimezone(now, timezone);
  return getHourInTimezone(now, timezone) < EVENING_HOUR
    ? { dateKey: today, tomorrow: false }
    : { dateKey: addDaysToDateKey(today, 1), tomorrow: true };
}

/** Daily mean temperature minus the 1991–2020 mean over the same hours; null without a full day. */
export function climateDelta(weatherData: WeatherData, dateKey: string, normal: ClimateBaseline): number | null {
  const tz = weatherData.location.timezone;
  const times = weatherData.hourly?.time ?? [];
  let sum = 0;
  let count = 0;
  for (let i = 0; i < times.length; i++) {
    if (getDateKeyInTimezone(times[i], tz) !== dateKey) continue;
    const temperature = finiteOrNull(weatherData.hourly.temperature?.[i]);
    if (temperature === null) continue;
    sum += temperature - climateBaselineAt(normal, dateKey, getHourInTimezone(times[i], tz));
    count++;
  }
  return count >= MIN_HOURS ? sum / count : null;
}

/** „Ende Dezember“ */
function partOfMonth(dateKey: string): string {
  const day = Number(dateKey.slice(8, 10));
  const month = new Date(`${dateKey}T12:00:00Z`).toLocaleDateString(locale, { month: 'long', timeZone: 'UTC' });
  if (day <= 10) return t`Anfang ${month}`;
  return day <= 20 ? t`Mitte ${month}` : t`Ende ${month}`;
}

/** „Heute ist es 5 Grad wärmer, als es hier Ende Dezember üblich ist.“ */
export function climateSentence(delta: number | null, day: NoteDay): string | null {
  if (delta === null || Math.abs(delta) < CLIMATE_MIN_DELTA) return null;
  const degrees = Math.round(Math.abs(delta));
  const season = partOfMonth(day.dateKey);
  if (!day.tomorrow) {
    return delta > 0
      ? t`Heute ist es ${degrees} Grad wärmer, als es hier ${season} üblich ist.`
      : t`Heute ist es ${degrees} Grad kälter, als es hier ${season} üblich ist.`;
  }
  return delta > 0
    ? t`Morgen wird es ${degrees} Grad wärmer, als es hier ${season} üblich ist.`
    : t`Morgen wird es ${degrees} Grad kälter, als es hier ${season} üblich ist.`;
}

// ---- Changed forecast ----

export interface DayHighShift {
  /** High according to the latest run */
  now: number;
  /** High according to the run from a day ago */
  before: number;
}

/**
 * Highs per calendar day from hourly values: the API only knows the previous run by the hour.
 * Days with missing hours in one of the two series are dropped, otherwise different
 * parts of the day would be compared.
 */
export function dayHighShifts(
  unixTimes: readonly number[],
  now: readonly (number | null)[],
  before: readonly (number | null)[],
  timezone: string,
): Map<string, DayHighShift> {
  const days = new Map<string, DayHighShift & { hours: number }>();
  for (let i = 0; i < unixTimes.length; i++) {
    const a = now[i];
    const b = before[i];
    if (typeof a !== 'number' || typeof b !== 'number') continue;
    const key = getDateKeyInTimezone(new Date(unixTimes[i] * 1000), timezone);
    const day = days.get(key);
    if (!day) days.set(key, { now: a, before: b, hours: 1 });
    else {
      day.now = Math.max(day.now, a);
      day.before = Math.max(day.before, b);
      day.hours++;
    }
  }
  const result = new Map<string, DayHighShift>();
  for (const [key, day] of days) {
    if (day.hours >= MIN_HOURS) result.set(key, { now: day.now, before: day.before });
  }
  return result;
}

/**
 * "Die Prognose für heute wurde um 3 Grad gesenkt." Without degree numbers, because the page shows the
 * mean of several models, and without "gestern": right next to it is the comparison of the days.
 */
export function shiftSentence(shift: DayHighShift | undefined, day: NoteDay): string | null {
  if (!shift) return null;
  const delta = shift.now - shift.before;
  if (Math.abs(delta) < SHIFT_MIN_DELTA) return null;
  const degrees = Math.round(Math.abs(delta));
  if (!day.tomorrow) {
    return delta > 0 ? t`Die Prognose für heute wurde um ${degrees} Grad angehoben.` : t`Die Prognose für heute wurde um ${degrees} Grad gesenkt.`;
  }
  return delta > 0 ? t`Die Prognose für morgen wurde um ${degrees} Grad angehoben.` : t`Die Prognose für morgen wurde um ${degrees} Grad gesenkt.`;
}

/** Highs from the latest run and the one from a day ago; null on errors. */
export function fetchDayHighShifts(
  lat: number,
  lon: number,
  timezone: string,
  fetcher: typeof fetch = (...args) => fetch(...args),
): Promise<Map<string, DayHighShift> | null> {
  return shareInFlight(`previous-runs:${lat.toFixed(3)},${lon.toFixed(3)}`, async () => {
    try {
      const params = new URLSearchParams({
        latitude: lat.toFixed(3),
        longitude: lon.toFixed(3),
        hourly: 'temperature_2m,temperature_2m_previous_day1',
        forecast_days: '2',
        timezone,
        timeformat: 'unixtime',
      });
      const response = await fetcher(`https://previous-runs-api.open-meteo.com/v1/forecast?${params}`);
      if (!response.ok) return null;
      const { hourly } = await response.json();
      return dayHighShifts(
        hourly?.time ?? [],
        hourly?.temperature_2m ?? [],
        hourly?.temperature_2m_previous_day1 ?? [],
        timezone,
      );
    } catch {
      return null;
    }
  });
}
