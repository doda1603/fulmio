import type { IconName } from '../icons/glyphs';
import type { ConsensusData } from '../weatherService';
import { findBestDay } from './dayOverview';
import { getTemperatureHex } from './levels';
import { describeDayPrecip, formatPrecipAmount, type DayPrecip, type PrecipFamily } from './precipKind';
import { shareFileName } from './shareCard';
import { buildDayParts, buildDayRows, dailyBasis, DAY_PART_ORDER, type DayRow } from './simpleForecast';
import type { SkySceneKey } from './skyScene';
import type { WeatherData } from './types';
import { formatDecimal, getDailyDateKey, getDateKeyInTimezone, getHourInTimezone, weatherIconSrc } from './utils';

// "Vorhersage teilen": content of the images for the next 3, 7 or 14 days. It is drawn
// in shareForecastCanvas.ts, only values and texts are here. High, low and rain
// come from the consensus, as in the daily list of the weather page. With the consensus
// hourly values (consensusHourly.ts), times of day, icons and gusts also come from there,
// otherwise from the view's model.

export type ShareForecastRange = 3 | 7 | 14;
export const SHARE_FORECAST_RANGES: readonly ShareForecastRange[] = [3, 7, 14];

/** 3 days in detail, otherwise as a grid with times of day or compactly as a list with temperature bars */
export type ShareForecastLayout = 'detail' | 'grid' | 'list';

/** Without a choice, 7 days show the times of day, 14 days the compact list */
export const DEFAULT_SHARE_PARTS: Record<ShareForecastRange, boolean> = { 3: true, 7: true, 14: false };
/** This many days fit into the grid of one image, more are spread over further images */
const GRID_DAYS_PER_IMAGE = 7;

/** From this time of day at the place the forecast starts with tomorrow, today is almost over then */
const EVENING_FROM_HOUR = 18;
/** Rain risk from which a day counts as wet (like the rain icon of a day) */
const WET_FROM = 50;
const MAYBE_FROM = 30;
/** From this rain risk on the image shows the number */
const SHOW_RAIN_FROM = 10;
/** Below this agreement between the models a day counts as uncertain */
const UNCERTAIN_BELOW = 50;
const HEAT_FROM = 30;
/** The end must be this many degrees warmer or cooler than the start to be mentioned */
const TREND_MIN = 5;
const MAX_NOTES = 3;

export interface ShareForecastPart {
  /** „Morgens“ */
  label: string;
  /** Image path of the weather icon */
  icon: string;
  /** "7°" or "–" */
  temperature: string;
  /** "40 %", only from 10 % */
  rain: string | null;
  /** "1,2 mm", only from 0.1 mm */
  amount: string | null;
  /** Slot is already over today */
  past: boolean;
}

export interface ShareForecastDay {
  /** "Heute", "Morgen" or "Mi." */
  label: string;
  /** "Heute", "Morgen" or "Mittwoch" */
  longLabel: string;
  /** „09.12.“ */
  dateLabel: string;
  /** Image path of the weather icon */
  icon: string;
  high: string;
  low: string | null;
  /** „9° / 1°“ */
  range: string;
  precipProbability: number | null;
  precipitation: number | null;
  /** "40 %", only from 10 % */
  rain: string | null;
  /** "4,2 mm" over the whole day, only from 0.1 mm */
  amount: string | null;
  /** Rain is more likely than not */
  wet: boolean;
  /** "Regen", "Schneeregen", "Schnee, dann Regen" … from the hours, without them from the daily icon */
  precipLabel: string;
  /** "Regen am Nachmittag", "erst Schnee, ab Mittag Regen"; null without wet hours */
  precipPhrase: string | null;
  /** Sun, rain and wind in short sentences for the detailed view */
  facts: string[];
  /** Morning, noon, evening, night; null where hourly values are missing. Empty without any hourly value. */
  parts: (ShareForecastPart | null)[];
  /** Position of the temperature bar on the shared scale, 0 to 1 */
  bar: { from: number; to: number; colorLow: string; colorHigh: string } | null;
  /** Clearly the nicest day (`findBestDay`) */
  best: boolean;
}

export interface ShareForecastNote {
  icon: IconName;
  text: string;
}

/** One image of the forecast; 14 days with times of day become two images of one week each */
export interface ShareForecastPage {
  days: ShareForecastDay[];
  /** "7 Tage · 8.–14. Dezember" or "Woche 2 von 2 · 15.–21. Dezember" */
  periodLine: string;
  headline: string;
  notes: ShareForecastNote[];
  uncertainFrom: number | null;
  alt: string;
  fileName: string;
}

export interface ShareForecastOptions {
  /** Show times of day; 3 days always show them. If not given, as in `DEFAULT_SHARE_PARTS`. */
  parts?: boolean;
  /** Hourly values from the consensus (`buildConsensusHourly`), otherwise the hours are calculated with the model */
  consensusHourly?: WeatherData | null;
}

export interface ShareForecast {
  range: ShareForecastRange;
  layout: ShareForecastLayout;
  /** Times of day are visible */
  withParts: boolean;
  /** Times of day, icons and gusts come from the consensus hourly values */
  hourlyFromConsensus: boolean;
  /** One image per page, usually just one */
  pages: ShareForecastPage[];
  place: string;
  /** "7 Tage", with less data the actual number */
  title: string;
  /** „8.–14. Dezember“ */
  period: string;
  /** „7 Tage · 8.–14. Dezember“ */
  periodLine: string;
  /** Sentence about the rain over the whole period */
  headline: string;
  /** Thunderstorm, storm, snow, frost, heat, nicest day, trend; at most three */
  notes: ShareForecastNote[];
  days: ShareForecastDay[];
  /** Names of the columns in the grid */
  partLabels: string[];
  /** From this day on the models disagree, otherwise null */
  uncertainFrom: number | null;
  /** Source of the values, shown at the bottom of the image */
  source: string;
  /** Sky in the background according to the prevailing weather */
  sceneKey: SkySceneKey;
  /** Clouds in the sky, 0 to 1 */
  clouds: number;
  alt: string;
  fileName: string;
}

const MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];
const MONTHS_SHORT = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "−3°" with a real minus sign */
export const degrees = (value: number) => `${Math.round(value)}°`.replace('-', '−');

/** Day with everything the sentences need */
export interface WorkDay {
  row: DayRow;
  key: string;
  /** Days from today */
  offset: number;
  weekday: string;
  iconName: string;
  /** Type and course of the precipitation from the hours, null without a wet hour */
  precip: DayPrecip | null;
  peakGusts: number | null;
  storm: boolean;
}

/** "8.–14. Dezember" or "29. Dez. – 4. Jan." from date keys */
export function formatPeriod(firstKey: string, lastKey: string): string {
  const [, m1, d1] = firstKey.split('-').map(Number);
  const [, m2, d2] = lastKey.split('-').map(Number);
  if (firstKey === lastKey) return `${d1}. ${MONTHS[m1 - 1]}`;
  if (m1 === m2) return `${d1}.–${d2}. ${MONTHS[m1 - 1]}`;
  return `${d1}. ${MONTHS_SHORT[m1 - 1]} – ${d2}. ${MONTHS_SHORT[m2 - 1]}`;
}

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000);
}

/** Name of the icon without path and extension: "day_sunny_cloud" */
function iconBase(icon: string): string {
  return icon.replace(/^.*\//, '').replace(/\.\w+$/, '');
}

const isSnowIcon = (name: string) => /snow|sleet/.test(name);
const isThunderIcon = (name: string) => name.startsWith('thunder');

const FAMILY_NOUN: Record<PrecipFamily, string> = {
  liquid: 'Regen',
  sleet: 'Schneeregen',
  snow: 'Schnee',
  freezing: 'gefrierender Regen',
  thunder: 'Gewitter',
};

/** Type from the daily icon, for days without hourly values */
function iconFamily(name: string): PrecipFamily {
  if (name.startsWith('thunder')) return 'thunder';
  if (name.includes('sleet')) return 'sleet';
  return name.includes('snow') ? 'snow' : 'liquid';
}

/** Types of a day from the hours, without hourly values from the daily icon */
export function familiesOf(day: WorkDay): PrecipFamily[] {
  return day.precip?.families ?? [iconFamily(day.iconName)];
}

/** „Regen“, „Schauer“, „Schnee, dann Regen“ */
export function dayLabel(day: WorkDay): string {
  return day.precip?.label ?? FAMILY_NOUN[iconFamily(day.iconName)];
}

/**
 * Word for wet days in the sentence. One day with a change names the course ("erst Schnee, ab
 * Mittag Regen"), several days name the types together ("Regen, teils mit Schnee"). Thunderstorms and
 * freezing rain have their own notes, here the precipitation underneath counts.
 */
function runNoun(days: WorkDay[]): string {
  if (days.length === 1) {
    const precip = days[0].precip;
    return precip && precip.phases.length > 1 && !precip.alternating ? precip.phrase : dayLabel(days[0]);
  }
  const families = new Set(days.flatMap(familiesOf));
  const main = [...families].filter((f) => f !== 'thunder' && f !== 'freezing');
  if (main.length === 0) return families.has('thunder') ? 'Gewitter' : 'gefrierender Regen';
  if (main.length === 1) {
    if (main[0] !== 'liquid') return FAMILY_NOUN[main[0]];
    const nouns = new Set(days.map((d) => d.precip?.phases.find((p) => p.family === 'liquid')?.noun ?? 'Regen'));
    return nouns.size === 1 ? [...nouns][0] : 'Regen';
  }
  if (families.has('liquid')) return families.has('snow') ? 'Regen, teils mit Schnee' : 'Regen, teils mit Schneeregen';
  return 'Schnee und Schneeregen';
}

function isWet(day: WorkDay): boolean {
  const prob = day.row.precipProbability;
  return prob !== null ? prob >= WET_FROM : (day.row.precipitation ?? 0) >= 1;
}

function isMaybe(day: WorkDay): boolean {
  if (isWet(day)) return false;
  const prob = day.row.precipProbability;
  return prob !== null ? prob >= MAYBE_FROM : (day.row.precipitation ?? 0) >= 0.3;
}

/** "heute", "morgen", "Mittwoch", after a week "Mi. 16.12." */
export function dayName(day: WorkDay): string {
  if (day.offset === 0) return 'heute';
  if (day.offset === 1) return 'morgen';
  if (day.offset < 7) return day.weekday;
  return `${day.row.label} ${day.row.dateLabel}`;
}

/** "heute", "morgen" or "am Mittwoch" */
function dayRef(day: WorkDay): string {
  return day.offset <= 1 ? dayName(day) : `am ${dayName(day)}`;
}

/** One sentence about the rain: when it gets wet or when it stops. */
function buildHeadline(days: WorkDay[]): string {
  const n = days.length;
  if (n === 0) return '';
  const wet = days.map(isWet);
  const firstWet = wet.indexOf(true);

  if (firstWet === -1) {
    if (days.some(isMaybe)) return 'Meist trocken, nur vereinzelt Schauer möglich.';
    return n === 1 ? `${capitalize(dayName(days[0]))} bleibt es trocken.` : `Die nächsten ${n} Tage bleibt es trocken.`;
  }

  if (wet.every(Boolean)) {
    const noun = runNoun(days);
    return n === 1 ? `${capitalize(dayRef(days[0]))} ${noun}.` : `An allen ${n} Tagen ${noun}.`;
  }

  let runEnd = firstWet;
  while (runEnd + 1 < n && wet[runEnd + 1]) runEnd++;
  const run = runEnd - firstWet + 1;
  const noun = runNoun(days.slice(firstWet, runEnd + 1));

  if (firstWet === 0) {
    // "Heute", "Morgen" or "Am Mittwoch", after a week "Am Di. 15.12."
    const span =
      run === 1
        ? capitalize(dayRef(days[0]))
        : run === 2
          ? `${capitalize(dayRef(days[0]))} und ${dayName(days[1])}`
          : `Bis ${dayName(days[runEnd])}`;
    return `${span} ${noun}, ab ${dayName(days[runEnd + 1])} trockener.`;
  }

  const dryWord = days.slice(0, firstWet).some(isMaybe) ? 'meist trocken' : 'trocken';
  const dry =
    firstWet === 1 ? `${capitalize(dayRef(days[0]))} ${dryWord}` : `Bis ${dayName(days[firstWet - 1])} ${dryWord}`;
  const wetPart = run === 1 ? `${dayRef(days[firstWet])} ${noun}` : `ab ${dayName(days[firstWet])} ${noun}`;
  const rest = days.slice(runEnd + 1);
  const dryAgain = rest.length >= 2 && rest.filter((d) => !isWet(d)).length >= 2;
  return `${dry}, ${wetPart}${dryAgain ? ', danach wieder trockener' : ''}.`;
}

/** "Schnee am Samstag" for one day, "Schnee an 3 Tagen" for several */
function eventNote(icon: IconName, word: string, hits: WorkDay[], extra?: string): ShareForecastNote {
  const base = hits.length === 1 ? `${word} ${dayRef(hits[0])}` : `${word} an ${hits.length} Tagen`;
  return { icon, text: extra ? `${base}, ${extra}` : base };
}

function buildNotes(days: WorkDay[], range: ShareForecastRange, headline: string): ShareForecastNote[] {
  const notes: ShareForecastNote[] = [];

  const thunder = days.filter((d) => isThunderIcon(d.iconName) || familiesOf(d).includes('thunder'));
  if (thunder.length) notes.push(eventNote('lightning', 'Gewitter', thunder));

  const freezing = days.filter((d) => familiesOf(d).includes('freezing'));
  if (freezing.length) notes.push(eventNote('warning', 'Glätte durch gefrierenden Regen', freezing));

  const storm = days.filter((d) => d.storm);
  if (storm.length) {
    const gust = Math.max(...storm.map((d) => d.peakGusts ?? 0));
    notes.push(eventNote('wind', storm.length === 1 ? 'Sturmböen' : 'Sturm', storm, gust > 0 ? `bis ${Math.round(gust)} km/h` : undefined));
  }

  const snow = days.filter((d) => familiesOf(d).some((f) => f === 'snow' || f === 'sleet'));
  if (snow.length && !headline.includes('Schnee')) {
    const word = snow.some((d) => familiesOf(d).includes('snow')) ? 'Schnee' : 'Schneeregen';
    notes.push(eventNote('snowflake', word, snow));
  }

  const frost = days.filter((d) => d.row.tempMin !== null && Math.round(d.row.tempMin) < 0);
  if (frost.length) {
    const coldest = Math.min(...frost.map((d) => d.row.tempMin ?? 0));
    notes.push(
      frost.length === 1
        ? { icon: 'thermometer-cold', text: `Frost bis ${degrees(coldest)} ${dayRef(frost[0])}` }
        : { icon: 'thermometer-cold', text: `Frost an ${frost.length} Tagen, bis ${degrees(coldest)}` },
    );
  }

  const heat = days.filter((d) => d.row.tempMax !== null && d.row.tempMax >= HEAT_FROM);
  if (heat.length) {
    const hottest = Math.max(...heat.map((d) => d.row.tempMax ?? 0));
    notes.push(
      heat.length === 1
        ? { icon: 'thermometer-hot', text: `Heiß bis ${degrees(hottest)} ${dayRef(heat[0])}` }
        : { icon: 'thermometer-hot', text: `Hitze an ${heat.length} Tagen, bis ${degrees(hottest)}` },
    );
  }

  if (range >= 7) {
    const best = findBestDay(days.map((d) => d.row));
    const day = best ? days.find((d) => d.row === best) : undefined;
    if (day) notes.push({ icon: 'star', text: `Schönster Tag: ${capitalize(dayName(day))}` });

    const highs = days.map((d) => d.row.tempMax).filter((t): t is number => t !== null);
    if (highs.length >= 6) {
      const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
      const change = mean(highs.slice(-3)) - mean(highs.slice(0, 3));
      if (Math.abs(change) >= TREND_MIN) {
        notes.push(
          change < 0
            ? { icon: 'trend-down', text: `Zum Ende ${Math.round(-change)}° kühler` }
            : { icon: 'trend-up', text: `Zum Ende ${Math.round(change)}° wärmer` },
        );
      }
    }
  }

  return notes.slice(0, MAX_NOTES);
}

/** First day from which the models keep disagreeing on average; a single outlier does not count. */
function findUncertainFrom(days: WorkDay[]): number | null {
  const agreement = days.map((d) => d.row.agreement);
  for (let i = 1; i < agreement.length; i++) {
    const value = agreement[i];
    if (value === null || value >= UNCERTAIN_BELOW) continue;
    const rest = agreement.slice(i).filter((v): v is number => v !== null);
    if (rest.reduce((a, b) => a + b, 0) / rest.length < UNCERTAIN_BELOW) return i;
  }
  return null;
}

const SCENE_ORDER: SkySceneKey[] = ['storm', 'snow', 'rain', 'fog', 'overcast', 'partly', 'clear'];
export const SCENE_CLOUDS: Partial<Record<SkySceneKey, number>> = {
  clear: 0.12,
  partly: 0.55,
  overcast: 0.9,
  rain: 0.9,
  snow: 0.8,
  storm: 0.9,
  fog: 0.7,
};

export function sceneOf(name: string): SkySceneKey {
  if (isThunderIcon(name)) return 'storm';
  if (isSnowIcon(name)) return 'snow';
  if (/rain|drizzle/.test(name)) return 'rain';
  if (name.startsWith('nebel')) return 'fog';
  if (name === 'sunny' || name === 'night_clearsky') return 'clear';
  if (name === 'day_cloud' || name === 'night_cloud' || name === 'sturm') return 'overcast';
  return 'partly';
}

/** Most frequent weather of the period, on a tie the more striking one */
function dominantScene(days: WorkDay[]): SkySceneKey {
  const counts = new Map<SkySceneKey, number>();
  for (const day of days) {
    const key = sceneOf(day.iconName);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: SkySceneKey = 'partly';
  let bestCount = 0;
  for (const key of SCENE_ORDER) {
    const count = counts.get(key) ?? 0;
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

export function dayFacts(day: WorkDay): string[] {
  const { row } = day;
  const facts: string[] = [];
  if (row.sunshineHours !== null) {
    facts.push(row.sunshineHours < 0.5 ? 'kaum Sonne' : `${Math.round(row.sunshineHours)} Std. Sonne`);
  }
  const prob = row.precipProbability;
  const amount = row.precipitation;
  if ((prob ?? 0) < 20 && (amount ?? 0) < 0.2) {
    facts.push('trocken');
  } else {
    // If the type changes, the course matters more than the percentage
    const precip = day.precip;
    const changes = precip !== null && (precip.phases.length > 1 || precip.alternating);
    const label = dayLabel(day);
    const parts = [changes ? capitalize(precip.phrase) : prob !== null ? `${label} ${Math.round(prob)} %` : label];
    const formatted = formatPrecipAmount(amount);
    if (formatted) parts.push(formatted);
    facts.push(parts.join(', '));
  }
  if (day.storm && day.peakGusts !== null) {
    facts.push(`Sturmböen bis ${Math.round(day.peakGusts)} km/h`);
  } else if (row.windGustsMax !== null && row.windGustsMax >= 40) {
    facts.push(`Böen bis ${Math.round(row.windGustsMax)} km/h`);
  } else if (row.windSpeedMax !== null) {
    facts.push(`Wind ${Math.round(row.windSpeedMax)} km/h`);
  }
  return facts;
}

const rainText = (prob: number | null) =>
  prob !== null && Math.round(prob) >= SHOW_RAIN_FROM ? `${Math.round(prob)} %` : null;

/** Morning, noon, evening, night of a day for the image; empty without hourly values */
export function sharePartsFor(hourly: WeatherData, dayIndex: number, now: Date): (ShareForecastPart | null)[] {
  const dayParts = buildDayParts(hourly, dayIndex, now);
  if (!dayParts.length) return [];
  return DAY_PART_ORDER.map(({ key, label }) => {
    const part = dayParts.find((p) => p.key === key);
    if (!part) return null;
    return {
      label,
      icon: weatherIconSrc(part.icon, 'sky'),
      temperature: part.temperature === null ? '–' : degrees(part.temperature),
      rain: rainText(part.precipProbability),
      amount: formatPrecipAmount(part.precipitation),
      past: part.past,
    };
  });
}

/** Where the values come from, for the line at the bottom of the image */
export function shareSource(consensus: ConsensusData | null, hourlyFromConsensus: boolean): string {
  if (!consensus) return 'Aus einem Wettermodell';
  const models = consensus.modelsUsed.length;
  return hourlyFromConsensus
    ? `Konsens aus ${models} Wettermodellen und ihren Ensembles`
    : `Tageswerte aus ${models} Wettermodellen`;
}

export interface ShareDaySource {
  /** Hourly values: consensus if available, otherwise the view's model */
  hourly: WeatherData;
  /** Daily values with the consensus mixed in */
  dailyData: WeatherData;
  hourlyFromConsensus: boolean;
  /** All days with data from today on */
  days: WorkDay[];
}

/** Days with everything images and sentences need, from today on */
export function collectShareDays(
  weatherData: WeatherData,
  consensus: ConsensusData | null,
  now: Date,
  consensusHourly: WeatherData | null = null,
): ShareDaySource {
  // The same basis as the daily list of the weather page
  const { hourly, dailyData, hourlyFromConsensus } = dailyBasis(weatherData, consensus, consensusHourly);
  const tz = hourly.location.timezone;
  const todayKey = getDateKeyInTimezone(now, tz);
  const weekdayFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'long', timeZone: tz });

  const days = buildDayRows(dailyData, now, consensus).map((row) => {
    const key = getDailyDateKey(dailyData, row.index) ?? todayKey;
    return {
      row,
      key,
      offset: daysBetween(todayKey, key),
      weekday: weekdayFormat.format(dailyData.daily.time[row.index]),
      iconName: iconBase(row.icon),
      precip: describeDayPrecip(hourly, row.index),
      peakGusts: row.windGustsMax,
      storm: row.storm,
    };
  });
  return { hourly, dailyData, hourlyFromConsensus, days };
}

/** Whether the forecast starts from today or (from 18:00 at the place) from tomorrow */
export function startsTomorrow(weatherData: WeatherData, now: Date): boolean {
  return getHourInTimezone(now, weatherData.location.timezone) >= EVENING_FROM_HOUR;
}

/** Disagreement on a page: from the day of the page on which it begins, or the whole page */
function pageUncertainFrom(uncertainFrom: number | null, start: number, length: number): number | null {
  if (uncertainFrom === null || uncertainFrom >= start + length) return null;
  return Math.max(0, uncertainFrom - start);
}

/**
 * Content of the images for `range` days from today, from 18:00 at the place from tomorrow. With `consensus`,
 * high, low and rain come from the consensus as on the weather page, otherwise from the
 * model; with `options.consensusHourly` also times of day, icons and gusts. If the data is not
 * enough, the forecast has fewer days.
 */
export function buildShareForecast(
  weatherData: WeatherData,
  consensus: ConsensusData | null,
  range: ShareForecastRange,
  now: Date = new Date(),
  options: ShareForecastOptions = {},
): ShareForecast {
  const place = weatherData.location.name?.trim() || 'Wetter';
  const source = collectShareDays(weatherData, consensus, now, options.consensusHourly ?? null);
  const evening = startsTomorrow(weatherData, now);
  const days = source.days.filter((d) => !(evening && d.row.isToday)).slice(0, range);
  const rows = days.map((d) => d.row);

  const withParts = range === 3 || (options.parts ?? DEFAULT_SHARE_PARTS[range]);
  const layout: ShareForecastLayout = range === 3 ? 'detail' : withParts ? 'grid' : 'list';

  const temps = rows.flatMap((r) => [r.tempMax, r.tempMin].filter((t): t is number => t !== null));
  const scaleMin = temps.length ? Math.min(...temps) : 0;
  const scaleRange = temps.length ? Math.max(1, Math.max(...temps) - scaleMin) : 1;
  const best = range >= 7 ? findBestDay(rows) : null;

  const shareDays: ShareForecastDay[] = days.map((day) => {
    const { row } = day;
    const high = row.tempMax ?? 0;
    const low = row.tempMin;
    return {
      label: row.label,
      longLabel: row.isToday || row.label === 'Morgen' ? row.label : day.weekday,
      dateLabel: row.dateLabel,
      icon: weatherIconSrc(row.icon, 'sky'),
      high: degrees(high),
      low: low === null ? null : degrees(low),
      range: low === null ? degrees(high) : `${degrees(high)} / ${degrees(low)}`,
      precipProbability: row.precipProbability === null ? null : Math.round(row.precipProbability),
      precipitation: row.precipitation,
      rain: rainText(row.precipProbability),
      amount: formatPrecipAmount(row.precipitation),
      wet: isWet(day),
      precipLabel: dayLabel(day),
      precipPhrase: day.precip?.phrase ?? null,
      facts: dayFacts(day),
      parts: withParts ? sharePartsFor(source.hourly, row.index, now) : [],
      bar:
        low === null
          ? null
          : {
              from: (low - scaleMin) / scaleRange,
              to: (high - scaleMin) / scaleRange,
              colorLow: getTemperatureHex(low),
              colorHigh: getTemperatureHex(high),
            },
      best: best !== null && best === row,
    };
  });

  const count = days.length;
  const title = count === 1 ? '1 Tag' : `${count} Tage`;
  const period = count ? formatPeriod(days[0].key, days[count - 1].key) : '';
  const headline = buildHeadline(days);
  const notes = buildNotes(days, range, headline);
  const uncertainFrom = findUncertainFrom(days);
  const sceneKey = dominantScene(days);
  const slug = shareFileName(weatherData.location.name?.trim() ?? '').replace(/\.jpg$/, '');
  const alt = (line: string, sentence: string) => `Wettervorhersage für ${place}, ${line}: ${sentence}`;

  const pageCount = layout === 'grid' ? Math.max(1, Math.ceil(count / GRID_DAYS_PER_IMAGE)) : 1;
  const pages: ShareForecastPage[] = [];
  if (pageCount === 1) {
    const periodLine = period ? `${title} · ${period}` : title;
    pages.push({
      days: shareDays,
      periodLine,
      headline,
      notes,
      uncertainFrom,
      alt: alt(periodLine, headline),
      fileName: `${slug}-${count}-tage.jpg`,
    });
  } else {
    for (let p = 0; p < pageCount; p++) {
      const start = p * GRID_DAYS_PER_IMAGE;
      const chunk = days.slice(start, start + GRID_DAYS_PER_IMAGE);
      const pageHeadline = buildHeadline(chunk);
      const periodLine = `Woche ${p + 1} von ${pageCount} · ${formatPeriod(chunk[0].key, chunk[chunk.length - 1].key)}`;
      pages.push({
        days: shareDays.slice(start, start + GRID_DAYS_PER_IMAGE),
        periodLine,
        headline: pageHeadline,
        notes: buildNotes(chunk, 7, pageHeadline),
        uncertainFrom: pageUncertainFrom(uncertainFrom, start, chunk.length),
        alt: alt(periodLine, pageHeadline),
        fileName: `${slug}-${count}-tage-${p + 1}.jpg`,
      });
    }
  }

  return {
    range,
    layout,
    withParts,
    hourlyFromConsensus: source.hourlyFromConsensus,
    pages,
    place,
    title,
    period,
    periodLine: period ? `${title} · ${period}` : title,
    headline,
    notes,
    days: shareDays,
    partLabels: DAY_PART_ORDER.map((p) => p.label),
    uncertainFrom,
    source: shareSource(consensus, source.hourlyFromConsensus),
    sceneKey,
    clouds: SCENE_CLOUDS[sceneKey] ?? 0.5,
    alt: alt(period ? `${title} (${period})` : title, headline),
    fileName: `${slug}-${count}-tage.jpg`,
  };
}

/** Text for sharing: period, summary and one line per day, with times of day those too. */
export function buildShareForecastText(forecast: ShareForecast): string {
  const head = `Wetter in ${forecast.place}, ${forecast.title}${forecast.period ? ` (${forecast.period})` : ''}:`;
  const summary = [forecast.headline, ...forecast.notes.map((n) => `${n.text}.`)].filter(Boolean).join(' ');
  const lines = forecast.days.map((day) => {
    const name = day.label === 'Heute' || day.label === 'Morgen' ? day.label : `${day.label} ${day.dateLabel}`;
    const line = `${name}: ${day.range}, ${rainPhrase(day)}`;
    const parts = day.parts.filter((p): p is ShareForecastPart => p !== null && !p.past);
    if (!forecast.withParts || forecast.layout === 'detail' || parts.length === 0) return line;
    return `${line} · ${parts.map((p) => `${p.label.toLowerCase()} ${p.temperature}${p.amount ? ` (${p.amount})` : ''}`).join(', ')}`;
  });
  return [head, summary, '', ...lines].join('\n');
}

/** "Regen am Nachmittag (70 %, 4,2 mm)", "meist trocken" or "trocken" */
export function rainPhrase(
  day: Pick<ShareForecastDay, 'precipProbability' | 'precipitation' | 'precipLabel' | 'precipPhrase'>,
): string {
  const prob = day.precipProbability;
  if (prob !== null && prob >= MAYBE_FROM) {
    const details = [`${prob} %`];
    const amount = formatPrecipAmount(day.precipitation);
    if (amount) details.push(amount);
    return `${day.precipPhrase ?? day.precipLabel} (${details.join(', ')})`;
  }
  // Even a "mostly dry" day can bring a few tenths, those are then shown with it
  const amount = formatPrecipAmount(day.precipitation);
  const dry = prob !== null && prob >= SHOW_RAIN_FROM ? 'meist trocken' : 'trocken';
  return amount && prob !== null && prob >= SHOW_RAIN_FROM ? `${dry} (${amount})` : dry;
}
