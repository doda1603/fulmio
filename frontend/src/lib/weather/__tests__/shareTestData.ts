import type { ConsensusData, ConsensusDayData } from '../../weatherService';
import type { WeatherData } from '../types';
import { zonedMidnight } from '../utils';

// Test data for sharing (shareForecast, shareDay): 16 days from Monday, December 7, 2026, in Cologne.

export const TZ = 'Europe/Berlin';
export const DAYS = 16;
/** From Monday, December 7, 2026 */
export const DAY_KEYS = Array.from({ length: DAYS }, (_, d) => {
  const date = new Date(Date.UTC(2026, 11, 7 + d));
  return date.toISOString().slice(0, 10);
});

/** Local Berlin time (winter time, UTC+1) as a Date. */
export function local(day: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 7 + day, hour - 1, minute));
}

/** Weekday without the period, which depends on the ICU version */
export const plain = (label: string) => label.replace('.', '');

/** 16 days of hourly values from Monday 00:00 local time: dry, 6 °C, little wind. */
export function makeData(): WeatherData {
  const time = Array.from({ length: DAYS * 24 }, (_, i) => new Date(local(0, 0).getTime() + i * 3600_000));
  const hf = (v: number) => new Float32Array(time.length).fill(v);
  const df = (v: number) => new Float32Array(DAYS).fill(v);
  return {
    location: { name: 'Köln', latitude: 50.94, longitude: 6.96, elevation: 50, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: {
      time: local(0, 10),
      temperature: 6,
      humidity: 75,
      isDay: true,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 40,
      windSpeed: 12,
      windDirection: 225,
      windGusts: 20,
      surfacePressure: 1015,
      weatherCode: 2,
    },
    hourly: {
      time,
      temperature: hf(6),
      humidity: hf(75),
      dewPoint: hf(2),
      precipitationProbability: hf(5),
      precipitation: hf(0),
      rain: hf(0),
      showers: hf(0),
      snowfall: hf(0),
      cloudCover: hf(40),
      windSpeed: hf(12),
      windDirection: hf(225),
      windGusts: hf(20),
      isDay: new Float32Array(time.map((_, i) => (i % 24 >= 8 && i % 24 < 17 ? 1 : 0))),
      thunderstormProbability: hf(0),
      weatherCode: hf(2),
    },
    daily: {
      time: DAY_KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...DAY_KEYS],
      temperatureMax: df(8),
      temperatureMin: df(2),
      sunrise: DAY_KEYS.map((_, d) => local(d, 8, 20)),
      sunset: DAY_KEYS.map((_, d) => local(d, 16, 30)),
      daylightDuration: df(8 * 3600),
      sunshineDuration: df(3 * 3600),
      uvIndexMax: df(1),
      rainSum: df(0),
      showersSum: df(0),
      snowfallSum: df(0),
      precipitationSum: df(0),
      precipitationProbabilityMax: df(5),
      windSpeedMax: df(15),
      windGustsMax: df(25),
      windDirectionDominant: df(225),
      dewPointMax: df(4),
      dewPointMin: df(0),
    },
  } as unknown as WeatherData;
}

/** Day with rain: probability, amount and wet hours in the afternoon */
export function setRain(data: WeatherData, day: number, prob: number, sum = 4) {
  data.daily.precipitationProbabilityMax![day] = prob;
  data.daily.precipitationSum![day] = sum;
  data.daily.rainSum![day] = sum;
  for (let h = 12; h < 18; h++) {
    const i = day * 24 + h;
    data.hourly.precipitation![i] = sum / 6;
    data.hourly.rain![i] = sum / 6;
    data.hourly.precipitationProbability![i] = prob;
    data.hourly.cloudCover![i] = 100;
  }
}

/** Consensus for `count` days from today, dry, agreement per day from `agreement` */
export function consensusFor(count: number, agreement: (i: number) => number = () => 80): ConsensusData {
  return {
    days: DAY_KEYS.slice(0, count).map((date, i) => {
      const overall = agreement(i);
      return {
        date,
        tempMax: 8,
        tempMin: 2,
        precipSum: 0,
        rainSum: 0,
        snowSum: 0,
        sunshineHours: 3,
        windSpeed: 15,
        windGusts: 25,
        windDir: 225,
        precipProb: 5,
        uvIndexMax: 1,
        thunderstormRisk: 0,
        confidence: { overall, temperature: overall, precipitation: overall, sunshine: overall, wind: overall },
      } as unknown as ConsensusDayData;
    }),
    modelsUsed: ['best_match', 'ecmwf_ifs', 'gfs_seamless'],
  } as unknown as ConsensusData;
}

export interface HourSetup {
  rain?: number;
  snow?: number;
  temp?: number;
  cloud?: number;
  code?: number;
  thunder?: number;
}

/** Sets hours `from` to `to` (excluding `to`) on day `day` */
export function setHours(data: WeatherData, day: number, from: number, to: number, setup: HourSetup) {
  const h = data.hourly;
  for (let hour = from; hour < to; hour++) {
    const i = day * 24 + hour;
    const rain = setup.rain ?? 0;
    const snow = setup.snow ?? 0;
    h.rain![i] = rain;
    h.snowfall![i] = snow;
    h.precipitation![i] = rain + snow;
    h.precipitationProbability![i] = rain + snow > 0 ? 90 : 5;
    if (setup.temp !== undefined) h.temperature![i] = setup.temp;
    h.cloudCover![i] = setup.cloud ?? 100;
    if (setup.code !== undefined) h.weatherCode![i] = setup.code;
    if (setup.thunder !== undefined) h.thunderstormProbability![i] = setup.thunder;
  }
}
