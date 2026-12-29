import { t } from '@lingui/core/macro';
import { percent } from '../i18n/format';
import type { WeatherData } from './types';
import { getHourIcon } from './slotIcons';
import { describeHour } from './simpleForecast';
import { formatPrecipAmount } from './precipKind';
import { hourSkyCloud } from './sunshine';
import {
  addDaysToDateKey,
  finiteOrNull,
  formatDecimal,
  formatVisibility,
  getHourInTimezone,
  getWindDirection,
  zonedMidnight,
} from './utils';

// Hours of a day in the expanded day of the daily list: a curve with icon, rain and
// wind per hour, and all other values when tapping an hour.

export interface DayHour {
  /** Position in `hourly` of the data the hour comes from */
  index: number;
  time: Date;
  /** Local time, 0–23 */
  hour: number;
  icon: string;
  temperature: number;
  precipitation: number;
  precipProbability: number | null;
  windSpeed: number | null;
  windDirection: number | null;
}

/** All hours of the calendar day that are still to come. Hours without a temperature are missing. */
export function buildDayHours(weatherData: WeatherData, dateKey: string, now: Date): DayHour[] {
  const h = weatherData.hourly;
  const times = h?.time ?? [];
  const tz = weatherData.location.timezone;
  const from = Math.max(zonedMidnight(dateKey, tz).getTime(), now.getTime() + 1);
  const to = zonedMidnight(addDaysToDateKey(dateKey, 1), tz).getTime();
  const hours: DayHour[] = [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i].getTime();
    if (t < from || t >= to) continue;
    const temperature = finiteOrNull(h.temperature?.[i]);
    if (temperature === null) continue;
    hours.push({
      index: i,
      time: times[i],
      hour: getHourInTimezone(times[i], tz),
      icon: getHourIcon(weatherData, i),
      temperature,
      precipitation: finiteOrNull(h.precipitation?.[i]) ?? 0,
      precipProbability: finiteOrNull(h.precipitationProbability?.[i]),
      windSpeed: finiteOrNull(h.windSpeed?.[i]),
      windDirection: finiteOrNull(h.windDirection?.[i]),
    });
  }
  return hours;
}

export interface DayHours {
  /** Data that the `index` of the hours belongs to */
  data: WeatherData;
  hours: DayHour[];
}

/**
 * Hours as in the hour strip in the header (`view`), so that the same hour says the same everywhere.
 * If the view's model does not reach the end of the day, the hours from the
 * consensus (`mixed`) apply, which reaches further.
 */
export function pickDayHours(view: WeatherData, mixed: WeatherData, dateKey: string, now: Date): DayHours {
  const own = buildDayHours(view, dateKey, now);
  if (view === mixed) return { data: view, hours: own };
  const other = buildDayHours(mixed, dateKey, now);
  return other.length > own.length ? { data: mixed, hours: other } : { data: view, hours: own };
}

export interface HourFact {
  label: string;
  value: string;
  sub?: string;
}

/** All values of an hour to look up; whatever the model does not provide is missing. */
export function hourFacts(weatherData: WeatherData, i: number): HourFact[] {
  const h = weatherData.hourly;
  const at = (arr: ArrayLike<number> | null | undefined) => finiteOrNull(arr?.[i]);
  const d = describeHour(weatherData, i);
  const facts: HourFact[] = [];
  const add = (label: string, value: string | null, sub?: string | null) => {
    if (value !== null) facts.push(sub ? { label, value, sub } : { label, value });
  };
  const whole = (value: number | null, unit: string) => (value === null ? null : `${Math.round(value)}${unit}`);
  const share = (value: number | null) => (value === null ? null : percent(Math.round(value)));

  add(t`Gefühlt`, whole(d.feelsLike, '°'));
  const snow = at(h.snowfall);
  add(
    t`Niederschlag`,
    formatPrecipAmount(d.precipitation) ?? '0 mm',
    snow !== null && snow >= 0.1
      ? t`${formatDecimal(snow)} cm Neuschnee`
      : d.precipProbability === null
        ? null
        : t`Risiko ${percent(Math.round(d.precipProbability))}`,
  );
  add(
    t`Wind`,
    d.windSpeed === null
      ? null
      : d.windDirection === null
        ? `${Math.round(d.windSpeed)} km/h`
        : t`${Math.round(d.windSpeed)} km/h aus ${getWindDirection(d.windDirection)}`,
    d.windGusts === null ? null : t`Böen ${Math.round(d.windGusts)} km/h`,
  );
  const dewPoint = at(h.dewPoint);
  add(t`Luftfeuchte`, share(d.humidity), dewPoint === null ? null : t`Taupunkt ${Math.round(dewPoint)}°`);
  if (at(h.cloudCover) !== null) add(t`Bewölkung`, share(hourSkyCloud(weatherData, i)));
  const sun = at(h.sunshineDuration);
  if (sun !== null && at(h.isDay) !== 0) add(t`Sonne`, t`${Math.round(sun / 60)} Min.`);
  const visibility = at(h.visibility);
  add(t`Sicht`, visibility === null ? null : formatVisibility(visibility));
  add(t`Luftdruck`, whole(at(h.surfacePressure), ' hPa'));
  const thunder = at(h.thunderstormProbability);
  if (thunder !== null && thunder >= 10) add(t`Gewitter`, percent(Math.round(thunder)));
  return facts;
}
