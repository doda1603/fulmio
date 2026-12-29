import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import type { WeatherData } from './types';
import { getFeelsLikeTemperature } from './astronomy';
import { finiteOrNull, getCurrentSlotIndex, getDateKeyInTimezone, getHourInTimezone } from './utils';
import type { IconName } from '../icons/glyphs';

// "Wann passt es?": finds the best time windows of the coming days for an activity.

export type ActivityId = 'jogging' | 'walk' | 'bike' | 'grill' | 'garden' | 'swim';

export interface Activity {
  id: ActivityId;
  label: string;
  icon: IconName;
  minHours: number;
  /** Feels-like temperature range in which it is fun. */
  minFeels: number;
  maxFeels: number;
  maxGusts: number;
  /** Earliest and latest start hour of the day */
  fromHour: number;
  toHour: number;
  /** Swimming needs sun: cloud cover above this counts as unsuitable. */
  maxCloud?: number;
}

export const ACTIVITIES: Activity[] = [
  { id: 'jogging', label: t`Joggen`, icon: 'person-simple-run', minHours: 1, minFeels: 0, maxFeels: 24, maxGusts: 45, fromHour: 6, toHour: 21 },
  { id: 'walk', label: t`Spaziergang`, icon: 'person-simple-walk', minHours: 2, minFeels: -3, maxFeels: 30, maxGusts: 50, fromHour: 8, toHour: 20 },
  { id: 'bike', label: t`Radtour`, icon: 'bicycle', minHours: 3, minFeels: 8, maxFeels: 30, maxGusts: 35, fromHour: 8, toHour: 20 },
  { id: 'grill', label: t`Grillen`, icon: 'fire', minHours: 3, minFeels: 14, maxFeels: 33, maxGusts: 35, fromHour: 11, toHour: 22 },
  { id: 'garden', label: t`Garten`, icon: 'plant', minHours: 2, minFeels: 8, maxFeels: 30, maxGusts: 40, fromHour: 8, toHour: 20 },
  { id: 'swim', label: t`Baden`, icon: 'person-simple-swim', minHours: 2, minFeels: 23, maxFeels: 38, maxGusts: 35, fromHour: 10, toHour: 20, maxCloud: 60 },
];

const SEARCH_DAYS = 7;
const MAX_RESULTS = 3;
const DRY_MM = 0.1;
const DRY_PROBABILITY = 35;
/** From here on there may be thunderstorms. */
const THUNDER_CODE = 95;

export interface ActivityWindow {
  start: Date;
  /** End of the window (end of the last suitable hour) */
  end: Date;
  dateKey: string;
  score: number;
  /** Average feels-like temperature */
  feelsLike: number;
  /** Highest rain probability in the window */
  rainChance: number;
}

/** Rating of an hour, 0 means: does not fit. */
function hourScore(weatherData: WeatherData, i: number, activity: Activity): { score: number; feelsLike: number; rainChance: number } {
  const h = weatherData.hourly;
  const none = { score: 0, feelsLike: 0, rainChance: 0 };
  const temperature = finiteOrNull(h.temperature?.[i]);
  if (temperature === null) return none;

  const hour = getHourInTimezone(h.time[i], weatherData.location.timezone);
  if (hour < activity.fromHour || hour > activity.toHour) return none;

  const rainChance = finiteOrNull(h.precipitationProbability?.[i]) ?? 0;
  const rain = finiteOrNull(h.precipitation?.[i]) ?? 0;
  if (rain >= DRY_MM || rainChance >= DRY_PROBABILITY) return none;

  const gusts = finiteOrNull(h.windGusts?.[i]) ?? 0;
  if (gusts > activity.maxGusts) return none;

  const weatherCode = finiteOrNull(h.weatherCode?.[i]);
  if (weatherCode !== null && weatherCode >= THUNDER_CODE) return none;

  const cloud = finiteOrNull(h.cloudCover?.[i]) ?? 50;
  if (activity.maxCloud !== undefined && cloud > activity.maxCloud) return none;

  const wind = finiteOrNull(h.windSpeed?.[i]) ?? 0;
  const humidity = finiteOrNull(h.humidity?.[i]) ?? 70;
  const { feelsLike } = getFeelsLikeTemperature(temperature, wind, humidity);
  if (feelsLike < activity.minFeels || feelsLike > activity.maxFeels) return none;

  // The middle of the temperature range is ideal, plus dry, calm and pleasant.
  const middle = (activity.minFeels + activity.maxFeels) / 2;
  const halfRange = (activity.maxFeels - activity.minFeels) / 2;
  const comfort = 1 - Math.abs(feelsLike - middle) / halfRange;
  const score = 40 * comfort + 30 * (1 - rainChance / DRY_PROBABILITY) + 15 * (1 - gusts / activity.maxGusts) + 15 * (1 - cloud / 100);
  return { score: Math.max(1, score), feelsLike, rainChance };
}

/** Best window per day, at most three, sorted by date. */
export function findActivityWindows(weatherData: WeatherData, activity: Activity, now: Date = new Date()): ActivityWindow[] {
  const times = weatherData.hourly?.time ?? [];
  if (times.length === 0) return [];
  const tz = weatherData.location.timezone;
  const start = Math.max(0, getCurrentSlotIndex(times, now));
  const end = Math.min(times.length, start + SEARCH_DAYS * 24);

  const bestPerDay = new Map<string, ActivityWindow>();
  const finish = (from: number, to: number, scores: ReturnType<typeof hourScore>[]) => {
    if (scores.length < activity.minHours) return;
    const n = scores.length;
    const quality = scores.reduce((sum, s) => sum + s.score, 0) / n;
    const window: ActivityWindow = {
      start: times[from],
      end: new Date(times[to].getTime() + 3600_000),
      dateKey: getDateKeyInTimezone(times[from], tz),
      // Longer windows are worth a bit more than short ones of the same quality.
      score: quality + Math.min(n, 6),
      feelsLike: scores.reduce((sum, s) => sum + s.feelsLike, 0) / n,
      rainChance: Math.max(...scores.map((s) => s.rainChance)),
    };
    const known = bestPerDay.get(window.dateKey);
    if (!known || window.score > known.score) bestPerDay.set(window.dateKey, window);
  };

  let runStart = -1;
  let run: ReturnType<typeof hourScore>[] = [];
  for (let i = start; i < end; i++) {
    const hour = hourScore(weatherData, i, activity);
    const sameDay = run.length === 0 || getDateKeyInTimezone(times[i], tz) === getDateKeyInTimezone(times[runStart], tz);
    if (hour.score > 0 && sameDay) {
      if (run.length === 0) runStart = i;
      run.push(hour);
      continue;
    }
    if (run.length > 0) finish(runStart, i - 1, run);
    run = hour.score > 0 ? [hour] : [];
    runStart = hour.score > 0 ? i : -1;
  }
  if (run.length > 0) finish(runStart, end - 1, run);

  return [...bestPerDay.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RESULTS)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** "Heute", "Morgen" or the weekday. */
export function windowDayLabel(window: ActivityWindow, now: Date, tz: string): string {
  const today = getDateKeyInTimezone(now, tz);
  if (window.dateKey === today) return t`Heute`;
  if (window.dateKey === getDateKeyInTimezone(new Date(now.getTime() + 86_400_000), tz)) return t`Morgen`;
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: tz }).format(window.start);
}

export function windowTimeLabel(window: ActivityWindow, tz: string): string {
  const format = (date: Date) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(date);
  const start = format(window.start);
  const end = format(window.end);
  return t`${start}–${end} Uhr`;
}
