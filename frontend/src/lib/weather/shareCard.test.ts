import { describe, it, expect } from 'vitest';
import type { ConsensusData, ConsensusDayData } from '../weatherService';
import { buildShareCard, shareFileName } from './shareCard';
import type { WeatherData } from './types';
import { zonedMidnight } from './utils';

const TZ = 'Europe/Berlin';
const DAY_KEYS = ['2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31'];

/** Local Berlin time (standard time, UTC+1) as a Date. */
function local(day: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 9, 27 + day, hour - 1, minute));
}

/** Five days of hourly values from 00:00 local time on October 27, dry and 10 °C. */
function makeData(): WeatherData {
  const time = Array.from({ length: DAY_KEYS.length * 24 }, (_, i) => new Date(local(0, 0).getTime() + i * 3600_000));
  const hf = (v: number) => new Float32Array(time.length).fill(v);
  const df = (v: number) => new Float32Array(DAY_KEYS.length).fill(v);
  return {
    location: { name: 'Hamburg', latitude: 53.55, longitude: 10, elevation: 5, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: {
      time: local(0, 10),
      temperature: 10,
      humidity: 70,
      isDay: true,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 40,
      windSpeed: 18.4,
      windDirection: 225,
      windGusts: 20,
      surfacePressure: 1012,
      weatherCode: 2,
    },
    hourly: {
      time,
      temperature: hf(10),
      humidity: hf(70),
      dewPoint: hf(5),
      precipitationProbability: hf(5),
      precipitation: hf(0),
      rain: hf(0),
      showers: hf(0),
      snowfall: hf(0),
      cloudCover: hf(40),
      windSpeed: hf(18),
      windDirection: hf(225),
      windGusts: hf(20),
      isDay: new Float32Array(time.map((_, i) => (i % 24 >= 7 && i % 24 < 17 ? 1 : 0))),
      thunderstormProbability: hf(0),
      weatherCode: hf(2),
    },
    daily: {
      time: DAY_KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...DAY_KEYS],
      temperatureMax: new Float32Array([14.4, 13, 12, 11, 10]),
      temperatureMin: new Float32Array([5.6, 5, 4, 3, 2]),
      sunrise: DAY_KEYS.map((_, d) => local(d, 7, 12)),
      sunset: DAY_KEYS.map((_, d) => local(d, 16, 45)),
      daylightDuration: df(9.5 * 3600),
      sunshineDuration: df(3 * 3600),
      uvIndexMax: df(2),
      rainSum: df(0),
      showersSum: df(0),
      snowfallSum: df(0),
      precipitationSum: df(0),
      precipitationProbabilityMax: new Float32Array([40, 5, 5, 5, 5]),
      windSpeedMax: df(20),
      windGustsMax: df(40),
      windDirectionDominant: df(225),
      dewPointMax: df(7),
      dewPointMin: df(3),
    },
  } as unknown as WeatherData;
}

const now = local(0, 10, 30);

describe('buildShareCard', () => {
  it('nennt Ort, Datum und Uhrzeit am Ort', () => {
    const card = buildShareCard(makeData(), null, now);
    expect(card.place).toBe('Hamburg');
    expect(card.dateLine).toBe('Dienstag, 27. Oktober · 10:30');
    expect(card.fileName).toBe('wetter-hamburg.jpg');
  });

  it('zeigt Temperatur, Zustand und gefühlte Temperatur', () => {
    const card = buildShareCard(makeData(), null, now);
    expect(card.temperature).toBe(10);
    expect(card.conditionLine).toMatch(/^[A-ZÄÖÜ].*, gefühlt −?\d+°$/);
    expect(card.icon).toMatch(/^\/weathericons\/.+\.(svg|png)$/);
    expect(card.alt).toContain('Hamburg: 10 Grad');
  });

  it('listet Hoch, Tief, Regenrisiko und Wind von heute', () => {
    const card = buildShareCard(makeData(), null, now);
    expect(card.facts).toEqual([
      { icon: 'arrow-up', text: '14°' },
      { icon: 'arrow-down', text: '6°' },
      { icon: 'drop', text: '40 %' },
      { icon: 'wind', text: '18 km/h' },
    ]);
  });

  it('lässt fehlende Werte weg', () => {
    const data = makeData();
    (data.daily as { precipitationProbabilityMax: Float32Array | null }).precipitationProbabilityMax = null;
    data.daily.temperatureMin![0] = Number.NaN;
    const card = buildShareCard(data, null, now);
    expect(card.facts.map((f) => f.icon)).toEqual(['arrow-up', 'wind']);
  });

  it('zeigt die nächsten drei Tage ohne heute', () => {
    const card = buildShareCard(makeData(), null, now);
    // The period after the weekday depends on the ICU version
    expect(card.days.map((d) => [d.label.replace('.', ''), d.range])).toEqual([
      ['Morgen', '13° / 5°'],
      ['Do', '12° / 4°'],
      ['Fr', '11° / 3°'],
    ]);
    for (const day of card.days) expect(day.icon).toMatch(/^\/weathericons\//);
  });

  it('nimmt Hoch, Tief und Regen aus dem Konsens', () => {
    const day = (date: string, tempMax: number) =>
      ({
        date,
        tempMax,
        tempMin: 3,
        precipSum: 2.4,
        rainSum: 2.4,
        snowSum: 0,
        sunshineHours: 5,
        windSpeed: 25,
        windGusts: 50,
        windDir: 270,
        precipProb: 65,
        uvIndexMax: 3,
        thunderstormRisk: 0,
        confidence: { overall: 80, temperature: 80, precipitation: 80, sunshine: 80, wind: 80 },
      }) as unknown as ConsensusDayData;
    const consensus = {
      days: [day('2026-10-27', 15.6), day('2026-10-28', 16.2)],
      modelsUsed: ['best_match', 'ecmwf_ifs', 'gfs_seamless'],
    } as unknown as ConsensusData;

    const card = buildShareCard(makeData(), consensus, now);
    expect(card.facts.slice(0, 3)).toEqual([
      { icon: 'arrow-up', text: '16°' },
      { icon: 'arrow-down', text: '3°' },
      { icon: 'drop', text: '65 % · 2,4 mm' },
    ]);
    // Only days that the consensus covers
    expect(card.days.map((d) => [d.label, d.range])).toEqual([['Morgen', '16° / 3°']]);
  });

  it('legt den Verlauf über zwölf Stunden und beschriftet jede dritte', () => {
    const data = makeData();
    // From 10:00 the temperature falls by half a degree per hour
    for (let i = 10; i <= 22; i++) data.hourly.temperature![i] = 10 - (i - 10) * 0.5;
    const card = buildShareCard(data, null, now);

    expect(card.hours).toHaveLength(13);
    expect(card.hours[0]).toMatchObject({ x: 0, label: 'Jetzt', temperature: 10 });
    expect(card.hours[12]).toMatchObject({ x: 1, label: '22 Uhr', temperature: 4 });
    expect(card.hours.filter((h) => h.label).map((h) => h.label)).toEqual([
      'Jetzt',
      '13 Uhr',
      '16 Uhr',
      '19 Uhr',
      '22 Uhr',
    ]);
    // Warm is at the top, cold at the bottom, the 6° span fills the height
    expect(card.hours[0].y).toBeCloseTo(0, 5);
    expect(card.hours[12].y).toBeCloseTo(1, 5);
  });

  it('nimmt für den Verlauf die Stunden aus dem Konsens wie die Stundenleiste', () => {
    const hourly = makeData();
    hourly.hourly.temperature!.fill(2);
    const card = buildShareCard(makeData(), null, now, hourly);
    // "Jetzt" stays the big number, after four hours the consensus applies
    expect(card.hours.slice(0, 6).map((h) => h.temperature)).toEqual([10, 8, 6, 4, 2, 2]);
    expect(card.temperature).toBe(10);
  });

  it('lässt gleichbleibende Temperatur flach in der Mitte', () => {
    const card = buildShareCard(makeData(), null, now);
    for (const hour of card.hours) expect(hour.y).toBeCloseTo(0.5, 5);
  });

  it('beginnt den Verlauf mit der aktuellen Temperatur', () => {
    const data = makeData();
    data.current.temperature = 12.4;
    const card = buildShareCard(data, null, now);
    expect(card.temperature).toBe(12);
    expect(card.hours[0].temperature).toBe(12);
    expect(card.hours[0].y).toBeLessThan(card.hours[1].y);
  });

  it('schreibt Minusgrade mit Minuszeichen', () => {
    const data = makeData();
    data.current.temperature = -3.2;
    data.daily.temperatureMax!.set([-1.4, -2, -3, -4, -5]);
    data.daily.temperatureMin!.set([-8.6, -9, -10, -11, -12]);
    const card = buildShareCard(data, null, now);
    expect(card.temperature).toBe(-3);
    expect(card.facts.slice(0, 2).map((f) => f.text)).toEqual(['−1°', '−9°']);
    expect(card.days[0].range).toBe('−2° / −9°');
    expect(card.conditionLine).toMatch(/gefühlt −\d+°$/);
  });

  it('kommt ohne Stundenwerte aus', () => {
    const data = makeData();
    data.hourly.temperature = null;
    expect(buildShareCard(data, null, now).hours).toEqual([]);
  });

  it('wählt den Himmel nach Tageszeit', () => {
    const day = buildShareCard(makeData(), null, now);
    expect(day.scene.key).toBe('partly');
    expect(day.celestial.body).toBe('sun');

    const data = makeData();
    data.current.isDay = false;
    data.current.time = local(0, 22);
    const night = buildShareCard(data, null, local(0, 22, 10));
    expect(['night', 'nightCloudy']).toContain(night.scene.key);
    expect(night.celestial.body).toBe('moon');
    expect(night.moon.illumination).toBeGreaterThanOrEqual(0);
  });
});

describe('shareFileName', () => {
  it('macht aus dem Ort einen Dateinamen', () => {
    expect(shareFileName('Köln/Bonn')).toBe('wetter-koeln-bonn.jpg');
    expect(shareFileName('Saint-Étienne')).toBe('wetter-saint-etienne.jpg');
    expect(shareFileName('Weißenburg in Bayern')).toBe('wetter-weissenburg-in-bayern.jpg');
    expect(shareFileName('')).toBe('wetter.jpg');
    expect(shareFileName('東京')).toBe('wetter.jpg');
  });
});
