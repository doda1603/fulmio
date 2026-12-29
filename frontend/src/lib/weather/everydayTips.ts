import { t } from '@lingui/core/macro';
import { capitalize, hourTime } from '../i18n/format';
import type { WeatherData } from './types';
import { getFeelsLikeTemperature } from './astronomy';
import { kindForTemperature, phaseNoun, precipFamily, precipKindOfIcon, type HourPrecipKind, RADAR_NOUNS } from './precipKind';
import { STORM_GUST_KMH } from './icons';
import { getHourIcon, SLOT_WET_MM } from './slotIcons';
import { iceKinds, type IceKind } from './winter';
import {
  findDailyIndexByDateKey,
  finiteOrNull,
  getCurrentSlotIndex,
  getDateKeyInTimezone,
  getHourInTimezone,
} from './utils';
import type { IconName } from '../icons/glyphs';

// "Was heißt das für dich?" on the weather page: everyday decisions
// (clothing, bike, laundry, on the go) from the hourly values of the next hours.

export type TipStatus = 'good' | 'ok' | 'bad' | 'info';

export interface EverydayTip {
  id: 'wear' | 'bike' | 'laundry' | 'travel' | 'air' | 'frost' | 'scrape' | 'garden';
  icon: IconName;
  title: string;
  status: TipStatus;
  statusLabel: string;
  detail: string;
}

const NEAR_HOURS = 12;
const LAUNDRY_HOURS = 24;

// As in the sentence "Die nächsten 12 Stunden": from 0.1 mm and 50 % risk an hour counts as wet
const WET_MM = 0.1;
const WET_PROBABILITY = 50;
const GUSTY_KMH = 45;
/** From here on "Unterwegs" warns; it is only called "Sturm" from the icons' threshold */
const STORM_KMH = 60;
const FOG_M = 1000;

export interface Hour {
  index: number;
  time: Date;
  temperature: number | null;
  feelsLike: number | null;
  precipitation: number;
  probability: number | null;
  snowfall: number;
  gusts: number | null;
  humidity: number | null;
  visibility: number | null;
  isDay: boolean;
  weatherCode: number | null;
  /** Radar for the current hour: true wet, false dry, null without radar */
  radarWet: boolean | null;
  /** Type of precipitation as in the hour's icon; dry: what would fall at that temperature */
  kind: HourPrecipKind;
  /** Icy surfaces as in the "Schnee und Glätte" card */
  ice: IceKind | null;
  /** The radar's word for the type ("Graupel"), only in the hour for which it reports something */
  radarNoun: string | null;
}

export function hoursFrom(weatherData: WeatherData, now: Date, count: number): Hour[] {
  const h = weatherData.hourly;
  const times = h?.time ?? [];
  const start = Math.max(0, getCurrentSlotIndex(times, now));
  // As in the hero's sentence: whether it is wet now is decided by the radar first
  const insight = weatherData.precipInsight?.kind;
  const radarNow =
    insight === 'raining' || insight === 'rain_until' ? true : insight === 'dry' ? false : null;
  // Rain announced by the radar makes its hour wet, even if the model is dry there
  const minutes = weatherData.precipInsight?.minutes;
  const rainInAt = insight === 'rain_in' && minutes != null ? now.getTime() + minutes * 60_000 : null;
  const holdsRainStart = (t: Date) =>
    rainInAt !== null && t.getTime() <= rainInAt && rainInAt < t.getTime() + 3600_000;
  const radarNoun =
    weatherData.precipInsight?.noun ?? (weatherData.precipInsight?.isSnow ? RADAR_NOUNS.snow : null);
  const ice = iceKinds(weatherData, start, Math.min(times.length - start, count));
  const out: Hour[] = [];
  for (let i = start; i < Math.min(times.length, start + count); i++) {
    const temperature = finiteOrNull(h.temperature?.[i]);
    const wind = finiteOrNull(h.windSpeed?.[i]);
    const humidity = finiteOrNull(h.humidity?.[i]);
    const isDayFlag = finiteOrNull(h.isDay?.[i]);
    const precipitation = finiteOrNull(h.precipitation?.[i]) ?? 0;
    const radarWet = (i === start ? radarNow : null) ?? (holdsRainStart(times[i]) ? true : null);
    out.push({
      index: i,
      time: times[i],
      temperature,
      feelsLike:
        temperature !== null
          ? getFeelsLikeTemperature(temperature, wind ?? 0, humidity ?? 70).feelsLike
          : null,
      precipitation,
      probability: finiteOrNull(h.precipitationProbability?.[i]),
      snowfall: finiteOrNull(h.snowfall?.[i]) ?? 0,
      gusts: finiteOrNull(h.windGusts?.[i]),
      humidity,
      visibility: finiteOrNull(h.visibility?.[i]),
      isDay: isDayFlag === null ? true : isDayFlag === 1,
      weatherCode: finiteOrNull(h.weatherCode?.[i]),
      radarWet,
      kind:
        (precipitation >= SLOT_WET_MM ? precipKindOfIcon(getHourIcon(weatherData, i)) : null) ??
        kindForTemperature(temperature),
      ice: ice[i - start] ?? null,
      radarNoun: radarWet ? radarNoun : null,
    });
  }
  return out;
}

const isWet = (h: Hour) =>
  h.radarWet ??
  (h.precipitation >= WET_MM && (h.probability === null || h.probability >= WET_PROBABILITY));

/** "15 Uhr", on another day "morgen 7 Uhr", at 0:00 of the following day "Mitternacht". */
function hourLabel(time: Date, now: Date, tz: string): string {
  const sameDay = getDateKeyInTimezone(time, tz) === getDateKeyInTimezone(now, tz);
  const hour = getHourInTimezone(time, tz);
  if (!sameDay && hour === 0) return t`Mitternacht`;
  return sameDay ? hourTime(hour) : t`morgen ${hourTime(hour)}`;
}

function endLabel(hour: Hour, now: Date, tz: string): string {
  return hourLabel(new Date(hour.time.getTime() + 3600_000), now, tz);
}

/**
 * Word for the precipitation from the wet hour `i`: the radar's, otherwise from the
 * consecutive hours of the same type, as in the sentence "Die nächsten 12 Stunden".
 */
function precipNoun(hours: Hour[], i: number): string {
  if (hours[i].radarNoun) return hours[i].radarNoun;
  const family = precipFamily(hours[i].kind);
  let end = i + 1;
  while (end < hours.length && isWet(hours[end]) && precipFamily(hours[end].kind) === family) end++;
  return phaseNoun(hours.slice(i, end).map((h) => ({ hour: h.index, kind: h.kind, amount: h.precipitation })));
}

// ---- Clothing ----

function wearTip(weatherData: WeatherData, hours: Hour[], now: Date): EverydayTip {
  const tz = weatherData.location.timezone;
  const wet = hours.filter(isWet);
  const maxGust = Math.max(0, ...hours.map((h) => h.gusts ?? 0));
  const feels = hours.flatMap((h) => (h.feelsLike === null ? [] : [h.feelsLike]));
  const minFeels = feels.length ? Math.min(...feels) : null;
  const maxFeels = feels.length ? Math.max(...feels) : null;
  const day = findDailyIndexByDateKey(weatherData, getDateKeyInTimezone(now, tz));
  const uv = day >= 0 ? finiteOrNull(weatherData.daily.uvIndexMax?.[day]) : null;
  const tip = (icon: IconName, title: string, detail: string): EverydayTip => ({
    id: 'wear',
    icon,
    title,
    status: 'info',
    statusLabel: t`Tipp`,
    detail,
  });

  if (wet.length > 0) {
    const startOf = (h: Hour) => {
      const noun = capitalize(precipNoun(hours, hours.indexOf(h)));
      return h === hours[0] ? t`${noun} schon jetzt` : t`${noun} ab ${hourLabel(h.time, now, tz)}`;
    };
    const when = startOf(wet[0]);
    // An umbrella does not help against snow and icy surfaces
    const ice = wet.find((h) => h.kind === 'freezing');
    if (ice) return tip('snowflake', t`Schuhe mit Profil`, t`${startOf(ice)}, es wird glatt`);
    const frozen = wet.filter((h) => h.kind === 'snow' || h.kind === 'sleet');
    if (frozen.length > 0 && wet.every((h) => h.kind === 'snow')) {
      return tip('cloud-snow', t`Winterjacke und feste Schuhe`, when);
    }
    if (frozen.length > 0) {
      // Sleet, or first snow, then rain: wet from above and on the ground
      const later = wet.find((h) => precipFamily(h.kind) !== precipFamily(wet[0].kind));
      const change = later && t`${when}, ab ${hourLabel(later.time, now, tz)} ${precipNoun(hours, hours.indexOf(later))}`;
      return tip('cloud-snow', t`Regenjacke und feste Schuhe`, change ?? when);
    }
    if (maxGust >= GUSTY_KMH) {
      return tip('hoodie', t`Regenjacke statt Schirm`, t`${when}, Böen bis ${Math.round(maxGust)} km/h`);
    }
    return tip('umbrella', t`Schirm einpacken`, when);
  }
  if (minFeels !== null && minFeels <= 0) {
    return tip('thermometer-cold', t`Winterjacke, Mütze, Handschuhe`, t`Gefühlt bis ${Math.round(minFeels)}°`);
  }
  if (minFeels !== null && minFeels < 10) {
    return tip('hoodie', t`Warme Jacke`, t`Gefühlt bis ${Math.round(minFeels)}°`);
  }
  if (minFeels !== null && minFeels < 16) {
    return tip('coat-hanger', t`Leichte Jacke reicht`, t`Gefühlt ${Math.round(minFeels)} bis ${Math.round(maxFeels ?? minFeels)}°`);
  }
  if (uv !== null && uv >= 6) {
    return tip('sunglasses', t`Sonnenschutz nicht vergessen`, t`UV-Index bis ${Math.round(uv)}`);
  }
  return tip('t-shirt', t`T-Shirt-Wetter`, t`Gefühlt bis ${Math.round(maxFeels ?? 20)}°`);
}

// ---- Cycling ----

function bikeProblem(h: Hour, i: number, hours: Hour[]): string | null {
  if (h.ice) return t({ message: 'Glätte', context: 'in a sentence' });
  if (isWet(h)) return precipNoun(hours, i);
  if ((h.gusts ?? 0) >= GUSTY_KMH) return t({ message: 'Böen', context: 'in a sentence' });
  return null;
}

function bikeTip(weatherData: WeatherData, hours: Hour[], now: Date): EverydayTip {
  const tz = weatherData.location.timezone;
  const base = { id: 'bike' as const, icon: 'bicycle' as const, title: t`Rad fahren` };
  const problems = hours.map(bikeProblem);
  const firstBad = problems.findIndex((p) => p !== null);
  const firstGood = problems.findIndex((p) => p === null);

  if (firstBad < 0) {
    return { ...base, status: 'good', statusLabel: t`Top`, detail: t`Trocken bis ${endLabel(hours[hours.length - 1], now, tz)}` };
  }
  if (firstGood < 0) {
    return {
      ...base,
      status: 'bad',
      statusLabel: t`Lieber nicht`,
      detail: t`${capitalize(problems[0]!)} die nächsten ${hours.length} Stunden`,
    };
  }
  if (firstBad > 0) {
    return {
      ...base,
      status: 'ok',
      statusLabel: t`Geht`,
      detail: t`Gut bis ${hourLabel(hours[firstBad].time, now, tz)}, dann ${problems[firstBad]!}`,
    };
  }
  return {
    ...base,
    status: 'ok',
    statusLabel: t`Später`,
    detail: t`${capitalize(problems[0]!)}, ab ${hourLabel(hours[firstGood].time, now, tz)} wieder gut`,
  };
}

// ---- Laundry ----

function dryProblem(h: Hour): string | null {
  // Only roughly: drizzle or showers, the laundry gets wet
  if (h.precipitation >= WET_MM || (h.probability ?? 0) >= 30) {
    const family = precipFamily(h.kind);
    return family === 'snow' || family === 'sleet' ? RADAR_NOUNS.snow : RADAR_NOUNS.rain;
  }
  if ((h.humidity ?? 0) >= 85) return t`zu feucht`;
  if (h.temperature !== null && h.temperature < 5) return t`zu kalt`;
  return null;
}

function laundryTip(weatherData: WeatherData, hours: Hour[], now: Date): EverydayTip {
  const tz = weatherData.location.timezone;
  const base = { id: 'laundry' as const, icon: 'coat-hanger' as const, title: t`Wäsche draußen` };

  // Next continuous stretch of daytime
  const firstDay = hours.findIndex((h) => h.isDay);
  if (firstDay < 0) {
    return { ...base, status: 'bad', statusLabel: t`Lieber nicht`, detail: t`Kein Tageslicht in Sicht` };
  }
  let lastDay = firstDay;
  while (lastDay + 1 < hours.length && hours[lastDay + 1].isDay) lastDay++;
  const period = hours.slice(firstDay, lastDay + 1);
  const dayWord =
    getDateKeyInTimezone(period[0].time, tz) === getDateKeyInTimezone(now, tz) ? t`Heute` : t`Morgen`;

  // Longest dry block in the stretch of daytime
  let best = { start: -1, length: 0 };
  let runStart = -1;
  period.forEach((h, i) => {
    if (dryProblem(h) === null) {
      if (runStart < 0) runStart = i;
      if (i - runStart + 1 > best.length) best = { start: runStart, length: i - runStart + 1 };
    } else {
      runStart = -1;
    }
  });

  if (best.length >= 3) {
    const from = getHourInTimezone(period[best.start].time, tz);
    const to = getHourInTimezone(new Date(period[best.start + best.length - 1].time.getTime() + 3600_000), tz);
    return {
      ...base,
      status: best.length >= 5 ? 'good' : 'ok',
      statusLabel: best.length >= 5 ? t`Top` : t`Geht`,
      detail: t`${dayWord} ${from}–${to} Uhr trocken`,
    };
  }

  // Most frequent reason in the stretch of daytime
  const counts = new Map<string, number>();
  for (const h of period) {
    const p = dryProblem(h);
    if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const reason = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? RADAR_NOUNS.rain;
  return { ...base, status: 'bad', statusLabel: t`Lieber nicht`, detail: t`${dayWord} ${reason}` };
}

// ---- On the go ----

function travelTip(weatherData: WeatherData, hours: Hour[], now: Date): EverydayTip {
  const tz = weatherData.location.timezone;
  const base = { id: 'travel' as const, icon: 'car' as const, title: t`Unterwegs` };

  const thunder = hours.find((h) => h.weatherCode !== null && h.weatherCode >= 95);
  const icy = hours.find((h) => h.ice !== null && h.ice !== 'rime');
  const rime = hours.find((h) => h.ice === 'rime');
  const maxGust = Math.max(0, ...hours.map((h) => h.gusts ?? 0));
  const visibilities = hours.flatMap((h) => (h.visibility === null ? [] : [h.visibility]));
  const fog = visibilities.length > 0 && Math.min(...visibilities) < FOG_M;

  if (icy) {
    return { ...base, status: 'bad', statusLabel: t`Vorsicht`, detail: t`Glätte möglich ab ${hourLabel(icy.time, now, tz)}` };
  }
  if (thunder) {
    return { ...base, status: 'bad', statusLabel: t`Vorsicht`, detail: t`Gewitter ab ${hourLabel(thunder.time, now, tz)}` };
  }
  if (maxGust >= STORM_KMH) {
    return { ...base, status: 'bad', statusLabel: t`Vorsicht`, detail: maxGust >= STORM_GUST_KMH ? t`Sturmböen bis ${Math.round(maxGust)} km/h` : t`Kräftige Böen bis ${Math.round(maxGust)} km/h` };
  }
  if (rime) {
    return { ...base, status: 'ok', statusLabel: t`Achtung`, detail: t`Reifglätte möglich ab ${hourLabel(rime.time, now, tz)}` };
  }
  if (fog) {
    return { ...base, status: 'ok', statusLabel: t`Achtung`, detail: t`Nebel, Sicht zeitweise unter 1 km` };
  }
  return { ...base, status: 'good', statusLabel: t`Freie Fahrt`, detail: t`Keine Glätte, kein Nebel` };
}

/** Four everyday tips for the next hours; empty without hourly values. */
export function buildEverydayTips(weatherData: WeatherData, now: Date): EverydayTip[] {
  const near = hoursFrom(weatherData, now, NEAR_HOURS);
  if (near.length === 0) return [];
  return [
    wearTip(weatherData, near, now),
    bikeTip(weatherData, near, now),
    laundryTip(weatherData, hoursFrom(weatherData, now, LAUNDRY_HOURS), now),
    travelTip(weatherData, near, now),
  ];
}
