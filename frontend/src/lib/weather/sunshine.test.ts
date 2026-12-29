import { describe, expect, it } from 'vitest';
import { prepareWeatherDataForCache, restoreWeatherDataFromCache } from './cacheSerialization';
import type { WeatherData } from './types';
import {
  applySunshine,
  hourSkyCloud,
  hourSunFraction,
  nowSunFraction,
  quarterSunFraction,
  skyCloudCover,
  sunshineHoursByDate,
  type SunshinePayload,
} from './sunshine';

const H = 3600_000;
// October 29, 2026, Europe/Berlin = UTC+1: local midnight 23:00 UTC on the previous day
const midnight = new Date('2026-10-28T23:00:00Z');
const at = (h: number) => new Date(midnight.getTime() + h * H);

function makeData(): WeatherData {
  const hours = Array.from({ length: 48 }, (_, i) => at(i));
  const quarters = Array.from({ length: 16 }, (_, i) => new Date(at(11).getTime() + i * 15 * 60_000));
  return {
    location: { latitude: 51.83, longitude: 8.15, elevation: 90, timezone: 'Europe/Berlin', timezoneAbbreviation: 'CET' },
    current: { time: at(15), isDay: true, cloudCover: 20 },
    hourly: {
      time: hours,
      cloudCover: new Float32Array(48).fill(20),
      isDay: Float32Array.from(hours, (_, i) => (i % 24 >= 8 && i % 24 <= 16 ? 1 : 0)),
    },
    minutely15: { time: quarters, sunshineDuration: new Float32Array(16).fill(900) },
    daily: {
      time: [at(0), at(24)],
      dateKey: ['2026-10-29', '2026-10-30'],
      sunrise: [at(7), at(31)],
      sunset: [at(17), at(41)],
      sunshineDuration: new Float32Array([5 * 3600, 6 * 3600]),
    },
  } as unknown as WeatherData;
}

function makePayload(): SunshinePayload {
  return {
    available: true,
    issuedAt: '2026-10-29T15:05:00Z',
    observedUntil: '2026-10-29T13:00:00Z',
    now: { time: '2026-10-29T13:00:00Z', sunFraction: 0, clearSkyIndex: 0.25 },
    hourly: {
      // Hour up to 13:00 local (12:00 UTC) measured: 10 min of sun; up to 14:00 local mix: 30 min
      time: ['2026-10-29T12:00:00Z', '2026-10-29T13:00:00Z'],
      sunshine: [600, 1800],
      possible: [3600, 3600],
      observed: [1, 0],
    },
    minutely15: {
      time: ['2026-10-29T10:15:00Z'],
      sunshine: [300],
      possible: [900],
      observed: [1],
    },
    daily: [
      { date: '2026-10-29', sunshine: 3600, observed: 2400, possible: 9 * 3600, models: 7 },
      { date: '2026-10-30', sunshine: 2 * 3600, observed: 0, possible: 9 * 3600, models: 7 },
    ],
    calibration: { fitted: true, days: 43 },
  };
}

describe('applySunshine', () => {
  it('schreibt Stunden, Viertelstunden und Tage nach Zeitstempel und hängt den Stand an', () => {
    const merged = applySunshine(makeData(), makePayload());
    // hourly.time[13] = 12:00 UTC
    expect(merged.hourly.sunshineDuration![13]).toBe(600);
    expect(merged.hourly.sunshineDuration![14]).toBe(1800);
    expect(Number.isNaN(merged.hourly.sunshineDuration![15])).toBe(true);
    expect(merged.minutely15!.sunshineDuration![1]).toBe(300);
    // Quarter without a 15-minute value but in a mix hour (up to 13:00 local): a quarter of the hour
    expect(merged.minutely15!.sunshineDuration![5]).toBe(150);
    expect(Array.from(merged.daily.sunshineDuration!)).toEqual([3600, 7200]);
    expect(merged.sunshine!.observedTodaySeconds).toBe(2400);
    expect(merged.sunshine!.observedUntil!.toISOString()).toBe('2026-10-29T13:00:00.000Z');
    expect(merged.sunshine!.calibrated).toBe(true);
    expect(merged.sunshine!.possibleDaily).toEqual([9 * 3600, 9 * 3600]);
  });

  it('lässt die Daten ohne Mix unverändert', () => {
    const data = makeData();
    expect(applySunshine(data, null)).toBe(data);
    expect(applySunshine(data, { ...makePayload(), available: false })).toBe(data);
  });

  it('liefert Sonnenstunden je Tag', () => {
    expect(sunshineHoursByDate(makePayload()).get('2026-10-30')).toBe(2);
    expect(sunshineHoursByDate(null).size).toBe(0);
  });
});

describe('Sonnenanteil und Bewölkung', () => {
  it('rechnet den Sonnenanteil je Stunde und Viertelstunde, nicht bei tiefer Sonne', () => {
    const merged = applySunshine(makeData(), makePayload());
    expect(hourSunFraction(merged, 14)).toBe(0.5);
    expect(quarterSunFraction(merged, 1)).toBe(1 / 3);
    merged.sunshine!.possibleHourly![14] = 600; // Sun high enough for only 10 min
    expect(hourSunFraction(merged, 14)).toBeNull();
  });

  it('nimmt die Satellitenmessung nur für die halbe Stunde davor bis 75 min danach', () => {
    const merged = applySunshine(makeData(), makePayload());
    expect(nowSunFraction(merged, new Date('2026-10-29T13:40:00Z'))).toBe(0);
    expect(nowSunFraction(merged, new Date('2026-10-29T12:45:00Z'))).toBe(0);
    expect(nowSunFraction(merged, new Date('2026-10-29T14:30:00Z'))).toBeNull();
    expect(nowSunFraction(merged, new Date('2026-10-29T11:00:00Z'))).toBeNull();
  });

  it('passt die Bewölkung an die Sonne an: Schleierwolken heiter, Hochnebel trüb', () => {
    expect(skyCloudCover(90, 1)).toBe(30);
    expect(skyCloudCover(30, 0)).toBe(77);
    expect(skyCloudCover(40, null)).toBe(40);
    expect(skyCloudCover(Number.NaN, 0.5)).toBe(33);
  });

  it('lässt die Modellbewölkung nachts und ohne Mix stehen', () => {
    const data = makeData();
    expect(hourSkyCloud(data, 14)).toBe(20);
    const merged = applySunshine(data, makePayload());
    expect(hourSkyCloud(merged, 14)).toBe(Math.round(20 / 3 + (50 * 2) / 3));
    expect(hourSkyCloud(merged, 2)).toBe(20);
  });
});

describe('Zwischenspeicher', () => {
  it('behält Stunden-Sonne und Stand des Mix', () => {
    const merged = applySunshine(makeData(), makePayload());
    const restored = restoreWeatherDataFromCache(JSON.parse(JSON.stringify(prepareWeatherDataForCache(merged))));
    expect(restored.hourly.sunshineDuration![13]).toBe(600);
    expect(Number.isNaN(restored.hourly.sunshineDuration![15])).toBe(true);
    expect(restored.sunshine!.observedUntil!.getTime()).toBe(merged.sunshine!.observedUntil!.getTime());
    expect(restored.sunshine!.nowTime).toBeInstanceOf(Date);
    expect(restored.sunshine!.possibleHourly![14]).toBe(3600);
    expect(hourSunFraction(restored, 14)).toBe(0.5);
  });
});
