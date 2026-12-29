import type { WeatherData } from './types';
import { overlayNowcastOnSnapshot } from './applyRadarNowcast';
import { fogVisibilityAt, getWeatherIconPng } from './icons';
import { getWeatherDescription } from './descriptions';
import { lightningPotentialAt, slotPrecipProbability } from './slotIcons';
import { hourSunFraction, nowSunFraction, skyCloudCover } from './sunshine';
import { finiteOrNull, getCurrentSlotIndex } from './utils';

/** State of a point in time for hero icon, description and background. */
export interface Conditions {
  isDay: boolean;
  cloudCover: number;
  precipitation: number;
  precipitationProbability: number | null;
  thunderstormProbability: number | null;
  lightningPotential: number | null;
  cape: number | null;
  liftedIndex: number | null;
  icon: string;
  description: string;
}

/**
 * Cloud cover of the hour, matching the sun during the day (`skyCloudCover`): near the
 * last satellite measurement its sunshine share, otherwise that of the hour in the mix.
 */
function effectiveCloudCover(
  weatherData: WeatherData,
  snapshot: WeatherData['current'],
  hourIndex: number,
  isDay: boolean,
): number {
  const raw = hourIndex >= 0 ? weatherData.hourly.cloudCover?.[hourIndex] : undefined;
  const cloud = typeof raw === 'number' && Number.isFinite(raw) ? raw : weatherData.current.cloudCover;
  if (!isDay) return Number.isFinite(cloud) ? Math.max(0, Math.min(100, cloud)) : 0;
  const sun =
    nowSunFraction(weatherData, snapshot.time) ?? (hourIndex >= 0 ? hourSunFraction(weatherData, hourIndex) : null);
  return skyCloudCover(cloud, sun);
}

/**
 * Icon and plain text for a point in time. `snapshot` is the current value (overlaid with
 * the radar where applicable), `hourIndex` the matching hour for
 * cloud cover, rain risk and thunderstorm parameters.
 */
export function buildConditions(
  weatherData: WeatherData,
  snapshot: WeatherData['current'],
  hourIndex: number,
): Conditions {
  const h = weatherData.hourly;
  const at = (arr: ArrayLike<number> | null | undefined) =>
    hourIndex >= 0 ? finiteOrNull(arr?.[hourIndex]) : null;

  const isDayFlag = at(h.isDay);
  const isDay = isDayFlag === null ? snapshot.isDay : isDayFlag === 1;
  const conditions = {
    isDay,
    cloudCover: effectiveCloudCover(weatherData, snapshot, hourIndex, isDay),
    precipitation: snapshot.precipitation,
    precipitationProbability: at(h.precipitationProbability),
    thunderstormProbability: at(h.thunderstormProbability),
    lightningPotential: lightningPotentialAt(weatherData, snapshot.time),
    cape: at(h.cape),
    liftedIndex: at(h.liftedIndex),
  };

  const params = {
    ...conditions,
    rain: snapshot.rain,
    showers: snapshot.showers,
    snowfall: snapshot.snowfall,
    temperature: snapshot.temperature,
    weatherCode: snapshot.weatherCode,
    windSpeed: snapshot.windSpeed,
    // Some models provide no gusts (ECMWF AIFS), then the hour applies, for example from the consensus
    windGusts: finiteOrNull(snapshot.windGusts) ?? at(h.windGusts),
    visibility: fogVisibilityAt(weatherData, hourIndex),
  };

  return {
    ...conditions,
    // In the icon the amount decides, see `slotPrecipProbability`
    icon: getWeatherIconPng({
      ...params,
      assumeUnknownSnow: true,
      precipitationProbability: slotPrecipProbability(
        snapshot.precipitation,
        snapshot.rain + snapshot.showers + snapshot.snowfall,
      ),
    }),
    description: getWeatherDescription({ ...params, includeWindInDescription: false }),
  };
}

/**
 * Icon for "Jetzt" as the current conditions card shows it: from measurement and radar, not from the
 * model hour. The "Jetzt" column of the hour strips uses it too.
 */
export function getNowIcon(weatherData: WeatherData, now: Date = new Date()): string {
  const snapshot = overlayNowcastOnSnapshot(weatherData, weatherData.current, now);
  return buildConditions(weatherData, snapshot, getCurrentSlotIndex(weatherData.hourly?.time, now)).icon;
}
