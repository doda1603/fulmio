import { describe, expect, it } from 'vitest';
import { buildEverydayTips } from './everydayTips';
import { buildHourlyOnly } from './hourlyMiniTimeline';
import { buildNextHoursOutlook } from './simpleForecast';
import { withConsensusHours } from './simpleHours';
import type { WeatherData } from './types';
import { zonedMidnight } from './utils';

const TZ = 'Europe/Berlin';
const HOURS = 48;
const DAY_KEYS = ['2026-12-07', '2026-12-08'];
const MIDNIGHT = zonedMidnight(DAY_KEYS[0], TZ).getTime();
const NOW_INDEX = 10;
const NOW = new Date(MIDNIGHT + 10.5 * 3600_000);

function makeData(temperature: number, start = 0, hours = HOURS): WeatherData {
  const hf = (v: number) => new Float32Array(hours).fill(v);
  return {
    location: { name: 'Köln', latitude: 50, longitude: 7, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: {
      time: NOW,
      temperature,
      humidity: 70,
      isDay: true,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 60,
      windSpeed: 8,
      windDirection: 200,
      windGusts: 15,
      surfacePressure: 1015,
      weatherCode: 3,
    },
    hourly: {
      time: Array.from({ length: hours }, (_, i) => new Date(MIDNIGHT + (start + i) * 3600_000)),
      temperature: hf(temperature),
      humidity: hf(70),
      dewPoint: hf(1),
      precipitationProbability: hf(5),
      precipitation: hf(0),
      rain: hf(0),
      showers: hf(0),
      snowfall: hf(0),
      cloudCover: hf(60),
      windSpeed: hf(8),
      windDirection: hf(200),
      windGusts: hf(15),
      isDay: hf(1),
      thunderstormProbability: hf(0),
      weatherCode: hf(3),
      visibility: hf(20_000),
    },
    daily: {
      time: DAY_KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...DAY_KEYS],
      uvIndexMax: new Float32Array([1, 1]),
      sunrise: [],
      sunset: [],
    },
  } as unknown as WeatherData;
}

function rainAt(data: WeatherData, index: number, mm: number, probability = 80) {
  data.hourly.precipitation![index] = mm;
  data.hourly.rain![index] = mm;
  data.hourly.precipitationProbability![index] = probability;
}

describe('withConsensusHours', () => {
  it('gleitet von der laufenden Stunde in vier Stunden zum Konsens', () => {
    const view = makeData(12);
    const merged = withConsensusHours(view, makeData(4), NOW_INDEX);
    const temps = Array.from(merged.hourly.temperature!.slice(NOW_INDEX - 1, NOW_INDEX + 6));
    expect(temps).toEqual([12, 12, 10, 8, 6, 4, 4]);
    expect(merged.current).toBe(view.current);
    expect(merged.hourly.time).toBe(view.hourly.time);
    // The original stays untouched
    expect(view.hourly.temperature![20]).toBe(12);
  });

  it('lässt Radar und Viertelstunden die nächsten zwei Stunden', () => {
    const view = makeData(8);
    rainAt(view, NOW_INDEX + 1, 1.2, 100);
    rainAt(view, NOW_INDEX + 8, 2);
    const consensus = makeData(8);
    rainAt(consensus, NOW_INDEX + 3, 0.7);
    rainAt(consensus, NOW_INDEX + 4, 0.9);
    const { precipitation, precipitationProbability } = withConsensusHours(view, consensus, NOW_INDEX).hourly;
    const wet = Array.from(precipitation!).flatMap((mm, i) => (mm > 0 ? [i - NOW_INDEX] : []));
    expect(wet).toEqual([1, 4]);
    expect(precipitationProbability![NOW_INDEX + 1]).toBe(100);
    expect(precipitationProbability![NOW_INDEX + 8]).toBe(5);
  });

  it('ordnet nach Uhrzeit zu, nicht nach Index', () => {
    const consensus = makeData(4, 6);
    consensus.hourly.temperature = Float32Array.from({ length: HOURS }, (_, i) => i);
    const merged = withConsensusHours(makeData(12), consensus, NOW_INDEX);
    expect(merged.hourly.temperature![20]).toBe(14);
  });

  it('bleibt beim Modell, wo der Konsens nichts hat, und füllt Reihen, die ihm fehlen', () => {
    const view = makeData(12);
    view.hourly.precipitationProbability = null;
    const consensus = makeData(4, 0, 30);
    consensus.hourly.temperature![25] = Number.NaN;
    const merged = withConsensusHours(view, consensus, NOW_INDEX);
    expect(merged.hourly.temperature![25]).toBe(12);
    expect(merged.hourly.temperature![40]).toBe(12);
    expect(merged.hourly.precipitationProbability![20]).toBe(5);
    expect(merged.hourly.precipitationProbability![40]).toBeNaN();
  });

  it('lässt die Daten ohne Konsens oder mit Stunden eines anderen Orts unverändert', () => {
    const view = makeData(12);
    expect(withConsensusHours(view, null, NOW_INDEX)).toBe(view);
    const elsewhere = makeData(4);
    elsewhere.location = { ...elsewhere.location, latitude: 60 };
    expect(withConsensusHours(view, elsewhere, NOW_INDEX)).toBe(view);
  });

  it('Leiste, Satz und Tipp nennen denselben Regen', () => {
    const consensus = makeData(8);
    // Full cloud cover, otherwise the rain would be called "Schauer"
    consensus.hourly.cloudCover!.fill(100);
    for (const offset of [6, 7, 8]) rainAt(consensus, NOW_INDEX + offset, 1);
    const data = withConsensusHours(makeData(8), consensus, NOW_INDEX);
    const first = buildHourlyOnly(data, 25, NOW).find((p) => p.precipitation > 0);
    expect(first?.index).toBe(NOW_INDEX + 6);
    expect(buildNextHoursOutlook(data, NOW)?.text).toBe('Ab 16 Uhr Regen');
    expect(buildEverydayTips(data, NOW)[0]).toMatchObject({ title: 'Schirm einpacken', detail: 'Regen ab 16 Uhr' });
  });
});
