import { finiteOrNull } from './utils';

/**
 * Ensemble statistics over member values. Missing values (null, NaN,
 * non-numbers) are left out instead of counting as 0; without any valid
 * value the result is null.
 */

/** Mean over the valid values. */
export function meanIgnoringMissing(values: readonly unknown[]): number | null {
  let sum = 0;
  let count = 0;
  for (const raw of values) {
    const v = finiteOrNull(raw);
    if (v == null) continue;
    sum += v;
    count++;
  }
  return count === 0 ? null : sum / count;
}

/** Circular mean in degrees (0–360) over the valid angles, e.g. wind direction. */
export function circularMeanIgnoringMissing(angles: readonly unknown[]): number | null {
  let sinSum = 0;
  let cosSum = 0;
  let count = 0;
  for (const raw of angles) {
    const v = finiteOrNull(raw);
    if (v == null) continue;
    const rad = v * (Math.PI / 180);
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
    count++;
  }
  if (count === 0) return null;
  let deg = Math.atan2(sinSum / count, cosSum / count) * (180 / Math.PI);
  if (deg < 0) deg += 360;
  return deg;
}

/** Share in percent of valid values at or above `threshold` (wet members). */
export function wetShareIgnoringMissing(values: readonly unknown[], threshold = 0.1): number | null {
  let count = 0;
  let wet = 0;
  for (const raw of values) {
    const v = finiteOrNull(raw);
    if (v == null) continue;
    count++;
    if (v >= threshold) wet++;
  }
  return count === 0 ? null : (wet / count) * 100;
}

/** Sum of two means where a missing part counts as absent; null only if both are missing. */
export function sumIgnoringMissing(a: number | null, b: number | null): number | null {
  if (a == null && b == null) return null;
  return (a ?? 0) + (b ?? 0);
}
