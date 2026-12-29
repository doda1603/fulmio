import { t } from '@lingui/core/macro';
import { capitalize, listOf } from '../i18n/format';
import { language, locale } from '../i18n/language';
import type { WeatherIconParams, WeatherData, FogInfo } from './types';
import { getWindPhrase } from './utils';
import { describeDayPrecip, type DayPrecip, LIQUID_NOUNS } from './precipKind';
import { getDayWind } from './dailyIcons';
import { isFogVisibility, isStormWind, SEVERE_GUST_KMH } from './icons';
import { RAIN_HEAVY_MMH, RAIN_MODERATE_MMH, RAIN_WET_MMH } from './precipIntensity';

export function getWeatherDescription(params: WeatherIconParams): string {
  const {
    isDay,
    cloudCover,
    precipitation = 0,
    precipitationProbability,
    rain = 0,
    showers = 0,
    snowfall = 0,
    temperature,
    windSpeed,
    windGusts,
    thunderstormProbability,
    lightningPotential,
    cape,
    liftedIndex,
    cloudCoverMin,
    cloudCoverMax,
    phaseSunshineSecondsTotal,
    phaseSunshineSecondsPossible,
    includeWindInDescription,
  } = params;

  const attachWind = includeWindInDescription !== false;
  const stormy = isStormWind(windSpeed, windGusts);
  // Without a wind text the storm is still named, otherwise "Regnerisch" would stand next to the storm icon
  const describe = attachWind
    ? (text: string) => appendWindDescription(text, windSpeed, windGusts)
    : (text: string) => (stormy ? withStorm(text) : text);

  const cover = Math.max(0, Math.min(100, typeof cloudCover === 'number' ? cloudCover : 0));

  const cSpreadMin =
    typeof cloudCoverMin === 'number' && Number.isFinite(cloudCoverMin)
      ? Math.max(0, Math.min(100, cloudCoverMin))
      : null;
  const cSpreadMax =
    typeof cloudCoverMax === 'number' && Number.isFinite(cloudCoverMax)
      ? Math.max(0, Math.min(100, cloudCoverMax))
      : null;
  const cloudSpread =
    cSpreadMin !== null && cSpreadMax !== null
      ? Math.max(0, cSpreadMax - cSpreadMin)
      : 0;
  let sunFractionWindow = 0;
  if (
    typeof phaseSunshineSecondsTotal === 'number' &&
    Number.isFinite(phaseSunshineSecondsTotal) &&
    typeof phaseSunshineSecondsPossible === 'number' &&
    Number.isFinite(phaseSunshineSecondsPossible) &&
    phaseSunshineSecondsPossible > 0 &&
    phaseSunshineSecondsTotal >= 0
  ) {
    sunFractionWindow = Math.min(
      1,
      phaseSunshineSecondsTotal / phaseSunshineSecondsPossible,
    );
  }
  /** Day with changing cloud cover / sunny spells (model: sun in 15-min slots or a large cloud spread) */
  const intermittentSunDay =
    isDay && (sunFractionWindow >= 0.09 || cloudSpread >= 28);
  const strongSunWindowsDay =
    isDay && (sunFractionWindow >= 0.16 || cloudSpread >= 40);
  const rainAmount = Math.max(0, (rain ?? 0) + (showers ?? 0));
  const rawSnow = Math.max(0, snowfall ?? 0);
  const totalPrecipitation = Math.max(precipitation ?? 0, rainAmount + rawSnow);
  const probability = Math.max(
    0,
    Math.min(100, precipitationProbability ?? (totalPrecipitation > 0 ? 60 : 0))
  );

  const likelySnowByTemp = typeof temperature === 'number' && temperature <= 1.5;
  const unknownPrecipitation = Math.max(0, totalPrecipitation - rainAmount - rawSnow);
  const snowAmount = rawSnow + (likelySnowByTemp ? unknownPrecipitation : 0);

  const heavySnow = snowAmount >= 1 || (probability >= 70 && snowAmount >= 0.3);
  if (heavySnow) {
    return describe(t`Starker Schneefall`);
  }

  const moderateSnow = snowAmount >= 0.3 || (probability >= 60 && snowAmount >= 0.1);
  if (moderateSnow) {
    return describe(t`Schneefall`);
  }

  const lightSnow = snowAmount >= 0.05 || (probability >= 45 && snowAmount >= 0.02);
  if (lightSnow) {
    return describe(t`Leichte Schneeschauer`);
  }

  const freezingPrecip = likelySnowByTemp && totalPrecipitation >= 0.1 && rainAmount <= 0.3;
  if (freezingPrecip) {
    return describe(t`Gefrierender Regen`);
  }

  const lp = typeof lightningPotential === 'number' ? lightningPotential : null;
  const lpScaled = lp === null ? null : (lp > 1 ? Math.min(1, lp / 100) : Math.max(0, lp));
  const tsp = typeof thunderstormProbability === 'number' ? thunderstormProbability : null;
  const capeVal = typeof cape === 'number' ? cape : null;
  const liVal = typeof liftedIndex === 'number' ? liftedIndex : null;

  const convectiveRain = rainAmount;
  const highCape = (capeVal ?? 0) >= 800;
  const moderateCape = (capeVal ?? 0) >= 400;
  const veryUnstable = (liVal ?? 999) <= -4;
  const unstable = (liVal ?? 999) <= -2;

  const thunderLikely = (
    (tsp !== null && tsp >= 50) ||
    (lpScaled !== null && lpScaled >= 0.6) ||
    (highCape && convectiveRain >= 0.2) ||
    ((moderateCape || unstable) && convectiveRain >= 1 && cover >= 60) ||
    (veryUnstable && convectiveRain >= 0.2)
  );

  if (thunderLikely) {
    if (tsp !== null && tsp >= 75) return describe(t`Schwere Gewitter`);
    if (highCape || veryUnstable) return describe(t`Gewitter`);
    return describe(t`Gewitter möglich`);
  }

  // rain/showers are values of one slot: hourly total or radar intensity = mm/h.
  // Without radar, CurrentWeather passes totals per 15 min for "now" and 15-min slots.
  if (rainAmount >= RAIN_HEAVY_MMH) {
    return describe(t`Starker Regen`);
  }

  if (rainAmount >= RAIN_MODERATE_MMH) {
    return describe(t`Anhaltender Regen`);
  }

  const hasSunshineWindow = isDay && cover <= 65;

  if (rainAmount >= 0.3 || (probability >= 65 && rainAmount >= 0.15)) {
    return describe(hasSunshineWindow ? t`Schauer` : t`Regnerisch`);
  }

  if (rainAmount >= RAIN_WET_MMH || (probability >= 55 && rainAmount >= 0.05)) {
    return describe(hasSunshineWindow ? t`Leichte Schauer` : t`Leichter Regen`);
  }

  if (probability >= 40 && totalPrecipitation >= 0.05) {
    return describe(t`Mögliche Schauer`);
  }

  // As with the icon: storm before fog, both only without precipitation as their own text
  // (with the wind text appended, the storm is already there)
  if (!attachWind && stormy) {
    return t`Stürmisch`;
  }
  if (isFogVisibility(params.visibility)) {
    return describe(params.visibility! < 200 ? t`Dichter Nebel` : t`Nebel`);
  }

  if (cover > 75) {
    if (strongSunWindowsDay) {
      return describe(t`überwiegend wolkig, die Sonne zeigt sich aber immer wieder`);
    }
    if (intermittentSunDay) {
      return describe(t`recht bewölkt mit Sonnenfenstern`);
    }
    return describe(t`Bewölkt`);
  }
  if (cover > 50) {
    if (isDay && strongSunWindowsDay) {
      return describe(t`wechselnd Sonne und dichte Wolken`);
    }
    if (isDay && intermittentSunDay) {
      return describe(t`Sonne–Wolken‑Mix mit längeren freundlichen Phasen`);
    }
    return describe(isDay ? t`Sonne Wolken Mix` : t`teils bewölkt`);
  }
  if (cover > 25) {
    if (isDay && intermittentSunDay) {
      return describe(t`überwiegend freundlich, nur vereinzelt dichtere Wolken`);
    }
    return describe(t`nur vereinzelt bewölkt`);
  }

  return describe(isDay ? t`Sonnig` : t`Klar`);
}

/**
 * "Stürmisch, starker Regen", "Stürmisch, Schneefall". The storm comes first: on the phone
 * the text in the header of the weather page ends after two lines, at the back it would be cut off.
 */
function withStorm(text: string): string {
  const startsWithNoun = language === 'de' && /^(Schneefall|Schauer|Gewitter)/.test(text);
  return t`Stürmisch, ${startsWithNoun ? text : text.charAt(0).toLowerCase() + text.slice(1)}`;
}

function appendWindDescription(base: string, windSpeed?: number | null, windGusts?: number | null): string {
  const windPhrase = getWindPhrase(windSpeed, windGusts);
  if (!windPhrase) {
    return base;
  }
  return t`${base} und ${windPhrase}`;
}

export function getFogInfo(visibility: number | null | undefined, weatherCode?: number | null): FogInfo {
  const vis = typeof visibility === 'number' && Number.isFinite(visibility) ? visibility : null;
  const fogCodes = new Set([45, 48]);
  const isFogByCode = typeof weatherCode === 'number' && fogCodes.has(Math.round(weatherCode));

  if (vis === null) {
    if (isFogByCode) {
      return { hasFog: true, hasDenseFog: false, hasMist: false, level: 'fog', label: t`Nebel`, visibility: null };
    }
    return { hasFog: false, hasDenseFog: false, hasMist: false, level: 'none', label: '', visibility: null };
  }

  if (vis < 200) {
    return { hasFog: true, hasDenseFog: true, hasMist: false, level: 'dense', label: t`Dichter Nebel`, visibility: vis };
  }
  if (vis < 1000) {
    return { hasFog: true, hasDenseFog: false, hasMist: false, level: 'fog', label: t`Nebel`, visibility: vis };
  }
  if (vis < 5000 || isFogByCode) {
    return { hasFog: false, hasDenseFog: false, hasMist: true, level: 'mist', label: t`Dunst`, visibility: vis };
  }

  return { hasFog: false, hasDenseFog: false, hasMist: false, level: 'none', label: '', visibility: vis };
}

/**
 * One or two sentences about the day: temperature, sun and wind, then the precipitation by type and
 * course from the hours (`describeDayPrecip`), for example "Erst Schnee, ab Mittag Regen, zusammen
 * 7 mm." Without hourly values (end of the forecast) only from the daily values.
 */
export function generateDailySummary(weatherData: WeatherData, dayIndex: number = 0): string {
  if (!weatherData.daily.time[dayIndex]) return '';

  const tempMax = weatherData.daily.temperatureMax?.[dayIndex];
  const tempMin = weatherData.daily.temperatureMin?.[dayIndex];
  const precip = weatherData.daily.precipitationSum?.[dayIndex] ?? 0;
  const precipProb = weatherData.daily.precipitationProbabilityMax?.[dayIndex] ?? 0;
  const sunshine = weatherData.daily.sunshineDuration?.[dayIndex];
  const sunshineHours = sunshine ? sunshine / 3600 : null;
  const windMax = weatherData.daily.windSpeedMax?.[dayIndex] ?? 0;
  const wind = getDayWind(weatherData, dayIndex);
  const gustMax = wind.gusts ?? 0;
  const snowSum = weatherData.daily.snowfallSum?.[dayIndex] ?? 0;
  const uvMax = weatherData.daily.uvIndexMax?.[dayIndex] ?? 0;

  const parts: string[] = [];
  const isToday = dayIndex === 0;
  // The day begins at midnight of the place. In the time zone of the device that can still be the day before.
  const weekday = weatherData.daily.time[dayIndex].toLocaleDateString(locale, { weekday: 'long', timeZone: weatherData.location.timezone });
  const dayPrefix = isToday ? t`Heute` : t`Am ${weekday}`;

  if (tempMax !== null && tempMax !== undefined && tempMin !== null && tempMin !== undefined) {
    const maxRounded = Math.round(tempMax);
    const minRounded = Math.round(tempMin);

    if (maxRounded >= 35) {
      parts.push(t`${dayPrefix} extrem heiß mit bis zu ${maxRounded}°`);
    } else if (maxRounded >= 30) {
      parts.push(t`${dayPrefix} sehr warm mit Höchstwerten um ${maxRounded}°`);
    } else if (maxRounded >= 25) {
      parts.push(t`${dayPrefix} sommerlich warm bei ${maxRounded}°`);
    } else if (maxRounded >= 20) {
      parts.push(t`${dayPrefix} angenehm mild bei ${maxRounded}°`);
    } else if (maxRounded >= 15) {
      parts.push(t`${dayPrefix} frisch bei ${maxRounded}°`);
    } else if (maxRounded >= 10) {
      parts.push(t`${dayPrefix} kühl mit Höchstwerten um ${maxRounded}°`);
    } else if (maxRounded >= 5) {
      parts.push(t`${dayPrefix} kalt bei nur ${maxRounded}°`);
    } else if (maxRounded >= 0) {
      parts.push(t`${dayPrefix} frostig kalt bei ${maxRounded}°`);
    } else {
      parts.push(t`${dayPrefix} eisig kalt mit Temperaturen bis ${minRounded}°`);
    }
  }

  if (sunshineHours !== null) {
    if (sunshineHours >= 10) {
      parts.push(t`durchgehend sonnig`);
    } else if (sunshineHours >= 7) {
      parts.push(t`überwiegend sonnig`);
    } else if (sunshineHours >= 4) {
      parts.push(t`ein Mix aus Sonne und Wolken`);
    } else if (sunshineHours >= 1) {
      parts.push(t`stark bewölkt mit wenig Sonne`);
    } else {
      parts.push(t`meist bedeckt`);
    }
  }

  // "Sturm" appears here exactly when the day icon shows it too
  if (wind.storm) {
    const gust = Math.round(gustMax);
    if (wind.gusts === null) parts.push(t`stürmisch`);
    else parts.push(gustMax >= SEVERE_GUST_KMH ? t`schwere Sturmböen bis ${gust} km/h` : t`Sturmböen bis ${gust} km/h`);
  } else if (gustMax >= 60) {
    parts.push(t`kräftige Böen bis ${Math.round(gustMax)} km/h`);
  } else if (windMax >= 40) {
    parts.push(t`windig`);
  }

  let first = listOf(parts);
  if (uvMax >= 8) first = t`${first} – Sonnenschutz unbedingt erforderlich!`;
  else if (uvMax >= 6) first = t`${first} – an Sonnenschutz denken`;
  if (first && !/[.!]$/.test(first)) first += '.';

  const precipitation = precipitationSentence(weatherData, dayIndex, precip, precipProb, snowSum);
  return [capitalize(first), precipitation].filter(Boolean).join(' ');
}

/** Sentence about a day's precipitation, empty if it is not worth mentioning */
function precipitationSentence(
  weatherData: WeatherData,
  dayIndex: number,
  precip: number,
  precipProb: number,
  snowSum: number,
): string {
  const worthMentioning = precip > 0.5 || precipProb >= 60 || snowSum > 0.5;
  const day = describeDayPrecip(weatherData, dayIndex);
  if (day) {
    const special = day.families.includes('thunder') || day.families.includes('freezing');
    if (!worthMentioning && !special && day.total < 0.5) return '';
    const several = precip >= 1 ? t`${day.phrase}, zusammen ${Math.round(precip)} mm` : day.phrase;
    return `${capitalize(day.phases.length > 1 || day.alternating ? several : singlePhaseClause(day, precip, snowSum))}.`;
  }
  if (!worthMentioning) return '';
  // Daily total in mm, not an intensity: DWD intensity classes do not apply here.
  if (snowSum > 0.5) {
    if (snowSum >= 10) return t`Ergiebiger Schneefall, ${Math.round(snowSum)} cm.`;
    return snowSum >= 3 ? t`Schneefall, ${Math.round(snowSum)} cm.` : t`Leichter Schneefall.`;
  }
  if (precip >= 10) return t`Kräftiger Regen, ${Math.round(precip)} mm.`;
  if (precip >= 3) return t`Regen, ${Math.round(precip)} mm.`;
  if (precipProb >= 70) return t`Wahrscheinlich Schauer.`;
  if (precipProb >= 50) return t`Vereinzelt Schauer möglich.`;
  return t`Leichter Niederschlag.`;
}

/** „Regen am Nachmittag, 4 mm“, „Leichter Schneefall am Morgen“, „Gefrierender Regen am Morgen, Glättegefahr“ */
function singlePhaseClause(day: DayPrecip, precip: number, snowSum: number): string {
  const phase = day.phases[0];
  const timing = day.timing ? ` ${day.timing}` : '';
  const mm = precip >= 1 ? `, ${Math.round(precip)} mm` : '';
  switch (phase.family) {
    case 'snow': {
      const noun = snowSum >= 10 ? t`Ergiebiger Schneefall` : snowSum >= 3 ? t`Schneefall` : t`Leichter Schneefall`;
      return `${noun}${timing}${snowSum >= 1 ? `, ${Math.round(snowSum)} cm` : ''}`;
    }
    case 'freezing':
      return t`Gefrierender Regen${timing}, Glättegefahr`;
    case 'liquid': {
      const heavy = precip >= 10;
      const noun = !heavy ? phase.noun : phase.noun === LIQUID_NOUNS.rain ? t`Kräftiger Regen` : phase.noun === LIQUID_NOUNS.showers ? t`Kräftige Schauer` : phase.noun;
      return `${noun}${timing}${mm}`;
    }
    default:
      return `${phase.noun}${timing}${mm}`;
  }
}
