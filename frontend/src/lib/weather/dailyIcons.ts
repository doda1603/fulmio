import type { WeatherData, WeatherIconParams } from './types';
import type { ConsensusDayData } from '../weatherService';
import {
  computeCloudCoverFromSunshine,
  estimateDaylightHours,
  getSunshineRatio,
  fogVisibilityAt,
  getWeatherIconPng,
  isAlertIcon,
  isStormWind,
  isThunderLikely,
} from './icons';
import { hourSunFraction, skyCloudCover } from './sunshine';
import { getDailyDayRange } from './utils';

/** Sunshine hours of a day from cloud cover and day/night of the hourly values. */
function computeSunshineFromHourly(weatherData: WeatherData, index: number): number {
  const dayRange = getDailyDayRange(weatherData, index);
  if (!weatherData?.hourly?.time?.length || !dayRange) {
    return 0;
  }

  const { start: dayStart, end: dayEnd } = dayRange;
  const hourlyTimes = weatherData.hourly.time;
  const cloudCover = weatherData.hourly.cloudCover;
  const isDay = weatherData.hourly.isDay;

  let totalHours = 0;

  for (let i = 0; i < hourlyTimes.length; i++) {
    const timestamp = hourlyTimes[i];
    if (timestamp < dayStart || timestamp > dayEnd) {
      continue;
    }

    const nextTimestamp =
      i + 1 < hourlyTimes.length
        ? hourlyTimes[i + 1]
        : new Date(timestamp.getTime() + 60 * 60 * 1000);
    const deltaHours = Math.max(
      0,
      (nextTimestamp.getTime() - timestamp.getTime()) / (60 * 60 * 1000),
    );

    if (isDay?.[i] !== 1) {
      continue;
    }

    const cloud = cloudCover?.[i] ?? 100;
    totalHours += Math.max(0, 1 - cloud / 100) * deltaHours;
  }

  return totalHours;
}

/** Day length in hours: model value, otherwise estimated astronomically. */
export function getDaylightHours(weatherData: WeatherData, index: number): number {
  const dlArr = weatherData.daily.daylightDuration;
  const dlSec = dlArr && dlArr.length > index ? Number(dlArr[index]) : NaN;
  return Number.isFinite(dlSec)
    ? dlSec / 3600
    : estimateDaylightHours(weatherData.location.latitude, weatherData.daily.time[index]);
}

/**
 * Sunshine hours per day: with the sunshine mix (`applySunshine`) its value, otherwise that
 * of the model; without both, estimated from the hourly values.
 */
export function computeDailySunshineHours(weatherData: WeatherData): number[] {
  const sunshineSeconds = weatherData?.daily?.sunshineDuration
    ? Array.from(weatherData.daily.sunshineDuration, (value) => Number(value))
    : [];

  return (weatherData?.daily?.time || []).map((_time: Date, index: number) => {
    const seconds = sunshineSeconds[index];
    if (Number.isFinite(seconds)) {
      return seconds / 3600;
    }

    const hasHourly =
      weatherData?.hourly?.time?.length &&
      weatherData.hourly.cloudCover &&
      weatherData.hourly.isDay;
    return hasHourly ? computeSunshineFromHourly(weatherData, index) : 0;
  });
}

/**
 * Cloud cover of a day (mean of the daylight hours, with the sunshine mix matching the
 * sun per hour, see `skyCloudCover`). On sunny, dry days it is
 * capped so that the day icon does not look gloomier than the sunshine hours.
 */
export function computeDailyCloudCover(
  weatherData: WeatherData,
  index: number,
  sunshine: number | null,
): number {
  const dayRange = getDailyDayRange(weatherData, index);
  if (!weatherData?.hourly?.time?.length || !dayRange) {
    return 0;
  }

  const { start: dayStart, end: dayEnd } = dayRange;
  const hourlyTimes = weatherData.hourly.time;
  const cloudCover = weatherData.hourly.cloudCover;
  if (!cloudCover) {
    return 0;
  }

  let sunSum = 0;
  let sunCount = 0;
  let totalSum = 0;
  let totalCount = 0;

  for (let i = 0; i < hourlyTimes.length; i++) {
    const timestamp = hourlyTimes[i];
    if (timestamp < dayStart || timestamp > dayEnd) {
      continue;
    }

    const value = cloudCover[i];
    if (typeof value !== 'number' || Number.isNaN(value)) {
      continue;
    }

    totalSum += value;
    totalCount++;

    if (weatherData.hourly.isDay?.[i] === 1) {
      sunSum += skyCloudCover(value, hourSunFraction(weatherData, i));
      sunCount++;
    }
  }

  const baseline = totalCount > 0 ? totalSum / totalCount : 0;
  const daylightAverage = sunCount > 0 ? sunSum / sunCount : baseline;
  let constrained = Math.max(0, Math.min(100, daylightAverage));

  const precipitation = weatherData.daily.precipitationSum?.[index] ?? 0;

  if (typeof sunshine === 'number' && sunshine >= 6 && precipitation <= 0.5) {
    const ratio = getSunshineRatio(sunshine, getDaylightHours(weatherData, index));
    constrained = Math.min(constrained, ratio >= 0.75 ? 52 : 62);
  }

  return Number.isFinite(constrained) ? constrained : 0;
}

/** Daily maxima of thunderstorm probability, lightning potential and CAPE, daily minimum of the lifted index. */
export function getDailyThunderParameters(
  weatherData: WeatherData,
  index: number,
): {
  thunderstormProbability: number | null;
  lightningPotential: number | null;
  cape: number | null;
  liftedIndex: number | null;
} {
  const dayRange = getDailyDayRange(weatherData, index);
  if (!weatherData?.hourly?.time?.length || !dayRange) {
    return {
      thunderstormProbability: null,
      lightningPotential: null,
      cape: null,
      liftedIndex: null,
    };
  }

  const { start: dayStart, end: dayEnd } = dayRange;
  const hourlyTimes = weatherData.hourly.time;

  const tspArr = weatherData.hourly.thunderstormProbability;
  const capeArr = weatherData.hourly.cape;
  const liArr = weatherData.hourly.liftedIndex;

  let maxTsp: number | null = null;
  let maxCape: number | null = null;
  let minLi: number | null = null;

  for (let i = 0; i < hourlyTimes.length; i++) {
    const t = hourlyTimes[i];
    if (t < dayStart || t > dayEnd) {
      continue;
    }

    if (tspArr && i < tspArr.length) {
      const v = tspArr[i];
      if (typeof v === 'number' && !Number.isNaN(v)) {
        maxTsp = maxTsp === null ? v : Math.max(maxTsp, v);
      }
    }

    if (capeArr && i < capeArr.length) {
      const v = capeArr[i];
      if (typeof v === 'number' && !Number.isNaN(v)) {
        maxCape = maxCape === null ? v : Math.max(maxCape, v);
      }
    }

    if (liArr && i < liArr.length) {
      const v = liArr[i];
      if (typeof v === 'number' && !Number.isNaN(v)) {
        minLi = minLi === null ? v : Math.min(minLi, v);
      }
    }
  }

  let maxLp: number | null = null;
  const min15 = weatherData.minutely15;
  if (min15 && Array.isArray(min15.time) && min15.lightningPotential instanceof Float32Array) {
    const times = min15.time;
    const lpArr = min15.lightningPotential;
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (t < dayStart || t > dayEnd) {
        continue;
      }
      const raw = lpArr[i];
      if (typeof raw !== 'number' || Number.isNaN(raw)) {
        continue;
      }
      maxLp = maxLp === null ? raw : Math.max(maxLp, raw);
    }
  }

  return {
    thunderstormProbability: maxTsp,
    lightningPotential: maxLp,
    cape: maxCape,
    liftedIndex: minLi,
  };
}

/**
 * Visibility of a day for the day icon: median of the daylight hours. If it is
 * below 1 km, the fog hung around for at least half the day; early fog alone is not enough.
 */
export function getDailyVisibility(weatherData: WeatherData, index: number): number | null {
  const dayRange = getDailyDayRange(weatherData, index);
  const times = weatherData?.hourly?.time;
  if (!times?.length || !weatherData.hourly.visibility || !dayRange) return null;

  const values: number[] = [];
  for (let i = 0; i < times.length; i++) {
    if (times[i] < dayRange.start || times[i] > dayRange.end) continue;
    if (weatherData.hourly.isDay?.[i] !== 1) continue;
    const v = fogVisibilityAt(weatherData, i);
    if (v !== null) values.push(v);
  }
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

/**
 * Does at least one hour of the day show a thunderstorm? The same rule as in the hourly view,
 * so that day and hours match. Mixing daily maxima of CAPE and rain would be too
 * generous: the rain often falls at a different time than the instability.
 */
export function dayHasThunderHour(weatherData: WeatherData, index: number): boolean {
  const dayRange = getDailyDayRange(weatherData, index);
  const h = weatherData?.hourly;
  if (!h?.time?.length || !dayRange) return false;
  const num = (arr: ArrayLike<number> | null | undefined, i: number) => {
    const v = arr?.[i];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };

  for (let i = 0; i < h.time.length; i++) {
    if (h.time[i] < dayRange.start || h.time[i] > dayRange.end) continue;
    if (
      isThunderLikely({
        rain: (num(h.rain, i) ?? 0) + (num(h.showers, i) ?? 0),
        cloudCover: num(h.cloudCover, i) ?? 0,
        thunderstormProbability: num(h.thunderstormProbability, i),
        cape: num(h.cape, i),
        liftedIndex: num(h.liftedIndex, i),
      })
    ) {
      return true;
    }
  }

  // Lightning potential only exists in the 15-minute values
  const lightning = getDailyThunderParameters(weatherData, index).lightningPotential;
  return isThunderLikely({ rain: 0, cloudCover: 0, lightningPotential: lightning });
}

/**
 * What consensus and ensemble know not at all or only smoothed, from the model's values:
 * visibility, thunderstorm hours and the strongest gusts. The gusts of consensus and ensemble are
 * means over many runs and lie below the peaks (seen in Freiburg: model 68,
 * consensus 57 km/h). Without the hourly values, the hours of a day would show a storm and the day would not.
 */
export interface DayIconExtras {
  visibility?: number | null;
  thunder?: boolean;
  windSpeed?: number | null;
  windGusts?: number | null;
}

const finiteNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * Strongest mean wind and strongest gust of a day from the hourly values. These stay
 * with the model even when the daily values are already the consensus (`mergeConsensusDaily`).
 */
export function getDailyPeakWind(
  weatherData: WeatherData,
  index: number,
): { windSpeed: number | null; windGusts: number | null } {
  const dayRange = getDailyDayRange(weatherData, index);
  const h = weatherData?.hourly;
  let windSpeed: number | null = null;
  let windGusts: number | null = null;
  if (h?.time?.length && dayRange) {
    for (let i = 0; i < h.time.length; i++) {
      if (h.time[i] < dayRange.start || h.time[i] > dayRange.end) continue;
      windSpeed = strongest(windSpeed, h.windSpeed?.[i]);
      windGusts = strongest(windGusts, h.windGusts?.[i]);
    }
  }
  return { windSpeed, windGusts };
}

export function getDayIconExtras(weatherData: WeatherData, index: number): DayIconExtras {
  if (index < 0) return {};
  return {
    visibility: getDailyVisibility(weatherData, index),
    thunder: dayHasThunderHour(weatherData, index),
    ...getDailyPeakWind(weatherData, index),
  };
}

function strongest(a: number | null | undefined, b: number | null | undefined): number | null {
  const x = finiteNumber(a);
  const y = finiteNumber(b);
  return x === null ? y : y === null ? x : Math.max(x, y);
}

/**
 * Wind of a day for texts and numbers next to the day icon, by the same rule as there:
 * the stronger of daily value and hours counts. `gusts` is this peak on storm days, otherwise
 * the daily value. Previously "Böen bis 57 km/h" stood next to the storm icon.
 */
export function getDayWind(weatherData: WeatherData, index: number): { storm: boolean; gusts: number | null } {
  const daily = finiteNumber(weatherData.daily.windGustsMax?.[index]);
  const peak = getDailyPeakWind(weatherData, index);
  const gusts = strongest(daily, peak.windGusts);
  const storm = isStormWind(strongest(weatherData.daily.windSpeedMax?.[index], peak.windSpeed), gusts);
  return { storm, gusts: storm ? gusts : daily };
}

/**
 * Day icon from own daily values plus `extras`. For wind the stronger value counts,
 * visibility and thunderstorms come from the extras.
 */
export function getDayIconWithExtras(params: WeatherIconParams, extras: DayIconExtras = {}): string {
  return getWeatherIconPng({
    ...params,
    ...extras,
    windSpeed: strongest(params.windSpeed, extras.windSpeed),
    windGusts: strongest(params.windGusts, extras.windGusts),
  });
}

/**
 * Day icon from daily values, cloud cover, sunshine hours and thunderstorm parameters.
 * With a lot of sun, sun mix icons replace the plain cloud or rain icon.
 */
export function getDailyIcon(
  weatherData: WeatherData,
  index: number,
  sunshine: number | undefined,
): string {
  const precipitation = weatherData.daily.precipitationSum?.[index] ?? 0;
  const rain = weatherData.daily.rainSum?.[index] ?? 0;
  const showers = weatherData.daily.showersSum?.[index] ?? 0;
  const snowfall = weatherData.daily.snowfallSum?.[index] ?? 0;
  const precipitationProbability = weatherData.daily.precipitationProbabilityMax?.[index] ?? null;
  const temperature = weatherData.daily.temperatureMax?.[index] ?? null;
  const cloudCover = computeDailyCloudCover(weatherData, index, sunshine ?? null);
  const daylight = getDaylightHours(weatherData, index);

  let icon = getDayIconWithExtras(
    {
      isDay: true,
      cloudCover,
      precipitation,
      precipitationProbability,
      rain,
      showers,
      snowfall,
      sunshineHours: sunshine,
      temperature,
      daylightHours: daylight,
      windSpeed: weatherData.daily.windSpeedMax?.[index] ?? null,
      windGusts: weatherData.daily.windGustsMax?.[index] ?? null,
    },
    getDayIconExtras(weatherData, index),
  );

  // Thunderstorm, storm and fog remain even if the sun shines in between
  if (isAlertIcon(icon)) return icon;

  if (typeof sunshine === 'number') {
    const prob = precipitationProbability ?? 0;
    const ratio = getSunshineRatio(sunshine, daylight);
    if (ratio >= 0.82 && cloudCover < 60) {
      icon = '/weathericons/sunny.svg';
    } else if (ratio >= 0.2) {
      const hasRain = rain + showers > 0.1;
      const hasSnow = snowfall > 0.1;

      if (prob >= 50.5 && hasSnow) {
        icon = '/weathericons/day_sunny_snow.svg';
      } else if (prob >= 50.5 && hasRain) {
        icon = '/weathericons/day_sunny_rain.svg';
      } else {
        icon = '/weathericons/day_sunny_cloud.svg';
      }
    }
  }

  return icon;
}

/**
 * Day icon of a consensus day; cloud cover from the ratio of sunshine hours to day length.
 * `extras` (visibility, thunderstorm hours, strongest gusts) come from the model's values, see
 * `getDayIconExtras`: the consensus only knows fog hours over the whole day, thunderstorms only
 * from models with a thunderstorm probability, and for wind only the mean of the runs.
 */
export function getConsensusDayIcon(
  day: ConsensusDayData,
  daylightHours: number,
  extras: DayIconExtras = {},
): string {
  const sunshine = day.sunshineHours ?? 0;
  return getDayIconWithExtras(
    {
      isDay: true,
      cloudCover: computeCloudCoverFromSunshine(sunshine, daylightHours),
      precipitation: day.precipSum ?? 0,
      precipitationProbability: day.precipProb ?? null,
      rain: day.rainSum ?? 0,
      showers: 0,
      snowfall: day.snowSum ?? 0,
      sunshineHours: sunshine,
      temperature: day.tempMax ?? 15,
      thunderstormProbability: day.thunderstormRisk ?? null,
      daylightHours,
      windSpeed: day.windSpeed ?? null,
      windGusts: day.windGusts ?? null,
    },
    extras,
  );
}

/**
 * Icon of a consensus day, as the daily list (both views) and the temperature chart
 * show it. With the sunshine mix its sunshine hours apply instead of those of the consensus. `index` is
 * the day in `weatherData.daily`, -1 if the consensus reaches further than the model.
 */
export function getConsensusRowIcon(
  weatherData: WeatherData,
  index: number,
  day: ConsensusDayData,
  options: { sunshine?: number[]; daylightHours?: number } = {},
): string {
  const daylight =
    options.daylightHours ??
    (index >= 0
      ? getDaylightHours(weatherData, index)
      : estimateDaylightHours(weatherData.location.latitude, new Date(`${day.date.slice(0, 10)}T12:00:00Z`)));
  if (index < 0) return getConsensusDayIcon(day, daylight);
  const mix = weatherData.sunshine
    ? (options.sunshine ?? computeDailySunshineHours(weatherData))[index]
    : undefined;
  const mixed = typeof mix === 'number' && Number.isFinite(mix) ? { ...day, sunshineHours: mix } : day;
  return getConsensusDayIcon(mixed, daylight, getDayIconExtras(weatherData, index));
}
