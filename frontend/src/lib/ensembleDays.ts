import type { EnsembleData } from './weatherService';

/** From this many hourly values of the mean on, an ensemble day counts as complete. */
export const ENSEMBLE_MIN_HOURS_PER_DAY = 20;

/**
 * Number of days from the first one for which the ensemble has data. A day counts if it
 * has members and at least `ENSEMBLE_MIN_HOURS_PER_DAY` hourly values of the mean are present;
 * the first missing or truncated day ends the count.
 * The hourly series starts at 00:00 local time of the first day, a day spans 24 entries.
 */
export function countEnsembleDays(data: EnsembleData | null | undefined): number {
  const days = data?.days ?? [];
  const hm = data?.hourlyMean;
  let count = 0;
  for (let i = 0; i < days.length; i++) {
    if (!days[i] || !(days[i].memberCount > 0)) break;
    if (hm) {
      let hours = 0;
      for (let h = i * 24; h < Math.min((i + 1) * 24, hm.time.length); h++) {
        if (hasHourValue(hm.tempMean[h], hm.humidityMean[h])) hours++;
      }
      if (hours < ENSEMBLE_MIN_HOURS_PER_DAY) break;
    }
    count++;
  }
  return count;
}

// Missing hours are null in the mean. Older cache entries still have 0 °C at 0 % humidity there, which does not occur in reality.
function hasHourValue(temp: number | null | undefined, humidity: number | null | undefined): boolean {
  if (typeof temp !== 'number' || !Number.isFinite(temp)) return false;
  return !(temp === 0 && humidity === 0);
}

/**
 * Assembles a daily ensemble from several models: the first supplies as many complete
 * days as it has, each further one only fills in the days after that (e.g. Auto/ICON ~7 days, then ECMWF).
 * Every day carries its source model in `sourceModel`. The hourly series is omitted because it
 * would come from different models; the days are already checked for completeness.
 */
export function mergeEnsembleDays(
  sources: { model: string; data: EnsembleData | null | undefined }[],
  maxDays: number,
): EnsembleData | null {
  let base: EnsembleData | null = null;
  const days: EnsembleData['days'] = [];
  for (const { model, data } of sources) {
    if (days.length >= maxDays) break;
    if (!data || data.supported === false) continue;
    const n = Math.min(countEnsembleDays(data), maxDays);
    if (n <= days.length) continue;
    base ??= data;
    for (let i = days.length; i < n; i++) days.push({ ...data.days[i], sourceModel: model });
  }
  if (!base) return sources.find((s) => s.data)?.data ?? null;
  return { ...base, days, hourlyMean: undefined, plume: undefined };
}
