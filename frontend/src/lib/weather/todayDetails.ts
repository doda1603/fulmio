import { t } from '@lingui/core/macro';
import { percent } from '../i18n/format';
import { getThunderstormRisk } from './astronomy';
import { buildConditions } from './currentConditions';
import { computeDailySunshineHours } from './dailyIcons';
import type { WeatherData } from './types';
import { finiteOrNull, formatDecimal, formatVisibility } from './utils';

export interface TodayDetail {
  label: string;
  value: string;
  sub?: string;
}

/** From here on you can see so far that the exact number says nothing anymore */
const CLEAR_VIEW_M = 20_000;
const HAZE_M = 4_000;
const FOG_M = 1_000;

function visibilityWord(meters: number): string {
  if (meters < FOG_M) return t`Nebel`;
  if (meters < HAZE_M) return t`dunstig`;
  return meters < CLEAR_VIEW_M ? t`gute Sicht` : t`sehr klare Luft`;
}

function skyWord(cover: number): string {
  if (cover < 15) return t`klarer Himmel`;
  if (cover < 45) return t`einzelne Wolken`;
  if (cover < 85) return t`viele Wolken`;
  return t`bedeckt`;
}

/** Values of now and today that have no tile of their own; what is missing is missing here too. */
export function nowDetails(weatherData: WeatherData, hourIndex: number, dayIndex: number): TodayDetail[] {
  const details: TodayDetail[] = [];
  const now = buildConditions(weatherData, weatherData.current, hourIndex);

  if (hourIndex >= 0) {
    const visibility = finiteOrNull(weatherData.hourly.visibility?.[hourIndex]);
    if (visibility !== null) {
      details.push({ label: t`Sicht`, value: formatVisibility(visibility), sub: visibilityWord(visibility) });
    }
  }
  const cover = finiteOrNull(now.cloudCover);
  if (cover !== null) {
    details.push({ label: t`Bewölkung`, value: percent(Math.round(cover)), sub: skyWord(cover) });
  }

  // Only with the sun mix: without it the daily list shows the consensus and here the model would be shown
  const sun = weatherData.sunshine ? finiteOrNull(computeDailySunshineHours(weatherData)[dayIndex]) : null;
  if (sun !== null) {
    const measured = weatherData.sunshine?.observedTodaySeconds;
    details.push({
      label: t`Sonne heute`,
      value: t`${formatDecimal(sun)} Std.`,
      ...(measured != null ? { sub: t`bisher ${formatDecimal(measured / 3600)} gemessen` } : {}),
    });
  }

  const storm = getThunderstormRisk(now.cape, now.liftedIndex, now.thunderstormProbability);
  if (storm.risk !== 'minimal') details.push({ label: t`Gewitterrisiko`, value: storm.label });
  return details;
}
