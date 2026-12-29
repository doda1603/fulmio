import { plural, t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import type { CalibrationPayload, CalibrationSkill, StationInfo } from './stationData';
import { formatDecimal } from './utils';

// "Wie gut war die Vorhersage?" card: the backend compares the mix of the three models
// with the weather station (calSkillOf in calibration_math.go). Here it is turned into sentences, bars
// and the points of the history.

/** „Letzte 45 Tage · Messstation Hamm, 7 km“ */
export function skillSubtitle(days: number | undefined, station: StationInfo): string {
  const distance = station.distance_km < 1 ? t`unter 1 km` : `${Math.round(station.distance_km)} km`;
  const source = t`Messstation ${station.name}, ${distance}`;
  return days ? t`Letzte ${days} Tage · ${source}` : source;
}

export function skillHeadline(skill: CalibrationSkill): string {
  return t`Für den nächsten Tag lag sie im Schnitt ${formatDecimal(skill.temp_mae)}° daneben.`;
}

export interface SkillMetric {
  label: string;
  value: string;
}

/** Hit rates in days instead of percent: "38 von 45 Tagen" */
export function skillMetrics(skill: CalibrationSkill): SkillMetric[] {
  const of = (hits: number, days: number) => plural(days, { one: `${hits} von # Tag`, other: `${hits} von # Tagen` });
  const metrics: SkillMetric[] = [];
  if (skill.high_days > 0) {
    metrics.push({
      label: t`Auf ${formatDecimal(skill.hit_degrees, 0)}° genau`,
      value: of(skill.high_hits, skill.high_days),
    });
  }
  if (skill.rain_days > 0) {
    metrics.push({ label: t`Regen ja oder nein`, value: of(skill.rain_hits, skill.rain_days) });
  }
  return metrics;
}

// ---- Error per lead time ----

/** The card shows these lead times: tomorrow, middle and end of the week */
const SHOWN_LEADS = [1, 3, 6] as const;
/** The bars end no earlier than at this many °C, so that small errors look small */
const LEAD_SCALE_MIN = 3;
const LEAD_SCALE_HEADROOM = 1.15;

export interface SkillLeadRow {
  lead: number;
  label: string;
  value: string;
  /** Length of the bar, 0 to 1 */
  fraction: number;
}

export interface SkillLeads {
  title: string;
  rows: SkillLeadRow[];
}

/** Rows for tomorrow, in 3 and in 6 days; null if there is nothing to compare. */
export function skillLeads(skill: CalibrationSkill): SkillLeads | null {
  const found = SHOWN_LEADS.map((lead) => skill.leads.find((l) => l.lead === lead)).filter(
    (l): l is CalibrationSkill['leads'][number] => l !== undefined,
  );
  if (found.length < 2) return null;

  const scale = Math.max(LEAD_SCALE_MIN, Math.max(...found.map((l) => l.temp_mae)) * LEAD_SCALE_HEADROOM);
  const rows = found.map((l) => ({
    lead: l.lead,
    label: l.lead === 1 ? t`Morgen` : t`In ${l.lead} Tagen`,
    value: `±${formatDecimal(l.temp_mae)}°`,
    fraction: Math.min(1, l.temp_mae / scale),
  }));
  // The heading only claims what the numbers show
  const grows = found.every((l, i) => i === 0 || l.temp_mae >= found[i - 1].temp_mae);
  const differs = found[found.length - 1].temp_mae > found[0].temp_mae;
  return { title: grows && differs ? t`Je weiter voraus, desto ungenauer` : t`Fehler je Vorlauf`, rows };
}

// ---- History of the last days ----

export const SKILL_CHART = {
  width: 320,
  height: 112,
  /** Space on the left for the degree numbers of the guide lines */
  left: 34,
  right: 306,
  top: 14,
  bottom: 80,
  baseline: 92,
  labelY: 108,
} as const;

/** The scale spans at least this many °C, otherwise half a degree would look like a big miss */
const CHART_MIN_RANGE = 6;
const TICK_STEPS = [2, 5, 10, 20] as const;
const MAX_TICKS = 3;

export interface SkillChartDay {
  date: string;
  x: number;
  yForecast: number;
  yMeasured: number;
}

export interface SkillChart {
  days: SkillChartDay[];
  ticks: { y: number; label: string }[];
  /** Below the first and last day: "vor 14 Tagen", "gestern" */
  firstLabel: string;
  lastLabel: string;
  /** Sentence for screen readers */
  summary: string;
}

const dayNumber = (key: string): number => {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
};

/** "gestern", "vor 14 Tagen"; `todayKey` is the day at the place (YYYY-MM-DD) */
export function daysAgoLabel(dateKey: string, todayKey: string): string {
  const ago = dayNumber(todayKey) - dayNumber(dateKey);
  if (!Number.isFinite(ago) || ago <= 0) return t`heute`;
  return ago === 1 ? t`gestern` : t`vor ${ago} Tagen`;
}

const shortDate = (key: string): string =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'numeric', timeZone: 'UTC' });

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Dumbbell chart of the highs: ring = forecast the day before, dot = measured. The shorter
 * the connection, the better. null with fewer than two days.
 */
export function skillChart(recent: CalibrationSkill['recent'], todayKey: string): SkillChart | null {
  const days = recent.filter((d) => Number.isFinite(d.forecast) && Number.isFinite(d.measured));
  if (days.length < 2) return null;

  const values = days.flatMap((d) => [d.forecast, d.measured]);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const range = Math.max(hi - lo, CHART_MIN_RANGE);
  const mid = (hi + lo) / 2;
  const { left, right, top, bottom } = SKILL_CHART;
  const y = (v: number) => round1((top + bottom) / 2 - ((v - mid) / range) * (bottom - top));
  const step = (right - left) / (days.length - 1);

  // Two to three guide lines at round degree numbers
  const from = mid - range / 2;
  const to = mid + range / 2;
  let ticks: number[] = [];
  for (const tickStep of TICK_STEPS) {
    ticks = [];
    for (let t = Math.ceil(from / tickStep) * tickStep; t <= to; t += tickStep) ticks.push(t);
    if (ticks.length <= MAX_TICKS) break;
  }

  const worst = days.reduce((a, b) =>
    Math.abs(b.forecast - b.measured) > Math.abs(a.forecast - a.measured) ? b : a,
  );
  const gap = Math.abs(worst.forecast - worst.measured);

  return {
    days: days.map((d, i) => ({
      date: d.date,
      x: round1(left + i * step),
      yForecast: y(d.forecast),
      yMeasured: y(d.measured),
    })),
    ticks: ticks.map((t) => ({ y: y(t), label: `${t}°` })),
    firstLabel: daysAgoLabel(days[0].date, todayKey),
    lastLabel: daysAgoLabel(days[days.length - 1].date, todayKey),
    summary: t`Höchstwerte der letzten ${days.length} Tage, vorhergesagt und gemessen. Größter Abstand ${formatDecimal(gap)}° am ${shortDate(worst.date)}`,
  };
}

/** The card needs a station and an evaluation; older backends do not yet provide `skill`. */
export function hasForecastSkill(
  calibration: CalibrationPayload | null,
): calibration is CalibrationPayload & { skill: CalibrationSkill; station: StationInfo } {
  return Boolean(calibration?.station && calibration.skill && calibration.skill.high_days > 0);
}
