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
  if (meters < FOG_M) return 'Nebel';
  if (meters < HAZE_M) return 'dunstig';
  return meters < CLEAR_VIEW_M ? 'gute Sicht' : 'sehr klare Luft';
}

function skyWord(cover: number): string {
  if (cover < 15) return 'klarer Himmel';
  if (cover < 45) return 'einzelne Wolken';
  if (cover < 85) return 'viele Wolken';
  return 'bedeckt';
}

/** Values of now and today that have no tile of their own; what is missing is missing here too. */
export function nowDetails(weatherData: WeatherData, hourIndex: number, dayIndex: number): TodayDetail[] {
  const details: TodayDetail[] = [];
  const now = buildConditions(weatherData, weatherData.current, hourIndex);

  if (hourIndex >= 0) {
    const visibility = finiteOrNull(weatherData.hourly.visibility?.[hourIndex]);
    if (visibility !== null) {
      details.push({ label: 'Sicht', value: formatVisibility(visibility), sub: visibilityWord(visibility) });
    }
  }
  const cover = finiteOrNull(now.cloudCover);
  if (cover !== null) {
    details.push({ label: 'Bewölkung', value: `${Math.round(cover)} %`, sub: skyWord(cover) });
  }

  // Only with the sun mix: without it the daily list shows the consensus and here the model would be shown
  const sun = weatherData.sunshine ? finiteOrNull(computeDailySunshineHours(weatherData)[dayIndex]) : null;
  if (sun !== null) {
    const measured = weatherData.sunshine?.observedTodaySeconds;
    details.push({
      label: 'Sonne heute',
      value: `${formatDecimal(sun)} Std.`,
      ...(measured != null ? { sub: `bisher ${formatDecimal(measured / 3600)} gemessen` } : {}),
    });
  }

  const storm = getThunderstormRisk(now.cape, now.liftedIndex, now.thunderstormProbability);
  if (storm.risk !== 'minimal') details.push({ label: 'Gewitterrisiko', value: storm.label });
  return details;
}
