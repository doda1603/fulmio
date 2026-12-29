import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { percent, hourTime } from '../i18n/format';
import type { IconName } from '../icons/glyphs';
import type { ConsensusData } from '../weatherService';
import { overlayNowcastOnSnapshot } from './applyRadarNowcast';
import { getFeelsLikeTemperature, getMoonPhase } from './astronomy';
import { buildConditions } from './currentConditions';
import { formatPrecipAmount } from './precipKind';
import { buildHourlyOnly } from './hourlyMiniTimeline';
import { buildDayRows, mergeConsensusDaily } from './simpleForecast';
import { withConsensusHours } from './simpleHours';
import { celestialPosition, skySceneFor, type CelestialPosition, type SkyScene } from './skyScene';
import type { WeatherData } from './types';
import { finiteOrNull, formatTime, getHourInTimezone, weatherIconSrc } from './utils';
import { buildVirtualCurrent, getSelectedDayIndex, resolveHourIndexForSlot } from './virtualCurrent';

// "Teilen als Bild": content of the weather image for now. It is drawn in
// shareCardCanvas.ts, only values and texts are here.

/** The curve shows this many hours, every third one is labeled */
const CURVE_HOURS = 12;
const LABEL_EVERY = 3;
/** The curve spans at least this many °C, otherwise half a degree would look like a plunge */
const CURVE_MIN_RANGE = 4;
const DAYS_SHOWN = 3;

export interface ShareCardFact {
  icon: IconName;
  text: string;
}

export interface ShareCardHour {
  /** Position in the curve: x from 0 (now) to 1, y from 0 (top, warm) to 1 */
  x: number;
  y: number;
  /** Only labeled points carry text: "Jetzt" or "21 Uhr" */
  label: string | null;
  temperature: number;
}

export interface ShareCardDay {
  label: string;
  /** Image path of the weather icon */
  icon: string;
  /** „9° / 3°“ */
  range: string;
}

export interface ShareCard {
  place: string;
  /** "Samstag, 14. November · 20:05", time at the place */
  dateLine: string;
  temperature: number;
  /** Image path of the weather icon */
  icon: string;
  /** „Bedeckt, gefühlt 5°“ */
  conditionLine: string;
  /** High, low, rain risk, wind */
  facts: ShareCardFact[];
  /** Empty if there are too few hourly values */
  hours: ShareCardHour[];
  days: ShareCardDay[];
  scene: SkyScene;
  celestial: CelestialPosition;
  moon: { illumination: number; waxing: boolean };
  /** Text for the preview and screen readers */
  alt: string;
  fileName: string;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "−3°" with a real minus sign */
const degrees = (value: number) => `${Math.round(value)}°`.replace('-', '−');

/** „wetter-koeln-bonn.jpg“ */
export function shareFileName(place: string): string {
  const slug = place
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `${t({ message: 'wetter', context: 'file name' })}-${slug}.jpg` : `${t({ message: 'wetter', context: 'file name' })}.jpg`;
}

function buildHours(weatherData: WeatherData, now: Date, currentTemperature: number): ShareCardHour[] {
  const points = buildHourlyOnly(weatherData, CURVE_HOURS + 1, now);
  if (points.length < 4) return [];
  const first = points[0].index;
  // The first point is "now" and carries the value of the big number
  const temps = points.map((p, i) => (i === 0 ? currentTemperature : p.temperature));
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const range = Math.max(hi - lo, CURVE_MIN_RANGE);
  const mid = (hi + lo) / 2;
  const tz = weatherData.location.timezone;

  return points.map((p, i) => {
    const offset = p.index - first;
    const labelled = offset % LABEL_EVERY === 0;
    return {
      x: offset / CURVE_HOURS,
      y: 0.5 - (temps[i] - mid) / range,
      label: !labelled ? null : i === 0 ? t`Jetzt` : hourTime(getHourInTimezone(p.time, tz)),
      temperature: Math.round(temps[i]),
    };
  });
}

/**
 * Content of the image for the time `now`. With `consensus`, high, low, rain risk and the days
 * come from the consensus as on the weather page, otherwise from the model.
 * With `consensusHourly` the curve takes the same hours as the hour strip there.
 */
export function buildShareCard(
  weatherData: WeatherData,
  consensus: ConsensusData | null = null,
  now: Date = new Date(),
  consensusHourly: WeatherData | null = null,
): ShareCard {
  const tz = weatherData.location.timezone;
  const place = weatherData.location.name?.trim() || t`Wetter`;
  const dailyData = mergeConsensusDaily(weatherData, consensus);

  const hourIndex = resolveHourIndexForSlot(weatherData, null, now);
  const dayIndex = getSelectedDayIndex(weatherData, hourIndex);
  const current = overlayNowcastOnSnapshot(weatherData, buildVirtualCurrent(weatherData, null), now);
  const conditions = buildConditions(weatherData, current, hourIndex);
  const feels = Math.round(
    getFeelsLikeTemperature(current.temperature, current.windSpeed, current.humidity).feelsLike,
  );
  const temperature = Math.round(current.temperature);
  const description = capitalize(conditions.description.trim());

  const facts: ShareCardFact[] = [];
  const high = finiteOrNull(dailyData.daily.temperatureMax?.[dayIndex]);
  const low = finiteOrNull(dailyData.daily.temperatureMin?.[dayIndex]);
  const rain = finiteOrNull(dailyData.daily.precipitationProbabilityMax?.[dayIndex]);
  const wind = finiteOrNull(current.windSpeed);
  if (high !== null) facts.push({ icon: 'arrow-up', text: degrees(high) });
  if (low !== null) facts.push({ icon: 'arrow-down', text: degrees(low) });
  // Rain risk and, if there is any, the amount for the day
  const amount = formatPrecipAmount(finiteOrNull(dailyData.daily.precipitationSum?.[dayIndex]));
  if (rain !== null) facts.push({ icon: 'drop', text: amount ? `${percent(Math.round(rain))} · ${amount}` : percent(Math.round(rain)) });
  else if (amount) facts.push({ icon: 'drop', text: amount });
  if (wind !== null) facts.push({ icon: 'wind', text: `${Math.round(wind)} km/h` });

  const days = buildDayRows(dailyData, now, consensus)
    .filter((row) => !row.isToday)
    .slice(0, DAYS_SHOWN)
    .map((row) => ({
      label: row.label,
      icon: weatherIconSrc(row.icon, 'sky'),
      range:
        row.tempMin === null
          ? degrees(row.tempMax ?? 0)
          : `${degrees(row.tempMax ?? 0)} / ${degrees(row.tempMin)}`,
    }));

  const moonPhase = getMoonPhase(now);
  const dateLine = `${now.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: tz,
  })} · ${formatTime(now, tz)}`;

  return {
    place,
    dateLine,
    temperature,
    icon: weatherIconSrc(conditions.icon, 'sky'),
    conditionLine: t`${description}, gefühlt ${degrees(feels)}`,
    facts,
    hours: buildHours(withConsensusHours(weatherData, consensusHourly, hourIndex), now, current.temperature),
    days,
    scene: skySceneFor(weatherData, current, conditions, hourIndex, dayIndex),
    celestial: celestialPosition(
      now,
      weatherData.daily.sunrise?.[dayIndex] ?? null,
      weatherData.daily.sunset?.[dayIndex] ?? null,
      conditions.isDay,
    ),
    moon: { illumination: moonPhase.illumination, waxing: moonPhase.isWaxing },
    alt: t`Wetterbild für ${place}: ${temperature} Grad, ${description}, gefühlt ${feels} Grad`,
    fileName: shareFileName(weatherData.location.name?.trim() ?? ''),
  };
}
