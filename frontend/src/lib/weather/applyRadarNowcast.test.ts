import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import {
  applyRadarNowcast,
  buildPrecipInsight,
  formatPrecipInsightIcon,
  formatPrecipInsightLabel,
  overlayNowcastOnSnapshot,
  parseRadarNowcast,
  type RadarNowcast,
} from './applyRadarNowcast';

function hour(iso: string): Date {
  return new Date(iso);
}

function makeData(opts?: {
  min15?: Date[];
  hourly?: Date[];
  modelPrecip15?: number[];
  modelPrecipHour?: number[];
  currentPrecip?: number;
}): WeatherData {
  const now = hour('2026-08-21T12:00:00.000Z');
  const min15 = opts?.min15 ?? [
    hour('2026-08-21T12:00:00.000Z'),
    hour('2026-08-21T12:15:00.000Z'),
    hour('2026-08-21T12:30:00.000Z'),
    hour('2026-08-21T14:15:00.000Z'),
  ];
  const hourly = opts?.hourly ?? [
    hour('2026-08-21T13:00:00.000Z'),
    hour('2026-08-21T14:00:00.000Z'),
    hour('2026-08-21T15:00:00.000Z'),
  ];
  const p15 = opts?.modelPrecip15 ?? [9, 9, 9, 9];
  const pH = opts?.modelPrecipHour ?? [5, 5, 5];
  return {
    location: {
      latitude: 48.13,
      longitude: 11.58,
      elevation: 500,
      timezone: 'Europe/Berlin',
      timezoneAbbreviation: 'CEST',
      name: 'München',
    },
    current: {
      time: now,
      temperature: 18,
      humidity: 70,
      isDay: true,
      precipitation: opts?.currentPrecip ?? 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      cloudCover: 40,
      windSpeed: 10,
      windDirection: 180,
      windGusts: 15,
      surfacePressure: 1015,
      weatherCode: 1,
    },
    minutely15: {
      time: min15,
      temperature: new Float32Array(min15.map(() => 18)),
      humidity: null,
      precipitationProbability: new Float32Array(min15.map(() => 40)),
      precipitation: new Float32Array(p15),
      rain: new Float32Array(p15),
      snowfall: new Float32Array(min15.map(() => 0)),
      snowfallHeight: null,
      freezingLevelHeight: null,
      sunshineDuration: null,
      weatherCode: new Float32Array(min15.map(() => 61)),
      windSpeed: null,
      windDirection: null,
      windGusts: null,
      lightningPotential: null,
      isDay: null,
    },
    hourly: {
      time: hourly,
      temperature: new Float32Array(hourly.map(() => 18)),
      humidity: null,
      dewPoint: null,
      precipitationProbability: new Float32Array(hourly.map(() => 40)),
      precipitation: new Float32Array(pH),
      rain: new Float32Array(pH),
      showers: new Float32Array(hourly.map(() => 0)),
      snowfall: new Float32Array(hourly.map(() => 0)),
      cloudCover: null,
      windSpeed: null,
      windDirection: null,
      windGusts: null,
      isDay: null,
      thunderstormProbability: null,
      weatherCode: new Float32Array(hourly.map(() => 61)),
    },
    daily: {
      time: [now],
      temperatureMax: new Float32Array([22]),
      temperatureMin: new Float32Array([12]),
      sunrise: [now],
      sunset: [now],
      daylightDuration: null,
      sunshineDuration: null,
      uvIndexMax: null,
      rainSum: null,
      showersSum: null,
      snowfallSum: null,
      precipitationSum: null,
      precipitationProbabilityMax: null,
      windSpeedMax: null,
      windGustsMax: null,
      windDirectionDominant: null,
      dewPointMax: null,
      dewPointMin: null,
    },
  };
}

// Fixed reference time for parseRadarNowcast's freshness check.
const PARSE_NOW = hour('2026-08-21T12:00:00.000Z');

function nowcastUntil(
  untilIso: string,
  stepMm: Array<[string, number]>,
  parseNow: Date = PARSE_NOW,
): RadarNowcast {
  const parsed = parseRadarNowcast({
    available: true,
    source: 'DWD RV',
    nowcastUntil: untilIso,
    steps: stepMm.map(([time, precipitation]) => ({
      time,
      precipitation,
      rateMmH: precipitation * 12,
    })),
  }, parseNow);
  if (!parsed) throw new Error('parse failed');
  return parsed;
}

describe('applyRadarNowcast', () => {
  it('returns original data when nowcast is missing', () => {
    const data = makeData();
    expect(applyRadarNowcast(data, null)).toBe(data);
  });

  it('replaces covered 15-min slots with radar sums and leaves later slots on the model', () => {
    const data = makeData();
    const nc = nowcastUntil('2026-08-21T12:30:00.000Z', [
      ['2026-08-21T12:05:00.000Z', 0.1],
      ['2026-08-21T12:10:00.000Z', 0.2],
      ['2026-08-21T12:15:00.000Z', 0.3],
      ['2026-08-21T12:20:00.000Z', 0.1],
      ['2026-08-21T12:25:00.000Z', 0.1],
      ['2026-08-21T12:30:00.000Z', 0.1],
    ]);
    const merged = applyRadarNowcast(data, nc);
    // 12:15 slot = preceding 15 min: 12:05+12:10+12:15 = 0.6
    expect(merged.minutely15!.precipitation![1]).toBeCloseTo(0.6, 5);
    // 14:15 is after nowcastUntil → still model 9
    expect(merged.minutely15!.precipitation![3]).toBe(9);
    expect(merged.precipSourceUntil?.toISOString()).toBe('2026-08-21T12:30:00.000Z');
  });

  it('does not mutate the original precipitation arrays', () => {
    const data = makeData();
    const original = data.minutely15!.precipitation![0];
    const nc = nowcastUntil('2026-08-21T12:30:00.000Z', [
      ['2026-08-21T12:05:00.000Z', 0.4],
      ['2026-08-21T12:10:00.000Z', 0.1],
      ['2026-08-21T12:15:00.000Z', 0.1],
    ]);
    applyRadarNowcast(data, nc);
    expect(data.minutely15!.precipitation![0]).toBe(original);
  });

  it('blends the last partial hourly slot then returns to the model', () => {
    const data = makeData({
      hourly: [
        hour('2026-08-21T13:00:00.000Z'),
        hour('2026-08-21T14:00:00.000Z'),
      ],
      modelPrecipHour: [6, 6],
    });
    // until 12:40 → hour ending 13:00 is 12:00–13:00, radar covers 12:00–12:40 = 40 min
    const nc = nowcastUntil('2026-08-21T12:40:00.000Z', [
      ['2026-08-21T12:05:00.000Z', 0.2],
      ['2026-08-21T12:10:00.000Z', 0.2],
      ['2026-08-21T12:15:00.000Z', 0.2],
      ['2026-08-21T12:20:00.000Z', 0.2],
      ['2026-08-21T12:25:00.000Z', 0.2],
      ['2026-08-21T12:30:00.000Z', 0.2],
      ['2026-08-21T12:35:00.000Z', 0.2],
      ['2026-08-21T12:40:00.000Z', 0.2],
    ]);
    const merged = applyRadarNowcast(data, nc);
    // radar 8*0.2 = 1.6, remainder 20/60 * 6 = 2 → 3.6
    expect(merged.hourly.precipitation![0]).toBeCloseTo(3.6, 5);
    expect(merged.hourly.precipitation![1]).toBe(6);
  });

  it('sets current precipitation from the analysis step rate', () => {
    const data = makeData({ currentPrecip: 0 });
    const nc = nowcastUntil('2026-08-21T14:00:00.000Z', [
      ['2026-08-21T12:00:00.000Z', 0.25],
    ]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    expect(merged.current.precipitation).toBeCloseTo(3, 5);
    expect(merged.current.rain).toBeCloseTo(3, 5);
  });
});

describe('buildPrecipInsight', () => {
  it('reports rain_in minutes when currently dry', () => {
    const now = hour('2026-08-21T12:00:00.000Z');
    const insight = buildPrecipInsight(
      [
        { time: now, precipitation: 0, rateMmH: 0 },
        { time: hour('2026-08-21T12:20:00.000Z'), precipitation: 0.2, rateMmH: 2.4 },
      ],
      now,
      false,
    );
    expect(insight.kind).toBe('rain_in');
    expect(insight.minutes).toBe(20);
  });

  it('reports dry when no wet steps remain', () => {
    const now = hour('2026-08-21T12:00:00.000Z');
    const insight = buildPrecipInsight(
      [
        { time: now, precipitation: 0, rateMmH: 0 },
        { time: hour('2026-08-21T12:20:00.000Z'), precipitation: 0, rateMmH: 0 },
      ],
      now,
      false,
    );
    expect(insight.kind).toBe('dry');
    expect(formatPrecipInsightLabel(insight, 'Europe/Berlin')).toContain('trocken');
  });
});

describe('overlayNowcastOnSnapshot', () => {
  it('drives rain from the radar step at that time', () => {
    const data = makeData({ currentPrecip: 0 });
    const nc = nowcastUntil('2026-08-21T14:00:00.000Z', [
      ['2026-08-21T12:00:00.000Z', 0],
      ['2026-08-21T12:10:00.000Z', 0.4],
    ]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    const out = overlayNowcastOnSnapshot(
      merged,
      { ...merged.current, weatherCode: 1, rain: 0 },
      hour('2026-08-21T12:10:00.000Z'),
    );
    expect(out.rain).toBeCloseTo(4.8, 5);
    expect(out.snowfall).toBe(0);
    expect(out.weatherCode).toBeGreaterThanOrEqual(61);
  });

  it('clears model rain when radar is dry', () => {
    const data = makeData({ currentPrecip: 2 });
    data.current.weatherCode = 61;
    data.current.rain = 2;
    const nc = nowcastUntil('2026-08-21T14:00:00.000Z', [
      ['2026-08-21T12:00:00.000Z', 0],
    ]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    const out = overlayNowcastOnSnapshot(
      merged,
      { ...merged.current, weatherCode: 61, rain: 2 },
      hour('2026-08-21T12:00:00.000Z'),
    );
    expect(out.rain).toBe(0);
    expect(out.weatherCode).toBeLessThan(50);
  });

  it('treats radar precip as snow at or below 1.5 C', () => {
    const data = makeData();
    data.current.temperature = 0;
    const nc = nowcastUntil('2026-08-21T14:00:00.000Z', [
      ['2026-08-21T12:00:00.000Z', 0.3],
    ]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    const out = overlayNowcastOnSnapshot(
      merged,
      merged.current,
      hour('2026-08-21T12:00:00.000Z'),
    );
    expect(out.snowfall).toBeCloseTo(3.6, 5);
    expect(out.rain).toBe(0);
  });
});


describe('precipType (HymecNG) override', () => {
  function nowcastWithType(type: string | undefined, stepMm: Array<[string, number]>): RadarNowcast {
    const parsed = parseRadarNowcast({
      available: true,
      source: 'DWD RV',
      nowcastUntil: '2026-08-21T14:00:00.000Z',
      precipType: type,
      steps: stepMm.map(([time, precipitation]) => ({
        time,
        precipitation,
        rateMmH: precipitation * 12,
      })),
    }, PARSE_NOW);
    if (!parsed) throw new Error('parse failed');
    return parsed;
  }

  it('classifies radar precip as snow from HymecNG even at 4 C', () => {
    const data = makeData();
    data.current.temperature = 4;
    const nc = nowcastWithType('snow', [['2026-08-21T12:00:00.000Z', 0.3]]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    expect(merged.current.snowfall).toBeGreaterThan(0);
    expect(merged.current.rain).toBe(0);
    expect(merged.precipInsight?.isSnow).toBe(true);
    expect(merged.nowcastPrecipType).toBe('snow');

    const out = overlayNowcastOnSnapshot(merged, merged.current, hour('2026-08-21T12:00:00.000Z'));
    expect(out.snowfall).toBeCloseTo(3.6, 5);
    expect(out.rain).toBe(0);
  });

  it('classifies radar precip as rain from HymecNG even at -2 C', () => {
    const data = makeData();
    data.current.temperature = -2;
    const nc = nowcastWithType('rain', [['2026-08-21T12:00:00.000Z', 0.3]]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    expect(merged.current.rain).toBeCloseTo(3.6, 5);
    expect(merged.current.snowfall).toBe(0);
    expect(merged.precipInsight?.isSnow).toBe(false);
  });

  it('falls back to the temperature heuristic for none/unknown or missing type', () => {
    const data = makeData();
    data.current.temperature = 0;
    for (const type of ['none', 'unknown', undefined]) {
      const nc = nowcastWithType(type, [['2026-08-21T12:00:00.000Z', 0.3]]);
      const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
      expect(merged.precipInsight?.isSnow).toBe(true); // 0 °C ≤ 1.5 °C → snow
    }
  });

  it('keeps the temperature heuristic for future hourly slots', () => {
    const data = makeData({
      hourly: [hour('2026-08-21T13:00:00.000Z')],
      modelPrecipHour: [5],
    });
    data.current.temperature = 4; // now: HymecNG says snow
    data.hourly.temperature = new Float32Array([18]); // future slot is warm
    const nc = nowcastWithType('snow', [
      ['2026-08-21T12:05:00.000Z', 0.2],
      ['2026-08-21T12:10:00.000Z', 0.2],
      ['2026-08-21T12:15:00.000Z', 0.2],
      ['2026-08-21T12:20:00.000Z', 0.2],
      ['2026-08-21T12:25:00.000Z', 0.2],
      ['2026-08-21T12:30:00.000Z', 0.2],
      ['2026-08-21T12:35:00.000Z', 0.2],
      ['2026-08-21T12:40:00.000Z', 0.2],
      ['2026-08-21T12:45:00.000Z', 0.2],
      ['2026-08-21T12:50:00.000Z', 0.2],
      ['2026-08-21T12:55:00.000Z', 0.2],
      ['2026-08-21T13:00:00.000Z', 0.2],
    ]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    // Hourly slot at 18 °C stays rain despite the current HymecNG snow class.
    expect(merged.hourly.rain![0]).toBeGreaterThan(0);
    expect(merged.hourly.snowfall![0]).toBe(0);
  });

  it('uses the HymecNG noun in the rain_in label', () => {
    const data = makeData();
    const nc = nowcastWithType('graupel', [
      ['2026-08-21T12:00:00.000Z', 0],
      ['2026-08-21T12:20:00.000Z', 0.3],
    ]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    expect(merged.precipInsight?.noun).toBe('Graupel');
    const label = formatPrecipInsightLabel(merged.precipInsight!, 'Europe/Berlin');
    expect(label).toContain('Graupel in 20 Minuten');
  });

  it('does not treat hail as snow', () => {
    const data = makeData();
    data.current.temperature = 4;
    const nc = nowcastWithType('hail', [['2026-08-21T12:00:00.000Z', 0.3]]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    expect(merged.current.rain).toBeGreaterThan(0);
    expect(merged.current.snowfall).toBe(0);
    expect(merged.precipInsight?.isSnow).toBe(false);
    expect(merged.precipInsight?.isHail).toBe(true);
    expect(merged.precipInsight?.noun).toBe('Hagel');
    expect(merged.current.weatherCode).toBe(96);
    expect(formatPrecipInsightLabel(merged.precipInsight!, 'Europe/Berlin')).toBe('Es hagelt');
    expect(formatPrecipInsightIcon(merged.precipInsight!)).toBe('snowflake');
  });

  it('uses freezing-rain weather codes, not snow', () => {
    const data = makeData();
    data.current.temperature = -2;
    const nc = nowcastWithType('freezing_rain', [['2026-08-21T12:00:00.000Z', 0.3]]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    expect(merged.current.rain).toBeGreaterThan(0);
    expect(merged.current.snowfall).toBe(0);
    expect(merged.precipInsight?.isFreezing).toBe(true);
    expect(merged.precipInsight?.isSnow).toBe(false);
    // 3.6 mm/h is moderate (DWD) → WMO 67 (moderate or heavy freezing rain)
    expect(merged.current.weatherCode).toBe(67);
    expect(formatPrecipInsightLabel(merged.precipInsight!, 'Europe/Berlin')).toContain(
      'gefrierenden Regen',
    );
  });

  it('uses WMO 66 for light freezing rain', () => {
    const data = makeData();
    data.current.temperature = -2;
    // 1/12 mm per 5 min = 1 mm/h → light
    const nc = nowcastWithType('freezing_rain', [['2026-08-21T12:00:00.000Z', 1 / 12]]);
    const merged = applyRadarNowcast(data, nc, hour('2026-08-21T12:00:00.000Z'));
    expect(merged.current.rain).toBeCloseTo(1, 5);
    expect(merged.current.weatherCode).toBe(66);
  });
});

function steps5(fromIso: string, toIso: string, mm: number): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (let t = new Date(fromIso).getTime(); t <= new Date(toIso).getTime(); t += 5 * 60 * 1000) {
    out.push([new Date(t).toISOString(), mm]);
  }
  return out;
}

function hoursUtc(fromHour: number, toHour: number): Date[] {
  const out: Date[] = [];
  for (let h = fromHour; h <= toHour; h++) {
    out.push(hour(`2026-08-21T${String(h).padStart(2, '0')}:00:00.000Z`));
  }
  return out;
}

describe('hourly overlay lower bound', () => {
  it('keeps model values for hours that ended before the first radar step', () => {
    const hourly = hoursUtc(1, 15);
    const data = makeData({ hourly, modelPrecipHour: hourly.map(() => 1.5) });
    const now = hour('2026-08-21T14:00:00.000Z');
    const nc = nowcastUntil(
      '2026-08-21T15:00:00.000Z',
      steps5('2026-08-21T14:05:00.000Z', '2026-08-21T15:00:00.000Z', 0),
      now,
    );
    const merged = applyRadarNowcast(data, nc, now);
    // Slots ending 01:00 … 14:00 UTC are past → untouched model
    for (let i = 0; i < 14; i++) {
      expect(merged.hourly.precipitation![i]).toBeCloseTo(1.5, 5);
      expect(merged.hourly.rain![i]).toBeCloseTo(1.5, 5);
      expect(merged.hourly.precipitationProbability![i]).toBe(40);
      expect(merged.hourly.weatherCode![i]).toBe(61);
    }
    // 14:00–15:00 is fully radar (dry)
    expect(merged.hourly.precipitation![14]).toBe(0);
    expect(merged.hourly.weatherCode![14]).toBe(2);
  });

  it('blends the model share before the first radar step in the cut hour', () => {
    const hourly = hoursUtc(14, 15);
    const data = makeData({ hourly, modelPrecipHour: [1.5, 1.5] });
    const now = hour('2026-08-21T14:20:00.000Z');
    // first step 14:20 → radar covers 14:15–15:00, 9 steps × 0.1 = 0.9 mm
    const nc = nowcastUntil(
      '2026-08-21T15:00:00.000Z',
      steps5('2026-08-21T14:20:00.000Z', '2026-08-21T15:00:00.000Z', 0.1),
      now,
    );
    const merged = applyRadarNowcast(data, nc, now);
    expect(merged.hourly.precipitation![0]).toBeCloseTo(1.5, 5);
    // 15/60 × 1.5 model + 0.9 radar
    expect(merged.hourly.precipitation![1]).toBeCloseTo(0.375 + 0.9, 5);
  });
});

describe('units and thresholds', () => {
  it('weak radar rain gives a rain code and a matching rain text', () => {
    const data = makeData();
    const now = hour('2026-08-21T12:00:00.000Z');
    // 0.01 mm / 5 min = 0.12 mm/h
    const nc = nowcastUntil(
      '2026-08-21T12:30:00.000Z',
      steps5('2026-08-21T12:00:00.000Z', '2026-08-21T12:30:00.000Z', 0.01),
      now,
    );
    const merged = applyRadarNowcast(data, nc, now);
    expect(merged.current.rain).toBeCloseTo(0.12, 5);
    expect(merged.current.precipitation).toBeCloseTo(0.12, 5);
    expect(merged.current.weatherCode).toBe(61);
    expect(merged.precipInsight?.kind).toBe('raining');
    expect(formatPrecipInsightLabel(merged.precipInsight!, 'Europe/Berlin')).toBe('Es regnet');

    const out = overlayNowcastOnSnapshot(merged, merged.current, now);
    expect(out.weatherCode).toBe(61);

    // 15-min slot 12:15: 3 × 0.01 mm = 0.12 mm/h → wet, slight
    expect(merged.minutely15!.precipitation![1]).toBeCloseTo(0.03, 5);
    expect(merged.minutely15!.weatherCode![1]).toBe(61);
    expect(merged.minutely15!.precipitationProbability![1]).toBe(100);
  });

  it('radar noise below the wet rate is dry in code and text alike', () => {
    const data = makeData();
    data.current.weatherCode = 61;
    const now = hour('2026-08-21T12:00:00.000Z');
    const parsed = parseRadarNowcast(
      {
        available: true,
        nowcastUntil: '2026-08-21T12:30:00.000Z',
        steps: [{ time: '2026-08-21T12:00:00.000Z', precipitation: 0.004, rateMmH: 0.05 }],
      },
      now,
    );
    const merged = applyRadarNowcast(data, parsed, now);
    expect(merged.current.weatherCode).toBeLessThan(50);
    expect(merged.precipInsight?.kind).toBe('dry');
    expect(formatPrecipInsightLabel(merged.precipInsight!, 'Europe/Berlin')).toContain('trocken');
  });

  it('uses the same mm/h thresholds for 5-min, 15-min and hourly codes', () => {
    const data = makeData({ hourly: hoursUtc(13, 13), modelPrecipHour: [0] });
    const now = hour('2026-08-21T12:00:00.000Z');
    // 0.5 mm / 5 min = 6 mm/h → moderate everywhere
    const nc = nowcastUntil(
      '2026-08-21T13:00:00.000Z',
      steps5('2026-08-21T12:00:00.000Z', '2026-08-21T13:00:00.000Z', 0.5),
      now,
    );
    const merged = applyRadarNowcast(data, nc, now);
    expect(merged.current.weatherCode).toBe(63);
    expect(merged.minutely15!.weatherCode![1]).toBe(63);
    expect(merged.hourly.precipitation![0]).toBeCloseTo(6, 5);
    expect(merged.hourly.weatherCode![0]).toBe(63);
  });

  // DWD: light < 2.5 mm/h ≤ moderate < 10 mm/h ≤ heavy
  for (const [rate, code] of [
    [2.4, 61],
    [2.5, 63],
    [9.9, 63],
    [10, 65],
  ] as const) {
    it(`maps ${rate} mm/h to WMO ${code} for 5-min step, 15-min slot and hour`, () => {
      const data = makeData({ hourly: hoursUtc(13, 13), modelPrecipHour: [0] });
      const now = hour('2026-08-21T12:00:00.000Z');
      // 12:00 step: rate as given. 12:05 alone fills the 12:15 slot (rate/4 mm in 15 min),
      // 12:20 adds the rest so the 12–13 h slot sums to `rate` mm.
      const parsed = parseRadarNowcast(
        {
          available: true,
          nowcastUntil: '2026-08-21T13:00:00.000Z',
          steps: steps5('2026-08-21T12:00:00.000Z', '2026-08-21T13:00:00.000Z', 0).map(([time]) => {
            const precipitation =
              time === '2026-08-21T12:05:00.000Z'
                ? rate / 4
                : time === '2026-08-21T12:20:00.000Z'
                  ? (rate * 3) / 4
                  : 0;
            const rateMmH = time === '2026-08-21T12:00:00.000Z' ? rate : precipitation * 12;
            return { time, precipitation, rateMmH };
          }),
        },
        now,
      );
      const merged = applyRadarNowcast(data, parsed, now);
      expect(merged.current.precipitation).toBe(rate);
      expect(merged.current.weatherCode).toBe(code);
      expect(overlayNowcastOnSnapshot(merged, merged.current, now).weatherCode).toBe(code);
      expect(merged.minutely15!.precipitation![1]).toBeCloseTo(rate / 4, 5);
      expect(merged.minutely15!.weatherCode![1]).toBe(code);
      expect(merged.hourly.precipitation![0]).toBeCloseTo(rate, 5);
      expect(merged.hourly.weatherCode![0]).toBe(code);
    });
  }

  it('reports current snowfall as mm/h like rain', () => {
    const data = makeData();
    data.current.temperature = 0;
    const now = hour('2026-08-21T12:00:00.000Z');
    const nc = nowcastUntil('2026-08-21T12:30:00.000Z', [['2026-08-21T12:00:00.000Z', 0.3]], now);
    const merged = applyRadarNowcast(data, nc, now);
    expect(merged.current.snowfall).toBeCloseTo(3.6, 5);
    expect(merged.current.precipitation).toBeCloseTo(3.6, 5);
  });
});

describe('parseRadarNowcast freshness', () => {
  const now = hour('2026-08-21T12:00:00.000Z');
  const payload = (issuedAt: string | null, until: string) => ({
    available: true,
    issuedAt,
    nowcastUntil: until,
    steps: [{ time: '2026-08-21T11:55:00.000Z', precipitation: 0.2, rateMmH: 2.4 }],
  });

  it('accepts a nowcast issued within 15 minutes', () => {
    expect(parseRadarNowcast(payload('2026-08-21T11:50:00.000Z', '2026-08-21T13:50:00.000Z'), now)).not.toBeNull();
  });

  it('drops a nowcast issued more than 15 minutes ago', () => {
    expect(parseRadarNowcast(payload('2026-08-21T11:40:00.000Z', '2026-08-21T13:40:00.000Z'), now)).toBeNull();
  });

  it('drops a nowcast that already ended', () => {
    expect(parseRadarNowcast(payload(null, '2026-08-21T11:59:00.000Z'), now)).toBeNull();
  });

  it('keeps the model when the nowcast is dropped', () => {
    const data = makeData();
    const nc = parseRadarNowcast(payload('2026-08-21T11:00:00.000Z', '2026-08-21T13:00:00.000Z'), now);
    expect(applyRadarNowcast(data, nc, now)).toBe(data);
  });
});
