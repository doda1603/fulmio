import { describe, it, expect } from 'vitest';
import {
  getForecastDaysForModel,
  getModelMeta,
  isMetnoNordicCoverage,
  modelSupportsMinutely15,
  METNO_NORDIC_COVERAGE,
} from './models';

describe('weather models', () => {
  it('metno_nordic has short horizon and no minutely/ensemble', () => {
    const meta = getModelMeta('metno_nordic');
    expect(meta.maxForecastDays).toBe(3);
    expect(meta.supportsMinutely15).toBe(false);
    expect(meta.supportsEnsemble).toBe(false);
    expect(meta.coverage).toEqual(METNO_NORDIC_COVERAGE);
  });

  it('getForecastDaysForModel caps to model maximum', () => {
    expect(getForecastDaysForModel('metno_nordic', 14)).toBe(3);
    expect(getForecastDaysForModel('icon_d2', 14)).toBe(2);
    expect(getForecastDaysForModel('ecmwf_ifs', 20)).toBe(15);
  });

  it('modelSupportsMinutely15 for icon and metno_nordic', () => {
    expect(modelSupportsMinutely15('icon_seamless')).toBe(true);
    expect(modelSupportsMinutely15('metno_nordic')).toBe(false);
    expect(modelSupportsMinutely15('gfs_seamless')).toBe(false);
    expect(modelSupportsMinutely15('best_match')).toBe(true);
  });

  it('isMetnoNordicCoverage for Nordic vs central Europe', () => {
    expect(isMetnoNordicCoverage(59.91, 10.75)).toBe(true); // Oslo
    expect(isMetnoNordicCoverage(51.68, 7.82)).toBe(false); // Hamm, DE
    expect(isMetnoNordicCoverage(60.17, 24.94)).toBe(true); // Helsinki
  });
});
