import { plural, t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { capitalize } from '../i18n/format';
import { RADAR_NOUNS } from './precipKind';
import type { NowcastStep, PrecipInsight, WeatherData } from './types';
import { RAIN_HEAVY_MMH, RAIN_MODERATE_MMH, RAIN_WET_MMH, rateFromSum } from './precipIntensity';
import type { IconName } from '../icons/glyphs';

/*
 * Units after the overlay (snow as water equivalent in mm):
 * - current.precipitation / rain / snowfall: intensity in mm/h (radar step rateMmH)
 * - minutely15.precipitation / rain / snowfall: total in mm per 15 min
 * - hourly.precipitation / rain / snowfall: total in mm per hour
 * - NowcastStep.precipitation: mm per 5 min, NowcastStep.rateMmH: mm/h
 * All thresholds are intensities in mm/h (DWD, ./precipIntensity) and are converted
 * per interval via rateFromSum().
 */
const SNOW_TEMP_C = 1.5;
const MIN15_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const STEP_MS = 5 * 60 * 1000;
/** Nowcasts older than this are discarded (the page then shows the model). */
const MAX_NOWCAST_AGE_MS = 15 * 60 * 1000;

function stepRate(step: NowcastStep): number {
  return Number.isFinite(step.rateMmH) ? step.rateMmH : rateFromSum(step.precipitation, STEP_MS);
}

export interface RadarNowcastPayload {
  available: boolean;
  message?: string;
  source?: string;
  issuedAt?: string | null;
  nowcastUntil?: string | null;
  unit?: string;
  /** HymecNG radar classification at the point (analysis, current time). */
  precipType?: string;
  steps?: Array<{
    time: string;
    precipitation: number;
    rateMmH: number;
  }>;
}

export interface RadarNowcast {
  available: true;
  source: string;
  issuedAt: Date | null;
  nowcastUntil: Date;
  steps: NowcastStep[];
  precipType?: string;
}

/**
 * Returns null (→ model only) when the payload is empty, issued more than
 * 15 minutes before `now`, or already ended before `now`.
 */
export function parseRadarNowcast(
  raw: RadarNowcastPayload | null | undefined,
  now: Date = new Date(),
): RadarNowcast | null {
  if (!raw?.available || !Array.isArray(raw.steps) || raw.steps.length === 0) {
    return null;
  }
  const steps: NowcastStep[] = raw.steps
    .map((s) => ({
      time: new Date(s.time),
      precipitation: Number(s.precipitation) || 0,
      rateMmH: Number(s.rateMmH) || (Number(s.precipitation) || 0) * 12,
    }))
    .filter((s) => !Number.isNaN(s.time.getTime()))
    .sort((a, b) => a.time.getTime() - b.time.getTime());
  if (steps.length === 0) return null;
  const parsedUntil = raw.nowcastUntil ? new Date(raw.nowcastUntil) : null;
  const until =
    parsedUntil && !Number.isNaN(parsedUntil.getTime()) ? parsedUntil : steps[steps.length - 1].time;
  const issuedAt = raw.issuedAt ? new Date(raw.issuedAt) : null;
  const nowMs = now.getTime();
  if (until.getTime() < nowMs) return null;
  if (issuedAt && !Number.isNaN(issuedAt.getTime()) && nowMs - issuedAt.getTime() > MAX_NOWCAST_AGE_MS) {
    return null;
  }
  return {
    available: true,
    source: raw.source || 'DWD RV',
    issuedAt,
    nowcastUntil: until,
    steps,
    precipType: raw.precipType,
  };
}

export interface PrecipPhase {
  isSnow: boolean;
  isHail: boolean;
  isFreezing: boolean;
  noun: string;
}

/**
 * HymecNG radar classification beats the 1.5 °C heuristic — but only when it
 * is a positive classification (none/unknown carry no information) and radar
 * actually sees precipitation right now.
 *
 * Hail and freezing rain stay on the rain channel (they are not snow).
 * Snow, graupel and sleet use the snowfall channel.
 */
export function resolvePrecipPhase(
  precipType: string | undefined,
  wet: boolean,
  tempC: number,
): PrecipPhase {
  const heuristicSnow = tempC <= SNOW_TEMP_C;
  if (!wet || !precipType || precipType === 'none' || precipType === 'unknown') {
    return {
      isSnow: heuristicSnow,
      isHail: false,
      isFreezing: false,
      noun: heuristicSnow ? RADAR_NOUNS.snow : RADAR_NOUNS.rain,
    };
  }
  switch (precipType) {
    case 'snow':
      return { isSnow: true, isHail: false, isFreezing: false, noun: RADAR_NOUNS.snow };
    case 'graupel':
      return { isSnow: true, isHail: false, isFreezing: false, noun: RADAR_NOUNS.graupel };
    case 'sleet':
      return { isSnow: true, isHail: false, isFreezing: false, noun: RADAR_NOUNS.sleet };
    case 'hail':
      return { isSnow: false, isHail: true, isFreezing: false, noun: RADAR_NOUNS.hail };
    case 'freezing_rain':
    case 'freezing_drizzle':
      return { isSnow: false, isHail: false, isFreezing: true, noun: RADAR_NOUNS.freezing };
    case 'drizzle':
      return { isSnow: false, isHail: false, isFreezing: false, noun: RADAR_NOUNS.drizzle };
    case 'rain':
    default:
      return { isSnow: false, isHail: false, isFreezing: false, noun: RADAR_NOUNS.rain };
  }
}

function classifiedNoun(precipType: string | undefined): string | undefined {
  switch (precipType) {
    case 'graupel':
      return RADAR_NOUNS.graupel;
    case 'hail':
      return RADAR_NOUNS.hail;
    case 'freezing_rain':
    case 'freezing_drizzle':
      return RADAR_NOUNS.freezing;
    case 'sleet':
      return RADAR_NOUNS.sleet;
    case 'snow':
      return RADAR_NOUNS.snow;
    case 'drizzle':
      return RADAR_NOUNS.drizzle;
    case 'rain':
      return RADAR_NOUNS.rain;
    default:
      return undefined;
  }
}

function cloneF32(arr: Float32Array | null | undefined): Float32Array | null {
  return arr ? new Float32Array(arr) : null;
}

function sumRadar(steps: NowcastStep[], fromExcl: number, toIncl: number): number {
  let sum = 0;
  for (const s of steps) {
    const t = s.time.getTime();
    if (t > fromExcl && t <= toIncl) sum += s.precipitation;
  }
  return sum;
}

function slotCovered(slotEnd: number, intervalMs: number, firstMs: number, untilMs: number): boolean {
  return slotEnd <= untilMs + 30_000 && slotEnd - intervalMs >= firstMs - STEP_MS;
}

/** WMO code from an intensity in mm/h (convert interval sums with rateFromSum first). */
function precipWeatherCode(rateMmH: number, phase: PrecipPhase): number {
  const heavy = rateMmH >= RAIN_HEAVY_MMH;
  const mid = rateMmH >= RAIN_MODERATE_MMH;
  if (phase.isHail) return heavy ? 99 : 96;
  if (phase.isFreezing) return mid || heavy ? 67 : 66;
  if (phase.noun === RADAR_NOUNS.sleet) return mid || heavy ? 69 : 68;
  if (phase.isSnow) {
    if (heavy) return 75;
    if (mid) return 73;
    return 71;
  }
  if (phase.noun === RADAR_NOUNS.drizzle) {
    if (heavy) return 55;
    if (mid) return 53;
    return 51;
  }
  if (heavy) return 65;
  if (mid) return 63;
  return 61;
}

function tempPhase(tempC: number): PrecipPhase {
  const isSnow = tempC <= SNOW_TEMP_C;
  return {
    isSnow,
    isHail: false,
    isFreezing: false,
    noun: isSnow ? RADAR_NOUNS.snow : RADAR_NOUNS.rain,
  };
}

function isPrecipCode(code: number | null | undefined): boolean {
  return typeof code === 'number' && code >= 50;
}

function tempAt(
  times: Date[] | undefined,
  temps: Float32Array | null | undefined,
  fallback: number,
  targetMs: number,
): number {
  if (!times?.length || !temps) return fallback;
  let best = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < times.length; i++) {
    const d = Math.abs(times[i].getTime() - targetMs);
    if (d < bestDiff) {
      bestDiff = d;
      best = i;
    }
  }
  const v = temps[best];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function stepNearNow(steps: NowcastStep[], now: Date): NowcastStep {
  let best = steps[0];
  const nowMs = now.getTime();
  for (const s of steps) {
    if (s.time.getTime() <= nowMs) best = s;
    else break;
  }
  return best;
}

/**
 * Drive hero/effects precip from radar at a given instant (mm/h).
 * Outside the nowcast window the snapshot is left unchanged (model).
 */
export function overlayNowcastOnSnapshot(
  weatherData: WeatherData,
  snapshot: WeatherData['current'],
  at: Date = new Date(),
): WeatherData['current'] {
  const steps = weatherData.nowcastSteps;
  if (!steps?.length) return snapshot;

  const atMs = at.getTime();
  const firstMs = steps[0].time.getTime();
  const untilMs =
    weatherData.precipSourceUntil?.getTime() ?? steps[steps.length - 1].time.getTime();
  if (atMs < firstMs - STEP_MS || atMs > untilMs + STEP_MS) {
    return snapshot;
  }

  const step = stepNearNow(steps, at);
  const temp = snapshot.temperature ?? weatherData.current.temperature;
  const rate = stepRate(step);
  const wet = rate >= RAIN_WET_MMH;
  const phase = resolvePrecipPhase(weatherData.nowcastPrecipType, wet, temp);

  let weatherCode = snapshot.weatherCode;
  if (wet) {
    weatherCode = precipWeatherCode(rate, phase);
  } else if (isPrecipCode(weatherCode)) {
    weatherCode = (snapshot.cloudCover ?? 0) >= 80 ? 3 : 2;
  }

  return {
    ...snapshot,
    precipitation: rate,
    rain: phase.isSnow ? 0 : rate,
    showers: 0,
    snowfall: phase.isSnow ? rate : 0,
    weatherCode,
  };
}

export function buildPrecipInsight(
  steps: NowcastStep[],
  now: Date,
  phase: boolean | PrecipPhase,
): PrecipInsight {
  const p: PrecipPhase =
    typeof phase === 'boolean'
      ? { isSnow: phase, isHail: false, isFreezing: false, noun: phase ? RADAR_NOUNS.snow : RADAR_NOUNS.rain }
      : phase;
  const flags = {
    isSnow: p.isSnow,
    isHail: p.isHail,
    isFreezing: p.isFreezing,
    noun: p.noun,
  };
  // Same wet test as the hero (stepRate ≥ RAIN_WET_MMH), so code and text agree.
  const isWet = (s: NowcastStep | undefined) => !!s && stepRate(s) >= RAIN_WET_MMH;
  const nowMs = now.getTime();
  let lastPastIdx = 0;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].time.getTime() <= nowMs) lastPastIdx = i;
    else break;
  }
  const currentWet = isWet(steps[lastPastIdx]);

  if (currentWet) {
    let until: Date | undefined;
    for (let i = lastPastIdx + 1; i < steps.length; i++) {
      if (!isWet(steps[i])) {
        until = steps[i].time;
        break;
      }
    }
    if (until) return { kind: 'rain_until', until, ...flags };
    return { kind: 'raining', ...flags };
  }

  for (let i = lastPastIdx + 1; i < steps.length; i++) {
    if (isWet(steps[i])) {
      const minutes = Math.max(1, Math.round((steps[i].time.getTime() - nowMs) / 60000));
      return { kind: 'rain_in', minutes, ...flags };
    }
  }
  return { kind: 'dry', ...flags };
}

export function applyRadarNowcast<T extends WeatherData>(
  data: T,
  nowcast: RadarNowcast | null,
  now: Date = new Date(),
): T {
  if (!nowcast?.steps?.length) return data;

  const steps = nowcast.steps;
  const firstMs = steps[0].time.getTime();
  const untilMs = nowcast.nowcastUntil.getTime();
  const currentTemp = data.current?.temperature ?? 10;
  const near = stepNearNow(steps, now);
  const rate = stepRate(near);
  const phase = resolvePrecipPhase(nowcast.precipType, rate >= RAIN_WET_MMH, currentTemp);
  const insight = buildPrecipInsight(steps, now, phase);
  const noun = classifiedNoun(nowcast.precipType);
  if (noun) insight.noun = noun;

  const next = {
    ...data,
    current: { ...data.current },
    hourly: { ...data.hourly },
    minutely15: data.minutely15 ? { ...data.minutely15 } : data.minutely15,
    precipSourceUntil: nowcast.nowcastUntil,
    precipInsight: insight,
    nowcastSteps: steps,
    nowcastPrecipType: nowcast.precipType,
  } as T;

  next.current.precipitation = rate;
  if (phase.isSnow) {
    next.current.snowfall = rate;
    next.current.rain = 0;
    next.current.showers = 0;
  } else {
    next.current.rain = rate;
    next.current.showers = 0;
    next.current.snowfall = 0;
  }
  if (rate >= RAIN_WET_MMH) {
    next.current.weatherCode = precipWeatherCode(rate, phase);
  } else if (isPrecipCode(next.current.weatherCode)) {
    next.current.weatherCode = (next.current.cloudCover ?? 0) >= 80 ? 3 : 2;
  }

  if (next.minutely15?.time?.length) {
    const precip = cloneF32(next.minutely15.precipitation) ?? new Float32Array(next.minutely15.time.length);
    const rain = cloneF32(next.minutely15.rain) ?? new Float32Array(next.minutely15.time.length);
    const snow = cloneF32(next.minutely15.snowfall) ?? new Float32Array(next.minutely15.time.length);
    const prob = cloneF32(next.minutely15.precipitationProbability);
    const codes = cloneF32(next.minutely15.weatherCode);
    const temps = next.minutely15.temperature;

    for (let i = 0; i < next.minutely15.time.length; i++) {
      const slotEnd = next.minutely15.time[i].getTime();
      if (!slotCovered(slotEnd, MIN15_MS, firstMs, untilMs)) continue;
      const sum = sumRadar(steps, slotEnd - MIN15_MS, slotEnd);
      precip[i] = sum;
      const t = temps?.[i];
      const slotPhase = tempPhase(typeof t === 'number' ? t : currentTemp);
      if (slotPhase.isSnow) {
        snow[i] = sum;
        rain[i] = 0;
      } else {
        rain[i] = sum;
        snow[i] = 0;
      }
      const slotRate = rateFromSum(sum, MIN15_MS);
      if (prob) prob[i] = slotRate >= RAIN_WET_MMH ? 100 : 0;
      if (codes) {
        if (slotRate >= RAIN_WET_MMH) {
          codes[i] = precipWeatherCode(slotRate, slotPhase);
        } else if (isPrecipCode(codes[i])) {
          codes[i] = 2;
        }
      }
    }

    next.minutely15.precipitation = precip;
    next.minutely15.rain = rain;
    next.minutely15.snowfall = snow;
    if (prob) next.minutely15.precipitationProbability = prob;
    if (codes) next.minutely15.weatherCode = codes;
  }

  if (next.hourly.time?.length) {
    const precip = cloneF32(next.hourly.precipitation) ?? new Float32Array(next.hourly.time.length);
    const rain = cloneF32(next.hourly.rain) ?? new Float32Array(next.hourly.time.length);
    const snow = cloneF32(next.hourly.snowfall) ?? new Float32Array(next.hourly.time.length);
    const showers = cloneF32(next.hourly.showers);
    const prob = cloneF32(next.hourly.precipitationProbability);
    const codes = cloneF32(next.hourly.weatherCode);

    // Radar covers (firstMs - STEP_MS, untilMs]; slot parts outside stay model.
    const radarStartMs = firstMs - STEP_MS;
    for (let i = 0; i < next.hourly.time.length; i++) {
      const slotEnd = next.hourly.time[i].getTime();
      const slotStart = slotEnd - HOUR_MS;
      if (untilMs <= slotStart || slotEnd <= radarStartMs) continue;

      const radarFrom = Math.max(slotStart, radarStartMs);
      const radarEnd = Math.min(slotEnd, untilMs);
      const radarSum = sumRadar(steps, radarFrom, radarEnd);
      let merged = radarSum;
      const before = (radarFrom - slotStart) / HOUR_MS;
      const remain = (slotEnd - radarEnd) / HOUR_MS;
      if (before > 0 || remain > 0) {
        const model = precip[i] ?? 0;
        merged = radarSum + model * (before + remain);
      }

      precip[i] = merged;
      const t = tempAt(next.hourly.time, next.hourly.temperature, currentTemp, slotEnd);
      const slotPhase = tempPhase(t);
      if (slotPhase.isSnow) {
        snow[i] = merged;
        rain[i] = 0;
        if (showers) showers[i] = 0;
      } else {
        rain[i] = merged;
        snow[i] = 0;
        if (showers) showers[i] = 0;
      }
      const slotRate = rateFromSum(merged, HOUR_MS);
      if (prob) prob[i] = slotRate >= RAIN_WET_MMH ? 100 : 0;
      if (codes) {
        if (slotRate >= RAIN_WET_MMH) {
          codes[i] = precipWeatherCode(slotRate, slotPhase);
        } else if (isPrecipCode(codes[i])) {
          codes[i] = 2;
        }
      }
    }

    next.hourly.precipitation = precip;
    next.hourly.rain = rain;
    next.hourly.snowfall = snow;
    if (showers) next.hourly.showers = showers;
    if (prob) next.hourly.precipitationProbability = prob;
    if (codes) next.hourly.weatherCode = codes;
  }

  return next;
}

function rainingPhrase(insight: PrecipInsight): string {
  switch (insight.noun) {
    case RADAR_NOUNS.hail:
      return t`Es hagelt`;
    case RADAR_NOUNS.graupel:
      return t`Es graupelt`;
    case RADAR_NOUNS.snow:
      return t`Es schneit`;
    case RADAR_NOUNS.sleet:
      return t`Es gibt Schneeregen`;
    case RADAR_NOUNS.freezing:
      return t`Es gibt gefrierenden Regen`;
    case RADAR_NOUNS.drizzle:
      return t`Es nieselt`;
    default:
      if (insight.isHail) return t`Es hagelt`;
      if (insight.isFreezing) return t`Es gibt gefrierenden Regen`;
      return insight.isSnow ? t`Es schneit` : t`Es regnet`;
  }
}

export function formatPrecipInsightLabel(insight: PrecipInsight, timezone: string): string {
  const kindWord = capitalize(insight.noun ?? (insight.isSnow ? RADAR_NOUNS.snow : RADAR_NOUNS.rain));
  if (insight.kind === 'dry') {
    return insight.isSnow ? t`Die nächsten 2 Stunden kein Schnee` : t`Die nächsten 2 Stunden trocken`;
  }
  if (insight.kind === 'rain_in') {
    const mins = insight.minutes ?? 0;
    return plural(mins, { one: `${kindWord} in # Minute`, other: `${kindWord} in # Minuten` });
  }
  const raining = rainingPhrase(insight);
  if (insight.kind === 'rain_until' && insight.until) {
    const time = insight.until.toLocaleTimeString(locale, {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
    });
    return t`${raining} — lässt gegen ${time} nach`;
  }
  return raining;
}

export function formatPrecipInsightIcon(insight: PrecipInsight): IconName {
  if (
    insight.isHail ||
    insight.isFreezing ||
    insight.noun === RADAR_NOUNS.hail ||
    insight.noun === RADAR_NOUNS.freezing
  ) {
    return 'snowflake';
  }
  if (insight.noun === RADAR_NOUNS.graupel || insight.noun === RADAR_NOUNS.sleet) {
    return 'cloud-snow';
  }
  if (insight.isSnow || insight.noun === RADAR_NOUNS.snow) {
    return 'snowflake';
  }
  return 'cloud-rain';
}

export function formatPrecipSourceCaption(until: Date, timezone: string): string {
  const time = until.toLocaleTimeString(locale, {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
  });
  return t`Niederschlag bis ${time} Radar (DWD) · danach Modell`;
}
