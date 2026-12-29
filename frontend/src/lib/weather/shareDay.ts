import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { percent, hourTime } from '../i18n/format';
import type { IconName } from '../icons/glyphs';
import type { ConsensusData } from '../weatherService';
import { generateDailySummary } from './descriptions';
import { getModelAgreementLabel, getUvLevel } from './levels';
import { formatPrecipAmount, precipFamily, type PrecipFamily } from './precipKind';
import { shareFileName } from './shareCard';
import {
  collectShareDays,
  dayLabel,
  degrees,
  familiesOf,
  rainPhrase,
  SCENE_CLOUDS,
  sceneOf,
  sharePartsFor,
  shareSource,
  startsTomorrow,
  type ShareForecastPart,
} from './shareForecast';
import { DAY_PART_ORDER } from './simpleForecast';
import type { SkySceneKey } from './skyScene';
import type { WeatherData } from './types';
import { finiteOrNull, formatDecimal, formatTime, getDateKeyInTimezone, getHourInTimezone, getWindDirection, weatherIconSrc, TOMORROW } from './utils';

// "Ein Tag im Detail": one image for a chosen day with temperature curve and rain per
// hour, the four times of day and the values of the day. Drawn in shareDayCanvas.ts.
// Calculates like the forecast (shareForecast.ts): daily values from the consensus, hours from
// the consensus hourly values when available.

/** The curve spans at least this many °C, otherwise half a degree would look like a plunge */
const CURVE_MIN_RANGE = 4;
const LABEL_EVERY = 3;
/** Rain bars reach at least up to this amount (mm per hour) */
const RAIN_SCALE_MIN = 2;

/** Icon for the main type of precipitation */
const PRECIP_GLYPH: Record<PrecipFamily, IconName> = {
  liquid: 'drop',
  sleet: 'snowflake',
  snow: 'snowflake',
  freezing: 'warning',
  thunder: 'lightning',
};
/** Order in the legend */
const PRECIP_ORDER: PrecipFamily[] = ['liquid', 'sleet', 'snow', 'freezing', 'thunder'];

export interface ShareDayChoice {
  key: string;
  /** "Heute", "Morgen" or "Mi." */
  label: string;
  /** „09.12.“ */
  dateLabel: string;
}

export interface ShareDayHour {
  /** Hour at the place 0–23, as a position from 0 to 1 */
  x: number;
  /** 0 top (warm) to 1 bottom */
  y: number;
  temperature: number;
  /** "6 Uhr" at every third hour */
  label: string | null;
  /** mm in this hour */
  precipitation: number;
  /** Type of precipitation, null for dry */
  kind: PrecipFamily | null;
  /** Hour is already over */
  past: boolean;
}

export interface ShareDayFact {
  icon: IconName;
  label: string;
  value: string;
}

export interface ShareDay {
  place: string;
  /** „Morgen · Mittwoch, 9. Dezember“ */
  dateLine: string;
  /** Image path of the weather icon */
  icon: string;
  /** „9° / 1°“ */
  range: string;
  /** Sentence about the day as in the daily list */
  summary: string;
  hours: ShareDayHour[];
  /** Highest value of the rain scale in mm */
  rainScale: number;
  /** Types of precipitation in the hours, for the legend below the bars */
  precipKinds: PrecipFamily[];
  parts: (ShareForecastPart | null)[];
  partLabels: string[];
  facts: ShareDayFact[];
  source: string;
  sceneKey: SkySceneKey;
  clouds: number;
  alt: string;
  fileName: string;
  text: string;
}

/** Days that can be shared, from today on */
export function shareDayChoices(
  weatherData: WeatherData,
  consensus: ConsensusData | null,
  now: Date,
  consensusHourly: WeatherData | null = null,
): ShareDayChoice[] {
  return collectShareDays(weatherData, consensus, now, consensusHourly).days.map((day) => ({
    key: day.key,
    label: day.row.label,
    dateLabel: day.row.dateLabel,
  }));
}

/** Preselected day: today, from 18:00 at the place tomorrow */
export function defaultShareDay(choices: ShareDayChoice[], weatherData: WeatherData, now: Date): string | null {
  if (!choices.length) return null;
  const todayKey = getDateKeyInTimezone(now, weatherData.location.timezone);
  if (startsTomorrow(weatherData, now)) return choices.find((c) => c.key !== todayKey)?.key ?? choices[0].key;
  return choices[0].key;
}

/** Hours of the day with temperature, position in the curve and rain */
function buildHours(
  hourly: WeatherData,
  dateKey: string,
  now: Date,
  kindByHour: Map<number, PrecipFamily>,
): ShareDayHour[] {
  const tz = hourly.location.timezone;
  const times = hourly.hourly?.time ?? [];
  const points: Omit<ShareDayHour, 'y'>[] = [];
  for (let i = 0; i < times.length; i++) {
    if (getDateKeyInTimezone(times[i], tz) !== dateKey) continue;
    const temperature = finiteOrNull(hourly.hourly.temperature?.[i]);
    if (temperature === null) continue;
    const hour = getHourInTimezone(times[i], tz);
    points.push({
      x: hour / 23,
      temperature,
      label: hour % LABEL_EVERY === 0 ? hourTime(hour) : null,
      precipitation: Math.max(0, finiteOrNull(hourly.hourly.precipitation?.[i]) ?? 0),
      kind: kindByHour.get(hour) ?? null,
      past: times[i].getTime() + 3600_000 <= now.getTime(),
    });
  }
  if (points.length < 4) return [];
  const temps = points.map((p) => p.temperature);
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const range = Math.max(hi - lo, CURVE_MIN_RANGE);
  const mid = (hi + lo) / 2;
  return points.map((p) => ({ ...p, y: 0.5 - (p.temperature - mid) / range }));
}

/**
 * Content of the image for the day `dateKey`. Null if there is no data for the day.
 */
export function buildShareDay(
  weatherData: WeatherData,
  consensus: ConsensusData | null,
  dateKey: string,
  now: Date = new Date(),
  consensusHourly: WeatherData | null = null,
): ShareDay | null {
  const source = collectShareDays(weatherData, consensus, now, consensusHourly);
  const day = source.days.find((d) => d.key === dateKey);
  if (!day) return null;
  const { row } = day;
  const tz = source.hourly.location.timezone;
  const place = weatherData.location.name?.trim() || t`Wetter`;

  const date = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(
    source.dailyData.daily.time[row.index],
  );
  const relative = row.isToday || row.label === TOMORROW ? row.label : null;
  const dateLine = relative ? `${relative} · ${date}` : date;
  const high = row.tempMax ?? 0;
  const range = row.tempMin === null ? degrees(high) : `${degrees(high)} / ${degrees(row.tempMin)}`;

  const kindByHour = new Map<number, PrecipFamily>(
    (day.precip?.hours ?? []).map((h) => [h.hour, precipFamily(h.kind)]),
  );
  const hours = buildHours(source.hourly, dateKey, now, kindByHour);
  const parts = sharePartsFor(source.hourly, row.index, now);

  const facts: ShareDayFact[] = [];
  const prob = row.precipProbability === null ? null : Math.round(row.precipProbability);
  const amount = row.precipitation;
  const label = dayLabel(day);
  const dry = (prob ?? 0) < 20 && (amount ?? 0) < 0.2;
  const families = familiesOf(day);
  const main = families[0];
  const kindWord = families.length > 1 ? t`Gemischt` : label;
  facts.push({
    icon: dry ? 'drop' : PRECIP_GLYPH[main],
    label: !dry && prob !== null ? t`Niederschlag · ${percent(prob)}` : t`Niederschlag`,
    // The sentence and the bars explain several types, the tile only says "Gemischt"
    value: dry ? t`trocken` : formatPrecipAmount(amount) ? `${kindWord} · ${formatPrecipAmount(amount)}` : kindWord,
  });
  if (row.sunshineHours !== null) {
    facts.push({ icon: 'sun', label: t`Sonne`, value: t`${formatDecimal(row.sunshineHours)} Std.` });
  }
  if (row.windSpeedMax !== null) {
    const speed = Math.round(row.windSpeedMax);
    const wind = row.windDirection !== null ? t`${speed} km/h aus ${getWindDirection(row.windDirection)}` : `${speed} km/h`;
    const gusts = day.storm && day.peakGusts !== null ? day.peakGusts : row.windGustsMax;
    facts.push({
      icon: 'wind',
      label: day.storm ? t`Wind, Sturmböen` : t`Wind`,
      value: gusts !== null ? t`${wind}, Böen ${Math.round(gusts)}` : wind,
    });
  }
  if (row.sunrise && row.sunset) {
    facts.push({ icon: 'sun-horizon', label: t`Sonne auf / unter`, value: `${formatTime(row.sunrise, tz)} / ${formatTime(row.sunset, tz)}` });
  }
  if (row.uvIndexMax !== null) {
    facts.push({ icon: 'sunglasses', label: t`UV-Index`, value: `${Math.round(row.uvIndexMax)} · ${getUvLevel(row.uvIndexMax).label}` });
  }
  if (row.agreement !== null) {
    facts.push({ icon: 'check-circle', label: t`Vorhersage`, value: `${getModelAgreementLabel(row.agreement)} · ${Math.round(row.agreement)}` });
  }

  const summary = generateDailySummary(source.dailyData, row.index);
  const sceneKey = sceneOf(day.iconName);
  const slug = shareFileName(weatherData.location.name?.trim() ?? '').replace(/\.jpg$/, '');
  const partText = parts
    .filter((p): p is ShareForecastPart => p !== null)
    .map((p) => `${p.label} ${p.temperature}${p.amount ? ` (${p.amount})` : ''}`)
    .join(', ');
  const text = [
    t`Wetter in ${place}, ${relative ? `${relative}, ${date}` : date}:`,
    summary,
    '',
    `${range}, ${rainPhrase({ precipProbability: prob, precipitation: amount, precipLabel: label, precipPhrase: day.precip?.phrase ?? null })}`,
    partText,
    ...facts.slice(1).map((f) => `${f.label}: ${f.value}`),
  ]
    .filter((line, i) => line !== '' || i === 2)
    .join('\n');

  return {
    place,
    dateLine,
    icon: weatherIconSrc(row.icon, 'sky'),
    range,
    summary,
    hours,
    rainScale: Math.max(RAIN_SCALE_MIN, ...hours.map((h) => h.precipitation)),
    precipKinds: PRECIP_ORDER.filter((kind) => hours.some((h) => h.kind === kind && h.precipitation >= 0.05)),
    parts,
    partLabels: DAY_PART_ORDER.map((p) => p.label),
    facts,
    source: shareSource(consensus, source.hourlyFromConsensus),
    sceneKey,
    clouds: SCENE_CLOUDS[sceneKey] ?? 0.5,
    alt: t`Wetter für ${place}, ${dateLine}: ${range}. ${summary}`,
    fileName: `${slug}-${dateKey}.jpg`,
    text,
  };
}
