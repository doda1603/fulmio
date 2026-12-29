import { describe, it, expect } from 'vitest';
import {
  RAIN_HEAVY_MMH,
  RAIN_MODERATE_MMH,
  RAIN_WET_MMH,
  classifyRainRate,
  rateFrom15min,
  rateFromHour,
  rateFromSum,
} from './precipIntensity';

describe('precipIntensity', () => {
  it('uses the DWD thresholds', () => {
    expect(RAIN_WET_MMH).toBe(0.1);
    expect(RAIN_MODERATE_MMH).toBe(2.5);
    expect(RAIN_HEAVY_MMH).toBe(10);
  });

  it.each([
    [0, 'none'],
    [0.09, 'none'],
    [0.1, 'light'],
    [2.49, 'light'],
    [2.5, 'moderate'],
    [9.99, 'moderate'],
    [10, 'heavy'],
    [42, 'heavy'],
    [Number.NaN, 'none'],
  ] as const)('classifies %s mm/h as %s', (rate, expected) => {
    expect(classifyRainRate(rate)).toBe(expected);
  });

  it('converts interval sums to mm/h', () => {
    expect(rateFrom15min(0.5)).toBeCloseTo(2);
    expect(rateFrom15min(2.5)).toBeCloseTo(10);
    expect(rateFromHour(3)).toBeCloseTo(3);
    expect(rateFromSum(0.2, 5 * 60 * 1000)).toBeCloseTo(2.4);
    expect(rateFromSum(5, 2 * 60 * 60 * 1000)).toBeCloseTo(2.5);
  });
});
