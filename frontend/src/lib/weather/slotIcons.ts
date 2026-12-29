import type { WeatherData, WeatherIconParams } from './types';
import { getWeatherIconPng, hourAlertParams } from './icons';
import { hourSkyCloud, quarterSunFraction, skyCloudCover } from './sunshine';
import { finiteOrNull, getCurrentSlotIndex } from './utils';

/**
 * Icon of an hour or quarter hour. Weather page, dashboard and shared image calculate
 * here, so the same hour carries the same icon everywhere. Whoever shows other values (such
 * as the measurement of the current quarter hour) passes exactly those as `overrides`, together
 * with `slotPrecipProbability` for their amount.
 */

const HOUR_MS = 3600_000;
const QUARTER_MS = 900_000;

/** From this amount (mm per slot) the icon of an hour shows precipitation. */
export const SLOT_WET_MM = 0.05;

/**
 * Within a time slot the amount decides about rain or snow in the icon, not
 * the rain risk. The two often contradict each other (seen in Bergen: eleven hours with
 * 0.0 mm at 60 to 100 % risk, then 1.0 mm at 47 %); with the risk as the threshold,
 * heavy rain stood over dry hours and a cloud over the wet one. This way
 * the icon matches the amount next to it and the text. For days the risk remains the threshold.
 */
export function slotPrecipProbability(...amounts: Array<number | null | undefined>): number {
  let wettest = 0;
  for (const amount of amounts) {
    if (typeof amount === 'number' && Number.isFinite(amount) && amount > wettest) wettest = amount;
  }
  return wettest >= SLOT_WET_MM ? 100 : 0;
}

/**
 * Highest lightning potential of the quarter hours from `start` over `spanMs`. Only the
 * 15-minute values have it, and they reach only a few days ahead: if no
 * quarter hour lies in the slot, there is no value (not that of the last known one).
 */
export function lightningPotentialIn(weatherData: WeatherData, start: Date, spanMs: number): number | null {
  const m = weatherData.minutely15;
  const values = m?.lightningPotential;
  if (!m?.time?.length || !values) return null;
  const from = start.getTime();
  const to = from + spanMs;
  let peak: number | null = null;
  for (let i = Math.max(0, getCurrentSlotIndex(m.time, start)); i < m.time.length; i++) {
    const t = m.time[i].getTime();
    if (t >= to) break;
    if (t < from) continue;
    const v = finiteOrNull(values[i]);
    if (v !== null && (peak === null || v > peak)) peak = v;
  }
  return peak;
}

/** Lightning potential of the quarter hour in which `time` lies. */
export function lightningPotentialAt(weatherData: WeatherData, time: Date): number | null {
  const m = weatherData.minutely15;
  if (!m?.time?.length || !m.lightningPotential) return null;
  const i = getCurrentSlotIndex(m.time, time);
  if (i < 0) return null;
  const offset = time.getTime() - m.time[i].getTime();
  return offset >= 0 && offset < QUARTER_MS ? finiteOrNull(m.lightningPotential[i]) : null;
}

/** All values from which the icon of hour `i` is made. */
export function hourIconParams(weatherData: WeatherData, i: number): WeatherIconParams {
  const h = weatherData.hourly;
  const at = (arr: ArrayLike<number> | null | undefined) => (i >= 0 ? finiteOrNull(arr?.[i]) : null);
  const dayFlag = at(h.isDay);
  const isDay = dayFlag === null ? weatherData.current.isDay : dayFlag === 1;
  const time = i >= 0 ? h.time?.[i] : undefined;
  const precipitation = at(h.precipitation) ?? 0;
  const rain = at(h.rain) ?? 0;
  const showers = at(h.showers) ?? 0;
  const snowfall = at(h.snowfall) ?? 0;
  return {
    isDay,
    cloudCover: hourSkyCloud(weatherData, i, isDay),
    precipitation,
    precipitationProbability: slotPrecipProbability(precipitation, rain + showers + snowfall),
    rain,
    showers,
    snowfall,
    temperature: at(h.temperature),
    weatherCode: at(h.weatherCode),
    ...hourAlertParams(weatherData, i),
    lightningPotential: time ? lightningPotentialIn(weatherData, time, HOUR_MS) : null,
    assumeUnknownSnow: true,
  };
}

export function getHourIcon(
  weatherData: WeatherData,
  i: number,
  overrides: Partial<WeatherIconParams> = {},
): string {
  return getWeatherIconPng({ ...hourIconParams(weatherData, i), ...overrides });
}

/**
 * All values for the icon of quarter hour `i`. Precipitation, gusts and lightning potential
 * come from the quarter hour, cloud cover, visibility and thunderstorm values from its hour.
 */
export function quarterIconParams(weatherData: WeatherData, i: number): WeatherIconParams {
  const m = weatherData.minutely15;
  const at = (arr: ArrayLike<number> | null | undefined) => (i >= 0 ? finiteOrNull(arr?.[i]) : null);
  const time = m && i >= 0 ? m.time[i] : undefined;
  const hourIndex = time ? getCurrentSlotIndex(weatherData.hourly?.time, time) : -1;
  const hour = hourAlertParams(weatherData, hourIndex);
  const dayFlag = at(m?.isDay);
  const isDay = dayFlag === null ? weatherData.current.isDay : dayFlag === 1;
  const rawCloud =
    (hourIndex >= 0 ? finiteOrNull(weatherData.hourly.cloudCover?.[hourIndex]) : null) ??
    weatherData.current.cloudCover;
  const precipitation = at(m?.precipitation) ?? 0;
  const rain = at(m?.rain) ?? precipitation;
  const snowfall = at(m?.snowfall) ?? 0;
  return {
    isDay,
    cloudCover: skyCloudCover(rawCloud, isDay ? quarterSunFraction(weatherData, i) : null),
    precipitation,
    precipitationProbability: slotPrecipProbability(precipitation, rain + snowfall),
    rain,
    snowfall,
    temperature: at(m?.temperature),
    weatherCode: at(m?.weatherCode),
    ...hour,
    windSpeed: at(m?.windSpeed) ?? hour.windSpeed,
    windGusts: at(m?.windGusts) ?? hour.windGusts,
    lightningPotential: at(m?.lightningPotential),
    assumeUnknownSnow: true,
  };
}

export function getQuarterIcon(
  weatherData: WeatherData,
  i: number,
  overrides: Partial<WeatherIconParams> = {},
): string {
  return getWeatherIconPng({ ...quarterIconParams(weatherData, i), ...overrides });
}
