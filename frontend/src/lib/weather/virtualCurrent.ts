import type { WeatherData } from './types';
import {
  findDailyIndexByDateKey,
  getCurrentSlotIndex,
  getDateKeyInTimezone,
  getNearestHourlyIndex,
} from './utils';

export type ForecastSlotSource = 'hourly' | 'min15';

export type ForecastSlotSelection = {
  source: ForecastSlotSource;
  index: number;
} | null;

function hourlyNumber(
  arr: Float32Array | null | undefined,
  idx: number,
  fallback: number,
): number {
  const value = arr?.[idx];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isValidSlot(
  weatherData: WeatherData,
  slot: ForecastSlotSelection,
): slot is NonNullable<ForecastSlotSelection> {
  if (!slot) return false;
  if (slot.source === 'min15') {
    const times = weatherData.minutely15?.time;
    return !!times && slot.index >= 0 && slot.index < times.length;
  }
  const times = weatherData.hourly?.time;
  return !!times && slot.index >= 0 && slot.index < times.length;
}

/** Hourly slot containing "now" (last hour with time <= now, 15:40 → 15:00). */
export function getNowHourIndex(weatherData: WeatherData, now: Date = new Date()): number {
  return getCurrentSlotIndex(weatherData.hourly?.time, now);
}

/** Hourly index to display: explicit hourly selection, otherwise the current hour slot. */
export function resolveSelectedHourIndex(
  weatherData: WeatherData,
  selectedHourIndex: number | null | undefined,
  now: Date = new Date(),
): number {
  const times = weatherData.hourly?.time;
  if (
    selectedHourIndex != null &&
    times &&
    selectedHourIndex >= 0 &&
    selectedHourIndex < times.length
  ) {
    return selectedHourIndex;
  }
  return getNowHourIndex(weatherData, now);
}

/** Hourly index matching the selected timeline slot (min15 maps to nearest hour). */
export function resolveHourIndexForSlot(
  weatherData: WeatherData,
  selectedSlot: ForecastSlotSelection,
  now: Date = new Date(),
): number {
  if (selectedSlot?.source === 'hourly' && isValidSlot(weatherData, selectedSlot)) {
    return selectedSlot.index;
  }
  if (selectedSlot?.source === 'min15' && isValidSlot(weatherData, selectedSlot)) {
    const t = weatherData.minutely15?.time?.[selectedSlot.index];
    if (t) return getNearestHourlyIndex(t, weatherData);
  }
  return getNowHourIndex(weatherData, now);
}

/** Daily array index for the selected hour (0 = first forecast day). */
export function getSelectedDayIndex(
  weatherData: WeatherData,
  hourIndex: number,
): number {
  const hourTime = weatherData.hourly?.time?.[hourIndex];
  if (!hourTime || !weatherData.daily?.time?.length) return 0;
  const key = getDateKeyInTimezone(hourTime, weatherData.location.timezone);
  const idx = findDailyIndexByDateKey(weatherData, key);
  return idx >= 0 ? idx : 0;
}

function fromHourly(
  weatherData: WeatherData,
  idx: number,
): WeatherData['current'] {
  const current = weatherData.current;
  const hourly = weatherData.hourly;
  if (idx < 0 || !hourly?.time?.length) return current;

  const isDayFlag = hourly.isDay?.[idx];
  const code = hourly.weatherCode?.[idx];

  return {
    time: hourly.time[idx] ?? current.time,
    temperature: hourlyNumber(hourly.temperature, idx, current.temperature),
    humidity: hourlyNumber(hourly.humidity, idx, current.humidity),
    isDay: typeof isDayFlag === 'number' ? isDayFlag === 1 : current.isDay,
    precipitation: hourlyNumber(hourly.precipitation, idx, current.precipitation),
    rain: hourlyNumber(hourly.rain, idx, current.rain),
    showers: hourlyNumber(hourly.showers, idx, current.showers),
    snowfall: hourlyNumber(hourly.snowfall, idx, current.snowfall),
    cloudCover: hourlyNumber(hourly.cloudCover, idx, current.cloudCover),
    windSpeed: hourlyNumber(hourly.windSpeed, idx, current.windSpeed),
    windDirection: hourlyNumber(hourly.windDirection, idx, current.windDirection),
    windGusts: hourlyNumber(hourly.windGusts, idx, current.windGusts),
    surfacePressure: hourlyNumber(
      hourly.surfacePressure,
      idx,
      current.surfacePressure,
    ),
    weatherCode:
      typeof code === 'number' && Number.isFinite(code) ? code : current.weatherCode,
  };
}

function fromMinutely15(
  weatherData: WeatherData,
  idx: number,
): WeatherData['current'] {
  const current = weatherData.current;
  const m = weatherData.minutely15;
  if (!m?.time?.length || idx < 0 || idx >= m.time.length) return current;

  const nearestHour = getNearestHourlyIndex(m.time[idx], weatherData);
  const hourlyBase = fromHourly(weatherData, nearestHour);
  const isDayFlag = m.isDay?.[idx];
  const code = m.weatherCode?.[idx];
  const precip = hourlyNumber(m.precipitation, idx, hourlyBase.precipitation);
  const rain = hourlyNumber(m.rain, idx, precip);
  const snow = hourlyNumber(m.snowfall, idx, hourlyBase.snowfall);

  return {
    ...hourlyBase,
    time: m.time[idx],
    temperature: hourlyNumber(m.temperature, idx, hourlyBase.temperature),
    humidity: hourlyNumber(m.humidity, idx, hourlyBase.humidity),
    isDay: typeof isDayFlag === 'number' ? isDayFlag === 1 : hourlyBase.isDay,
    precipitation: precip,
    rain,
    showers: 0,
    snowfall: snow,
    windSpeed: hourlyNumber(m.windSpeed, idx, hourlyBase.windSpeed),
    windDirection: hourlyNumber(m.windDirection, idx, hourlyBase.windDirection),
    windGusts: hourlyNumber(m.windGusts, idx, hourlyBase.windGusts),
    weatherCode:
      typeof code === 'number' && Number.isFinite(code) ? code : hourlyBase.weatherCode,
  };
}

/**
 * Current-like snapshot for a forecast slot so the hero, gradient, and
 * weather effects can follow the timeline scrubber.
 */
export function buildVirtualCurrent(
  weatherData: WeatherData,
  selectedSlot: ForecastSlotSelection,
): WeatherData['current'] {
  if (selectedSlot?.source === 'min15' && isValidSlot(weatherData, selectedSlot)) {
    return fromMinutely15(weatherData, selectedSlot.index);
  }
  if (selectedSlot?.source === 'hourly' && isValidSlot(weatherData, selectedSlot)) {
    return fromHourly(weatherData, selectedSlot.index);
  }
  return weatherData.current;
}

const QUARTER_MS = 15 * 60_000;

/**
 * "Jetzt" from the forecast when `current` is from earlier: from the current quarter hour,
 * otherwise from the hour. Amounts are meant for 15 minutes as in `current`, so the hour counts
 * as a quarter.
 */
export function currentFromForecast(weatherData: WeatherData, now: Date): WeatherData['current'] {
  const quarters = weatherData.minutely15?.time;
  const q = getCurrentSlotIndex(quarters, now);
  const started = q >= 0 ? now.getTime() - quarters![q].getTime() : -1;
  if (started >= 0 && started < QUARTER_MS && Number.isFinite(weatherData.minutely15?.temperature?.[q])) {
    return fromMinutely15(weatherData, q);
  }
  const hour = fromHourly(weatherData, getNowHourIndex(weatherData, now));
  return {
    ...hour,
    precipitation: hour.precipitation / 4,
    rain: hour.rain / 4,
    showers: hour.showers / 4,
    snowfall: hour.snowfall / 4,
  };
}

export function isSevereWeatherMode(weatherData: WeatherData): boolean {
  return (weatherData.hazards ?? []).some((h) => h.level === 'warning');
}

const HALF_HOUR_MS = 30 * 60_000;
