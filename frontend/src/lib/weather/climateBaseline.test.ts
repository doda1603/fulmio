import { describe, expect, it, vi } from 'vitest';
import {
  CLIMATE_PERIOD,
  climateBaselineAt,
  fitClimateBaseline,
  loadClimateBaseline,
  readClimateBaselineMemo,
  writeClimateBaselineMemo,
  yearPhase,
} from './climateBaseline';

/** Daily dates from 1991 to 2020 with a known annual cycle (cold mid-January, warm mid-July). */
function syntheticSeries(noise = 0) {
  const dates: string[] = [];
  const values: number[] = [];
  let seed = 1;
  for (let t = Date.UTC(1991, 0, 1); t <= Date.UTC(2020, 11, 31); t += 86_400_000) {
    const key = new Date(t).toISOString().slice(0, 10);
    dates.push(key);
    seed = (seed * 16807) % 2147483647;
    const jitter = noise * ((seed / 2147483647) * 2 - 1);
    values.push(expected(key, 12) + jitter);
  }
  return { dates, values };
}
const expected = (key: string, hour: number) => 10 - 8 * Math.cos(2 * Math.PI * (yearPhase(key, hour) - 0.04));

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe('yearPhase', () => {
  it('runs from 0 at New Year to 1 at the end of the year', () => {
    expect(yearPhase('2026-01-01', 0)).toBe(0);
    expect(yearPhase('2026-12-31', 24)).toBe(1);
    expect(yearPhase('2024-12-31', 12)).toBeCloseTo(365.5 / 366, 10);
  });
});

describe('fitClimateBaseline', () => {
  it('recovers the annual cycle', () => {
    const { dates, values } = syntheticSeries();
    const normal = fitClimateBaseline(dates, values)!;
    expect(normal.c).toHaveLength(7);
    for (const key of ['2026-01-15', '2026-04-10', '2026-07-15', '2026-12-10']) {
      expect(climateBaselineAt(normal, key, 12)).toBeCloseTo(expected(key, 12), 1);
    }
    expect(climateBaselineAt(normal, '2026-07-15', 12)).toBeGreaterThan(climateBaselineAt(normal, '2026-01-15', 12) + 14);
  });

  it('smooths day-to-day noise', () => {
    const { dates, values } = syntheticSeries(4);
    const normal = fitClimateBaseline(dates, values)!;
    expect(Math.abs(climateBaselineAt(normal, '2026-12-10', 12) - expected('2026-12-10', 12))).toBeLessThan(0.3);
  });

  it('joins smoothly over New Year', () => {
    const normal = fitClimateBaseline(...Object.values(syntheticSeries()) as [string[], number[]])!;
    expect(climateBaselineAt(normal, '2026-12-31', 24)).toBeCloseTo(climateBaselineAt(normal, '2027-01-01', 0), 6);
  });

  it('skips missing values and needs ten years', () => {
    const { dates, values } = syntheticSeries();
    const withGaps: (number | null)[] = values.map((v, i) => (i % 3 === 0 ? null : v));
    expect(fitClimateBaseline(dates, withGaps)).not.toBeNull();
    expect(fitClimateBaseline(dates.slice(0, 3000), values.slice(0, 3000))).toBeNull();
  });
});

describe('memo', () => {
  it('keeps the cycle per place and ignores broken entries', () => {
    const storage = memoryStorage();
    expect(readClimateBaselineMemo(51.68, 7.82, storage)).toBeNull();
    writeClimateBaselineMemo(51.68, 7.82, { c: [10, -8, 1, 0, 0, 0, 0] }, 1, storage);
    expect(readClimateBaselineMemo(51.681, 7.819, storage)).toEqual({ c: [10, -8, 1, 0, 0, 0, 0] });
    storage.data.set('wx-climate-baseline-v1', '{kaputt');
    expect(readClimateBaselineMemo(51.68, 7.82, storage)).toBeNull();
  });

  it('keeps only the most recent places', () => {
    const storage = memoryStorage();
    for (let i = 0; i < 70; i++) writeClimateBaselineMemo(40 + i * 0.1, 7, { c: [i, 0, 0, 0, 0, 0, 0] }, i, storage);
    const memo = JSON.parse(storage.data.get('wx-climate-baseline-v1')!);
    expect(Object.keys(memo)).toHaveLength(60);
    expect(readClimateBaselineMemo(40, 7, storage)).toBeNull();
    expect(readClimateBaselineMemo(46.9, 7, storage)?.c[0]).toBe(69);
  });
});

describe('loadClimateBaseline', () => {
  it('fetches 1991-2020 once and then reads the memo', async () => {
    const { dates, values } = syntheticSeries();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ daily: { time: dates, temperature_2m_mean: values } })));
    const storage = memoryStorage();

    const first = await loadClimateBaseline(51.68, 7.82, fetcher as typeof fetch, storage);
    expect(first).not.toBeNull();
    const url = new URL(String((fetcher.mock.calls[0] as unknown[])[0]));
    expect(url.host).toBe('archive-api.open-meteo.com');
    expect(url.searchParams.get('start_date')).toBe(CLIMATE_PERIOD.start);
    expect(url.searchParams.get('end_date')).toBe(CLIMATE_PERIOD.end);
    expect(url.searchParams.get('daily')).toBe('temperature_2m_mean');

    expect(await loadClimateBaseline(51.68, 7.82, fetcher as typeof fetch, storage)).toEqual(first);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not keep a failed answer', async () => {
    const storage = memoryStorage();
    const failing = vi.fn(async () => new Response('busy', { status: 429 }));
    expect(await loadClimateBaseline(10, 10, failing as typeof fetch, storage)).toBeNull();
    expect(storage.data.size).toBe(0);
  });
});
