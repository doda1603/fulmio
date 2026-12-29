import type { WeatherData, WeatherIconParams } from './types';
import { RAIN_HEAVY_MMH, RAIN_MODERATE_MMH } from './precipIntensity';

/**
 * Estimate daylight hours from latitude and date using solar declination.
 * Returns hours of daylight (sunrise to sunset) for the given location/date.
 */
export function estimateDaylightHours(latitude: number, date: Date): number {
  const dayOfYear = Math.floor(
    (date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86400000,
  );
  const declination = -23.45 * Math.cos((2 * Math.PI / 365) * (dayOfYear + 10));
  const latRad = latitude * (Math.PI / 180);
  const decRad = declination * (Math.PI / 180);
  const cosHourAngle = -Math.tan(latRad) * Math.tan(decRad);

  if (cosHourAngle <= -1) return 24; // midnight sun
  if (cosHourAngle >= 1) return 0;   // polar night

  const hourAngle = Math.acos(cosHourAngle);
  return (2 * hourAngle * 180 / Math.PI) / 15;
}

/**
 * Compute cloud cover from sunshine hours using the sunshine/daylight ratio.
 * Falls back to 10h estimate when daylightHours is unavailable.
 */
export function computeCloudCoverFromSunshine(
  sunshineHours: number,
  daylightHours?: number | null,
): number {
  const maxSunshine = daylightHours && daylightHours > 0 ? daylightHours : 10;
  return Math.max(0, Math.min(100, 100 - (sunshineHours / maxSunshine) * 100));
}

/**
 * Compute sunshine ratio (0–1) relative to available daylight.
 */
export function getSunshineRatio(
  sunshineHours: number,
  daylightHours?: number | null,
): number {
  const maxSunshine = daylightHours && daylightHours > 0 ? daylightHours : 10;
  return Math.min(1, Math.max(0, sunshineHours / maxSunshine));
}

/** From this gust (storm gusts per DWD, Bft 8) the icon shows a storm */
export const STORM_GUST_KMH = 65;
/** From here on the DWD speaks of severe storm gusts (Bft 10) */
export const SEVERE_GUST_KMH = 90;
/** Mean wind from Bft 8 */
export const STORM_WIND_KMH = 62;
/** Visibility below 1 km counts as fog */
export const FOG_VISIBILITY_M = 1000;
/** Below this humidity a low model visibility is not fog */
export const FOG_MIN_HUMIDITY = 90;

/** Storm: gusts from 65 km/h or mean wind from 62 km/h. */
export function isStormWind(windSpeed?: number | null, windGusts?: number | null): boolean {
  return (
    (typeof windGusts === 'number' && windGusts >= STORM_GUST_KMH) ||
    (typeof windSpeed === 'number' && windSpeed >= STORM_WIND_KMH)
  );
}

/** Fog: visibility below 1 km. */
export function isFogVisibility(visibility?: number | null): boolean {
  return typeof visibility === 'number' && Number.isFinite(visibility) && visibility < FOG_VISIBILITY_M;
}

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * Visibility of an hour for the fog icon. Some models report a few hundred meters
 * of visibility in dry air (seen in Bergen: 400 m at 61 % humidity); that is not
 * fog, the visibility then counts as 1 km.
 */
export function fogVisibilityAt(weatherData: WeatherData, hourIndex: number): number | null {
  if (hourIndex < 0) return null;
  const visibility = finite(weatherData.hourly?.visibility?.[hourIndex]);
  if (visibility === null) return null;
  const humidity = finite(weatherData.hourly?.humidity?.[hourIndex]);
  return humidity !== null && humidity < FOG_MIN_HUMIDITY ? Math.max(visibility, FOG_VISIBILITY_M) : visibility;
}

/**
 * Wind, visibility and thunderstorm values of an hour for the icon. Every view passes them
 * on, so that storm, fog and thunderstorms appear the same everywhere.
 */
export function hourAlertParams(
  weatherData: WeatherData,
  hourIndex: number,
): Pick<
  WeatherIconParams,
  'windSpeed' | 'windGusts' | 'visibility' | 'thunderstormProbability' | 'cape' | 'liftedIndex'
> {
  const h = weatherData.hourly;
  const at = (arr: ArrayLike<number> | null | undefined) => (hourIndex >= 0 ? finite(arr?.[hourIndex]) : null);
  return {
    windSpeed: at(h.windSpeed),
    windGusts: at(h.windGusts),
    visibility: fogVisibilityAt(weatherData, hourIndex),
    thunderstormProbability: at(h.thunderstormProbability),
    cape: at(h.cape),
    liftedIndex: at(h.liftedIndex),
  };
}

/**
 * Thunderstorm in a time slot: high thunderstorm probability, lightning potential or
 * unstable air together with rain. `rain` is rain plus showers of the slot.
 */
export function isThunderLikely({
  rain,
  cloudCover,
  thunderstormProbability,
  lightningPotential,
  cape,
  liftedIndex,
}: {
  rain: number;
  cloudCover: number;
  thunderstormProbability?: number | null;
  lightningPotential?: number | null;
  cape?: number | null;
  liftedIndex?: number | null;
}): boolean {
  const lp = finite(lightningPotential);
  const lpScaled = lp === null ? null : lp > 1 ? Math.min(1, lp / 100) : Math.max(0, lp);
  const tsp = finite(thunderstormProbability);
  const capeVal = finite(cape) ?? 0;
  const liVal = finite(liftedIndex) ?? 999;

  const highCape = capeVal >= 800;
  const moderateCape = capeVal >= 400;
  const veryUnstable = liVal <= -4;
  const unstable = liVal <= -2;

  return (
    (tsp !== null && tsp >= 50) ||
    (lpScaled !== null && lpScaled >= 0.6) ||
    (highCape && rain >= 0.2) ||
    ((moderateCape || unstable) && rain >= 1 && cloudCover >= 60) ||
    (veryUnstable && rain >= 0.2)
  );
}

/** Icons that report a weather situation and are not replaced by a sun mix icon. */
export function isAlertIcon(icon: string): boolean {
  return /\/(thunder(_night)?|nebel(_night)?|sturm(_rain|_snow)?)\.svg$/.test(icon);
}

/** Below this amount per hour (mm) the icon shows drizzle instead of light rain */
export const DRIZZLE_MMH = 0.3;
/** The same for the daily total */
export const DRIZZLE_DAY_MM = 1;
/** From this much fresh snow per hour (cm) the icon shows heavy snowfall */
export const HEAVY_SNOW_CMH = 1;
/** The same for the daily total */
export const HEAVY_SNOW_DAY_CM = 10;

/** WMO codes for freezing drizzle and freezing rain */
export function isFreezingRainCode(code?: number | null): boolean {
  return code === 56 || code === 57 || code === 66 || code === 67;
}

export function getWeatherIcon(params: WeatherIconParams): string {
  const {
    isDay,
    cloudCover,
    precipitation = 0,
    precipitationProbability,
    rain = 0,
    showers = 0,
    snowfall = 0,
    sunshineHours,
    temperature,
    assumeUnknownSnow,
    thunderstormProbability,
    lightningPotential,
    cape,
    liftedIndex,
    daylightHours,
  } = params;

  const rainAmount = Math.max(0, rain + showers);
  const rawSnow = Math.max(0, snowfall);
  const totalPrecipitation = Math.max(precipitation, rainAmount + rawSnow);
  const unknownPrecipitation = Math.max(0, totalPrecipitation - rainAmount - rawSnow);

  const probability = Math.max(
    0,
    Math.min(100, precipitationProbability ?? (totalPrecipitation > 0 ? 60 : 0))
  );

  const hasSunshineData = typeof sunshineHours === 'number';
  const sunRatio = hasSunshineData ? getSunshineRatio(sunshineHours, daylightHours) : 0;
  const hasSunshineWindow = (() => {
    if (hasSunshineData) {
      return sunshineHours >= 1.5;
    }
    if (!isDay) {
      return false;
    }
    return cloudCover <= 65;
  })();

  const strongSunshine = hasSunshineData && sunshineHours >= 2 && sunRatio >= 0.30;
  const noSunshine = hasSunshineData && sunshineHours < 0.5;

  const likelySnowByTemp = typeof temperature === 'number' && temperature <= 1.5;
  const allowUnknownAsSnow = assumeUnknownSnow === true;
  const snowAmount = rawSnow + (allowUnknownAsSnow && likelySnowByTemp ? unknownPrecipitation : 0);
  const hasSnowData = snowAmount >= 0.1; // Increased from 0.001
  const dominantSnow = hasSnowData && snowAmount >= Math.max(rainAmount, 0.1);
  const pureSnow = hasSnowData && rainAmount < 0.1;
  const meaningfulSnow = snowAmount >= 0.1;
  const confidentSnow = snowAmount >= 0.05 && probability >= 30; // Increased from 0.003
  const freezingPrecip = likelySnowByTemp && totalPrecipitation >= 0.05 && rainAmount <= 0.15;

  // Only show snow icon if precipitation probability is high enough (>= 50.5%)
  if (probability >= 50.5 && hasSnowData && (dominantSnow || pureSnow || meaningfulSnow || confidentSnow)) {
    return '🌨️';
  }

  if (probability >= 50.5 && freezingPrecip) {
    return '🌨️';
  }

  if (
    params.thunder ||
    isThunderLikely({ rain: rainAmount, cloudCover, thunderstormProbability, lightningPotential, cape, liftedIndex })
  ) {
    return '⛈️';
  }

  // Only show rain icons if precipitation probability is high enough (>= 50.5%)
  const veryWet = rainAmount >= RAIN_HEAVY_MMH || (rainAmount >= RAIN_MODERATE_MMH && !hasSunshineWindow);
  if (probability >= 50.5 && veryWet) {
    return '🌧️';
  }

  if (probability >= 50.5 && rainAmount >= 0.2) {
    return hasSunshineWindow ? '🌦️' : '🌧️';
  }

  if (probability >= 50.5 && (rainAmount >= 0.05 || probability >= 55)) {
    return hasSunshineWindow ? '🌦️' : '🌧️';
  }

  if (cloudCover > 75) {
    if (strongSunshine) {
      return isDay ? '⛅' : '🌙⛅';
    }
    return '☁️';
  }
  if (cloudCover > 25) {
    if (noSunshine) {
      return '☁️';
    }
    return isDay ? '⛅' : '🌙⛅';
  }

  if (noSunshine) {
    return '☁️';
  }
  return isDay ? '☀️' : '🌙';
}

export function getWeatherIconPng(params: WeatherIconParams): string {
  const baseIcon = getWeatherIcon(params);

  const {
    isDay,
    cloudCover,
    precipitation = 0,
    precipitationProbability,
    rain = 0,
    showers = 0,
    snowfall = 0,
    sunshineHours,
    temperature,
  } = params;

  const rainAmount = Math.max(0, rain + showers);
  const snowAmount = Math.max(0, snowfall);
  const totalPrecipitation = Math.max(precipitation, rainAmount + snowAmount);
  const probability = Math.max(
    0,
    Math.min(100, precipitationProbability ?? (totalPrecipitation > 0 ? 60 : 0))
  );

  const hasRain = rainAmount >= 0.1;
  const hasSnow = snowAmount >= 0.1;
  const nearFreezing =
    typeof temperature === 'number' && temperature >= -1 && temperature <= 2;
  const sleet =
    (hasRain && hasSnow) ||
    (hasRain && !hasSnow && nearFreezing && totalPrecipitation >= 0.1);

  const { daylightHours } = params;
  const hasSunshineData = typeof sunshineHours === 'number';
  const sunRatio = hasSunshineData ? getSunshineRatio(sunshineHours, daylightHours) : 0;
  const hasSunshineWindow = (() => {
    if (hasSunshineData) {
      return sunshineHours >= 1.5;
    }
    if (!isDay) {
      return false;
    }
    return cloudCover <= 65;
  })();
  const longSunshine = hasSunshineData && sunshineHours >= 1.5 && sunRatio >= 0.20;
  const strongSunshine = hasSunshineData && sunshineHours >= 2 && sunRatio >= 0.30;
  const noSunshine = hasSunshineData && sunshineHours < 0.5;

  // rain/showers per slot: mostly hourly total or radar intensity (mm/h); without radar
  // 15-min totals ("now", 15-min strip), in day tiles daily totals. Only days come with
  // sunshine hours, the thresholds for drizzle and heavy snowfall depend on that.
  const lightRainThreshold = RAIN_MODERATE_MMH;
  const isLightRain = rainAmount > 0 && rainAmount < lightRainThreshold;
  // Rain in three levels: drizzle, light, heavy. Without an amount (only the risk suggests
  // rain) it stays at the lowest level.
  const isDrizzle = rainAmount < (hasSunshineData ? DRIZZLE_DAY_MM : DRIZZLE_MMH);
  const isHeavySnow = snowAmount >= (hasSunshineData ? HEAVY_SNOW_DAY_CM : HEAVY_SNOW_CMH);

  if (baseIcon === '⛈️') {
    return isDay ? '/weathericons/thunder.svg' : '/weathericons/thunder_night.svg';
  }

  // Storm beats rain and snow, the precipitation stays visible in the icon
  const wetSleet = probability >= 50.5 && sleet;
  const snowIcon = baseIcon === '🌨️' && !wetSleet;
  const rainIcon = baseIcon === '🌧️' || baseIcon === '🌦️' || wetSleet;
  if (isStormWind(params.windSpeed, params.windGusts)) {
    if (snowIcon) return '/weathericons/sturm_snow.svg';
    return rainIcon ? '/weathericons/sturm_rain.svg' : '/weathericons/sturm.svg';
  }

  // Fog only without precipitation (with rain and snow visibility drops anyway) and
  // not on days for which a lot of sun is reported at the same time
  if (!snowIcon && !rainIcon && !strongSunshine && isFogVisibility(params.visibility)) {
    return isDay ? '/weathericons/nebel.svg' : '/weathericons/nebel_night.svg';
  }

  // Freezing rain only if the model reports it and the slot is really wet
  if (!snowIcon && isFreezingRainCode(params.weatherCode) && probability >= 50.5 && totalPrecipitation > 0) {
    return '/weathericons/freezing_rain.svg';
  }

  // Only show sleet icon if precipitation probability is high enough (>= 50.5%)
  if (probability >= 50.5 && sleet) {
    if (isDay) {
      if (longSunshine || hasSunshineWindow) {
        return '/weathericons/day_sunny_sleet.svg';
      }
      return '/weathericons/day_sleet.svg';
    }
    return '/weathericons/night_sleet.svg';
  }

  if (baseIcon === '🌨️') {
    if (isDay) {
      if (hasSunshineWindow || longSunshine) {
        return '/weathericons/day_sunny_snow.svg';
      }
      return isHeavySnow ? '/weathericons/snow_heavy.svg' : '/weathericons/day_snow.svg';
    }
    return isHeavySnow ? '/weathericons/night_snow_heavy.svg' : '/weathericons/night_snow.svg';
  }

  if (baseIcon === '🌧️') {
    if (isDay) {
      if (hasSunshineWindow || longSunshine) {
        return '/weathericons/day_sunny_rain.svg';
      }
      if (isDrizzle) {
        return '/weathericons/drizzle.svg';
      }
      if (isLightRain) {
        return '/weathericons/rainy.svg';
      }
      return '/weathericons/rain.svg';
    }
    if (isDrizzle) {
      return '/weathericons/night_drizzle.svg';
    }
    if (isLightRain) {
      return '/weathericons/night_rainy.svg';
    }
    return '/weathericons/night_raining.svg';
  }

  if (baseIcon === '🌦️') {
    if (isDay) {
      return '/weathericons/day_sunny_rain.svg';
    }
    return '/weathericons/night_raining.svg';
  }

  if (baseIcon === '☁️') {
    if (strongSunshine || longSunshine) {
      return isDay ? '/weathericons/day_sunny_cloud.svg' : '/weathericons/night_halfcloud.svg';
    }
    if (hasSunshineWindow) {
      return isDay ? '/weathericons/day_sunny_cloud.svg' : '/weathericons/night_halfcloud.svg';
    }
    return isDay ? '/weathericons/day_cloud.svg' : '/weathericons/night_cloud.svg';
  }

  if (baseIcon === '⛅') {
    if (noSunshine) {
      return isDay ? '/weathericons/day_cloud.svg' : '/weathericons/night_cloud.svg';
    }
    return isDay ? '/weathericons/day_sunny_cloud.svg' : '/weathericons/night_halfcloud.svg';
  }

  if (baseIcon === '🌙⛅') {
    return '/weathericons/night_halfcloud.svg';
  }

  if (baseIcon === '☀️') {
    return '/weathericons/sunny.svg';
  }

  if (baseIcon === '🌙') {
    return '/weathericons/night_clearsky.svg';
  }

  // Only show rain icons if precipitation probability is high enough (>= 50.5%)
  if (probability >= 50.5 && (totalPrecipitation >= 0.1 || probability >= 55)) {
    if (isDay) {
      if (hasSunshineWindow || longSunshine) {
        return '/weathericons/day_sunny_rain.svg';
      }
      if (isLightRain) {
        return '/weathericons/rainy.svg';
      }
      return '/weathericons/rain.svg';
    }
    if (isLightRain) {
      return '/weathericons/night_rainy.svg';
    }
    return '/weathericons/night_raining.svg';
  }

  const cover = Math.max(0, Math.min(100, typeof cloudCover === 'number' ? cloudCover : 0));
  if (cover > 75) {
    if (strongSunshine) {
      return isDay ? '/weathericons/day_sunny_cloud.svg' : '/weathericons/night_halfcloud.svg';
    }
    return isDay ? '/weathericons/day_cloud.svg' : '/weathericons/night_cloud.svg';
  }
  if (cover > 25) {
    if (noSunshine) {
      return isDay ? '/weathericons/day_cloud.svg' : '/weathericons/night_cloud.svg';
    }
    return isDay ? '/weathericons/day_sunny_cloud.svg' : '/weathericons/night_halfcloud.svg';
  }

  if (noSunshine) {
    return isDay ? '/weathericons/day_cloud.svg' : '/weathericons/night_cloud.svg';
  }
  return isDay ? '/weathericons/sunny.svg' : '/weathericons/night_clearsky.svg';
}
