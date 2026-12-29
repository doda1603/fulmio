import { locale } from '../i18n/language';
import { t } from '@lingui/core/macro';
import type { WeatherData } from './types';
import { getNowIcon } from './currentConditions';
import { getHourIcon, getQuarterIcon } from './slotIcons';
import { getCurrentSlotIndex } from './utils';

export interface HourlyMiniTimelinePoint {
  source: 'hourly';
  index: number;
  time: Date;
  hourLabel: string;
  temperature: number;
  precipitation: number;
  precipitationProbability: number;
  icon: string;
  isNow: boolean;
}

function getHourLabel(time: Date, timeZone: string, isNow: boolean): string {
  if (isNow) return t`Jetzt`;
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(time);
}

function startIndexAtOrBeforeNow(times: Date[], now: Date): number {
  return Math.max(0, getCurrentSlotIndex(times, now));
}

/** Only hourly values from the current hour on, without 15-minute slots. */
export function buildHourlyOnly(
  weatherData: WeatherData,
  count: number,
  now: Date,
): HourlyMiniTimelinePoint[] {
  const times = weatherData.hourly?.time;
  if (!times?.length) return [];

  const startIdx = startIndexAtOrBeforeNow(times, now);
  const tz = weatherData.location.timezone;
  const points: HourlyMiniTimelinePoint[] = [];

  for (let i = startIdx; i < Math.min(startIdx + count, times.length); i++) {
    const time = times[i];
    const temp = weatherData.hourly.temperature?.[i];
    if (typeof temp !== 'number' || !Number.isFinite(temp)) continue;

    const isNow = i === startIdx;
    const precip = weatherData.hourly.precipitation?.[i] ?? 0;
    points.push({
      source: 'hourly',
      index: i,
      time,
      hourLabel: getHourLabel(time, tz, isNow),
      temperature: Math.round(temp * 10) / 10,
      precipitation: precip,
      precipitationProbability: weatherData.hourly.precipitationProbability?.[i] ?? 0,
      icon: isNow ? getNowIcon(weatherData, now) : getHourIcon(weatherData, i),
      isNow,
    });
  }

  return points;
}
