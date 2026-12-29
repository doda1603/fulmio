import { describe, it, expect } from 'vitest';
import {
  circularMeanIgnoringMissing,
  meanIgnoringMissing,
  sumIgnoringMissing,
  wetShareIgnoringMissing,
} from './ensembleMath';
import { finiteOrNull } from './utils';

describe('meanIgnoringMissing', () => {
  it('mittelt nur über vorhandene Werte', () => {
    const raw = [10, NaN, 14, null, 12, undefined, 'x'];
    expect(meanIgnoringMissing(raw)).toBe(12);
    expect(meanIgnoringMissing(raw.map(finiteOrNull))).toBe(12);
  });

  it('zählt echte 0 mit', () => {
    expect(meanIgnoringMissing([0, 4, null])).toBe(2);
  });

  it('liefert null, wenn alle fehlen', () => {
    expect(meanIgnoringMissing([null, NaN, Infinity])).toBeNull();
    expect(meanIgnoringMissing([])).toBeNull();
  });
});

describe('circularMeanIgnoringMissing', () => {
  it('mittelt über 350° und 10° zu Nord', () => {
    const deg = circularMeanIgnoringMissing([350, 10])!;
    expect(Math.min(deg, 360 - deg)).toBeCloseTo(0, 6);
  });

  it('lässt fehlende Richtungen aus statt 0° zu zählen', () => {
    expect(circularMeanIgnoringMissing([90, null, NaN, 90])).toBeCloseTo(90, 6);
    expect(circularMeanIgnoringMissing([170, 190, null])).toBeCloseTo(180, 6);
  });

  it('liefert null, wenn alle fehlen', () => {
    expect(circularMeanIgnoringMissing([null, NaN])).toBeNull();
  });
});

describe('wetShareIgnoringMissing', () => {
  it('rechnet den Anteil nur über vorhandene Werte', () => {
    // 2 of 4 present ones wet, 2 missing
    expect(wetShareIgnoringMissing([0.5, 0, 1.2, 0.05, null, NaN])).toBe(50);
  });

  it('nutzt 0,1 mm als Schwelle', () => {
    expect(wetShareIgnoringMissing([0.1, 0.09])).toBe(50);
  });

  it('liefert null, wenn alle fehlen', () => {
    expect(wetShareIgnoringMissing([null, NaN, undefined])).toBeNull();
  });
});

describe('sumIgnoringMissing', () => {
  it('nimmt den vorhandenen Teil allein', () => {
    expect(sumIgnoringMissing(1.5, null)).toBe(1.5);
    expect(sumIgnoringMissing(null, 0.5)).toBe(0.5);
    expect(sumIgnoringMissing(1, 0.5)).toBe(1.5);
  });

  it('liefert null, wenn beide fehlen', () => {
    expect(sumIgnoringMissing(null, null)).toBeNull();
  });
});
