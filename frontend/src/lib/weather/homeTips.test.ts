import { describe, expect, it } from 'vitest';
import type { WeatherData } from './types';
import { absoluteHumidity, buildHomeTips } from './homeTips';
import type { EverydayTip } from './everydayTips';

const TZ = 'Europe/Berlin';

type Series = Partial<Record<'temperature' | 'precipitation' | 'humidity', (i: number) => number>>;

/** 48 hours from the start day at 0:00 Berlin time, winter time (UTC+1) or summer time (UTC+2). */
function makeData(startIso: string, offsetHours: number, series: Series = {}): { data: WeatherData; at: (h: number) => Date } {
  const start = new Date(`${startIso}T00:00:00Z`).getTime() - offsetHours * 3600_000;
  const time = Array.from({ length: 48 }, (_, i) => new Date(start + i * 3600_000));
  const s = (key: keyof Series, fallback: number) => new Float32Array(time.map((_, i) => series[key]?.(i) ?? fallback));
  const data = {
    location: { latitude: 52.5, longitude: 13.4, elevation: 40, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: { cloudCover: 100, isDay: true },
    hourly: {
      time,
      temperature: s('temperature', 15),
      humidity: s('humidity', 50),
      precipitation: s('precipitation', 0),
      precipitationProbability: new Float32Array(48).fill(5),
      windSpeed: new Float32Array(48).fill(8),
      windGusts: new Float32Array(48).fill(15),
      snowfall: new Float32Array(48),
      visibility: new Float32Array(48).fill(20000),
      weatherCode: new Float32Array(48).fill(1),
      isDay: new Float32Array(time.map((_, i) => (i % 24 >= 7 && i % 24 < 17 ? 1 : 0))),
    },
    daily: { time: [], dateKey: [] },
  } as unknown as WeatherData;
  return { data, at: (h) => new Date(start + h * 3600_000) };
}

const tip = (tips: EverydayTip[], id: EverydayTip['id']) => tips.find((t) => t.id === id);

describe('absoluteHumidity', () => {
  it('matches known values', () => {
    expect(absoluteHumidity(20, 100)).toBeCloseTo(17.3, 0);
    expect(absoluteHumidity(21, 50)).toBeCloseTo(9.1, 0);
    expect(absoluteHumidity(0, 100)).toBeCloseTo(4.8, 0);
  });
});

describe('Lüften', () => {
  it('empfiehlt es bei trockener Außenluft', () => {
    const { data, at } = makeData('2026-10-26', 1);
    expect(tip(buildHomeTips(data, at(12)), 'air')).toMatchObject({ status: 'good', statusLabel: 'Gut' });
  });

  it('rät bei Schwüle ab', () => {
    const { data, at } = makeData('2026-07-10', 2, { temperature: () => 22, humidity: () => 85 });
    expect(tip(buildHomeTips(data, at(12)), 'air')).toMatchObject({ status: 'bad', statusLabel: 'Lieber nicht' });
  });

  it('nennt bei Hitze die Stunde, ab der es kühler ist', () => {
    const { data, at } = makeData('2026-07-10', 2, { temperature: (i) => (i >= 21 ? 19 : 30) });
    const air = tip(buildHomeTips(data, at(12)), 'air');
    expect(air?.statusLabel).toBe('Später');
    expect(air?.detail).toContain('21 Uhr');
  });

  it('bleibt bei Frost kurz', () => {
    const { data, at } = makeData('2026-01-10', 1, { temperature: () => -5 });
    expect(tip(buildHomeTips(data, at(12)), 'air')?.statusLabel).toBe('Kurz');
  });
});

describe('Pflanzen und Scheibe', () => {
  it('warnt im Herbst vor Frost', () => {
    const { data, at } = makeData('2026-10-26', 1, { temperature: (i) => (i === 30 ? -2 : 8) });
    expect(tip(buildHomeTips(data, at(12)), 'frost')?.detail).toContain('-2 °C');
  });

  it('schweigt im Hochwinter zu Pflanzen', () => {
    const { data, at } = makeData('2026-01-10', 1, { temperature: () => -5 });
    expect(tip(buildHomeTips(data, at(12)), 'frost')).toBeUndefined();
  });

  it('meldet eine vereiste Scheibe nur früh am Morgen', () => {
    const { data, at } = makeData('2026-10-26', 1, {
      temperature: (i) => (i === 31 ? -1 : 6),
      humidity: () => 90,
    });
    expect(tip(buildHomeTips(data, at(18)), 'scrape')?.detail).toContain('Morgen');

    const evening = makeData('2026-10-26', 1, { temperature: (i) => (i === 40 ? -1 : 6), humidity: () => 90 });
    expect(tip(buildHomeTips(evening.data, evening.at(18)), 'scrape')).toBeUndefined();
  });
});

describe('Gießen', () => {
  it('rät zum Gießen, wenn es warm und trocken bleibt', () => {
    const { data, at } = makeData('2026-07-10', 2, { temperature: () => 26 });
    expect(tip(buildHomeTips(data, at(10)), 'garden')?.statusLabel).toBe('Abends');
  });

  it('sagt ab, wenn genug Regen kommt', () => {
    const { data, at } = makeData('2026-07-10', 2, { temperature: () => 22, precipitation: (i) => (i === 20 ? 5 : 0) });
    expect(tip(buildHomeTips(data, at(10)), 'garden')?.statusLabel).toBe('Nicht nötig');
  });

  it('schweigt außerhalb der Saison und bei kühlem Wetter', () => {
    const winter = makeData('2026-12-10', 1, { temperature: () => 25 });
    expect(tip(buildHomeTips(winter.data, winter.at(10)), 'garden')).toBeUndefined();
    const cool = makeData('2026-07-10', 2, { temperature: () => 16 });
    expect(tip(buildHomeTips(cool.data, cool.at(10)), 'garden')).toBeUndefined();
  });
});

it('ist leer ohne Stundenwerte', () => {
  const { data, at } = makeData('2026-10-26', 1);
  data.hourly.time = [];
  expect(buildHomeTips(data, at(12))).toEqual([]);
});
