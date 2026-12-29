import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import { buildHourlyOnly } from './hourlyMiniTimeline';

/** Hourly values from one hour before the current one to `slotCount` hours from it */
function makeWeatherDataWithHourlySlots(now: Date, slotCount: number): WeatherData {
  const hour = Math.floor(now.getTime() / 3600000) * 3600000;
  const hourlyTimes: Date[] = [];
  for (let i = -1; i < slotCount; i++) {
    hourlyTimes.push(new Date(hour + i * 3600000));
  }
  const hf = (v: number) => new Float32Array(hourlyTimes.map(() => v));

  const data: WeatherData = {
    location: {
      latitude: 48.1,
      longitude: 11.5,
      elevation: 500,
      timezone: 'Europe/Berlin',
      timezoneAbbreviation: 'CET',
      name: 'Testort',
    },
    current: {
      time: now,
      temperature: 18,
      humidity: 55,
      isDay: true,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 30,
      windSpeed: 12,
      windDirection: 180,
      windGusts: 20,
      surfacePressure: 1015,
      weatherCode: 1,
    },
    hourly: {
      time: hourlyTimes,
      temperature: hf(18),
      humidity: hf(55),
      dewPoint: hf(10),
      precipitationProbability: hf(10),
      precipitation: hf(0),
      rain: hf(0),
      showers: hf(0),
      snowfall: hf(0),
      cloudCover: hf(30),
      windSpeed: hf(12),
      windDirection: hf(180),
      windGusts: hf(20),
      isDay: hf(1),
      thunderstormProbability: hf(0),
      weatherCode: hf(1),
      visibility: hf(10000),
    },
    daily: {
      time: [now],
      temperatureMax: hf(22),
      temperatureMin: hf(12),
      sunrise: [now],
      sunset: [now],
      daylightDuration: hf(36000),
      sunshineDuration: hf(28800),
      uvIndexMax: hf(5),
      rainSum: hf(0),
      showersSum: hf(0),
      snowfallSum: hf(0),
      precipitationSum: hf(0),
      precipitationProbabilityMax: hf(10),
      windSpeedMax: hf(20),
      windGustsMax: hf(30),
      windDirectionDominant: hf(180),
      dewPointMax: hf(12),
      dewPointMin: hf(8),
    },
  };

  return data;
}

describe('buildHourlyOnly', () => {
  const now = new Date('2026-08-21T14:20:00Z');

  it('beginnt mit der laufenden Stunde als „Jetzt“', () => {
    const points = buildHourlyOnly(makeWeatherDataWithHourlySlots(now, 36), 24, now);
    expect(points).toHaveLength(24);
    expect(points[0]).toMatchObject({ isNow: true, hourLabel: 'Jetzt', time: new Date('2026-08-21T14:00:00Z') });
    expect(points[1]).toMatchObject({ isNow: false, hourLabel: '17:00' });
  });

  it('gibt weniger Stunden zurück, wenn die Vorhersage früher endet', () => {
    expect(buildHourlyOnly(makeWeatherDataWithHourlySlots(now, 10), 24, now)).toHaveLength(10);
  });

  it('lässt Stunden ohne Temperatur weg und ist ohne Zeiten leer', () => {
    const data = makeWeatherDataWithHourlySlots(now, 10);
    data.hourly.temperature![4] = Number.NaN;
    expect(buildHourlyOnly(data, 24, now)).toHaveLength(9);
    data.hourly.time = [];
    expect(buildHourlyOnly(data, 24, now)).toEqual([]);
  });
});
