import { t } from '@lingui/core/macro';
import { getHourIcon, SLOT_WET_MM } from './slotIcons';
import type { WeatherData } from './types';
import { finiteOrNull, formatDecimal, getDailyDayRange, getHourInTimezone } from './utils';

// Which precipitation falls on a day and when: rain, showers, drizzle, sleet,
// snow, freezing rain or thunderstorm, per hour from the hour's icon. So the
// sentences say the same as the icons next to them. This produces phases across the day
// ("erst Schnee, ab Mittag Regen") for day sentences, notices and texts.

/** Type of precipitation of an hour, as its icon shows it */
export type HourPrecipKind = 'drizzle' | 'rain' | 'showers' | 'sleet' | 'snow' | 'freezing' | 'thunder';

/** What counts in the sentence: drizzle, rain and showers are one family, they do not change "first … then" */
export type PrecipFamily = 'liquid' | 'sleet' | 'snow' | 'freezing' | 'thunder';

const FAMILY: Record<HourPrecipKind, PrecipFamily> = {
  drizzle: 'liquid',
  rain: 'liquid',
  showers: 'liquid',
  sleet: 'sleet',
  snow: 'snow',
  freezing: 'freezing',
  thunder: 'thunder',
};

/** A dry break of up to this many hours does not split a phase */
const MAX_GAP_HOURS = 3;
/** Phases below this share of the day are dropped, except thunderstorms and freezing rain */
const MIN_PHASE_SHARE = 0.15;
/** More phases than this are called "im Wechsel" */
const MAX_PHASES = 3;
/** Thunderstorm hours count with at least this amount, even if the model has hardly any rain */
const THUNDER_MIN_MM = 0.1;
/** From this thunderstorm probability even a dry hour shows a thunderstorm (`isThunderLikely`) */
const THUNDER_PROBABILITY = 50;

export interface PrecipHour {
  /** Hour at the place, 0–23 */
  hour: number;
  kind: HourPrecipKind;
  /** mm in this hour */
  amount: number;
}

export interface PrecipPhase {
  family: PrecipFamily;
  /** „Regen“, „Schauer“, „Schnee“ … */
  noun: string;
  /** First wet hour */
  from: number;
  /** Hour after the last wet one */
  to: number;
  amount: number;
}

export interface DayPrecip {
  /** Wet hours of the day in their order */
  hours: PrecipHour[];
  phases: PrecipPhase[];
  /** Types within the day, the one with the largest amount first */
  families: PrecipFamily[];
  /** More than three phases or two types going back and forth: "Regen und Schnee im Wechsel" */
  alternating: boolean;
  /** „Regen“, „Schnee, dann Regen“, „Regen und Schnee im Wechsel“ */
  label: string;
  /** „Regen am Nachmittag“, „erst Schnee, ab Mittag Regen“ */
  phrase: string;
  /** Time of day of a single phase ("am Nachmittag"), otherwise empty */
  timing: string;
  /** Total of the wet hours in mm */
  total: number;
}

/**
 * Amount for display: "0,4 mm", from 10 mm without decimals. Rounded from the same amount at which
 * an hour's icon shows precipitation, otherwise there would be no number next to the drizzle.
 */
export function formatPrecipAmount(mm: number | null | undefined): string | null {
  if (mm === null || mm === undefined || !Number.isFinite(mm) || mm < SLOT_WET_MM) return null;
  return mm >= 10 ? `${Math.round(mm)} mm` : `${formatDecimal(mm)} mm`;
}

/**
 * Risk and amount for screen readers, to append: ", Regenrisiko 82 Prozent, 2,3 Millimeter". The
 * risk counts from `from` percent, as in the display next to it; empty without both.
 */
export function spokenPrecip(
  probability: number | null | undefined,
  mm: number | null | undefined,
  from = 10,
): string {
  const risk = typeof probability === 'number' && Number.isFinite(probability) ? Math.round(probability) : Number.NaN;
  const amount = formatPrecipAmount(mm)?.replace(' mm', '');
  return `${risk >= from ? `, ${t`Regenrisiko ${risk} Prozent`}` : ''}${amount ? `, ${t`${amount} Millimeter`}` : ''}`;
}

/** Type of precipitation from the name of a weather icon, null for dry */
export function precipKindOfIcon(icon: string): HourPrecipKind | null {
  const name = icon.replace(/^.*\//, '').replace(/\.\w+$/, '');
  if (name.startsWith('thunder')) return 'thunder';
  if (name === 'freezing_rain') return 'freezing';
  if (name.includes('sleet')) return 'sleet';
  if (name.includes('snow')) return 'snow';
  if (name.includes('drizzle')) return 'drizzle';
  if (name === 'day_sunny_rain') return 'showers';
  if (name.includes('rain')) return 'rain';
  return null;
}

export const precipFamily = (kind: HourPrecipKind): PrecipFamily => FAMILY[kind];

/** Wet hours of a day with their type, from the hour icons */
export function dayPrecipHours(weatherData: WeatherData, dayIndex: number): PrecipHour[] {
  const range = getDailyDayRange(weatherData, dayIndex);
  const times = weatherData.hourly?.time;
  if (!range || !times?.length) return [];
  const h = weatherData.hourly;
  if (!h.precipitation && !h.thunderstormProbability) return [];
  const tz = weatherData.location.timezone;
  const hours: PrecipHour[] = [];
  for (let i = 0; i < times.length; i++) {
    if (times[i] < range.start || times[i] > range.end) continue;
    const amount = Math.max(0, finiteOrNull(h.precipitation?.[i]) ?? 0);
    // Dry hours without a thunderstorm signal need no icon
    if (amount < SLOT_WET_MM && (finiteOrNull(h.thunderstormProbability?.[i]) ?? 0) < THUNDER_PROBABILITY) continue;
    const kind = precipKindOfIcon(getHourIcon(weatherData, i));
    if (!kind) continue;
    hours.push({
      hour: getHourInTimezone(times[i], tz),
      kind,
      amount: kind === 'thunder' ? Math.max(amount, THUNDER_MIN_MM) : amount,
    });
  }
  return hours;
}

// The words for precipitation inside of a sentence. In other languages than German they begin small, on
// their own ("Regen" in a legend) they are texts without this context.
export const LIQUID_NOUNS = {
  drizzle: t({ message: 'Nieselregen', context: 'in a sentence' }),
  showers: t({ message: 'Schauer', context: 'in a sentence' }),
  rain: t({ message: 'Regen', context: 'in a sentence' }),
};

/** What the radar of the DWD tells apart, in the words of a sentence */
export const RADAR_NOUNS = {
  rain: LIQUID_NOUNS.rain,
  drizzle: t({ message: 'Sprühregen', context: 'in a sentence' }),
  snow: t({ message: 'Schnee', context: 'in a sentence' }),
  sleet: t({ message: 'Schneeregen', context: 'in a sentence' }),
  graupel: t({ message: 'Graupel', context: 'in a sentence' }),
  hail: t({ message: 'Hagel', context: 'in a sentence' }),
  freezing: t({ message: 'Gefrierender Regen', context: 'in a sentence' }),
};

/** Word for a liquid phase: only drizzle, mostly showers or rain */
function liquidNoun(hours: PrecipHour[]): string {
  if (hours.every((h) => h.kind === 'drizzle')) return LIQUID_NOUNS.drizzle;
  const total = hours.reduce((sum, h) => sum + h.amount, 0);
  const showers = hours.filter((h) => h.kind === 'showers').reduce((sum, h) => sum + h.amount, 0);
  return total > 0 && showers / total >= 0.6 ? LIQUID_NOUNS.showers : LIQUID_NOUNS.rain;
}

export const NOUN: Record<Exclude<PrecipFamily, 'liquid'>, string> = {
  sleet: RADAR_NOUNS.sleet,
  snow: RADAR_NOUNS.snow,
  freezing: t({ message: 'gefrierender Regen', context: 'in a sentence' }),
  thunder: t({ message: 'Gewitter', context: 'in a sentence' }),
};

interface TimeWords {
  at: string;
  from: string;
  since: string;
  until: string;
}

/** Time of day of an hour: "am Nachmittag", "ab dem Nachmittag", "vom Nachmittag", "bis in den Nachmittag" */
export function timeWords(hour: number): TimeWords {
  if (hour < 5 || hour >= 22) {
    return { at: t`in der Nacht`, from: t`in der Nacht`, since: t`von der Nacht`, until: t`bis in die Nacht` };
  }
  if (hour < 10) return { at: t`am Morgen`, from: t`ab dem Morgen`, since: t`vom Morgen`, until: t`bis in den Morgen` };
  if (hour < 12) {
    return { at: t`am Vormittag`, from: t`ab dem Vormittag`, since: t`vom Vormittag`, until: t`bis in den Vormittag` };
  }
  if (hour < 14) return { at: t`am Mittag`, from: t`ab Mittag`, since: t`von Mittag`, until: t`bis zum Mittag` };
  if (hour < 18) {
    return { at: t`am Nachmittag`, from: t`ab dem Nachmittag`, since: t`vom Nachmittag`, until: t`bis in den Nachmittag` };
  }
  return { at: t`am Abend`, from: t`ab dem Abend`, since: t`vom Abend`, until: t`bis in den Abend` };
}

/** When a single phase falls; empty if it lasts almost the whole day */
function phaseTiming(phase: PrecipPhase): string {
  const first = phase.from;
  const last = phase.to - 1;
  const fromDayStart = first <= 1;
  const toDayEnd = last >= 22;
  if ((fromDayStart && toDayEnd) || last - first >= 15) return '';
  if (fromDayStart) return timeWords(last).until;
  if (toDayEnd) return timeWords(first).from;
  const start = timeWords(first);
  const end = timeWords(last);
  return start.at === end.at ? start.at : t`${start.since} ${end.until}`;
}

/** Word for consecutive hours of one type: "Regen", "Schauer", "Nieselregen", "Schnee" … */
export function phaseNoun(hours: PrecipHour[]): string {
  const family = FAMILY[hours[0].kind];
  return family === 'liquid' ? liquidNoun(hours) : NOUN[family];
}

/** Type by temperature when no icon shows it: like the icons, snow up to 0 °C, sleet up to 2 °C */
export function kindForTemperature(temperature: number | null): HourPrecipKind {
  if (temperature === null) return 'rain';
  if (temperature <= 0) return 'snow';
  return temperature <= 2 ? 'sleet' : 'rain';
}

/**
 * Risk word as long as no hour is wet yet and the type is still open: below 0 °C
 * "Schneerisiko", up to 2 °C "Niederschlagsrisiko", above that null (then the view's word applies).
 */
export function coldRiskWord(temperature: number | null): string | null {
  if (temperature === null) return null;
  if (temperature < 0) return t`Schneerisiko`;
  return temperature <= 2 ? t`Niederschlagsrisiko` : null;
}

/** Phases from the hours: same family joined across short breaks, small outliers removed */
function buildPhases(hours: PrecipHour[]): { phases: PrecipPhase[]; alternating: boolean } {
  const runs: { family: PrecipFamily; hours: PrecipHour[] }[] = [];
  for (const hour of hours) {
    const family = FAMILY[hour.kind];
    const last = runs[runs.length - 1];
    const lastHour = last?.hours[last.hours.length - 1];
    if (last && last.family === family && lastHour && hour.hour - lastHour.hour <= MAX_GAP_HOURS) {
      last.hours.push(hour);
    } else {
      runs.push({ family, hours: [hour] });
    }
  }

  const total = hours.reduce((sum, h) => sum + h.amount, 0);
  const amountOf = (run: (typeof runs)[number]) => run.hours.reduce((sum, h) => sum + h.amount, 0);
  let kept = runs.filter(
    (run) =>
      run.family === 'thunder' ||
      run.family === 'freezing' ||
      run.hours.length >= 3 ||
      (total > 0 && amountOf(run) / total >= MIN_PHASE_SHARE),
  );
  if (!kept.length) kept = [runs.reduce((a, b) => (amountOf(b) > amountOf(a) ? b : a))];

  // After the removal, equal families are next to each other again
  const merged: typeof runs = [];
  for (const run of kept) {
    const last = merged[merged.length - 1];
    if (last && last.family === run.family) last.hours.push(...run.hours);
    else merged.push({ family: run.family, hours: [...run.hours] });
  }

  const phases = merged.map((run) => ({
    family: run.family,
    noun: run.family === 'liquid' ? liquidNoun(run.hours) : NOUN[run.family],
    from: run.hours[0].hour,
    to: run.hours[run.hours.length - 1].hour + 1,
    amount: amountOf(run),
  }));
  // Two types going back and forth (snow, sleet, snow) are an alternation, not a sequence
  const distinct = new Set(phases.map((p) => p.family)).size;
  return { phases, alternating: phases.length > MAX_PHASES || (phases.length >= 3 && distinct === 2) };
}

/**
 * Precipitation of a day by type and course from the hours of `weatherData`
 * (model or consensus). Null if no hour of the day is wet.
 */
export function describeDayPrecip(weatherData: WeatherData, dayIndex: number): DayPrecip | null {
  const hours = dayPrecipHours(weatherData, dayIndex);
  if (!hours.length) return null;
  const { phases, alternating } = buildPhases(hours);
  const total = hours.reduce((sum, h) => sum + h.amount, 0);

  const byFamily = new Map<PrecipFamily, { amount: number; noun: string }>();
  for (const phase of phases) {
    const entry = byFamily.get(phase.family);
    if (entry) entry.amount += phase.amount;
    else byFamily.set(phase.family, { amount: phase.amount, noun: phase.noun });
  }
  const families = [...byFamily.entries()].sort((a, b) => b[1].amount - a[1].amount).map(([family]) => family);
  const nounOf = (family: PrecipFamily) => byFamily.get(family)?.noun ?? '';

  let label: string;
  let phrase: string;
  let timing = '';
  if (alternating) {
    const nouns = families.slice(0, 2).map(nounOf);
    label = t`${nouns[0]} und ${nouns[1]} im Wechsel`;
    phrase = label;
  } else if (phases.length === 1) {
    label = phases[0].noun;
    timing = phaseTiming(phases[0]);
    phrase = timing ? t`${label} ${timing}` : label;
  } else {
    label = phases.map((p) => p.noun).reduce((before, noun) => t`${before}, dann ${noun}`);
    const steps = [t`erst ${phases[0].noun}`];
    for (let i = 1; i < phases.length; i++) {
      const when = timeWords(phases[i].from).from;
      const previous = timeWords(phases[i - 1].from).from;
      steps.push(when === previous ? t`dann ${phases[i].noun}` : t`${when} ${phases[i].noun}`);
    }
    phrase = steps.join(', ');
  }

  return { hours, phases, families, alternating, label, phrase, timing, total };
}
