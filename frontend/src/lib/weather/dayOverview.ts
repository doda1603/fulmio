import { t } from '@lingui/core/macro';
import type { WeatherData } from './types';
import type { DayRow } from './simpleForecast';
import { buildSkyScene, type SkySceneKey } from './skyScene';
import {
  addDaysToDateKey,
  findDailyIndexByDateKey,
  finiteOrNull,
  getCurrentSlotIndex,
  getDateKeyInTimezone,
} from './utils';

// "Dein Tag" card: sun arc and beautiful light, plus a color band of the next hours
// and the nicest day of the week.

// ---- Color band ----

export type BandCategory =
  | 'sun'
  | 'fair'
  | 'cloudy'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'twilight'
  | 'night';

export const BAND_LABELS: Record<BandCategory, string> = {
  sun: t`Sonne`,
  fair: t`Heiter`,
  cloudy: t`Wolken`,
  rain: t`Regen`,
  storm: t`Gewitter`,
  snow: t`Schnee`,
  twilight: t`Dämmerung`,
  night: t`Nacht`,
};

/** Colors also differ in lightness, not just in hue. */
export const BAND_COLORS: Record<BandCategory, string> = {
  sun: '#fbbf24',
  fair: '#fde68a',
  cloudy: '#94a3b8',
  rain: '#0284c7',
  storm: '#7c3aed',
  snow: '#e0f2fe',
  twilight: '#f97316',
  night: '#3b4a6b',
};

const CATEGORY: Record<SkySceneKey, BandCategory> = {
  clear: 'sun',
  partly: 'fair',
  overcast: 'cloudy',
  fog: 'cloudy',
  rain: 'rain',
  storm: 'storm',
  snow: 'snow',
  golden: 'twilight',
  dusk: 'twilight',
  dawn: 'twilight',
  night: 'night',
  nightCloudy: 'night',
};

export interface BandHour {
  index: number;
  time: Date;
  category: BandCategory;
}

function dayIndexFor(weatherData: WeatherData, time: Date): number {
  const key = getDateKeyInTimezone(time, weatherData.location.timezone);
  return findDailyIndexByDateKey(weatherData, key);
}

/** Weather per hour from the current hour on, by the same rules as the sky in the hero. */
export function buildDayBand(weatherData: WeatherData, now: Date, hours = 24): BandHour[] {
  const h = weatherData.hourly;
  const times = h?.time ?? [];
  const start = Math.max(0, getCurrentSlotIndex(times, now));
  const end = Math.min(times.length, start + hours);
  const band: BandHour[] = [];

  for (let i = start; i < end; i++) {
    const time = times[i];
    const day = dayIndexFor(weatherData, time);
    const isDayFlag = finiteOrNull(h.isDay?.[i]);
    const scene = buildSkyScene({
      time,
      isDay: isDayFlag === null ? true : isDayFlag === 1,
      cloudCover: finiteOrNull(h.cloudCover?.[i]) ?? 0,
      precipitation: finiteOrNull(h.precipitation?.[i]) ?? 0,
      snowfall: finiteOrNull(h.snowfall?.[i]) ?? 0,
      weatherCode: finiteOrNull(h.weatherCode?.[i]),
      thunderstormProbability: finiteOrNull(h.thunderstormProbability?.[i]),
      sunrise: day >= 0 ? (weatherData.daily.sunrise?.[day] ?? null) : null,
      sunset: day >= 0 ? (weatherData.daily.sunset?.[day] ?? null) : null,
      recentPrecipitation: 0,
    });
    band.push({ index: i, time, category: CATEGORY[scene.key] });
  }
  return band;
}

export interface BandRun {
  category: BandCategory;
  start: Date;
  /** End of the last hour of the section */
  end: Date;
  hours: number;
}

/** Consecutive hours of the same weather as sections. */
export function bandRuns(band: BandHour[]): BandRun[] {
  const runs: BandRun[] = [];
  for (const hour of band) {
    const end = new Date(hour.time.getTime() + 3600_000);
    const last = runs[runs.length - 1];
    if (last && last.category === hour.category) {
      last.end = end;
      last.hours++;
    } else {
      runs.push({ category: hour.category, start: hour.time, end, hours: 1 });
    }
  }
  return runs;
}

/**
 * Sections for the short version in words: single hours are absorbed into a neighbor
 * (with the same weather before and after into the whole block, otherwise into the longer
 * neighbor), so that the day is told in a few steps.
 */
export function summarizeRuns(runs: BandRun[]): BandRun[] {
  const out = runs.map((r) => ({ ...r }));
  for (;;) {
    const i = out.findIndex((r) => r.hours < 2);
    if (i < 0 || out.length < 2) return out;
    const prev = out[i - 1];
    const next = out[i + 1];
    if (prev && next && prev.category === next.category) {
      prev.end = next.end;
      prev.hours += out[i].hours + next.hours;
      out.splice(i, 2);
    } else if (prev && (!next || prev.hours >= next.hours)) {
      prev.end = out[i].end;
      prev.hours += out[i].hours;
      out.splice(i, 1);
    } else {
      next.start = out[i].start;
      next.hours += out[i].hours;
      out.splice(i, 1);
    }
    // After merging, equal neighbors can end up next to each other
    for (let k = out.length - 1; k > 0; k--) {
      if (out[k].category === out[k - 1].category) {
        out[k - 1].end = out[k].end;
        out[k - 1].hours += out[k].hours;
        out.splice(k, 1);
      }
    }
  }
}

// ---- Sun arc ----

export interface SunArc {
  /** before: before sunrise, day: the sun is up, tomorrow: after sunset, tomorrow's arc */
  phase: 'before' | 'day' | 'tomorrow';
  sunrise: Date;
  sunset: Date;
  /** Share of the day arc up to now (0–1) */
  progress: number;
  daylightMinutes: number;
  /** Daylight until sunset (daytime only) */
  remainingMinutes: number | null;
  /** Time until sunrise (before sunrise and in the evening) */
  untilSunriseMinutes: number | null;
  /** Rain hours during the day as shares of the arc */
  rainSegments: { from: number; to: number }[];
}

const RAIN_MM = 0.1;

/** Sun arc for today, after sunset for tomorrow. Null without sun times (polar day/night). */
export function buildSunArc(weatherData: WeatherData, now: Date): SunArc | null {
  const tz = weatherData.location.timezone;
  const todayKey = getDateKeyInTimezone(now, tz);
  const today = findDailyIndexByDateKey(weatherData, todayKey);
  if (today < 0) return null;

  const at = (i: number) => ({
    sunrise: weatherData.daily.sunrise?.[i] ?? null,
    sunset: weatherData.daily.sunset?.[i] ?? null,
  });
  let { sunrise, sunset } = at(today);
  let phase: SunArc['phase'] = 'day';
  if (sunset && now.getTime() >= sunset.getTime()) {
    const tomorrow = findDailyIndexByDateKey(weatherData, addDaysToDateKey(todayKey, 1));
    if (tomorrow < 0) return null;
    ({ sunrise, sunset } = at(tomorrow));
    phase = 'tomorrow';
  } else if (sunrise && now.getTime() < sunrise.getTime()) {
    phase = 'before';
  }
  if (!sunrise || !sunset) return null;
  const riseMs = sunrise.getTime();
  const setMs = sunset.getTime();
  if (!(setMs > riseMs)) return null;

  const span = setMs - riseMs;
  const nowMs = now.getTime();
  const minutes = (ms: number) => Math.max(0, Math.round(ms / 60_000));

  // Rain hours within the day arc, adjacent ones combined
  const rainSegments: { from: number; to: number }[] = [];
  const times = weatherData.hourly?.time ?? [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i].getTime();
    if (t + 3600_000 <= riseMs || t >= setMs) continue;
    if ((finiteOrNull(weatherData.hourly.precipitation?.[i]) ?? 0) < RAIN_MM) continue;
    const from = (Math.max(t, riseMs) - riseMs) / span;
    const to = (Math.min(t + 3600_000, setMs) - riseMs) / span;
    const last = rainSegments[rainSegments.length - 1];
    if (last && Math.abs(last.to - from) < 1e-9) last.to = to;
    else rainSegments.push({ from, to });
  }

  return {
    phase,
    sunrise,
    sunset,
    progress: phase === 'day' ? Math.max(0, Math.min(1, (nowMs - riseMs) / span)) : 0,
    daylightMinutes: minutes(span),
    remainingMinutes: phase === 'day' ? minutes(setMs - nowMs) : null,
    untilSunriseMinutes: phase === 'day' ? null : minutes(riseMs - nowMs),
    rainSegments,
  };
}

export interface LightHours {
  /** Warm, low light after sunrise and before sunset */
  golden: { from: Date; to: Date }[];
  /** Blue sky before sunrise and after sunset */
  blue: { from: Date; to: Date }[];
}

const GOLDEN_MS = 60 * 60_000;
const BLUE_MS = 30 * 60_000;

/** Golden and blue hour in the morning and evening; on very short days it is golden all day. */
export function lightHours(sunrise: Date, sunset: Date): LightHours {
  const rise = sunrise.getTime();
  const set = sunset.getTime();
  const span = (from: number, to: number) => ({ from: new Date(from), to: new Date(to) });
  return {
    golden:
      set - rise <= 2 * GOLDEN_MS
        ? [span(rise, set)]
        : [span(rise, rise + GOLDEN_MS), span(set - GOLDEN_MS, set)],
    blue: [span(rise - BLUE_MS, rise), span(set, set + BLUE_MS)],
  };
}

/** "3 Std. 48 Min.", under an hour only minutes. */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return t`${m} Min.`;
  return m === 0 ? t`${h} Std.` : t`${h} Std. ${m} Min.`;
}

// ---- Nicest day ----

const BEST_DAY_WINDOW = 7;
const BEST_DAY_MIN_LEAD = 0.12;
const BEST_DAY_MAX_RAIN_RISK = 40;
const BEST_DAY_MIN_SUN_HOURS = 3;
const HOT_FROM = 28;

/** Points 0–1 per day: sun, dryness, warmth (heat does not count as nice) and little wind. */
function dayScores(rows: DayRow[]): number[] {
  const sunMax = Math.max(1, ...rows.map((r) => r.sunshineHours ?? 0));
  const temps = rows.map((r) => r.tempMax ?? 0);
  const tLo = Math.min(...temps);
  const tSpan = Math.max(1, Math.max(...temps) - tLo);
  return rows.map((r) => {
    const sun = (r.sunshineHours ?? 0) / sunMax;
    const dry = 1 - (r.precipProbability ?? 50) / 100;
    const t = r.tempMax ?? tLo;
    const warm = t > HOT_FROM ? Math.max(0, 1 - (t - HOT_FROM) / 8) : (t - tLo) / tSpan;
    const calm = 1 - Math.min(1, (r.windGustsMax ?? 30) / 60);
    return 0.4 * sun + 0.35 * dry + 0.15 * warm + 0.1 * calm;
  });
}

/**
 * The clearly nicest day of the next seven days, otherwise null: it must be dry
 * enough and sunny and be well ahead of the midfield.
 */
export function findBestDay(rows: DayRow[]): DayRow | null {
  const window = rows.slice(0, BEST_DAY_WINDOW);
  if (window.length < 3) return null;
  const scores = dayScores(window);
  let best = 0;
  scores.forEach((s, i) => {
    if (s > scores[best]) best = i;
  });
  const sorted = [...scores].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const row = window[best];
  if (scores[best] - median < BEST_DAY_MIN_LEAD) return null;
  if ((row.precipProbability ?? 100) > BEST_DAY_MAX_RAIN_RISK) return null;
  if ((row.sunshineHours ?? 0) < BEST_DAY_MIN_SUN_HOURS) return null;
  return row;
}
