import { describe, it, expect } from 'vitest';
import type { ConsensusData, ConsensusDayData, EnsembleData } from '../weatherService';
import { buildConsensusHourly, consensusRunWeights } from './consensusHourly';
import { buildDayParts } from './simpleForecast';
import { getHourIcon } from './slotIcons';
import type { WeatherData } from './types';
import { zonedMidnight } from './utils';

const TZ = 'Europe/Berlin';
const DAY_KEYS = ['2026-12-07', '2026-12-08', '2026-12-09'];
const HOURS = DAY_KEYS.length * 24;

/** Local Berlin time (winter time, UTC+1) as a Date. */
function local(day: number, hour: number): Date {
  return new Date(Date.UTC(2026, 11, 7 + day, hour - 1));
}

const times = Array.from({ length: HOURS }, (_, i) => new Date(local(0, 0).getTime() + i * 3600_000));

/** Main run with a fixed daily cycle: `base` at night, `base + amp` at 2 p.m. */
function control(name: string, base: number, amp: number, precip = 0): WeatherData {
  const curve = times.map((_, i) => {
    const hour = i % 24;
    return base + amp * Math.max(0, 1 - Math.abs(hour - 14) / 8);
  });
  const hf = (v: number) => new Float32Array(HOURS).fill(v);
  return {
    location: { name, latitude: 50, longitude: 7, elevation: 50, timezone: TZ, timezoneAbbreviation: 'CET' },
    current: { cloudCover: 50 },
    hourly: {
      time: times,
      temperature: new Float32Array(curve),
      humidity: hf(80),
      dewPoint: hf(2),
      precipitationProbability: hf(precip > 0 ? 80 : 5),
      precipitation: new Float32Array(times.map((_, i) => (i % 24 >= 12 && i % 24 < 16 ? precip : 0))),
      rain: new Float32Array(times.map((_, i) => (i % 24 >= 12 && i % 24 < 16 ? precip : 0))),
      showers: hf(0),
      snowfall: hf(0),
      cloudCover: hf(60),
      windSpeed: hf(10),
      windDirection: hf(220),
      windGusts: hf(25),
      isDay: new Float32Array(times.map((_, i) => (i % 24 >= 8 && i % 24 < 17 ? 1 : 0))),
      thunderstormProbability: hf(0),
      weatherCode: hf(3),
    },
    daily: {
      time: DAY_KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...DAY_KEYS],
      temperatureMax: new Float32Array([base + amp, base + amp, base + amp]),
      temperatureMin: new Float32Array([base, base, base]),
      sunrise: DAY_KEYS.map((_, d) => local(d, 8)),
      sunset: DAY_KEYS.map((_, d) => local(d, 17)),
    },
  } as unknown as WeatherData;
}

/** Ensemble mean: flat daily cycle around `value` */
function ensemble(model: string, value: number): EnsembleData {
  const list = (v: number) => times.map(() => v);
  return {
    model,
    label: model,
    days: [],
    supported: true,
    hourlyMean: {
      time: times.map((t) => t.getTime() / 1000),
      tempMean: list(value),
      precipMean: list(0),
      rainMean: list(0),
      snowMean: list(0),
      windSpeedMean: list(14),
      windDirDominant: list(220),
      cloudCoverMean: list(70),
      humidityMean: list(85),
      dewPointMean: list(2),
      precipProb: list(10),
      memberCount: 30,
    },
  } as EnsembleData;
}

function consensusOf(days: Partial<ConsensusDayData>[]): ConsensusData {
  return {
    days: days.map((d, i) => ({
      date: DAY_KEYS[i],
      tempMax: 10,
      tempMin: 0,
      precipSum: 0,
      weights: { best_match: 0.5, ecmwf_ifs: 0.5, gfs_seamless: 0 },
      ...d,
    })),
    modelsUsed: ['best_match', 'ecmwf_ifs', 'gfs_seamless'],
    terrainType: 'normal',
  } as unknown as ConsensusData;
}

const base = control('Köln', 0, 0);

describe('consensusRunWeights', () => {
  it('mischt Hauptlauf und Ensemble je Gelände und Vorlauf', () => {
    expect(consensusRunWeights('normal', 5)).toEqual({ control: 0.5, ensemble: 0.5 });
    expect(consensusRunWeights('complex', 1)).toEqual({ control: 0.8, ensemble: 0.2 });
    expect(consensusRunWeights('complex', 3)).toEqual({ control: 0.6, ensemble: 0.4 });
  });
});

describe('buildConsensusHourly', () => {
  it('mischt Modelle und Läufe mit den Gewichten des Tages', () => {
    // Without alignment: low and high of the consensus match the mix exactly
    const controls = [
      { model: 'best_match', data: control('a', 2, 0) },
      { model: 'ecmwf_ifs', data: control('b', 6, 0) },
      { model: 'gfs_seamless', data: control('c', 40, 0) },
    ];
    const ensembles = [ensemble('best_match', 4), ensemble('ecmwf_ifs', 8)];
    // best: (2 + 4) / 2 = 3, ecmwf: (6 + 8) / 2 = 7, GFS does not count → 5
    const consensus = consensusOf([{ tempMax: 5, tempMin: 5 }, { tempMax: 5, tempMin: 5 }, { tempMax: 5, tempMin: 5 }]);
    const data = buildConsensusHourly({ base, controls, ensembles, consensus })!;
    expect(data.hourly.temperature![10]).toBeCloseTo(5, 5);
    expect(data.location.name).toBe('Köln');
    expect(data.sunshine).toBeUndefined();
  });

  it('streckt den Tagesgang auf Hoch und Tief des Konsens', () => {
    const controls = [{ model: 'best_match', data: control('a', 2, 4) }];
    const consensus = consensusOf([{ tempMin: 1, tempMax: 9 }, {}, {}]);
    const data = buildConsensusHourly({ base, controls, ensembles: [], consensus })!;
    const day = Array.from(data.hourly.temperature!.slice(0, 24));
    expect(Math.min(...day)).toBeCloseTo(1, 5);
    expect(Math.max(...day)).toBeCloseTo(9, 5);
    // The high is at 2 p.m. as in the model
    expect(day.indexOf(Math.max(...day))).toBe(14);
  });

  it('streckt höchstens auf das Doppelte', () => {
    const controls = [{ model: 'best_match', data: control('a', 0, 2) }];
    const consensus = consensusOf([{ tempMin: 0, tempMax: 10 }, {}, {}]);
    const day = Array.from(buildConsensusHourly({ base, controls, ensembles: [], consensus })!.hourly.temperature!.slice(0, 24));
    expect(Math.max(...day) - Math.min(...day)).toBeCloseTo(4, 5);
  });

  it('bringt den Niederschlag auf die Tagessumme des Konsens', () => {
    const controls = [{ model: 'best_match', data: control('a', 2, 4, 0.5) }];
    const consensus = consensusOf([{ precipSum: 4 }, { precipSum: 0 }, {}]);
    const data = buildConsensusHourly({ base, controls, ensembles: [], consensus })!;
    const sum = (from: number) => Array.from(data.hourly.precipitation!.slice(from, from + 24)).reduce((a, b) => a + b, 0);
    expect(sum(0)).toBeCloseTo(4, 4);
    expect(sum(24)).toBeCloseTo(0, 5);
  });

  describe('Sturm geht im Mittel nicht unter', () => {
    const gusty = (name: string, kmh: number) => {
      const data = control(name, 2, 4);
      data.hourly.windGusts!.fill(kmh);
      return data;
    };
    const gustsOf = (best: number, ecmwf: number, weights?: Partial<ConsensusDayData['weights']>) => {
      const controls = [
        { model: 'best_match', data: gusty('a', best) },
        { model: 'ecmwf_ifs', data: gusty('b', ecmwf) },
      ];
      const day = weights ? ({ weights } as Partial<ConsensusDayData>) : {};
      return buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([day, {}, {}]) })!;
    };

    it('behält die Böen von „Automatisch“, wenn das Mittel sie dämpft', () => {
      // Both models count half, the mean would be 55
      const data = gustsOf(70, 40);
      expect(data.hourly.windGusts![10]).toBe(70);
      expect(getHourIcon(data, 10)).toContain('/weathericons/sturm');
    });

    it('nimmt das Mittel, wenn es höher liegt, aber nicht den Ausreißer', () => {
      expect(gustsOf(50, 76).hourly.windGusts![10]).toBe(63);
      expect(getHourIcon(gustsOf(50, 76), 10)).not.toContain('sturm');
      expect(getHourIcon(gustsOf(60, 80), 10)).toContain('sturm');
    });

    it('übergeht „Automatisch“, wenn es im Konsens nicht zählt', () => {
      expect(gustsOf(90, 40, { best_match: 0, ecmwf_ifs: 1, gfs_seamless: 0 }).hourly.windGusts![10]).toBe(40);
    });
  });

  describe('Nieselfalle des Mittels', () => {
    /** Main run with rain only in the given hours of the first day */
    const showers = (name: string, amounts: Record<number, number>) => {
      const data = control(name, 2, 4);
      for (const [hour, mm] of Object.entries(amounts)) {
        data.hourly.precipitation![Number(hour)] = mm;
        data.hourly.rain![Number(hour)] = mm;
      }
      return data;
    };
    const firstDay = (data: WeatherData) => Array.from(data.hourly.precipitation!.slice(0, 24));

    it('lässt so viele Stunden nass wie die Modelle im Mittel', () => {
      // Two runs with two wet hours each, only 3 p.m. in common: the mean would be wet three times
      const controls = [
        { model: 'best_match', data: showers('a', { 14: 0.4, 15: 1 }) },
        { model: 'ecmwf_ifs', data: showers('b', { 15: 1, 16: 0.8 }) },
      ];
      const data = buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([{ precipSum: 1.6 }, {}, {}]) })!;
      const day = firstDay(data);
      expect(day.flatMap((mm, h) => (mm > 0 ? [h] : []))).toEqual([15, 16]);
      expect(day.reduce((a, b) => a + b, 0)).toBeCloseTo(1.6, 4);
      expect(data.hourly.rain![14]).toBe(0);
    });

    it('behält zuerst den Regen, bei dem sich die Modelle einig sind', () => {
      // Light rain early in both runs, a heavy shower in only one
      const controls = [
        { model: 'best_match', data: showers('a', { 3: 0.2, 4: 0.2, 18: 4 }) },
        { model: 'ecmwf_ifs', data: showers('b', { 3: 0.2, 4: 0.2 }) },
      ];
      const day = firstDay(
        buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([{ precipSum: 2.4 }, {}, {}]) })!,
      );
      // 2.5 wet hours on average, rounded to three: all stay
      expect(day.flatMap((mm, h) => (mm > 0 ? [h] : []))).toEqual([3, 4, 18]);

      controls[0].data.hourly.precipitation![20] = 3;
      controls[1].data.hourly.precipitation![9] = 2;
      const more = firstDay(
        buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([{ precipSum: 4.9 }, {}, {}]) })!,
      );
      // Four instead of five (3.5 rounded): the light rain in the early morning stays, the weakest single case drops out
      expect(more.flatMap((mm, h) => (mm > 0 ? [h] : []))).toEqual([3, 4, 18, 20]);
    });

    it('macht einen Tag nicht trocken, an dem jedes Modell den Regen woanders sieht', () => {
      const controls = [
        { model: 'best_match', data: showers('a', { 9: 2 }) },
        { model: 'ecmwf_ifs', data: showers('b', { 18: 3 }) },
      ];
      const day = firstDay(
        buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([{ precipSum: 2.5 }, {}, {}]) })!,
      );
      expect(day.flatMap((mm, h) => (mm > 0 ? [h] : []))).toEqual([18]);
      expect(day[18]).toBeCloseTo(2.5, 4);
    });

    it('nimmt den Nieselregen weg, den nur einzelne Ensemble-Läufe bringen', () => {
      const wetEnsemble = ensemble('best_match', 4);
      wetEnsemble.hourlyMean!.precipMean = times.map(() => 0.12);
      const data = buildConsensusHourly({
        base,
        controls: [{ model: 'best_match', data: control('a', 2, 4) }],
        ensembles: [wetEnsemble],
        consensus: consensusOf([{ precipSum: 1.4 }, {}, {}]),
      })!;
      expect(firstDay(data).every((mm) => mm === 0)).toBe(true);
    });
  });

  it('nimmt Gewitter vom stärksten Hauptlauf', () => {
    const a = control('a', 2, 4);
    const b = control('b', 2, 4);
    b.hourly.thunderstormProbability![15] = 70;
    const controls = [
      { model: 'best_match', data: a },
      { model: 'ecmwf_ifs', data: b },
    ];
    const data = buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([{}, {}, {}]) })!;
    expect(data.hourly.thunderstormProbability![15]).toBe(70);
  });

  it('lässt Stunden außerhalb der Konsens-Tage leer', () => {
    const controls = [{ model: 'best_match', data: control('a', 2, 4) }];
    const data = buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([{}, {}]) })!;
    expect(Number.isNaN(data.hourly.temperature![50])).toBe(true);
  });

  it('liefert Tageszeiten mit den üblichen Funktionen', () => {
    const controls = [{ model: 'best_match', data: control('a', 2, 4) }];
    const data = buildConsensusHourly({ base, controls, ensembles: [], consensus: consensusOf([{}, { tempMin: 1, tempMax: 9 }, {}]) })!;
    const parts = buildDayParts(data, 1, local(0, 10));
    expect(parts.map((p) => p.key)).toEqual(['morning', 'afternoon', 'evening', 'night']);
    expect(parts[1].temperature).toBeGreaterThan(parts[0].temperature!);
  });

  it('braucht einen Hauptlauf', () => {
    expect(buildConsensusHourly({ base, controls: [], ensembles: [], consensus: consensusOf([{}]) })).toBeNull();
  });
});
