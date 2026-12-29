import { describe, expect, it } from 'vitest';
import { applyRadarNowcast } from './applyRadarNowcast';
import { buildEverydayTips } from './everydayTips';
import { withConsensusHours } from './simpleHours';
import type { WeatherData } from './types';
import { buildWinterOutlook, formatHeight, formatSnowCm, iceKindAt, iceKinds, snowDepthNowCm } from './winter';

const TZ = 'Europe/Berlin';
const HOURS = 7 * 24;
/** Berlin time from Tuesday, December 22, 2026, 00:00 (UTC+1) */
const local = (day: number, hour: number) => new Date(Date.UTC(2026, 11, 22 + day, hour - 1));
const NOW = local(0, 14);

type Field =
  | 'temperature'
  | 'groundTemperature'
  | 'dewPoint'
  | 'humidity'
  | 'precipitation'
  | 'rain'
  | 'snowfall'
  | 'snowDepth'
  | 'weatherCode'
  | 'freezingLevelHeight';
type Setup = Partial<Record<Field, (i: number) => number>> & {
  snowLine?: (i: number) => number;
  elevation?: number;
};

/** Dry, 5 °C, ground 4 °C, dew point 0 °C; deviations per hour from Tuesday 00:00 */
function makeData(setup: Setup = {}): WeatherData {
  const time = Array.from({ length: HOURS }, (_, i) => local(0, i));
  const s = (key: Field, fallback: number) => Float32Array.from(time, (_, i) => setup[key]?.(i) ?? fallback);
  const { snowLine } = setup;
  return {
    location: { latitude: 47.9, longitude: 8, elevation: setup.elevation ?? 290, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: { cloudCover: 100, isDay: true, snowDepth: 0 },
    minutely15: snowLine
      ? {
          time: Array.from({ length: HOURS * 4 }, (_, q) => new Date(local(0, 0).getTime() + q * 900_000)),
          snowfallHeight: Float32Array.from({ length: HOURS * 4 }, (_, q) => snowLine(q / 4)),
        }
      : undefined,
    hourly: {
      time,
      temperature: s('temperature', 5),
      groundTemperature: s('groundTemperature', 4),
      dewPoint: s('dewPoint', 0),
      humidity: s('humidity', 70),
      precipitation: s('precipitation', 0),
      rain: s('rain', 0),
      showers: new Float32Array(HOURS),
      snowfall: s('snowfall', 0),
      snowDepth: s('snowDepth', 0),
      weatherCode: s('weatherCode', 3),
      freezingLevelHeight: s('freezingLevelHeight', Number.NaN),
      precipitationProbability: new Float32Array(HOURS).fill(20),
      cloudCover: new Float32Array(HOURS).fill(100),
      windSpeed: new Float32Array(HOURS).fill(5),
      windGusts: new Float32Array(HOURS).fill(12),
      visibility: new Float32Array(HOURS).fill(20_000),
      isDay: new Float32Array(HOURS).fill(1),
    },
    daily: { time: [], dateKey: [] },
  } as unknown as WeatherData;
}

const between = (from: number, to: number, inside: number, outside: number) => (i: number) =>
  i >= from && i < to ? inside : outside;
const snowing = (from: number, to: number, cm = 1, temperature = -1): Setup => ({
  snowfall: between(from, to, cm, 0),
  precipitation: between(from, to, cm, 0),
  weatherCode: between(from, to, 73, 3),
  temperature: between(from, to, temperature, 3),
});
const raining = (from: number, to: number): Setup => ({
  precipitation: between(from, to, 1, 0),
  rain: between(from, to, 1, 0),
  weatherCode: between(from, to, 61, 3),
});

describe('Karte erscheint nur bei Schnee oder Glätte', () => {
  it('fehlt bei mildem Wetter und Regen', () => {
    expect(buildWinterOutlook(makeData(), NOW)).toBeNull();
    expect(buildWinterOutlook(makeData(raining(16, 40)), NOW)).toBeNull();
  });

  it('fehlt, wenn der Schnee schon vorbei oder weit weg ist', () => {
    expect(buildWinterOutlook(makeData(snowing(0, 5)), NOW)).toBeNull();
    expect(buildWinterOutlook(makeData(snowing(6 * 24, 6 * 24 + 4)), NOW)).toBeNull();
  });

  it('fehlt ohne Stunden', () => {
    const data = makeData();
    data.hourly.time = [];
    expect(buildWinterOutlook(data, NOW)).toBeNull();
  });

  it('zeigt eine liegende Schneedecke', () => {
    const outlook = buildWinterOutlook(makeData({ snowDepth: () => 0.24 }), NOW)!;
    expect(outlook.depthCm).toBe(24);
    expect(outlook.headline).toBe('24 cm Schnee liegen, neuer ist kaum in Sicht');
    expect(outlook.ice).toBeNull();
  });
});

describe('Schneehöhe', () => {
  it('nimmt den Wert der laufenden Stunde, nicht den Sprung beim Modellwechsel', () => {
    expect(snowDepthNowCm(makeData({ snowDepth: (i) => (i < 44 ? 0.38 : 1.11) }), NOW)).toBe(38);
  });

  it('nimmt ohne Stundenwert den aktuellen, unter 1 cm gibt es keine', () => {
    const data = makeData({ snowDepth: () => Number.NaN });
    expect(snowDepthNowCm(data, NOW)).toBeNull();
    data.current.snowDepth = 0.12;
    expect(snowDepthNowCm(data, NOW)).toBe(12);
    expect(snowDepthNowCm(makeData({ snowDepth: () => 0.004 }), NOW)).toBeNull();
  });
});

describe('Neuschnee', () => {
  it('nennt die nächsten 24 Stunden und zählt heute nur, was noch kommt', () => {
    const outlook = buildWinterOutlook(makeData(snowing(10, 20)), NOW)!;
    expect(outlook.headline).toBe('Rund 6 cm Neuschnee in den nächsten 24 Stunden');
    expect(outlook.snow.days.map((d) => d.label)).toEqual(['Heute', 'Morgen', 'Do', 'Fr', 'Sa', 'So', 'Mo']);
    expect(outlook.snow.days[0].cm).toBeCloseTo(6);
    expect(outlook.snow.melts).toBe(false);
  });

  it('rechnet die Millimeter vom Radar in Zentimeter um', () => {
    const steps = Array.from({ length: 25 }, (_, k) => ({
      time: new Date(NOW.getTime() + k * 300_000),
      precipitation: 0.1,
      rateMmH: 1.2,
    }));
    const nowcast = { available: true as const, source: 'DWD RV', issuedAt: NOW, nowcastUntil: local(0, 16), steps };
    // Radar until 16:00: 2.5 mm, after that another 1 cm from the model
    const data = applyRadarNowcast(makeData({ ...snowing(17, 18), temperature: () => -1 }), nowcast, NOW);
    expect(buildWinterOutlook(data, NOW)!.snow.next24).toBeCloseTo(2.5 * 0.7 + 1);
  });

  it('nennt sonst den ersten Tag mit Schnee', () => {
    const thursday = buildWinterOutlook(makeData(snowing(2 * 24 + 8, 2 * 24 + 13)), NOW)!;
    expect(thursday.headline).toBe('Am Donnerstag kommen rund 5 cm Schnee');
    const tomorrow = buildWinterOutlook(makeData(snowing(24 + 20, 24 + 21)), NOW)!;
    expect(tomorrow.headline).toBe('Morgen kommt rund 1 cm Schnee');
  });

  it('sagt bei milder Luft, dass kaum etwas liegen bleibt', () => {
    expect(buildWinterOutlook(makeData(snowing(16, 20, 1, 2)), NOW)!.snow.melts).toBe(true);
  });

  it('schreibt kleine Mengen nicht als null', () => {
    expect(formatSnowCm(0.6)).toBe('unter 1 cm');
    expect(formatSnowCm(0.97)).toBe('1 cm');
    expect(formatSnowCm(5.6)).toBe('6 cm');
    expect(buildWinterOutlook(makeData(snowing(16, 17, 0.6)), NOW)!.headline).toBe(
      'Etwas Neuschnee in den nächsten 24 Stunden, unter 1 cm',
    );
  });
});

describe('Glätte je Stunde', () => {
  it('erkennt gefrierenden Regen am Wettercode und Regen auf gefrorenem Boden', () => {
    expect(iceKindAt(makeData({ ...raining(5, 6), weatherCode: () => 66, temperature: () => -1 }), 5)).toBe('glaze');
    expect(iceKindAt(makeData({ ...raining(5, 6), temperature: () => 3, groundTemperature: () => -1 }), 5)).toBe('glaze');
    expect(iceKindAt(makeData({ ...raining(5, 6), temperature: () => 3 }), 5)).toBeNull();
  });

  it('erkennt Schneeglätte, auch noch Stunden nach dem Schnee', () => {
    const data = makeData({ ...snowing(5, 7), temperature: () => -2 });
    expect(iceKindAt(data, 5)).toBe('snow');
    expect(iceKindAt(data, 10)).toBe('snow');
    expect(iceKindAt(data, 20)).toBeNull();
    // Snow in mild air melts on the paths
    expect(iceKindAt(makeData(snowing(5, 7, 1, 2)), 5)).toBeNull();
  });

  it('erkennt überfrierende Nässe nach Regen und nach Tauwetter', () => {
    const rain = makeData({ ...raining(0, 4), groundTemperature: (i) => (i >= 6 ? -0.5 : 3), temperature: () => 2 });
    expect(iceKindAt(rain, 5)).toBeNull();
    expect(iceKindAt(rain, 7)).toBe('refreeze');
    const thaw = makeData({ snowDepth: () => 0.2, temperature: (i) => (i < 17 ? 4 : -1) });
    expect(iceKindAt(thaw, 18)).toBe('refreeze');
  });

  it('erkennt Reif am Boden bei Luft über null, aber nicht bei trockener Luft', () => {
    const night = { temperature: () => 1, groundTemperature: () => -1 };
    expect(iceKindAt(makeData({ ...night, dewPoint: () => 0 }), 5)).toBe('rime');
    expect(iceKindAt(makeData({ ...night, dewPoint: () => -5 }), 5)).toBeNull();
  });

  it('nimmt unter Schnee die Luft statt der Bodentemperatur', () => {
    const data = makeData({ snowDepth: () => 0.3, temperature: () => 1, groundTemperature: () => -1, dewPoint: () => 0 });
    expect(iceKindAt(data, 5)).toBeNull();
  });

  it('kommt ohne Bodentemperatur aus', () => {
    const none = () => Number.NaN;
    expect(iceKindAt(makeData({ groundTemperature: none, temperature: () => -1, humidity: () => 97 }), 5)).toBe('rime');
    expect(iceKindAt(makeData({ groundTemperature: none, temperature: () => -1, humidity: () => 80 }), 5)).toBeNull();
  });

  it('zählt eine einzelne Stunde Reif nicht', () => {
    const rime = (from: number, to: number) =>
      makeData({ groundTemperature: between(from, to, -1, 4), dewPoint: () => 0 });
    expect(iceKinds(rime(5, 6), 0, 12).some(Boolean)).toBe(false);
    expect(iceKinds(rime(5, 7), 0, 12).filter(Boolean)).toEqual(['rime', 'rime']);
  });
});

describe('Glätte am Morgen', () => {
  const rimeAt = (from: number, to: number) =>
    makeData({ groundTemperature: between(from, to, -1, 4), dewPoint: () => 0 });

  it('schaut bis zum nächsten Morgen', () => {
    const outlook = buildWinterOutlook(rimeAt(24 + 4, 24 + 8), NOW)!;
    expect(outlook.ice).toMatchObject({ kind: 'rime', label: 'Reifglätte', when: 'morgen 4 bis 8 Uhr', start: 'Morgen früh' });
    expect(outlook.headline).toBe('Morgen früh kann es glatt werden');
    expect(buildWinterOutlook(rimeAt(48 + 4, 48 + 8), NOW)).toBeNull();
  });

  it('heißt nach Mitternacht „Heute früh“', () => {
    expect(buildWinterOutlook(rimeAt(4, 8), local(0, 1))!.headline).toBe('Heute früh kann es glatt werden');
  });

  it('nennt laufende und offene Glätte', () => {
    expect(buildWinterOutlook(rimeAt(6, 9), local(0, 7))!.ice!.when).toBe('jetzt bis 9 Uhr');
    expect(buildWinterOutlook(rimeAt(18, 48), NOW)!.ice!.when).toBe('ab 18 Uhr');
    expect(buildWinterOutlook(rimeAt(0, 48), NOW)!.ice!.when).toBe('jetzt bis mindestens morgen 10 Uhr');
    expect(buildWinterOutlook(rimeAt(22, 24 + 3), NOW)!.ice!.when).toBe('22 Uhr bis morgen 3 Uhr');
  });

  it('sagt in der Überschrift, wann es losgeht', () => {
    const headline = (from: number, to: number) => buildWinterOutlook(rimeAt(from, to), NOW)!.headline;
    expect(headline(20, 24 + 9)).toBe('In der Nacht kann es glatt werden');
    expect(headline(24 + 1, 24 + 3)).toBe('In der Nacht kann es glatt werden');
    expect(headline(24 + 2, 24 + 8)).toBe('Morgen früh kann es glatt werden');
    expect(headline(16, 24 + 2)).toBe('Heute ab 16 Uhr kann es glatt werden');
    expect(headline(12, 18)).toBe('Jetzt kann es glatt sein');
  });

  it('stellt Glatteis vor alles andere', () => {
    const data = makeData({
      ...raining(24 + 5, 24 + 7),
      groundTemperature: (i) => (i >= 24 + 5 && i < 24 + 7 ? -1 : 4),
      snowDepth: (i) => (i < 24 ? 0.05 : 0),
    });
    expect(buildWinterOutlook(data, NOW)!.headline).toBe('Morgen früh ist Glatteis möglich');
  });
});

describe('Schneefallgrenze', () => {
  const lying = { snowDepth: () => 0.1 };

  it('nennt die Bewegungen der nächsten 48 Stunden', () => {
    const line = buildWinterOutlook(
      makeData({ ...lying, snowLine: (i) => (i <= 30 ? 1200 - (i - 14) * 50 : Math.min(1900, 400 + (i - 30) * 100)) }),
      NOW,
    )!.line!;
    expect(line.now).toBe(1200);
    expect(line.trend).toBe('sinkt bis morgen 6 Uhr auf 400 m, steigt dann auf 1.900 m');
    expect(line.points).toHaveLength(48);
    expect(line.estimated).toBe(false);
  });

  it('meldet kleine Schwankungen nicht', () => {
    const line = buildWinterOutlook(makeData({ ...lying, snowLine: (i) => 800 + (i % 2) * 100 }), NOW)!.line!;
    expect(line.trend).toBe('bleibt etwa gleich');
  });

  it('schätzt sie ohne Modellwert aus der Nullgradgrenze', () => {
    const line = buildWinterOutlook(makeData({ ...lying, freezingLevelHeight: () => 1100 }), NOW)!.line!;
    expect(line).toMatchObject({ now: 800, estimated: true });
  });

  it('fehlt ohne beide Werte und weit über dem Ort', () => {
    expect(buildWinterOutlook(makeData(lying), NOW)!.line).toBeNull();
    expect(buildWinterOutlook(makeData({ ...lying, snowLine: () => 2400 }), NOW)!.line).toBeNull();
    expect(buildWinterOutlook(makeData({ ...lying, snowLine: () => 2400, elevation: 1500 }), NOW)!.line).not.toBeNull();
  });

  it('rundet Höhen und bleibt über dem Meer', () => {
    expect(formatHeight(1385)).toBe('1.400 m');
    expect(formatHeight(-40)).toBe('0 m');
    expect(formatHeight(286, 10)).toBe('290 m');
  });
});

describe('Zusammenspiel', () => {
  it('Tipps und Karte sind sich bei Reif einig', () => {
    const data = makeData({ groundTemperature: between(18, 23, -1, 4), dewPoint: () => 0 });
    expect(buildWinterOutlook(data, NOW)!.ice!.when).toBe('18 bis 23 Uhr');
    const tips = buildEverydayTips(data, NOW);
    expect(tips.find((t) => t.id === 'travel')!.detail).toBe('Reifglätte möglich ab 18 Uhr');
    expect(tips.find((t) => t.id === 'bike')!.detail).toBe('Gut bis 18 Uhr, dann Glätte');
  });

  it('der Boden folgt der Luft aus dem Konsens', () => {
    const view = makeData({ temperature: () => 1, groundTemperature: () => -1 });
    const milder = makeData({ temperature: () => 4 });
    const mixed = withConsensusHours(view, milder, 14);
    expect(mixed.hourly.groundTemperature![14]).toBeCloseTo(-1);
    expect(mixed.hourly.groundTemperature![30]).toBeCloseTo(2);
  });
});
