import { describe, expect, it } from 'vitest';
import { prepareWeatherDataForCache, restoreWeatherDataFromCache } from './cacheSerialization';
import type { WeatherData } from './types';

describe('cacheSerialization', () => {
  it('lässt fehlende Werte (NaN) nach dem Laden NaN bleiben statt 0', () => {
    const t = new Date('2026-10-04T12:00:00Z');
    const data = {
      location: { latitude: 53.55, longitude: 9.99, timezone: 'Europe/Berlin' },
      current: { time: t },
      hourly: {
        time: [t, new Date(t.getTime() + 3600_000)],
        temperature: new Float32Array([12.5, 13]),
        liftedIndex: new Float32Array([NaN, -2]),
        thunderstormProbability: new Float32Array([NaN, 0]),
      },
      daily: {
        time: [t],
        sunrise: [t],
        sunset: [t],
        temperatureMax: new Float32Array([NaN]),
      },
    } as unknown as WeatherData;

    const restored = restoreWeatherDataFromCache(
      JSON.parse(JSON.stringify(prepareWeatherDataForCache(data))),
    );

    expect(Number.isNaN(restored.hourly.liftedIndex![0])).toBe(true);
    expect(restored.hourly.liftedIndex![1]).toBe(-2);
    expect(Number.isNaN(restored.hourly.thunderstormProbability![0])).toBe(true);
    // A real 0 stays 0
    expect(restored.hourly.thunderstormProbability![1]).toBe(0);
    expect(Number.isNaN(restored.daily.temperatureMax![0])).toBe(true);
    expect(restored.hourly.temperature![0]).toBe(12.5);
    // Series that were not sent stay null
    expect(restored.hourly.cape).toBeNull();
  });

  it('behält Nullgradgrenze, Wolkenschichten und Höhenwind', () => {
    const t = new Date('2026-10-04T12:00:00Z');
    const data = {
      location: { latitude: 53.55, longitude: 9.99, timezone: 'Europe/Berlin' },
      current: { time: t },
      hourly: {
        time: [t],
        freezingLevelHeight: new Float32Array([2870]),
        cloudCoverLow: new Float32Array([71]),
        cloudCoverMid: new Float32Array([94]),
        cloudCoverHigh: new Float32Array([NaN]),
        windSpeed700: new Float32Array([51]),
        windDirection700: new Float32Array([267]),
        groundTemperature: new Float32Array([-1.5]),
      },
      daily: { time: [t], sunrise: [t], sunset: [t] },
    } as unknown as WeatherData;

    const restored = restoreWeatherDataFromCache(
      JSON.parse(JSON.stringify(prepareWeatherDataForCache(data))),
    );

    expect(restored.hourly.freezingLevelHeight?.[0]).toBe(2870);
    expect(restored.hourly.cloudCoverLow?.[0]).toBe(71);
    expect(restored.hourly.cloudCoverMid?.[0]).toBe(94);
    expect(Number.isNaN(restored.hourly.cloudCoverHigh![0])).toBe(true);
    expect(restored.hourly.windSpeed700?.[0]).toBe(51);
    expect(restored.hourly.windDirection700?.[0]).toBe(267);
    expect(restored.hourly.groundTemperature?.[0]).toBe(-1.5);
  });
});
