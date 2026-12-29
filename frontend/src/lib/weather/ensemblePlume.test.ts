import { describe, expect, it } from 'vitest';
import {
  PRECIP_BLOCK_SECONDS,
  columnStats,
  meanSeries,
  memberColor,
  memberColorGradient,
  precipBlockAt,
  sixHourPrecip,
} from './ensemblePlume';

const H = 3600;
// 10.12.2026 00:00 Berlin = 09.12.2026 23:00 UTC
const START = Date.UTC(2026, 11, 9, 23) / 1000;
const hours = (n: number) => Array.from({ length: n }, (_, i) => START + i * H);

describe('memberColor', () => {
  it('runs from blue to red in twenty steps and then repeats', () => {
    expect(memberColor(0)).toBe('hsl(225 80% 56%)');
    expect(memberColor(19)).toBe('hsl(0 80% 56%)');
    expect(memberColor(20)).toBe(memberColor(0));
    expect(memberColor(49)).toBe(memberColor(9));
    expect(new Set(Array.from({ length: 20 }, (_, i) => memberColor(i))).size).toBe(20);
  });

  it('builds the legend gradient from the same colours', () => {
    const g = memberColorGradient();
    expect(g.startsWith('linear-gradient(90deg, hsl(225')).toBe(true);
    expect(g.endsWith('hsl(0 80% 56%))')).toBe(true);
  });
});

describe('meanSeries and columnStats', () => {
  const runs = [
    [1, null, 3],
    [3, 4, null],
    [5, 6],
  ];

  it('skips missing values', () => {
    expect(meanSeries(runs)).toEqual([3, 5, 3]);
    expect(columnStats(runs, 0)).toEqual({ min: 1, max: 5, mean: 3 });
    expect(columnStats(runs, 2)).toEqual({ min: 3, max: 3, mean: 3 });
  });

  it('gives null without any value', () => {
    expect(meanSeries([[null], [null]])).toEqual([null]);
    expect(columnStats([[null], []], 0)).toBeNull();
  });
});

describe('sixHourPrecip', () => {
  it('sums whole blocks on the UTC steps and drops partial ones', () => {
    // 9.12. 23 UTC to 11.12. 06 UTC: 32 hours
    const time = hours(32);
    const blocks = sixHourPrecip(time, [time.map(() => 0.5)]);
    // 23 and 00 UTC belong to the 18-24 block of the 9th, which is only partly covered
    expect(blocks.time[0]).toBe(Date.UTC(2026, 11, 10, 3) / 1000);
    expect(blocks.time).toHaveLength(5);
    expect(blocks.time[1] - blocks.time[0]).toBe(PRECIP_BLOCK_SECONDS);
    expect(blocks.runs[0]).toEqual([3, 3, 3, 3, 3]);
  });

  it('counts the hour up to 06 UTC into the 00-06 block', () => {
    const time = hours(32);
    const values = time.map((t) => (t === Date.UTC(2026, 11, 10, 6) / 1000 ? 2 : 0));
    expect(sixHourPrecip(time, [values]).runs[0]).toEqual([2, 0, 0, 0, 0]);
  });

  it('leaves a block empty for a run with a missing hour', () => {
    const time = hours(32);
    const values: (number | null)[] = time.map(() => 1);
    values[3] = null; // 02 UTC
    const blocks = sixHourPrecip(time, [values, time.map(() => 1)]);
    expect(blocks.runs[0][0]).toBeNull();
    expect(blocks.runs[1][0]).toBe(6);
  });

  it('finds the block of an hour', () => {
    const time = hours(32);
    const blocks = sixHourPrecip(time, [time.map(() => 0)]);
    expect(precipBlockAt(blocks, Date.UTC(2026, 11, 10, 6) / 1000)).toBe(0);
    expect(precipBlockAt(blocks, Date.UTC(2026, 11, 10, 7) / 1000)).toBe(1);
    expect(precipBlockAt(blocks, START)).toBe(-1);
  });
});
