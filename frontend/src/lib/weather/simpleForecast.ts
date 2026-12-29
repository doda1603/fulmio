import { locale } from '../i18n/language';
import { t } from '@lingui/core/macro';
import { capitalize, hourTime } from '../i18n/format';
import type { PollenAlertResult, PollenType, WeatherData } from './types';
import type { ConsensusData, ConsensusDayData } from '../weatherService';
import { fogVisibilityAt, getWeatherIconPng } from './icons';
import { getWeatherDescription } from './descriptions';
import { getFeelsLikeTemperature, getPollenAlertLevel, getPollenTypeName } from './astronomy';
import {
  computeDailySunshineHours,
  getConsensusRowIcon,
  getDailyIcon,
  getDayWind,
} from './dailyIcons';
import { formatPrecipInsightIcon } from './applyRadarNowcast';
import { coldRiskWord, phaseNoun, precipFamily, precipKindOfIcon, type PrecipFamily, type PrecipHour, RADAR_NOUNS } from './precipKind';
import { getHourIcon, slotPrecipProbability } from './slotIcons';
import { carryHourlySun, hourSkyCloud } from './sunshine';
import { addDaysToDateKey, finiteOrNull, formatTime, formatWeekdayShort, getCurrentSlotIndex, getDailyDateKey, getDailyDayRange, getDateKeyInTimezone, getRelativeDayLabel, TODAY } from './utils';
import type { IconName } from '../icons/glyphs';

// Building blocks of the weather page: short sentences and summarized values instead of raw data.

/** Local date (YYYY-MM-DD) and hour (0–23) per point in time, computed once per time axis. */
interface LocalSlot {
  key: string;
  hour: number;
}

const localSlotCache = new WeakMap<Date[], { tz: string; slots: LocalSlot[] }>();

function localSlots(times: Date[], tz: string): LocalSlot[] {
  const cached = localSlotCache.get(times);
  if (cached && cached.tz === tz) return cached.slots;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const slots = times.map((t) => {
    const parts = fmt.formatToParts(t);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return { key: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) % 24 };
  });
  localSlotCache.set(times, { tz, slots });
  return slots;
}

// ---- Next hours: one sentence for the page header ----

export type NextHoursTone = 'dry' | 'maybe' | 'wet';

export interface NextHoursOutlook {
  icon: IconName;
  text: string;
  tone: NextHoursTone;
}

const FAMILY_ICON: Record<PrecipFamily, IconName> = {
  liquid: 'cloud-rain',
  sleet: 'cloud-snow',
  snow: 'cloud-snow',
  freezing: 'snowflake',
  thunder: 'cloud-lightning',
};

const OUTLOOK_HOURS = 12;
const WET_MM = 0.1;
const WET_PROBABILITY = 50;
const SHOWER_RISK_PROBABILITY = 30;
/** A new type needs this many wet hours for the sentence to mention the change */
const CHANGE_MIN_HOURS = 2;

/** Type of precipitation of an hour, as its icon shows it, if it is wet enough for the sentence. */
function wetHour(weatherData: WeatherData, i: number): PrecipHour | null {
  const h = weatherData.hourly;
  const amount = finiteOrNull(h.precipitation?.[i]) ?? 0;
  if (amount < WET_MM) return null;
  const prob = finiteOrNull(h.precipitationProbability?.[i]);
  if (prob !== null && prob < WET_PROBABILITY) return null;
  const kind =
    precipKindOfIcon(getHourIcon(weatherData, i)) ??
    ((finiteOrNull(h.thunderstormProbability?.[i]) ?? 0) >= 50 ? 'thunder' : 'rain');
  return { hour: i, kind, amount };
}

interface OutlookSegment {
  family: PrecipFamily;
  hours: PrecipHour[];
  /** Index of the first hour */
  start: number;
}

/**
 * Wet hours from `from` until the first dry one or the end of the outlook. A new type
 * only counts from two hours on, otherwise the hour belongs to the type before.
 */
function wetRun(weatherData: WeatherData, from: number, end: number): { segments: OutlookSegment[]; dryAt: number | null } {
  const segments: OutlookSegment[] = [];
  let i = from;
  for (; i < end; i++) {
    const hour = wetHour(weatherData, i);
    if (!hour) break;
    const family = precipFamily(hour.kind);
    const last = segments[segments.length - 1];
    if (last && last.family === family) last.hours.push(hour);
    else segments.push({ family, hours: [hour], start: i });
  }
  const kept = segments.filter((seg, k) => k === 0 || seg.hours.length >= CHANGE_MIN_HOURS);
  const merged: OutlookSegment[] = [];
  for (const seg of kept) {
    const last = merged[merged.length - 1];
    if (last && last.family === seg.family) last.hours.push(...seg.hours);
    else merged.push({ ...seg, hours: [...seg.hours] });
  }
  return { segments: merged, dryAt: i < end ? i : null };
}

/**
 * Precipitation of the next 12 hours in one sentence ("Ab 15 Uhr Regen",
 * "Regen bis etwa 18 Uhr", "Die nächsten 12 Stunden trocken"). Within the radar period the
 * hourly values already contain the nowcast; whether it is wet now is decided
 * by the radar first.
 */
export function buildNextHoursOutlook(
  weatherData: WeatherData,
  now: Date = new Date(),
): NextHoursOutlook | null {
  const times = weatherData.hourly?.time;
  if (!times?.length) return null;
  const tz = weatherData.location.timezone;
  const start = getCurrentSlotIndex(times, now);
  const end = Math.min(times.length, start + OUTLOOK_HOURS + 1);
  if (start < 0 || end - start < 2) return null;

  const slots = localSlots(times, tz);
  const todayKey = getDateKeyInTimezone(now, tz);
  // The first hour of the following day is called "Mitternacht" instead of "morgen 0 Uhr"
  const at = (i: number) =>
    slots[i].key !== todayKey && slots[i].hour === 0
      ? t`Mitternacht`
      : slots[i].key === todayKey
        ? hourTime(slots[i].hour)
        : t`morgen ${hourTime(slots[i].hour)}`;

  const insight = weatherData.precipInsight;
  const radarWet = insight?.kind === 'raining' || insight?.kind === 'rain_until';
  const radarDry = insight?.kind === 'dry';

  /** Sentence part for the change of type: ", ab 18 Uhr Schnee" */
  const changeText = (segments: OutlookSegment[]) =>
    segments.length > 1 ? t`, ab ${at(segments[1].start)} ${phaseNoun(segments[1].hours)}` : '';

  // It is wet now if the radar says so, otherwise according to the current hour
  const nowRun = radarDry ? null : wetRun(weatherData, start, end);
  if (radarWet || (nowRun && nowRun.segments.length > 0)) {
    const run = nowRun ?? { segments: [], dryAt: null };
    const first = run.segments[0];
    // The radar knows the current type more precisely than the hour does
    const noun = radarWet ? (insight?.noun ?? (insight?.isSnow ? RADAR_NOUNS.snow : RADAR_NOUNS.rain)) : phaseNoun(first.hours);
    const icon = radarWet && insight ? formatPrecipInsightIcon(insight) : FAMILY_ICON[first.family];
    // Without a wet hour the rest counts from the next hour, as the radar reports it
    const rest = run.segments.length ? run : wetRun(weatherData, start + 1, end);
    const dryAt = run.segments.length ? run.dryAt : rest.segments.length ? rest.dryAt : start + 1;
    const change = changeText(rest.segments);
    const falls = `${capitalize(noun)}${change}`;
    let text = falls;
    if (dryAt !== null) text = change ? t`${falls}, bis etwa ${at(dryAt)}` : t`${falls} bis etwa ${at(dryAt)}`;
    else if (!change) text = t`${falls} hält an`;
    return { icon, text, tone: 'wet' };
  }

  // Radar announces precipitation: more precise than the hourly values, even if the
  // start is too weak for a wet hour
  if (insight?.kind === 'rain_in' && insight.minutes != null) {
    const noun = insight.noun ?? (insight.isSnow ? RADAR_NOUNS.snow : RADAR_NOUNS.rain);
    const startsAt = new Date(now.getTime() + insight.minutes * 60_000);
    return {
      icon: formatPrecipInsightIcon(insight),
      text: t`${capitalize(noun)} ab etwa ${formatTime(startsAt, tz)} Uhr`,
      tone: 'wet',
    };
  }

  for (let i = start + 1; i < end; i++) {
    if (!wetHour(weatherData, i)) continue;
    const { segments } = wetRun(weatherData, i, end);
    const noun = phaseNoun(segments[0].hours);
    const change = changeText(segments);
    const text = slots[i].key === todayKey ? capitalize(t`Ab ${at(i)} ${noun}${change}`) : t`${capitalize(noun)} ab ${at(i)}${change}`;
    return { icon: FAMILY_ICON[segments[0].family], text, tone: 'wet' };
  }

  let maxProb = 0;
  for (let i = start; i < end; i++) {
    maxProb = Math.max(maxProb, finiteOrNull(weatherData.hourly.precipitationProbability?.[i]) ?? 0);
  }
  if (maxProb >= SHOWER_RISK_PROBABILITY) {
    const risk = coldRiskWord(finiteOrNull(weatherData.hourly.temperature?.[start])) ?? t`Schauerrisiko`;
    return {
      icon: 'cloud',
      text: t`Meist trocken · ${risk} bis ${Math.round(maxProb)} %`,
      tone: 'maybe',
    };
  }
  return { icon: 'drop-slash', text: t`Die nächsten ${OUTLOOK_HOURS} Stunden trocken`, tone: 'dry' };
}

// ---- Times of day ----

export type DayPartKey = 'morning' | 'afternoon' | 'evening' | 'night';

export interface DayPart {
  key: DayPartKey;
  label: string;
  temperature: number | null;
  icon: string;
  precipProbability: number | null;
  precipitation: number;
  /** Slot is already over (today only) */
  past: boolean;
}

// Night = 00:00–06:00 of the following day, as usual in weather apps
const DAY_PARTS: { key: DayPartKey; label: string; from: number; to: number; nextDay?: boolean }[] = [
  { key: 'morning', label: t`Morgens`, from: 6, to: 12 },
  { key: 'afternoon', label: t`Mittags`, from: 12, to: 18 },
  { key: 'evening', label: t`Abends`, from: 18, to: 24 },
  { key: 'night', label: t`Nachts`, from: 0, to: 6, nextDay: true },
];

/** Order and names of the times of day, for example for column headers */
export const DAY_PART_ORDER: readonly { key: DayPartKey; label: string }[] = DAY_PARTS.map(({ key, label }) => ({
  key,
  label,
}));

function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function max(values: number[]): number | null {
  return values.length ? Math.max(...values) : null;
}

function min(values: number[]): number | null {
  return values.length ? Math.min(...values) : null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Values of an hourly field at the indices, without missing values. */
function pick(arr: ArrayLike<number> | null | undefined, idx: number[]): number[] {
  if (!arr) return [];
  const out: number[] = [];
  for (const i of idx) {
    const v = finiteOrNull(arr[i]);
    if (v !== null) out.push(v);
  }
  return out;
}

/**
 * Morning, noon, evening and night of a day: mean temperature, highest
 * rain risk, rain total and an icon from mean cloud cover and strongest hour.
 * Slots without hourly values (end of the forecast) are missing.
 */
export function buildDayParts(
  weatherData: WeatherData,
  dayIndex: number,
  now: Date = new Date(),
): DayPart[] {
  const dayKey = getDailyDateKey(weatherData, dayIndex);
  const times = weatherData.hourly?.time;
  if (!dayKey || !times?.length) return [];
  const slots = localSlots(times, weatherData.location.timezone);
  const nextKey = addDaysToDateKey(dayKey, 1);
  const h = weatherData.hourly;
  const parts: DayPart[] = [];

  for (const part of DAY_PARTS) {
    const key = part.nextDay ? nextKey : dayKey;
    const idx: number[] = [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i].key === key && slots[i].hour >= part.from && slots[i].hour < part.to) idx.push(i);
    }
    if (idx.length === 0) continue;

    const temperature = mean(pick(h.temperature, idx));
    const isDayVotes = pick(h.isDay, idx);
    const isDay = part.key !== 'night' && isDayVotes.filter((v) => v === 1).length * 2 >= isDayVotes.length;
    const precip = pick(h.precipitation, idx);
    const prob = max(pick(h.precipitationProbability, idx));
    const lastEnd = times[idx[idx.length - 1]].getTime() + 3600_000;

    parts.push({
      key: part.key,
      label: part.label,
      temperature: temperature === null ? null : Math.round(temperature),
      icon: getWeatherIconPng({
        isDay,
        cloudCover: mean(idx.map((i) => hourSkyCloud(weatherData, i, isDay))) ?? 0,
        precipitation: max(precip) ?? 0,
        // As with a single hour the amount decides, here that of the wettest hour
        precipitationProbability: slotPrecipProbability(
          max(precip),
          max(pick(h.rain, idx)),
          max(pick(h.showers, idx)),
          max(pick(h.snowfall, idx)),
        ),
        rain: max(pick(h.rain, idx)) ?? 0,
        showers: max(pick(h.showers, idx)) ?? 0,
        snowfall: max(pick(h.snowfall, idx)) ?? 0,
        temperature,
        windSpeed: max(pick(h.windSpeed, idx)),
        windGusts: max(pick(h.windGusts, idx)),
        visibility: median(idx.flatMap((i) => fogVisibilityAt(weatherData, i) ?? [])),
        thunderstormProbability: max(pick(h.thunderstormProbability, idx)),
        cape: max(pick(h.cape, idx)),
        liftedIndex: min(pick(h.liftedIndex, idx)),
        assumeUnknownSnow: true,
      }),
      precipProbability: prob === null ? null : Math.round(prob),
      precipitation: precip.reduce((a, b) => a + b, 0),
      past: lastEnd <= now.getTime(),
    });
  }

  return parts;
}

// ---- Daily consensus ----

function consensusByDate(consensus: ConsensusData | null | undefined): Map<string, ConsensusDayData> | null {
  if (!consensus?.days?.length) return null;
  return new Map(consensus.days.map((d) => [d.date, d]));
}

/**
 * Daily values from the multi-model consensus, hourly values still from the model.
 * Replaces per calendar day high/low, precipitation, rain risk, sun (except with the sun mix), wind and UV;
 * snow stays with the model (the consensus mixes cm and mm there). Without a consensus,
 * `weatherData` is returned unchanged.
 */
export function mergeConsensusDaily(
  weatherData: WeatherData,
  consensus: ConsensusData | null | undefined,
): WeatherData {
  const byDate = consensusByDate(consensus);
  if (!byDate) return weatherData;
  const d = weatherData.daily;
  const n = d.time?.length ?? 0;
  const copy = (arr: Float32Array | null) =>
    arr ? Float32Array.from(arr) : new Float32Array(n).fill(Number.NaN);
  const daily = {
    ...d,
    temperatureMax: copy(d.temperatureMax),
    temperatureMin: copy(d.temperatureMin),
    precipitationSum: copy(d.precipitationSum),
    rainSum: copy(d.rainSum),
    showersSum: copy(d.showersSum),
    precipitationProbabilityMax: copy(d.precipitationProbabilityMax),
    sunshineDuration: copy(d.sunshineDuration),
    windSpeedMax: copy(d.windSpeedMax),
    windGustsMax: copy(d.windGustsMax),
    windDirectionDominant: copy(d.windDirectionDominant),
    uvIndexMax: copy(d.uvIndexMax),
  };
  const set = (arr: Float32Array, i: number, value: number | null | undefined) => {
    const v = finiteOrNull(value);
    if (v !== null) arr[i] = v;
  };

  let merged = false;
  for (let i = 0; i < n; i++) {
    const key = getDailyDateKey(weatherData, i);
    const c = key ? byDate.get(key) : undefined;
    if (!c) continue;
    merged = true;
    set(daily.temperatureMax, i, c.tempMax);
    set(daily.temperatureMin, i, c.tempMin);
    set(daily.precipitationSum, i, c.precipSum);
    if (finiteOrNull(c.rainSum) !== null) {
      daily.rainSum[i] = c.rainSum;
      daily.showersSum[i] = 0;
    }
    set(daily.precipitationProbabilityMax, i, c.precipProb);
    // The sun mix (satellite + calibrated models) beats the consensus.
    if (!weatherData.sunshine) {
      set(daily.sunshineDuration, i, finiteOrNull(c.sunshineHours) === null ? null : c.sunshineHours * 3600);
    }
    set(daily.windSpeedMax, i, c.windSpeed);
    set(daily.windGustsMax, i, c.windGusts);
    set(daily.windDirectionDominant, i, c.windDir);
    set(daily.uvIndexMax, i, c.uvIndexMax);
  }

  return merged ? { ...weatherData, daily } : weatherData;
}

/**
 * Fresh snow per day as the sum of the hours. The consensus daily values are no good for this, and those
 * of the model give different centimeters than the "Schnee und Glätte" card, which calculates from the hours.
 */
function withSnowFromHours(data: WeatherData): WeatherData {
  const { time, snowfall } = data.hourly;
  if (!snowfall) return data;
  const snowfallSum = Float32Array.from(data.daily.time, (_, day) => {
    const range = getDailyDayRange(data, day);
    let sum = 0;
    let hours = 0;
    for (let i = 0; range && i < time.length; i++) {
      const cm = time[i] >= range.start && time[i] <= range.end ? finiteOrNull(snowfall[i]) : null;
      if (cm === null) continue;
      sum += cm;
      hours++;
    }
    return hours > 0 ? sum : (data.daily.snowfallSum?.[day] ?? Number.NaN);
  });
  return { ...data, daily: { ...data.daily, snowfallSum } };
}

/** Basis of the days on the weather page and in the shared image */
export interface DailyBasis {
  /** Hourly values for times of day, icons and gusts */
  hourly: WeatherData;
  /** Daily values with the consensus mixed in */
  dailyData: WeatherData;
  /** The hourly values come from the consensus (`buildConsensusHourly`) */
  hourlyFromConsensus: boolean;
}

/**
 * With consensus days and hours from the consensus, times of day, icons and gusts are calculated with
 * these hours, otherwise with the view's model. Daily values come from the consensus when
 * it is there. Consensus hours without consensus days do not count. The cloud cover of the
 * icons follows the view's sun mix there too, as in the hour strip.
 */
export function dailyBasis(
  weatherData: WeatherData,
  consensus: ConsensusData | null,
  consensusHourly: WeatherData | null,
): DailyBasis {
  if (!consensus || !consensusHourly) {
    return { hourly: weatherData, dailyData: mergeConsensusDaily(weatherData, consensus), hourlyFromConsensus: false };
  }
  // Daily values first: with the sun mix attached, the day would keep the model's sun
  const dailyData = withSnowFromHours(
    carryHourlySun(mergeConsensusDaily(consensusHourly, consensus), weatherData),
  );
  return {
    hourly: carryHourlySun(consensusHourly, weatherData),
    dailyData,
    hourlyFromConsensus: true,
  };
}

// ---- Daily list ----

export interface DayRow {
  index: number;
  /** "Heute", "Morgen" or weekday ("Mi.") */
  label: string;
  /** „29.10.“ */
  dateLabel: string;
  isToday: boolean;
  icon: string;
  tempMax: number | null;
  tempMin: number | null;
  precipProbability: number | null;
  precipitation: number | null;
  sunshineHours: number | null;
  windSpeedMax: number | null;
  /** On storm days the strongest gust of the hours, otherwise the daily value (`getDayWind`) */
  windGustsMax: number | null;
  /** Storm as in the daily icon */
  storm: boolean;
  windDirection: number | null;
  uvIndexMax: number | null;
  sunrise: Date | null;
  sunset: Date | null;
  /** Agreement between the models (0–100), only for consensus days */
  agreement: number | null;
}

/**
 * One row per day with data, icon as in the shared image and on the dashboard.
 * With `consensus` (values mixed in beforehand via `mergeConsensusDaily`) only the
 * days the consensus covers, with consensus icon and sunshine hours.
 */
export function buildDayRows(
  weatherData: WeatherData,
  now: Date = new Date(),
  consensus: ConsensusData | null = null,
): DayRow[] {
  const d = weatherData.daily;
  const tz = weatherData.location.timezone;
  const todayKey = getDateKeyInTimezone(now, tz);
  const sunshine = computeDailySunshineHours(weatherData);
  const byDate = consensusByDate(consensus);
  const rows: DayRow[] = [];

  for (let i = 0; i < (d.time?.length ?? 0); i++) {
    const tempMax = finiteOrNull(d.temperatureMax?.[i]);
    if (tempMax === null) continue;
    const key = getDailyDateKey(weatherData, i);
    // Do not show past days (clock change, old cache)
    if (key && key < todayKey) continue;
    const consensusDay = key && byDate ? byDate.get(key) : undefined;
    // No mix of consensus and model days, as in the expert list
    if (byDate && !consensusDay) continue;
    // With the sun mix, its sunshine hours also apply to consensus days
    const c =
      consensusDay && weatherData.sunshine && Number.isFinite(sunshine[i])
        ? { ...consensusDay, sunshineHours: sunshine[i] }
        : consensusDay;
    const relative = key ? getRelativeDayLabel(key, todayKey) : null;
    const wind = getDayWind(weatherData, i);
    rows.push({
      index: i,
      label: relative ?? formatWeekdayShort(d.time[i], tz),
      dateLabel: key ? new Date(`${key}T12:00:00Z`).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', timeZone: 'UTC' }) : '',
      isToday: relative === TODAY,
      icon: consensusDay
        ? getConsensusRowIcon(weatherData, i, consensusDay, { sunshine })
        : getDailyIcon(weatherData, i, sunshine[i]),
      tempMax,
      tempMin: finiteOrNull(d.temperatureMin?.[i]),
      precipProbability: finiteOrNull(d.precipitationProbabilityMax?.[i]),
      precipitation: finiteOrNull(d.precipitationSum?.[i]),
      sunshineHours: finiteOrNull(c ? c.sunshineHours : sunshine[i]),
      windSpeedMax: finiteOrNull(d.windSpeedMax?.[i]),
      windGustsMax: wind.gusts,
      storm: wind.storm,
      windDirection: finiteOrNull(d.windDirectionDominant?.[i]),
      uvIndexMax: finiteOrNull(d.uvIndexMax?.[i]),
      sunrise: d.sunrise?.[i] ?? null,
      sunset: d.sunset?.[i] ?? null,
      agreement: c ? finiteOrNull(c.confidence?.overall) : null,
    });
  }

  return rows;
}

// ---- Single hour ----

export interface HourDetails {
  description: string;
  feelsLike: number | null;
  precipitation: number;
  precipProbability: number | null;
  windSpeed: number | null;
  windGusts: number | null;
  windDirection: number | null;
  humidity: number | null;
}

/** Plain text and key figures of a forecast hour for the expanded hour strip. */
export function describeHour(weatherData: WeatherData, i: number): HourDetails {
  const h = weatherData.hourly;
  const temperature = finiteOrNull(h.temperature?.[i]);
  const windSpeed = finiteOrNull(h.windSpeed?.[i]);
  const humidity = finiteOrNull(h.humidity?.[i]);
  const isDayFlag = finiteOrNull(h.isDay?.[i]);

  return {
    description: getWeatherDescription({
      isDay: isDayFlag === null ? weatherData.current.isDay : isDayFlag === 1,
      cloudCover: hourSkyCloud(weatherData, i, isDayFlag === null ? weatherData.current.isDay : isDayFlag === 1),
      precipitation: finiteOrNull(h.precipitation?.[i]) ?? 0,
      precipitationProbability: finiteOrNull(h.precipitationProbability?.[i]),
      rain: finiteOrNull(h.rain?.[i]) ?? 0,
      showers: finiteOrNull(h.showers?.[i]) ?? 0,
      snowfall: finiteOrNull(h.snowfall?.[i]) ?? 0,
      temperature,
      windSpeed,
      windGusts: finiteOrNull(h.windGusts?.[i]),
      visibility: fogVisibilityAt(weatherData, i),
      thunderstormProbability: finiteOrNull(h.thunderstormProbability?.[i]),
      cape: finiteOrNull(h.cape?.[i]),
      liftedIndex: finiteOrNull(h.liftedIndex?.[i]),
      includeWindInDescription: false,
    }),
    feelsLike:
      temperature !== null && windSpeed !== null && humidity !== null
        ? getFeelsLikeTemperature(temperature, windSpeed, humidity).feelsLike
        : null,
    precipitation: finiteOrNull(h.precipitation?.[i]) ?? 0,
    precipProbability: finiteOrNull(h.precipitationProbability?.[i]),
    windSpeed,
    windGusts: finiteOrNull(h.windGusts?.[i]),
    windDirection: finiteOrNull(h.windDirection?.[i]),
    humidity,
  };
}

// ---- Air ----

const POLLEN_FIELDS: [PollenType, keyof NonNullable<WeatherData['airQuality']>][] = [
  ['alder', 'alderPollen'],
  ['birch', 'birchPollen'],
  ['grass', 'grassPollen'],
  ['mugwort', 'mugwortPollen'],
  ['olive', 'olivePollen'],
  ['ragweed', 'ragweedPollen'],
];

export interface PollenNow {
  /** Strongest pollen type, null without exposure */
  name: string | null;
  alert: PollenAlertResult;
}

/** Strongest pollen exposure at the current hour; null if there are no pollen values. */
export function getStrongestPollen(weatherData: WeatherData, now: Date = new Date()): PollenNow | null {
  const aq = weatherData.airQuality;
  if (!aq?.time?.length) return null;
  const i = getCurrentSlotIndex(aq.time, now);
  let best: PollenNow | null = null;
  for (const [type, field] of POLLEN_FIELDS) {
    const arr = aq[field] as Float32Array | null;
    const value = finiteOrNull(arr?.[i]);
    if (value === null) continue;
    const alert = getPollenAlertLevel(type, value);
    if (!best || alert.level > best.alert.level) {
      best = { name: alert.level > 0 ? getPollenTypeName(type) : null, alert };
    }
  }
  return best;
}

/** European air quality index at the current hour. */
export function getCurrentAqi(weatherData: WeatherData, now: Date = new Date()): number | null {
  const aq = weatherData.airQuality;
  if (!aq?.time?.length) return null;
  return finiteOrNull(aq.europeanAQI?.[getCurrentSlotIndex(aq.time, now)]);
}
