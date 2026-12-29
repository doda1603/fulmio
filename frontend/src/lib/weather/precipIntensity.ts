/*
 * Rain intensity according to the DWD classification of precipitation intensity (mm/h):
 * dry < 0.1 ≤ light < 2.5 ≤ moderate < 10 ≤ heavy.
 * Convert totals over an interval to mm/h with rateFromSum() first.
 * Daily totals are not an intensity; the DWD has no classes for them.
 */
export const RAIN_WET_MMH = 0.1;
export const RAIN_MODERATE_MMH = 2.5;
export const RAIN_HEAVY_MMH = 10;

export type RainIntensity = 'none' | 'light' | 'moderate' | 'heavy';

const HOUR_MS = 60 * 60 * 1000;
const MIN15_MS = 15 * 60 * 1000;

export function classifyRainRate(mmH: number): RainIntensity {
  if (!Number.isFinite(mmH) || mmH < RAIN_WET_MMH) return 'none';
  if (mmH < RAIN_MODERATE_MMH) return 'light';
  if (mmH < RAIN_HEAVY_MMH) return 'moderate';
  return 'heavy';
}

/** Total in mm over intervalMs → intensity in mm/h. */
export function rateFromSum(sumMm: number, intervalMs: number): number {
  return (sumMm * HOUR_MS) / intervalMs;
}

/** Total in mm per 15 min → mm/h. */
export function rateFrom15min(sumMm: number): number {
  return rateFromSum(sumMm, MIN15_MS);
}

/** Total in mm per hour → mm/h. */
export function rateFromHour(sumMm: number): number {
  return rateFromSum(sumMm, HOUR_MS);
}
