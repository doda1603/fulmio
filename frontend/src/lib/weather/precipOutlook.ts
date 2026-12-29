import { t } from '@lingui/core/macro';
import { capitalize } from '../i18n/format';
import type { NowcastStep, WeatherData } from './types';
import { finiteOrNull, formatDecimal, formatTime, getCurrentSlotIndex } from './utils';
import { formatPrecipInsightIcon, formatPrecipInsightLabel } from './applyRadarNowcast';
import type { IconName } from '../icons/glyphs';
import { coldRiskWord, kindForTemperature, phaseNoun, precipFamily, precipKindOfIcon, type HourPrecipKind, type PrecipFamily, RADAR_NOUNS } from './precipKind';
import { getHourIcon, getQuarterIcon } from './slotIcons';

const FAMILY_ICON: Record<PrecipFamily, IconName> = {
  liquid: 'cloud-rain',
  sleet: 'cloud-snow',
  snow: 'snowflake',
  freezing: 'snowflake',
  thunder: 'cloud-lightning',
};

const PRECIP_WINDOW_MS = 2 * 3600_000;
const QUARTER_MS = 15 * 60_000;
const HOUR_MS = 3600_000;
/** From this rate (mm/h) on, a bar gets a type */
const BAR_WET_MMH = 0.1;

/** Type per radar word, for bars without a wet icon */
const RADAR_FAMILY: Record<string, PrecipFamily> = {
  [RADAR_NOUNS.rain]: 'liquid',
  [RADAR_NOUNS.drizzle]: 'liquid',
  [RADAR_NOUNS.sleet]: 'sleet',
  [RADAR_NOUNS.graupel]: 'sleet',
  [RADAR_NOUNS.snow]: 'snow',
  [RADAR_NOUNS.freezing]: 'freezing',
  [RADAR_NOUNS.hail]: 'thunder',
};

/** Index of the slot containing `t`: values apply to the time up to their timestamp */
function slotEndingAtOrAfter(times: Date[] | undefined, t: number, spanMs: number): number {
  if (!times?.length) return -1;
  for (let i = 0; i < times.length; i++) {
    const end = times[i].getTime();
    if (end >= t) return end - spanMs < t ? i : -1;
  }
  return -1;
}

/**
 * Type of precipitation per bar, as the icons show it: quarter hour, otherwise hour,
 * otherwise the radar's word, otherwise the temperature. Null for dry bars.
 */
export function stepFamilies(weatherData: WeatherData, steps: NowcastStep[]): (PrecipFamily | null)[] {
  const m = weatherData.minutely15;
  const h = weatherData.hourly;
  const insight = weatherData.precipInsight;
  return steps.map((step) => {
    if (!Number.isFinite(step.rateMmH) || step.rateMmH < BAR_WET_MMH) return null;
    const t = step.time.getTime();
    const qi = m?.precipitation ? slotEndingAtOrAfter(m.time, t, QUARTER_MS) : -1;
    let kind = qi >= 0 ? precipKindOfIcon(getQuarterIcon(weatherData, qi)) : null;
    const hi = slotEndingAtOrAfter(h?.time, t, HOUR_MS);
    if (!kind && hi >= 0) kind = precipKindOfIcon(getHourIcon(weatherData, hi));
    if (kind) return precipFamily(kind);
    const radar = insight?.noun ? RADAR_FAMILY[insight.noun] : undefined;
    if (radar) return radar;
    return precipFamily(kindForTemperature(hi >= 0 ? finiteOrNull(h.temperature?.[hi]) : null));
  });
}

/** Precipitation for the next 2 hours: sentence, bars and source. */
export interface PrecipOutlook {
  icon: IconName;
  label: string;
  /** Type for the card title ("Schnee"), null if dry or unknown */
  noun: string | null;
  source: string;
  steps: NowcastStep[];
  /** Type per bar in `steps`, null for dry */
  kinds: (PrecipFamily | null)[];
  radar: boolean;
}

function modelPrecipOutlook(weatherData: WeatherData, now: number): PrecipOutlook | null {
  const tz = weatherData.location.timezone;
  const amounts: { time: Date; amount: number }[] = [];
  const steps: NowcastStep[] = [];
  let maxProb = 0;

  const m = weatherData.minutely15;
  if (m?.time?.length && m.precipitation) {
    for (let i = 0; i < m.time.length; i++) {
      const t = m.time[i].getTime();
      if (t + 15 * 60_000 <= now) continue;
      if (t > now + PRECIP_WINDOW_MS) break;
      const p = Math.max(0, m.precipitation[i] ?? 0);
      amounts.push({ time: m.time[i], amount: p });
      steps.push({ time: m.time[i], precipitation: p, rateMmH: p * 4 });
      maxProb = Math.max(maxProb, m.precipitationProbability?.[i] ?? 0);
    }
  }

  const h = weatherData.hourly;
  for (let i = 0; i < (h.time?.length ?? 0); i++) {
    const t = h.time[i].getTime();
    if (t + 3600_000 <= now) continue;
    if (t > now + PRECIP_WINDOW_MS) break;
    maxProb = Math.max(maxProb, h.precipitationProbability?.[i] ?? 0);
    if (steps.length === 0) {
      amounts.push({
        time: h.time[i],
        amount: Math.max(0, h.precipitation?.[i] ?? 0),
      });
    }
  }

  if (amounts.length === 0) return null;

  const total = amounts.reduce((sum, a) => sum + a.amount, 0);
  const firstWet = amounts.find((a) => a.amount >= 0.1);
  const prob = Math.round(maxProb);
  let label: string;
  let icon: IconName;
  let noun: string | null = null;
  if (!firstWet || total < 0.1) {
    icon = prob >= 30 ? 'cloud' : 'drop-slash';
    const nowIndex = getCurrentSlotIndex(h.time ?? [], new Date(now));
    const risk = coldRiskWord(nowIndex >= 0 ? finiteOrNull(h.temperature?.[nowIndex]) : null) ?? t`Regenrisiko`;
    label =
      prob >= 30
        ? t`Nächste 2 Stunden wohl trocken · ${risk} ${prob} %`
        : t`Die nächsten 2 Stunden trocken`;
  } else {
    // Type as in the icon of the hour in which the first precipitation falls; if the hour as a
    // whole is dry (only the quarter hours are wet), the next wet hour in the window,
    // otherwise by temperature
    const hourIndex = slotEndingAtOrAfter(h.time, firstWet.time.getTime(), HOUR_MS);
    let kind: HourPrecipKind | null = null;
    for (let i = Math.max(0, hourIndex); i < (h.time?.length ?? 0) && h.time[i].getTime() <= now + PRECIP_WINDOW_MS; i++) {
      kind = precipKindOfIcon(getHourIcon(weatherData, i));
      if (kind) break;
    }
    kind ??= kindForTemperature(hourIndex >= 0 ? finiteOrNull(h.temperature?.[hourIndex]) : null);
    noun = phaseNoun([{ hour: 0, kind, amount: firstWet.amount }]);
    icon = FAMILY_ICON[precipFamily(kind)];
    const word = capitalize(noun);
    const startsNow = firstWet.time.getTime() <= now + 15 * 60_000;
    const start = startsNow ? t`${word} jetzt` : t`${word} ab ${formatTime(firstWet.time, tz)} Uhr`;
    label = t`${start} · ${formatDecimal(total)} mm in 2 Std.`;
  }

  return {
    icon,
    label,
    noun,
    source: t`Modell`,
    steps,
    kinds: stepFamilies(weatherData, steps),
    radar: false,
  };
}

/**
 * Precipitation for the next 2 hours. With radar, text and bars come from the
 * DWD nowcast, without radar (e.g. outside Germany) from the model values.
 */
export function buildPrecipOutlook(
  weatherData: WeatherData,
  now: number = Date.now(),
): PrecipOutlook | null {
  const insight = weatherData.precipInsight;
  const radarSteps = weatherData.nowcastSteps ?? [];
  if (insight || radarSteps.length > 0) {
    return {
      icon: !insight ? 'cloud-rain' : insight.kind === 'dry' ? 'drop-slash' : formatPrecipInsightIcon(insight),
      label: insight
        ? formatPrecipInsightLabel(insight, weatherData.location.timezone)
        : t`Niederschlag der nächsten 2 Stunden`,
      noun: insight && insight.kind !== 'dry' ? (insight.noun ?? (insight.isSnow ? RADAR_NOUNS.snow : RADAR_NOUNS.rain)) : null,
      source: t`DWD-Radar`,
      steps: radarSteps,
      kinds: stepFamilies(weatherData, radarSteps),
      radar: radarSteps.length > 0,
    };
  }
  return modelPrecipOutlook(weatherData, now);
}
