import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import { zonedMidnight } from './utils';
import { buildEverydayTips, type EverydayTip } from './everydayTips';

const TZ = 'Europe/Berlin';
const KEYS = ['2026-10-26', '2026-10-27'];

/** Local Berlin time (winter time, UTC+1) on 26./27.10. */
function local(day: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 9, 26 + day, hour - 1, minute));
}

type Series = Partial<Record<'temperature' | 'precipitation' | 'rain' | 'cloudCover' | 'precipitationProbability' | 'windGusts' | 'humidity' | 'visibility' | 'snowfall' | 'weatherCode', (i: number) => number>>;

/** 48 hours from 26.10. 0:00: dry, 18 °C, calm, daytime 7:00 to 17:00; deviations per hour. */
function makeData(series: Series = {}, uv = 2): WeatherData {
  const time = Array.from({ length: 48 }, (_, i) => new Date(local(0, 0).getTime() + i * 3600_000));
  const s = (key: keyof Series, fallback: number) => new Float32Array(time.map((_, i) => series[key]?.(i) ?? fallback));
  return {
    location: { latitude: 52.5, longitude: 13.4, elevation: 40, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: { cloudCover: 100, isDay: true },
    hourly: {
      time,
      temperature: s('temperature', 18),
      precipitation: s('precipitation', 0),
      precipitationProbability: s('precipitationProbability', 5),
      windSpeed: new Float32Array(48).fill(8),
      windGusts: s('windGusts', 15),
      humidity: s('humidity', 60),
      visibility: s('visibility', 20000),
      snowfall: s('snowfall', 0),
      rain: s('rain', 0),
      cloudCover: s('cloudCover', 100),
      weatherCode: s('weatherCode', 1),
      isDay: new Float32Array(time.map((_, i) => (i % 24 >= 7 && i % 24 < 17 ? 1 : 0))),
    },
    daily: {
      time: KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...KEYS],
      uvIndexMax: new Float32Array([uv, uv]),
    },
  } as unknown as WeatherData;
}

function tip(tips: EverydayTip[], id: EverydayTip['id']): EverydayTip {
  return tips.find((t) => t.id === id)!;
}

const rainFrom = (from: number, to: number) => ({
  precipitation: (i: number) => (i >= from && i < to ? 1.2 : 0),
  rain: (i: number) => (i >= from && i < to ? 1.2 : 0),
  precipitationProbability: (i: number) => (i >= from && i < to ? 90 : 5),
});

const snowFrom = (from: number, to: number): Series => ({
  ...rainFrom(from, to),
  rain: () => 0,
  snowfall: (i) => (i >= from && i < to ? 0.8 : 0),
  temperature: () => -2,
  weatherCode: (i) => (i >= from && i < to ? 73 : 3),
});

describe('buildEverydayTips', () => {
  it('liefert vier Tipps in fester Reihenfolge', () => {
    expect(buildEverydayTips(makeData(), local(0, 9)).map((t) => t.id)).toEqual([
      'wear',
      'bike',
      'laundry',
      'travel',
    ]);
  });

  it('ist leer ohne Stundenwerte', () => {
    const data = makeData();
    data.hourly.time = [];
    expect(buildEverydayTips(data, local(0, 9))).toEqual([]);
  });
});

describe('Kleidung', () => {
  it('rät zum Schirm, wenn Regen kommt', () => {
    const t = tip(buildEverydayTips(makeData(rainFrom(14, 17)), local(0, 9)), 'wear');
    expect(t.title).toBe('Schirm einpacken');
    expect(t.detail).toBe('Regen ab 14 Uhr');
  });

  it('rät bei Regen mit Böen zur Regenjacke', () => {
    const data = makeData({ ...rainFrom(9, 12), windGusts: () => 52 });
    const t = tip(buildEverydayTips(data, local(0, 9)), 'wear');
    expect(t.title).toBe('Regenjacke statt Schirm');
    expect(t.detail).toBe('Regen schon jetzt, Böen bis 52 km/h');
  });

  it('rät bei Schnee nicht zum Schirm', () => {
    const t = tip(buildEverydayTips(makeData(snowFrom(15, 20)), local(0, 9)), 'wear');
    expect(t.title).toBe('Winterjacke und feste Schuhe');
    expect(t.detail).toBe('Schnee ab 15 Uhr');
  });

  it('nennt den Wechsel von Schnee zu Regen', () => {
    const data = makeData({
      precipitation: (i) => (i >= 9 && i < 18 ? 1.2 : 0),
      precipitationProbability: (i) => (i >= 9 && i < 18 ? 90 : 5),
      snowfall: (i) => (i >= 9 && i < 13 ? 0.8 : 0),
      rain: (i) => (i >= 13 && i < 18 ? 1.2 : 0),
      temperature: (i) => (i < 13 ? -1 : 4),
    });
    const t = tip(buildEverydayTips(data, local(0, 9)), 'wear');
    expect(t.title).toBe('Regenjacke und feste Schuhe');
    expect(t.detail).toBe('Schnee schon jetzt, ab 13 Uhr Regen');
  });

  it('warnt vor gefrierendem Regen, auch wenn vorher Schnee fällt', () => {
    const data = makeData({
      precipitation: (i) => (i >= 10 && i < 16 ? 1.2 : 0),
      precipitationProbability: (i) => (i >= 10 && i < 16 ? 90 : 5),
      snowfall: (i) => (i >= 10 && i < 13 ? 0.8 : 0),
      rain: (i) => (i >= 13 && i < 16 ? 1.2 : 0),
      temperature: () => -1,
      weatherCode: (i) => (i >= 13 && i < 16 ? 66 : i >= 10 ? 73 : 1),
    });
    const t = tip(buildEverydayTips(data, local(0, 9)), 'wear');
    expect(t.title).toBe('Schuhe mit Profil');
    expect(t.detail).toBe('Gefrierender Regen ab 13 Uhr, es wird glatt');
  });

  it('nimmt für jetzt das Wort des Radars', () => {
    const data = makeData({ temperature: () => 1 });
    data.precipInsight = { kind: 'raining', isSnow: true, noun: 'Graupel' };
    const t = tip(buildEverydayTips(data, local(0, 9)), 'wear');
    expect(t.title).toBe('Regenjacke und feste Schuhe');
    expect(t.detail).toBe('Graupel schon jetzt');
  });

  it('sagt Schauer, wenn die Symbole Schauer zeigen', () => {
    const data = makeData({ ...rainFrom(14, 17), cloudCover: () => 40 });
    const t = tip(buildEverydayTips(data, local(0, 9)), 'wear');
    expect(t.title).toBe('Schirm einpacken');
    expect(t.detail).toBe('Schauer ab 14 Uhr');
  });

  it('richtet sich trocken nach der gefühlten Temperatur', () => {
    expect(tip(buildEverydayTips(makeData({ temperature: () => -4 }), local(0, 9)), 'wear').title).toBe(
      'Winterjacke, Mütze, Handschuhe',
    );
    expect(tip(buildEverydayTips(makeData({ temperature: () => 7 }), local(0, 9)), 'wear').title).toBe(
      'Warme Jacke',
    );
    expect(tip(buildEverydayTips(makeData({ temperature: () => 14 }), local(0, 9)), 'wear').title).toBe(
      'Leichte Jacke reicht',
    );
    expect(tip(buildEverydayTips(makeData({ temperature: () => 24 }), local(0, 9)), 'wear').title).toBe(
      'T-Shirt-Wetter',
    );
  });

  it('erinnert bei hohem UV an Sonnenschutz', () => {
    const t = tip(buildEverydayTips(makeData({ temperature: () => 24 }, 7), local(0, 9)), 'wear');
    expect(t.title).toBe('Sonnenschutz nicht vergessen');
  });
});

describe('Radar für die laufende Stunde', () => {
  it('zählt Radar-Regen jetzt, auch wenn die Modellstunde trocken ist', () => {
    const data = makeData(rainFrom(10, 12));
    data.precipInsight = { kind: 'raining' };
    const tips = buildEverydayTips(data, local(0, 9, 30));
    expect(tip(tips, 'wear').detail).toBe('Regen schon jetzt');
    expect(tip(tips, 'bike').detail).toBe('Regen, ab 12 Uhr wieder gut');
  });

  it('folgt dem Radar, wenn es jetzt trocken meldet', () => {
    const data = makeData(rainFrom(9, 10));
    data.precipInsight = { kind: 'dry' };
    expect(tip(buildEverydayTips(data, local(0, 9, 30)), 'bike').status).toBe('good');
  });

  it('übernimmt vom Radar angekündigten Regen', () => {
    const data = makeData();
    data.precipInsight = { kind: 'rain_in', minutes: 50 };
    const tips = buildEverydayTips(data, local(0, 9, 30));
    expect(tip(tips, 'wear').detail).toBe('Regen ab 10 Uhr');
    expect(tip(tips, 'bike').detail).toBe('Gut bis 10 Uhr, dann Regen');
  });

  it('nennt Mitternacht beim Namen', () => {
    const t = tip(buildEverydayTips(makeData(rainFrom(24, 30)), local(0, 20)), 'wear');
    expect(t.detail).toBe('Regen ab Mitternacht');
  });
});

describe('Rad fahren', () => {
  it('ist top, wenn alles trocken und ruhig bleibt', () => {
    const t = tip(buildEverydayTips(makeData(), local(0, 9)), 'bike');
    expect(t.status).toBe('good');
    expect(t.detail).toBe('Trocken bis 21 Uhr');
  });

  it('nennt die Stunde, ab der es nass wird', () => {
    const t = tip(buildEverydayTips(makeData(rainFrom(13, 20)), local(0, 9)), 'bike');
    expect(t.status).toBe('ok');
    expect(t.detail).toBe('Gut bis 13 Uhr, dann Regen');
  });

  it('sagt, wann es wieder geht', () => {
    const t = tip(buildEverydayTips(makeData(rainFrom(9, 12)), local(0, 9)), 'bike');
    expect(t.statusLabel).toBe('Später');
    expect(t.detail).toBe('Regen, ab 12 Uhr wieder gut');
  });

  it('rät bei Dauerregen ab', () => {
    const t = tip(buildEverydayTips(makeData(rainFrom(0, 48)), local(0, 9)), 'bike');
    expect(t.status).toBe('bad');
    expect(t.detail).toBe('Regen die nächsten 12 Stunden');
  });

  it('warnt vor Glätte vor Regen', () => {
    const data = makeData({ ...rainFrom(0, 48), temperature: () => 0 });
    expect(tip(buildEverydayTips(data, local(0, 9)), 'bike').detail).toBe('Glätte die nächsten 12 Stunden');
  });
});

describe('Wäsche', () => {
  it('findet den trockenen Block im Tagesabschnitt', () => {
    const t = tip(buildEverydayTips(makeData(), local(0, 8)), 'laundry');
    expect(t.status).toBe('good');
    expect(t.detail).toBe('Heute 8–17 Uhr trocken');
  });

  it('schaut abends auf morgen', () => {
    const t = tip(buildEverydayTips(makeData(), local(0, 20)), 'laundry');
    expect(t.detail).toBe('Morgen 7–17 Uhr trocken');
  });

  it('nennt den Grund, wenn es nicht reicht', () => {
    const wet = tip(buildEverydayTips(makeData(rainFrom(0, 48)), local(0, 8)), 'laundry');
    expect(wet.status).toBe('bad');
    expect(wet.detail).toBe('Heute Regen');
    const humid = tip(buildEverydayTips(makeData({ humidity: () => 92 }), local(0, 8)), 'laundry');
    expect(humid.detail).toBe('Heute zu feucht');
  });

  it('sagt Schnee, wenn Schnee fällt', () => {
    const t = tip(buildEverydayTips(makeData(snowFrom(0, 48)), local(0, 8)), 'laundry');
    expect(t.detail).toBe('Heute Schnee');
  });

  it('wertet kurze Fenster als „geht“', () => {
    const data = makeData(rainFrom(11, 17));
    const t = tip(buildEverydayTips(data, local(0, 7)), 'laundry');
    expect(t.status).toBe('ok');
    expect(t.detail).toBe('Heute 7–11 Uhr trocken');
  });
});

describe('Unterwegs', () => {
  it('meldet freie Fahrt ohne Gefahren', () => {
    expect(tip(buildEverydayTips(makeData(), local(0, 9)), 'travel').statusLabel).toBe('Freie Fahrt');
  });

  it('warnt vor Glätte, Gewitter, Sturm und Nebel', () => {
    const icy = makeData({ ...rainFrom(15, 17), temperature: (i) => (i >= 15 ? 0.5 : 4) });
    expect(tip(buildEverydayTips(icy, local(0, 9)), 'travel').detail).toBe('Glätte möglich ab 15 Uhr');
    const storm = makeData({ weatherCode: (i) => (i === 18 ? 95 : 1) });
    expect(tip(buildEverydayTips(storm, local(0, 9)), 'travel').detail).toBe('Gewitter ab 18 Uhr');
    const windy = makeData({ windGusts: () => 72 });
    expect(tip(buildEverydayTips(windy, local(0, 9)), 'travel').detail).toBe('Sturmböen bis 72 km/h');
    windy.hourly.windGusts!.fill(62);
    expect(tip(buildEverydayTips(windy, local(0, 9)), 'travel').detail).toBe('Kräftige Böen bis 62 km/h');
    const fog = makeData({ visibility: (i) => (i === 10 ? 400 : 20000) });
    expect(tip(buildEverydayTips(fog, local(0, 9)), 'travel').status).toBe('ok');
  });
});
