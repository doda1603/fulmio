import { t } from '@lingui/core/macro';
import type { PrecipInsight, ThunderstormCell, WeatherData } from './types';
import { finiteOrNull } from './utils';

// Direction precipitation is moving: for thunderstorm cells from the DWD track, otherwise
// from the wind at about 3 km altitude (700 hPa), which carries showers and rain areas along.

export interface PrecipMotion {
  /** Direction it is moving toward (0 = north, clockwise) */
  headingDeg: number;
  speedKmh: number;
  source: 'cell' | 'steering';
}

const MIN_STEERING_KMH = 5;
const CELL_RELEVANT_KM = 50;

const WORDS = [t`Norden`, t`Nordosten`, t`Osten`, t`Südosten`, t`Süden`, t`Südwesten`, t`Westen`, t`Nordwesten`];

function compassIndex(deg: number): number {
  return Math.round((((deg % 360) + 360) % 360) / 45) % 8;
}

/** "Westen", "Nordosten" … for a direction in degrees. */
export function compassWord(deg: number): string {
  return WORDS[compassIndex(deg)];
}

function nearestMovingCell(cells: ThunderstormCell[] | undefined): ThunderstormCell | null {
  const moving = (cells ?? []).filter(
    (c) => typeof c.headingDeg === 'number' && c.speedKmh > 0 && (c.approaching || c.distanceKm <= CELL_RELEVANT_KM),
  );
  if (moving.length === 0) return null;
  return moving.reduce((a, b) => (b.distanceKm < a.distanceKm ? b : a));
}

/**
 * Direction of movement at hour `hourIndex`: a nearby thunderstorm cell takes precedence, otherwise
 * the upper wind. Null without data or with almost still air.
 */
export function precipMotionAt(weatherData: WeatherData, hourIndex: number): PrecipMotion | null {
  const cell = nearestMovingCell(weatherData.thunderstormCells);
  if (cell) {
    return { headingDeg: cell.headingDeg as number, speedKmh: Math.round(cell.speedKmh), source: 'cell' };
  }
  if (hourIndex < 0) return null;
  const from = finiteOrNull(weatherData.hourly.windDirection700?.[hourIndex]);
  const speed = finiteOrNull(weatherData.hourly.windSpeed700?.[hourIndex]);
  if (from === null || speed === null || speed < MIN_STEERING_KMH) return null;
  // Wind comes from `from`, so it moves in the opposite direction
  return { headingDeg: (from + 180) % 360, speedKmh: Math.round(speed), source: 'steering' };
}

/** „Zieht von Westen nach Osten“. */
export function motionSentence(motion: PrecipMotion): string {
  return t`Zieht von ${compassWord(motion.headingDeg + 180)} nach ${compassWord(motion.headingDeg)}`;
}

/** Only show if precipitation is nearby (radar reports rain or it is forecast). */
export function isPrecipAround(insight: PrecipInsight | null | undefined): boolean {
  return insight != null && insight.kind !== 'dry';
}

// ---- Countdown for the ring of the rain card ----

export interface RainCountdown {
  kind: 'starts' | 'ends' | 'now';
  /** Minutes until start or end, null for rain with no known end */
  minutes: number | null;
  /** Fill of the ring 0–1 over the two-hour window */
  progress: number;
}

const WINDOW_MIN = 120;

/** Countdown from the radar assessment; null when dry or without radar. */
export function rainCountdown(insight: PrecipInsight | null | undefined, now: Date): RainCountdown | null {
  if (!insight || insight.kind === 'dry') return null;
  const clamp = (m: number) => Math.max(0, Math.min(WINDOW_MIN, m));
  if (insight.kind === 'rain_in' && insight.minutes != null) {
    const minutes = Math.round(clamp(insight.minutes));
    return { kind: 'starts', minutes, progress: 1 - minutes / WINDOW_MIN };
  }
  if (insight.kind === 'rain_until' && insight.until) {
    const minutes = Math.round(clamp((insight.until.getTime() - now.getTime()) / 60_000));
    return { kind: 'ends', minutes, progress: minutes / WINDOW_MIN };
  }
  return { kind: 'now', minutes: null, progress: 1 };
}
