import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import { detectHazards } from './hazards';

function makeBaseWeatherData(): WeatherData {
  const now = new Date();
  return {
    location: {
      latitude: 51.68,
      longitude: 7.82,
      elevation: 70,
      timezone: 'Europe/Berlin',
      timezoneAbbreviation: 'CET',
      name: 'Hamm',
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
      time: [now],
      temperature: new Float32Array([18]),
      humidity: new Float32Array([55]),
      dewPoint: new Float32Array([10]),
      precipitationProbability: new Float32Array([10]),
      precipitation: new Float32Array([0]),
      rain: new Float32Array([0]),
      showers: new Float32Array([0]),
      snowfall: new Float32Array([0]),
      cloudCover: new Float32Array([30]),
      windSpeed: new Float32Array([12]),
      windDirection: new Float32Array([180]),
      windGusts: new Float32Array([20]),
      isDay: new Float32Array([1]),
      thunderstormProbability: new Float32Array([0]),
      weatherCode: new Float32Array([1]),
      visibility: new Float32Array([10000]),
    },
    daily: {
      time: [now],
      temperatureMax: new Float32Array([22]),
      temperatureMin: new Float32Array([12]),
      sunrise: [now],
      sunset: [now],
      daylightDuration: new Float32Array([36000]),
      sunshineDuration: new Float32Array([28800]),
      uvIndexMax: new Float32Array([5]),
      rainSum: new Float32Array([0]),
      showersSum: new Float32Array([0]),
      snowfallSum: new Float32Array([0]),
      precipitationSum: new Float32Array([0]),
      precipitationProbabilityMax: new Float32Array([10]),
      windSpeedMax: new Float32Array([20]),
      windGustsMax: new Float32Array([30]),
      windDirectionDominant: new Float32Array([180]),
      dewPointMax: new Float32Array([12]),
      dewPointMin: new Float32Array([8]),
    },
  };
}

describe('detectHazards', () => {
  it('nennt Wind so wie die Symbole ab 65 km/h Sturm', () => {
    const windTitles = (gusts: number) => {
      const data = makeBaseWeatherData();
      data.current.windGusts = gusts;
      return detectHazards(data).filter((h) => h.id.startsWith('wind-') && h.title.includes('aktuell')).map((h) => [h.title, h.level]);
    };
    expect(windTitles(64)).toEqual([]);
    expect(windTitles(65)).toEqual([['Sturmböen aktuell', 'watch']]);
    expect(windTitles(90)).toEqual([['Schwere Sturmböen aktuell', 'warning']]);
    expect(windTitles(118)).toEqual([['Orkanböen aktuell', 'warning']]);
  });

  it('flags moderate rain at module thresholds (not legacy 5 mm/h)', () => {
    const data = makeBaseWeatherData();
    data.current.rain = 1.3;
    data.current.precipitation = 1.3;
    const hazards = detectHazards(data);
    expect(hazards.some((h) => h.id.startsWith('rain-moderate-'))).toBe(true);
    expect(hazards.some((h) => h.id.startsWith('rain-heavy-'))).toBe(false);
  });

  it('flags heavy rain when thresholds exceeded', () => {
    const data = makeBaseWeatherData();
    data.current.rain = 2.5; // mm per 15 min = 10 mm/h
    data.current.precipitation = 2.5;
    const hazards = detectHazards(data);
    expect(hazards.some((h) => h.id.startsWith('rain-heavy-'))).toBe(true);
  });

  it('flags radar nowcast rain in the next minutes', () => {
    const data = makeBaseWeatherData();
    const in20 = new Date(Date.now() + 20 * 60_000);
    data.precipInsight = { kind: 'rain_in', minutes: 20 };
    data.nowcastSteps = [
      { time: new Date(), precipitation: 0, rateMmH: 0 },
      { time: in20, precipitation: 0.4, rateMmH: 4.8 },
    ];
    const hazards = detectHazards(data);
    expect(hazards.some((h) => h.id.startsWith('rain-soon-'))).toBe(true);
  });

  it('uses the HymecNG noun for upcoming hail', () => {
    const data = makeBaseWeatherData();
    const in20 = new Date(Date.now() + 20 * 60_000);
    data.precipInsight = { kind: 'rain_in', minutes: 20, noun: 'Hagel', isHail: true };
    data.nowcastSteps = [
      { time: new Date(), precipitation: 0, rateMmH: 0 },
      { time: in20, precipitation: 0.4, rateMmH: 4.8 },
    ];
    const hazards = detectHazards(data);
    const soon = hazards.find((h) => h.id.startsWith('rain-soon-'));
    expect(soon?.title).toContain('Hagel');
    expect(soon?.icon).toBe('snowflake');
  });

  /** Radar overlay active: current.* are then intensities in mm/h. */
  function withRadarRate(data: WeatherData, rate: number): WeatherData {
    data.nowcastSteps = [{ time: new Date(), precipitation: rate / 12, rateMmH: rate }];
    data.current.rain = rate;
    data.current.precipitation = rate;
    return data;
  }

  const rainHazards = (hazards: ReturnType<typeof detectHazards>) =>
    hazards.filter((h) => h.id.startsWith('rain-moderate-') || h.id.startsWith('rain-heavy-'));

  it('flags 3 mm/h as moderate "Kräftiger Regen aktuell"', () => {
    const rain = rainHazards(detectHazards(withRadarRate(makeBaseWeatherData(), 3)));
    expect(rain).toHaveLength(1);
    expect(rain[0].level).toBe('watch');
    expect(rain[0].title).toBe('Kräftiger Regen aktuell');
  });

  it('flags 12 mm/h as heavy "Starker Regen aktuell"', () => {
    const rain = rainHazards(detectHazards(withRadarRate(makeBaseWeatherData(), 12)));
    expect(rain).toHaveLength(1);
    expect(rain[0].level).toBe('warning');
    expect(rain[0].title).toBe('Starker Regen aktuell');
  });

  it('does not flag 2 mm/h', () => {
    expect(rainHazards(detectHazards(withRadarRate(makeBaseWeatherData(), 2)))).toHaveLength(0);
  });

  it('converts Open-Meteo current 15-min sums to mm/h without radar', () => {
    const data = makeBaseWeatherData();
    data.current.rain = 0.5; // 2 mm/h
    data.current.precipitation = 0.5;
    expect(rainHazards(detectHazards(data))).toHaveLength(0);
    data.current.rain = 0.75; // 3 mm/h
    data.current.precipitation = 0.75;
    expect(rainHazards(detectHazards(data))[0]?.title).toBe('Kräftiger Regen aktuell');
  });

  it('does not report snow water equivalent as rain', () => {
    const data = makeBaseWeatherData();
    data.current.temperature = -2;
    data.current.snowfall = 0.5; // cm per 15 min
    data.current.precipitation = 0.7; // mm per 15 min = 2.8 mm/h, only snow
    let hazards = detectHazards(data);
    expect(hazards.some((h) => h.id.startsWith('snow-moderate-'))).toBe(true);
    expect(rainHazards(hazards)).toHaveLength(0);

    data.current.snowfall = 2;
    data.current.precipitation = 2.8; // = 11,2 mm/h
    hazards = detectHazards(data);
    expect(hazards.some((h) => h.id.startsWith('snow-heavy-'))).toBe(true);
    expect(rainHazards(hazards)).toHaveLength(0);
  });

  it.each([
    [6, 'watch'],
    [11, 'warning'],
  ] as const)('rates radar nowcast %s mm/h as %s', (rate, level) => {
    const data = makeBaseWeatherData();
    const in20 = new Date(Date.now() + 20 * 60_000);
    data.precipInsight = { kind: 'rain_in', minutes: 20 };
    data.nowcastSteps = [
      { time: new Date(), precipitation: 0, rateMmH: 0 },
      { time: in20, precipitation: rate / 12, rateMmH: rate },
    ];
    const soon = detectHazards(data).find((h) => h.id.startsWith('rain-soon-'));
    expect(soon?.level).toBe(level);
  });

  /** Day 0 = 15.07.2026 (Berlin), hourly values in mm/h from 00:00 local time. */
  function withTodayHours(rates: number[]): WeatherData {
    const data = makeBaseWeatherData();
    const day0 = new Date('2026-07-14T22:00:00Z');
    data.daily.time = [day0];
    data.daily.rainSum = new Float32Array([rates.reduce((a, b) => a + b, 0)]);
    data.hourly.time = rates.map((_, i) => new Date(day0.getTime() + i * 3_600_000));
    data.hourly.precipitation = new Float32Array(rates);
    return data;
  }

  const todayRain = (data: WeatherData) =>
    detectHazards(data).find((h) => h.id.startsWith('rain-today-'));

  it('ignores today hours below 2.5 mm/h', () => {
    const rates = new Array(24).fill(0);
    rates[8] = 2.4;
    rates[15] = 2;
    expect(todayRain(withTodayHours(rates))).toBeUndefined();
  });

  it('names short moderate rain today "Kräftiger Regen heute"', () => {
    const rates = new Array(24).fill(0);
    rates[8] = 3;
    rates[9] = 4;
    const hazard = todayRain(withTodayHours(rates));
    expect(hazard?.level).toBe('watch');
    expect(hazard?.title).toBe('Kräftiger Regen heute');
  });

  it('keeps "Dauerregen heute" for rain over many hours', () => {
    const rates = new Array(24).fill(0);
    for (let h = 6; h < 13; h++) rates[h] = 3;
    const hazard = todayRain(withTodayHours(rates));
    expect(hazard?.level).toBe('watch');
    expect(hazard?.title).toBe('Dauerregen heute');
  });

  it('keeps "Dauerregen heute" for three day segments', () => {
    const rates = new Array(24).fill(0);
    rates[7] = 3;
    rates[12] = 3;
    rates[19] = 3;
    expect(todayRain(withTodayHours(rates))?.title).toBe('Dauerregen heute');
  });

  it('flags heavy rain today from 10 mm/h', () => {
    const rates = new Array(24).fill(0);
    rates[15] = 9.9;
    expect(todayRain(withTodayHours(rates))?.level).toBe('watch');
    rates[15] = 10;
    const hazard = todayRain(withTodayHours(rates));
    expect(hazard?.level).toBe('warning');
    expect(hazard?.title).toBe('Starker Regen heute');
  });
});
