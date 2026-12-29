import { plural, t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { hourTime } from '../i18n/format';
import { kindForTemperature, precipFamily, precipKindOfIcon } from './precipKind';
import { getHourIcon } from './slotIcons';
import type { WeatherData } from './types';
import { addDaysToDateKey, finiteOrNull, formatWeekdayShort, getCurrentSlotIndex, getDateKeyInTimezone, getHourInTimezone, zonedMidnight, TODAY, TOMORROW } from './utils';

// "Schnee und Glätte" card: fresh snow, snow depth, snow line and icy surfaces. It only appears
// when snow is lying or coming, or when it may get slippery (`buildWinterOutlook`).
//
// Snow depth is only given for now, not as a forecast: the models reach different distances,
// and where one ends, the value jumps (measured in December 2026 in Zermatt: 38 to 111 cm
// within four hours with 1.4 cm of fresh snow, on the Feldberg 31 to 0 cm).

type Series = ArrayLike<number> | null | undefined;

const HOUR_MS = 3600_000;
const at = (series: Series, i: number) => finiteOrNull(series?.[i]);

// ---- Icy surfaces ----

/** Glaze ice, slippery snow, refreezing wet, hoarfrost */
export type IceKind = 'glaze' | 'snow' | 'refreeze' | 'rime';

const SEVERITY: Record<IceKind, number> = { glaze: 3, snow: 2, refreeze: 2, rime: 1 };
const WET_MM = 0.1;
/** Up to this air temperature, snow stays on roads and paths */
const SNOW_STAYS_C = 1;
/** Paths are still wet this long after rain or a thaw */
const WET_HOURS = 6;
/** Without a ground value, frost only counts in almost saturated air (like the notice in `hazards.ts`) */
const RIME_HUMIDITY = 95;
/** From this snow depth on, the ground temperature measures the ground under the snow, not the path */
const COVER_CM = 1;

/**
 * Icy surfaces in hour `i`. Frozen means: air or ground at 0 °C or below. At night the ground
 * cools below the air, and conversely bridges freeze before the ground, so either one is enough.
 */
export function iceKindAt(weatherData: WeatherData, i: number): IceKind | null {
  const h = weatherData.hourly;
  const air = at(h.temperature, i);
  if (air === null) return null;
  const covered = (at(h.snowDepth, i) ?? 0) * 100 >= COVER_CM;
  const ground = covered ? null : at(h.groundTemperature, i);
  const frozen = air <= 0 || (ground !== null && ground <= 0);

  const isWet = (k: number) => (at(h.precipitation, k) ?? 0) >= WET_MM || (at(h.snowfall, k) ?? 0) >= WET_MM;
  const familyAt = (k: number) =>
    precipFamily(precipKindOfIcon(getHourIcon(weatherData, k)) ?? kindForTemperature(at(h.temperature, k)));

  if (isWet(i)) {
    const family = familyAt(i);
    if (family === 'freezing') return 'glaze';
    if (family === 'snow' || family === 'sleet') return frozen || air <= SNOW_STAYS_C ? 'snow' : null;
    if (frozen) return 'glaze';
    return ground === null && air <= SNOW_STAYS_C ? 'refreeze' : null;
  }

  if (!frozen) return null;
  for (let k = i - 1; k >= Math.max(0, i - WET_HOURS); k--) {
    if (isWet(k)) return familyAt(k) === 'snow' ? 'snow' : 'refreeze';
    if (covered && (at(h.temperature, k) ?? 0) > SNOW_STAYS_C) return 'refreeze';
  }
  const dewPoint = at(h.dewPoint, i);
  const onGround = ground !== null && ground <= 0 && dewPoint !== null && dewPoint >= ground;
  const inAir = air <= 0 && (at(h.humidity, i) ?? 0) >= RIME_HUMIDITY;
  return onGround || inAir ? 'rime' : null;
}

/** Icy surfaces per hour from `from` on. A single hour of hoarfrost does not count. */
export function iceKinds(weatherData: WeatherData, from: number, count: number): (IceKind | null)[] {
  const kinds = Array.from({ length: Math.max(0, count) }, (_, k) => iceKindAt(weatherData, from + k));
  return kinds.map((kind, k) => (kind === 'rime' && !kinds[k - 1] && !kinds[k + 1] ? null : kind));
}

export interface IceRisk {
  kind: IceKind;
  /** „Reifglätte“ */
  label: string;
  /** „morgen 5 bis 9 Uhr“, „jetzt bis 10 Uhr“ */
  when: string;
  /** Where it comes from, one short sentence */
  detail: string;
  /** Start of the sentence for the headline: "Morgen früh", "In der Nacht", "Jetzt", "Heute ab 15 Uhr" */
  start: string;
}

const ICE_WORDS: Record<IceKind, { label: string; detail: string }> = {
  glaze: { label: t`Glatteis`, detail: t`Regen gefriert auf Straßen und Wegen.` },
  snow: { label: t`Schneeglätte`, detail: t`Schnee bleibt auf Straßen und Wegen liegen.` },
  refreeze: { label: t`Überfrierende Nässe`, detail: t`Nasse Wege können gefrieren.` },
  rime: { label: t`Reifglätte`, detail: t`Feuchte Luft setzt sich auf kaltem Boden als Reif ab.` },
};

/** The morning: hours 4 to 9 at the place */
const MORNING_FROM = 4;
const MORNING_END = 10;
const EVENING_FROM = 19;
/** If the morning ends sooner than this, the card looks ahead to the next one */
const MIN_WINDOW_HOURS = 6;
/** Short pauses do not split an icy stretch */
const ICE_GAP_HOURS = 2;

const NOW = t`Jetzt`;

function iceRisk(weatherData: WeatherData, nowIndex: number, now: Date): IceRisk | null {
  const times = weatherData.hourly.time;
  const tz = weatherData.location.timezone;
  const hourAt = (i: number) => getHourInTimezone(times[i], tz);

  let end = nowIndex + 1;
  while (end < times.length && (end - nowIndex < MIN_WINDOW_HOURS || hourAt(end) !== MORNING_END)) end++;

  const kinds = iceKinds(weatherData, nowIndex, end - nowIndex);
  const blocks: { from: number; to: number; kind: IceKind }[] = [];
  kinds.forEach((kind, k) => {
    if (!kind) return;
    const i = nowIndex + k;
    const last = blocks[blocks.length - 1];
    if (last && i - last.to <= ICE_GAP_HOURS) {
      last.to = i + 1;
      if (SEVERITY[kind] > SEVERITY[last.kind]) last.kind = kind;
    } else {
      blocks.push({ from: i, to: i + 1, kind });
    }
  });
  if (!blocks.length) return null;
  const worst = blocks.reduce((a, b) => (SEVERITY[b.kind] > SEVERITY[a.kind] ? b : a));

  const today = getDateKeyInTimezone(now, tz);
  const startHour = hourAt(worst.from);
  const startsToday = getDateKeyInTimezone(times[worst.from], tz) === today;
  const reachesMorning = hourAt(worst.to - 1) >= MORNING_FROM;
  let start: string;
  if (worst.from === nowIndex) start = NOW;
  else if (startHour < MORNING_END && reachesMorning) start = startsToday ? t`Heute früh` : t`Morgen früh`;
  else if (startHour < MORNING_FROM || startHour >= EVENING_FROM) start = t`In der Nacht`;
  else start = t`Heute ab ${hourTime(startHour)}`;
  return {
    kind: worst.kind,
    ...ICE_WORDS[worst.kind],
    when: spanLabel(times[worst.from], new Date(times[worst.to - 1].getTime() + HOUR_MS), now, tz, {
      running: worst.from === nowIndex,
      open: worst.to >= end,
    }),
    start,
  };
}

/** 0 for today, 1 for tomorrow, 2 for the day after; anything else counts as today */
function daysAhead(time: Date, now: Date, tz: string): number {
  const key = getDateKeyInTimezone(time, tz);
  const today = getDateKeyInTimezone(now, tz);
  return Math.max(0, [0, 1, 2].findIndex((d) => addDaysToDateKey(today, d) === key));
}

/** "15 Uhr", "morgen 15 Uhr", "übermorgen 15 Uhr" */
function onDay(days: number, clock: string): string {
  if (days === 1) return t`morgen ${clock}`;
  return days === 2 ? t`übermorgen ${clock}` : clock;
}

const dayClock = (time: Date, now: Date, tz: string) => onDay(daysAhead(time, now, tz), hourTime(getHourInTimezone(time, tz)));

function spanLabel(
  start: Date,
  end: Date,
  now: Date,
  tz: string,
  { running, open }: { running: boolean; open: boolean },
): string {
  // Lasting to the end of the period does not mean it is over then
  if (open) return running ? t`jetzt bis mindestens ${dayClock(end, now, tz)}` : t`ab ${dayClock(start, now, tz)}`;
  if (running) return t`jetzt bis ${dayClock(end, now, tz)}`;
  const day = daysAhead(start, now, tz);
  if (day !== daysAhead(end, now, tz)) return t`${dayClock(start, now, tz)} bis ${dayClock(end, now, tz)}`;
  const from = getHourInTimezone(start, tz);
  const to = getHourInTimezone(end, tz);
  return onDay(day, t`${from} bis ${to} Uhr`);
}

// ---- Fresh snow ----

const SNOW_DAYS = 7;
/** Snow in the next 24 hours counts from this amount */
const NEAR_SNOW_CM = 0.5;
/** A day with this much snow within `SIGHT_DAYS` counts as "in sight" */
const DAY_SNOW_CM = 1;
const SIGHT_DAYS = 5;
/** If the snow falls warmer than this on average, hardly any of it stays */
const MELT_C = 1;

export interface SnowDay {
  dateKey: string;
  /** „Heute“, „Morgen“, „Do“ */
  label: string;
  /** cm; today only what is still to come */
  cm: number;
}

export interface NewSnow {
  /** cm in the next 24 hours */
  next24: number;
  days: SnowDay[];
  /** The first day with a notable amount of snow within the next five days */
  firstDay: SnowDay | null;
  /** The next snow falls in air so mild that hardly any of it will stay */
  melts: boolean;
}

/** At Open-Meteo, 1 mm of precipitation makes 0.7 cm of fresh snow */
const SNOW_CM_PER_MM = 0.7;
const RADAR_STEP_MS = 300_000;

/** Fresh snow of one hour in cm. Where the radar applies, the field holds millimeters (see `applyRadarNowcast`). */
function snowCmAt(weatherData: WeatherData, i: number): number {
  const value = at(weatherData.hourly.snowfall, i) ?? 0;
  const from = weatherData.nowcastSteps?.[0]?.time.getTime();
  const until = weatherData.precipSourceUntil?.getTime();
  if (from === undefined || until === undefined) return value;
  const end = weatherData.hourly.time[i].getTime();
  const isRadar = end - HOUR_MS < until && end > from - RADAR_STEP_MS;
  return isRadar ? value * SNOW_CM_PER_MM : value;
}

function newSnow(weatherData: WeatherData, nowIndex: number, now: Date): NewSnow {
  const h = weatherData.hourly;
  const tz = weatherData.location.timezone;
  const today = getDateKeyInTimezone(now, tz);
  const keys = Array.from({ length: SNOW_DAYS }, (_, d) => addDaysToDateKey(today, d));
  const sums = new Map(keys.map((key) => [key, 0]));
  const hours: { key: string; index: number; cm: number }[] = [];
  let next24 = 0;
  for (let i = nowIndex; i < h.time.length; i++) {
    const cm = snowCmAt(weatherData, i);
    if (cm <= 0) continue;
    const key = getDateKeyInTimezone(h.time[i], tz);
    if (!sums.has(key)) break;
    sums.set(key, sums.get(key)! + cm);
    hours.push({ key, index: i, cm });
    if (i - nowIndex < 24) next24 += cm;
  }

  const days = keys.map((dateKey, d) => ({
    dateKey,
    label:
      d === 0 ? TODAY : d === 1 ? TOMORROW : formatWeekdayShort(zonedMidnight(dateKey, tz), tz).replace('.', ''),
    cm: sums.get(dateKey)!,
  }));
  const firstDay = days.slice(0, SIGHT_DAYS).find((day) => day.cm >= DAY_SNOW_CM) ?? null;

  const near = next24 >= NEAR_SNOW_CM;
  const next = hours.filter((s) => (near ? s.index - nowIndex < 24 : s.key === firstDay?.dateKey));
  const amount = next.reduce((sum, s) => sum + s.cm, 0);
  const warmth = next.reduce((sum, s) => sum + s.cm * (at(h.temperature, s.index) ?? 0), 0);
  return { next24, days, firstDay, melts: amount > 0 && warmth / amount > MELT_C };
}

/** „unter 1 cm“, „6 cm“ */
export function formatSnowCm(cm: number): string {
  return cm < 0.95 ? t`unter 1 cm` : `${Math.round(cm)} cm`;
}

// ---- Snow line ----

const LINE_HOURS = 48;
const MIN_LINE_HOURS = 12;
/** Without a snow line from the model: this far below the freezing level, snow turns into rain */
const BELOW_FREEZING_LEVEL_M = 300;
/** Only a change of at least this many meters is news */
const LINE_CHANGE_M = 200;
/** If the line is always higher than this above the place, it says nothing there */
const LINE_FAR_M = 1500;

export interface SnowLinePoint {
  time: Date;
  /** m above sea level */
  height: number;
  /** Precipitation falls in this hour */
  wet: boolean;
}

export interface SnowLine {
  points: SnowLinePoint[];
  /** m above sea level, now */
  now: number;
  /** Elevation of the place according to the model */
  elevation: number;
  /** „sinkt bis morgen 6 Uhr auf 400 m“ */
  trend: string;
  /** Estimated from the freezing level, the model provides no snow line */
  estimated: boolean;
}

/** Rounded to 100 m, the line is no more precise than that: "1.400 m" */
export function formatHeight(meters: number, step = 100): string {
  return `${Math.max(0, Math.round(meters / step) * step).toLocaleString(locale)} m`;
}

function snowLine(weatherData: WeatherData, nowIndex: number, now: Date): SnowLine | null {
  const elevation = finiteOrNull(weatherData.location.elevation);
  if (elevation === null) return null;
  const h = weatherData.hourly;
  const m = weatherData.minutely15;
  const count = Math.min(LINE_HOURS, h.time.length - nowIndex);

  const series = (heightAt: (i: number) => number | null): SnowLinePoint[] => {
    const points: SnowLinePoint[] = [];
    for (let i = nowIndex; i < nowIndex + count; i++) {
      const height = heightAt(i);
      if (height === null) break;
      points.push({ time: h.time[i], height, wet: (at(h.precipitation, i) ?? 0) >= WET_MM });
    }
    return points;
  };

  const quarterOf = new Map((m?.time ?? []).map((t, i) => [t.getTime(), i]));
  let points = series((i) => {
    const quarter = quarterOf.get(h.time[i].getTime());
    return quarter === undefined ? null : at(m?.snowfallHeight, quarter);
  });
  const estimated = points.length < MIN_LINE_HOURS;
  if (estimated) {
    points = series((i) => {
      const level = at(h.freezingLevelHeight, i);
      return level === null ? null : level - BELOW_FREEZING_LEVEL_M;
    });
  }
  if (points.length < MIN_LINE_HOURS) return null;
  if (Math.min(...points.map((p) => p.height)) > elevation + LINE_FAR_M) return null;
  return {
    points,
    now: points[0].height,
    elevation,
    trend: lineTrend(points, now, weatherData.location.timezone),
    estimated,
  };
}

/** The one or two big movements: "sinkt bis morgen 6 Uhr auf 400 m, steigt dann auf 1.900 m" */
function lineTrend(points: SnowLinePoint[], now: Date, tz: string): string {
  const start = points[0].height;
  const lowest = points.reduce((a, b) => (b.height < a.height ? b : a));
  const highest = points.reduce((a, b) => (b.height > a.height ? b : a));
  const moves = [
    ...(start - lowest.height >= LINE_CHANGE_M ? [{ point: lowest, falls: true }] : []),
    ...(highest.height - start >= LINE_CHANGE_M ? [{ point: highest, falls: false }] : []),
  ].sort((a, b) => a.point.time.getTime() - b.point.time.getTime());
  if (!moves.length) return t`bleibt etwa gleich`;
  return moves
    .map(({ point, falls }, k) => {
      const height = formatHeight(point.height);
      if (k > 0) return falls ? t`sinkt dann auf ${height}` : t`steigt dann auf ${height}`;
      const when = dayClock(point.time, now, tz);
      return falls ? t`sinkt bis ${when} auf ${height}` : t`steigt bis ${when} auf ${height}`;
    })
    .join(', ');
}

// ---- Card ----

export interface WinterOutlook {
  /** The most important thing in one sentence */
  headline: string;
  snow: NewSnow;
  /** Snow depth now in cm according to the model, null without snow cover */
  depthCm: number | null;
  line: SnowLine | null;
  ice: IceRisk | null;
}

function headlineOf(snow: NewSnow, depthCm: number | null, ice: IceRisk | null): string {
  if (ice?.kind === 'glaze') return t`${ice.start} ist Glatteis möglich`;
  if (snow.next24 >= NEAR_SNOW_CM) {
    return snow.next24 < 0.95
      ? t`Etwas Neuschnee in den nächsten 24 Stunden, unter 1 cm`
      : t`Rund ${formatSnowCm(snow.next24)} Neuschnee in den nächsten 24 Stunden`;
  }
  if (snow.firstDay) {
    const { dateKey, label, cm } = snow.firstDay;
    const weekday = new Date(`${dateKey}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'long', timeZone: 'UTC' });
    const day = label === TODAY || label === TOMORROW ? label : t`Am ${weekday}`;
    const amount = formatSnowCm(cm);
    return Math.round(cm) === 1 ? t`${day} kommt rund ${amount} Schnee` : t`${day} kommen rund ${amount} Schnee`;
  }
  if (ice) return ice.start === NOW ? t`${ice.start} kann es glatt sein` : t`${ice.start} kann es glatt werden`;
  return plural(depthCm ?? 0, { one: '# cm Schnee liegt, neuer ist kaum in Sicht', other: '# cm Schnee liegen, neuer ist kaum in Sicht' });
}

/** Snow depth now in cm according to the model, null without snow cover. Never for later days, see above. */
export function snowDepthNowCm(weatherData: WeatherData, now: Date): number | null {
  const times = weatherData.hourly?.time;
  const depth =
    (times?.length ? at(weatherData.hourly.snowDepth, Math.max(0, getCurrentSlotIndex(times, now))) : null) ??
    finiteOrNull(weatherData.current?.snowDepth) ??
    0;
  const cm = Math.round(depth * 100);
  return cm >= COVER_CM ? cm : null;
}

/**
 * Content of the "Schnee und Glätte" card, null if no snow is lying or coming and no icy surfaces
 * are expected. `weatherData` holds the hours of the page (from the consensus).
 */
export function buildWinterOutlook(weatherData: WeatherData, now: Date): WinterOutlook | null {
  const times = weatherData.hourly?.time;
  if (!times?.length) return null;
  const nowIndex = Math.max(0, getCurrentSlotIndex(times, now));

  const depthCm = snowDepthNowCm(weatherData, now);
  const snow = newSnow(weatherData, nowIndex, now);
  const ice = iceRisk(weatherData, nowIndex, now);
  if (depthCm === null && !ice && snow.next24 < NEAR_SNOW_CM && !snow.firstDay) return null;

  return {
    headline: headlineOf(snow, depthCm, ice),
    snow,
    depthCm,
    line: snowLine(weatherData, nowIndex, now),
    ice,
  };
}
