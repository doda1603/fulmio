import { describe, expect, it } from 'vitest';
import type { WeatherData } from './types';
import {
  buildVirtualCurrent,
  getSelectedDayIndex,
  isSevereWeatherMode,
  resolveHourIndexForSlot,
  resolveSelectedHourIndex,
  type ForecastSlotSelection,
} from './virtualCurrent';

const NOW = new Date('2026-08-16T12:00:00Z');

function makeData(overrides?: { hazards?: WeatherData['hazards'] }): WeatherData {
  const now = new Date('2026-08-16T12:00:00Z');
  const hourlyTimes: Date[] = [];
  for (let i = 0; i < 6; i++) {
    hourlyTimes.push(new Date(now.getTime() + (i - 1) * 3600000));
  }
  const minTimes: Date[] = [];
  for (let i = 0; i < 8; i++) {
    minTimes.push(new Date(now.getTime() + i * 15 * 60000));
  }
  const hf = (values: number[]) => new Float32Array(values);
  const mf = (values: number[]) => new Float32Array(values);
  return {
    location: {
      latitude: 48.1,
      longitude: 11.5,
      elevation: 500,
      timezone: 'Europe/Berlin',
      timezoneAbbreviation: 'CEST',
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
    minutely15: {
      time: minTimes,
      temperature: mf([18, 17.5, 17, 16.5, 16, 15.5, 15, 14.5]),
      humidity: mf([55, 56, 58, 60, 62, 64, 66, 68]),
      precipitationProbability: mf([10, 20, 40, 50, 60, 70, 80, 80]),
      precipitation: mf([0, 0, 0.2, 0.8, 1.2, 0.4, 0, 0]),
      rain: mf([0, 0, 0.2, 0.8, 1.2, 0.4, 0, 0]),
      snowfall: mf([0, 0, 0, 0, 0, 0, 0, 0]),
      snowfallHeight: null,
      freezingLevelHeight: null,
      sunshineDuration: null,
      weatherCode: mf([1, 1, 61, 63, 63, 61, 2, 1]),
      windSpeed: mf([12, 13, 14, 16, 18, 15, 12, 10]),
      windDirection: mf([180, 180, 190, 200, 210, 200, 190, 180]),
      windGusts: mf([20, 22, 24, 28, 32, 26, 22, 18]),
      lightningPotential: null,
      isDay: mf([1, 1, 1, 1, 1, 1, 1, 1]),
    },
    hourly: {
      time: hourlyTimes,
      temperature: hf([16, 18, 21, 19, 14, 11]),
      humidity: hf([60, 55, 50, 58, 70, 80]),
      dewPoint: hf([8, 9, 10, 9, 8, 7]),
      precipitationProbability: hf([0, 10, 20, 40, 80, 90]),
      precipitation: hf([0, 0, 0, 0.4, 2.5, 0]),
      rain: hf([0, 0, 0, 0.4, 2.5, 0]),
      showers: hf([0, 0, 0, 0, 0, 0]),
      snowfall: hf([0, 0, 0, 0, 0, 0]),
      cloudCover: hf([10, 30, 40, 70, 95, 40]),
      windSpeed: hf([8, 12, 14, 18, 30, 10]),
      windDirection: hf([180, 180, 200, 210, 220, 90]),
      windGusts: hf([12, 20, 22, 28, 50, 16]),
      isDay: hf([1, 1, 1, 1, 0, 0]),
      thunderstormProbability: hf([0, 0, 0, 10, 40, 0]),
      weatherCode: hf([1, 1, 2, 61, 63, 3]),
      surfacePressure: hf([1016, 1015, 1014, 1012, 1008, 1010]),
    },
    daily: {
      time: [new Date('2026-08-16T00:00:00Z'), new Date('2026-08-17T00:00:00Z')],
      temperatureMax: hf([22, 18]),
      temperatureMin: hf([12, 10]),
      sunrise: [now, now],
      sunset: [now, now],
      daylightDuration: hf([36000, 36000]),
      sunshineDuration: hf([28800, 20000]),
      uvIndexMax: hf([5, 4]),
      rainSum: hf([0, 3]),
      showersSum: hf([0, 0]),
      snowfallSum: hf([0, 0]),
      precipitationSum: hf([0, 3]),
      precipitationProbabilityMax: hf([10, 80]),
      windSpeedMax: hf([20, 30]),
      windGustsMax: hf([30, 50]),
      windDirectionDominant: hf([180, 210]),
      dewPointMax: hf([12, 11]),
      dewPointMin: hf([8, 7]),
    },
    hazards: overrides?.hazards,
  };
}

describe('virtualCurrent', () => {
  it('resolves null selection to the current hour slot', () => {
    const data = makeData();
    expect(resolveSelectedHourIndex(data, null, NOW)).toBe(1);
    // 12:40 still belongs to the 12:00 slot
    expect(
      resolveSelectedHourIndex(data, null, new Date(NOW.getTime() + 40 * 60000)),
    ).toBe(1);
  });

  it('keeps an explicit hour index', () => {
    const data = makeData();
    expect(resolveSelectedHourIndex(data, 4)).toBe(4);
  });

  it('maps a 15-min slot to the nearest hourly index', () => {
    const data = makeData();
    const slot: ForecastSlotSelection = { source: 'min15', index: 4 };
    expect(resolveHourIndexForSlot(data, slot, NOW)).toBe(2);
    expect(resolveHourIndexForSlot(data, null, NOW)).toBe(1);
  });

  it('builds a virtual current from the selected hour', () => {
    const data = makeData();
    const virtual = buildVirtualCurrent(data, { source: 'hourly', index: 4 });
    expect(virtual.temperature).toBe(14);
    expect(virtual.precipitation).toBe(2.5);
    expect(virtual.isDay).toBe(false);
    expect(virtual.weatherCode).toBe(63);
    expect(virtual.windGusts).toBe(50);
  });

  it('builds a virtual current from a 15-minute slot', () => {
    const data = makeData();
    const virtual = buildVirtualCurrent(data, { source: 'min15', index: 4 });
    expect(virtual.temperature).toBe(16);
    expect(virtual.precipitation).toBeCloseTo(1.2, 5);
    expect(virtual.weatherCode).toBe(63);
    expect(virtual.time.getTime()).toBe(data.minutely15!.time[4].getTime());
  });

  it('uses live current when no slot is selected', () => {
    const data = makeData();
    const virtual = buildVirtualCurrent(data, null);
    expect(virtual.temperature).toBe(18);
    expect(virtual.weatherCode).toBe(1);
  });

  it('detects severe mode from warning hazards', () => {
    expect(isSevereWeatherMode(makeData())).toBe(false);
    expect(
      isSevereWeatherMode(
        makeData({
          hazards: [
            {
              id: 'wind',
              level: 'warning',
              title: 'Sturm',
              description: '',
              icon: 'wind',
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('maps selected hour to the matching daily index', () => {
    const data = makeData();
    expect(getSelectedDayIndex(data, 1)).toBe(0);
    data.daily.dateKey = ['2026-08-16', '2026-08-17'];
    expect(getSelectedDayIndex(data, 1)).toBe(0);
  });
});
