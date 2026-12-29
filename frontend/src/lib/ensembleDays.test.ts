import { describe, it, expect } from 'vitest';
import { countEnsembleDays, mergeEnsembleDays, ENSEMBLE_MIN_HOURS_PER_DAY } from './ensembleDays';
import type { EnsembleData, EnsembleDayData, EnsembleHourlyData } from './weatherService';

/** Ensemble with `numDays` days; `hoursWithData` hours from the start have values, the rest is missing (null). */
function makeEnsemble(numDays: number, hoursWithData: number, withHourly = true): EnsembleData {
  const days = Array.from({ length: numDays }, (_, i) => ({
    date: `2026-10-${String(4 + i).padStart(2, '0')}`,
    memberCount: 51,
  })) as EnsembleDayData[];
  const n = numDays * 24;
  const series = (v: number) => Array.from({ length: n }, (_, h) => (h < hoursWithData ? v : null));
  const hourlyMean = {
    time: Array.from({ length: n }, (_, h) => h * 3600),
    tempMean: series(0),
    humidityMean: series(80),
  } as unknown as EnsembleHourlyData;
  return { model: 'ecmwf_ifs', label: 'ECMWF', days, hourlyMean: withHourly ? hourlyMean : undefined, supported: true };
}

describe('countEnsembleDays', () => {
  it('zählt alle vollständigen Tage (auch bei 0 °C)', () => {
    expect(countEnsembleDays(makeEnsemble(15, 15 * 24))).toBe(15);
  });

  it('lässt einen angeschnittenen letzten Tag weg', () => {
    // Run ends at 14:00 on the 15th day: 14 hours
    expect(countEnsembleDays(makeEnsemble(15, 14 * 24 + 14))).toBe(14);
  });

  it('zählt einen Tag ab der Mindestzahl an Stunden', () => {
    expect(countEnsembleDays(makeEnsemble(15, 14 * 24 + ENSEMBLE_MIN_HOURS_PER_DAY))).toBe(15);
    expect(countEnsembleDays(makeEnsemble(15, 14 * 24 + ENSEMBLE_MIN_HOURS_PER_DAY - 1))).toBe(14);
  });

  it('erkennt alte Cache-Einträge mit 0 °C bei 0 % Feuchte als leer', () => {
    const data = makeEnsemble(15, 15 * 24);
    for (let h = 14 * 24 + 10; h < 15 * 24; h++) {
      data.hourlyMean!.tempMean[h] = 0;
      data.hourlyMean!.humidityMean[h] = 0;
    }
    expect(countEnsembleDays(data)).toBe(14);
  });

  it('zählt 0 °C auch ohne Feuchtewert', () => {
    const data = makeEnsemble(15, 15 * 24);
    data.hourlyMean!.humidityMean.fill(null);
    expect(countEnsembleDays(data)).toBe(15);
  });

  it('endet am ersten Tag ohne Member', () => {
    const data = makeEnsemble(15, 15 * 24);
    data.days[10].memberCount = 0;
    expect(countEnsembleDays(data)).toBe(10);
  });

  it('nutzt ohne Stundenreihe nur die Tage', () => {
    expect(countEnsembleDays(makeEnsemble(15, 0, false))).toBe(15);
  });

  it('liefert 0 ohne Daten', () => {
    expect(countEnsembleDays(null)).toBe(0);
    expect(countEnsembleDays({ model: 'x', label: 'x', days: [], supported: false })).toBe(0);
  });
});

describe('mergeEnsembleDays', () => {
  it('nimmt die Tage des ersten Modells und füllt danach mit dem nächsten auf', () => {
    const icon = { ...makeEnsemble(15, 7 * 24 + 12), model: 'best_match' };
    const ecmwf = makeEnsemble(15, 15 * 24);
    const merged = mergeEnsembleDays([{ model: 'best_match', data: icon }, { model: 'ecmwf_ifs', data: ecmwf }], 15)!;
    expect(merged.days).toHaveLength(15);
    expect(merged.days.slice(0, 7).every((d) => d.sourceModel === 'best_match')).toBe(true);
    expect(merged.days.slice(7).every((d) => d.sourceModel === 'ecmwf_ifs')).toBe(true);
    expect(countEnsembleDays(merged)).toBe(15);
  });

  it('überspringt Modelle ohne Ensemble', () => {
    const unsupported = { model: 'metno_nordic', label: 'MET', days: [], supported: false } as EnsembleData;
    const merged = mergeEnsembleDays([{ model: 'metno_nordic', data: unsupported }, { model: 'ecmwf_ifs', data: makeEnsemble(15, 15 * 24) }], 15)!;
    expect(merged.days).toHaveLength(15);
    expect(merged.days[0].sourceModel).toBe('ecmwf_ifs');
  });

  it('verändert die Tage der Quelle nicht', () => {
    const ecmwf = makeEnsemble(3, 3 * 24);
    mergeEnsembleDays([{ model: 'ecmwf_ifs', data: ecmwf }], 15);
    expect(ecmwf.days[0].sourceModel).toBeUndefined();
  });
});
