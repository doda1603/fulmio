import { describe, expect, it } from 'vitest';
import { finiteOrNull, slotTemperature } from './utils';

describe('finiteOrNull', () => {
  it('keeps finite numbers including 0 and negatives', () => {
    expect(finiteOrNull(0)).toBe(0);
    expect(finiteOrNull(-3.5)).toBe(-3.5);
    expect(finiteOrNull(1013)).toBe(1013);
  });

  it('treats NaN and Infinity as missing', () => {
    expect(finiteOrNull(NaN)).toBeNull();
    expect(finiteOrNull(Infinity)).toBeNull();
    expect(finiteOrNull(-Infinity)).toBeNull();
  });

  it('treats non-numbers as missing', () => {
    expect(finiteOrNull(null)).toBeNull();
    expect(finiteOrNull(undefined)).toBeNull();
    expect(finiteOrNull('12')).toBeNull();
  });

  it('maps missing values from an SDK Float32Array to null', () => {
    const values = new Float32Array([12, NaN, 0]);
    expect(Array.from(values, finiteOrNull)).toEqual([12, null, 0]);
    expect(finiteOrNull(values[5])).toBeNull();
  });
});

describe('slotTemperature', () => {
  it('keeps the forecast, also 0°', () => {
    expect(slotTemperature(12.3, 20, false)).toBe(12.3);
    expect(slotTemperature(0, 20, true)).toBe(0);
  });

  it('leaves a missing forecast null outside the current slot', () => {
    expect(slotTemperature(NaN, 20, false)).toBeNull();
    expect(slotTemperature(null, 20, false)).toBeNull();
    expect(slotTemperature(undefined, 20, false)).toBeNull();
  });

  it('falls back to the measured temperature only in the current slot', () => {
    expect(slotTemperature(NaN, 20.1, true)).toBe(20.1);
    expect(slotTemperature(null, NaN, true)).toBeNull();
    expect(slotTemperature(null, undefined, true)).toBeNull();
  });
});
