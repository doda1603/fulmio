import { describe, it, expect } from 'vitest';
import {
  redistributePercents,
  fractionsToPercents,
  percentsToFractions,
  findSegmentForDay,
  segmentCoversDay,
  firstUncoveredRange,
  addWeightSegment,
  clampSegmentDays,
  consensusSegmentsCacheKey,
  daysFullyCovered,
  type ConsensusWeightSegmentPercents,
} from './consensusWeightMath';

describe('consensus weight percents', () => {
  it('keeps a 100% sum when one slider moves', () => {
    const next = redistributePercents({ auto: 50, ecmwf: 35, gfs: 15 }, 'auto', 70);
    expect(next.auto).toBe(70);
    expect(next.auto + next.ecmwf + next.gfs).toBe(100);
    expect(next.ecmwf).toBeGreaterThan(0);
    expect(next.gfs).toBeGreaterThan(0);
  });

  it('allows a model to go to 0%', () => {
    const next = redistributePercents({ auto: 50, ecmwf: 35, gfs: 15 }, 'gfs', 0);
    expect(next.gfs).toBe(0);
    expect(next.auto + next.ecmwf).toBe(100);
  });

  it('splits remaining equally when others were 0', () => {
    const next = redistributePercents({ auto: 100, ecmwf: 0, gfs: 0 }, 'auto', 80);
    expect(next.auto).toBe(80);
    expect(next.ecmwf + next.gfs).toBe(20);
    expect(next.ecmwf).toBe(10);
    expect(next.gfs).toBe(10);
  });

  it('round-trips fractions and percents', () => {
    const p = { auto: 80, ecmwf: 20, gfs: 0 };
    expect(fractionsToPercents(percentsToFractions(p))).toEqual(p);
  });
});

const w = (auto: number, ecmwf: number, gfs: number) => ({ auto, ecmwf, gfs });

describe('consensus weight segments', () => {
  it('covers days 15–16 when to >= 14', () => {
    expect(segmentCoversDay({ from: 1, to: 14 }, 15)).toBe(true);
    expect(segmentCoversDay({ from: 1, to: 3 }, 15)).toBe(false);
    expect(findSegmentForDay([{ from: 4, to: 14, weights: w(50, 35, 15) }], 16)?.from).toBe(4);
  });

  it('finds first uncovered range', () => {
    const segs: ConsensusWeightSegmentPercents[] = [
      { from: 1, to: 3, weights: w(70, 20, 10) },
    ];
    expect(firstUncoveredRange(segs)).toEqual({ from: 4, to: 14 });
  });

  it('adds a segment into a gap', () => {
    const segs: ConsensusWeightSegmentPercents[] = [
      { from: 1, to: 3, weights: w(70, 20, 10) },
    ];
    const next = addWeightSegment(segs, w(50, 35, 15));
    expect(next).toHaveLength(2);
    expect(next[1]).toEqual({ from: 4, to: 14, weights: w(50, 35, 15) });
  });

  it('splits a full-range segment when there is no gap', () => {
    const segs: ConsensusWeightSegmentPercents[] = [
      { from: 1, to: 14, weights: w(70, 20, 10) },
    ];
    const next = addWeightSegment(segs, w(50, 35, 15));
    expect(next).toHaveLength(2);
    expect(next[0].from).toBe(1);
    expect(next[0].to).toBe(7);
    expect(next[1].from).toBe(8);
    expect(next[1].to).toBe(14);
    expect(daysFullyCovered(next)).toBe(true);
  });

  it('clamps a range so it does not overlap neighbors', () => {
    const segs: ConsensusWeightSegmentPercents[] = [
      { from: 1, to: 3, weights: w(70, 20, 10) },
      { from: 8, to: 10, weights: w(40, 40, 20) },
    ];
    const clamped = clampSegmentDays(segs, 0, 1, 9);
    expect(clamped.to).toBe(7);
  });

  it('fingerprints segments for the cache key', () => {
    const key = consensusSegmentsCacheKey([
      { from: 1, to: 3, weights: w(70, 20, 10) },
    ]);
    expect(key).toBe('1-3-70_20_10');
  });
});
