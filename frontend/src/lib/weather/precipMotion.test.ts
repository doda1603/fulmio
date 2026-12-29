import { describe, it, expect } from 'vitest';
import type { ThunderstormCell, WeatherData } from './types';
import {
  compassWord,
  isPrecipAround,
  motionSentence,
  precipMotionAt,
  rainCountdown,
} from './precipMotion';

function makeData(dir: number | null, speed: number | null, cells?: Partial<ThunderstormCell>[]): WeatherData {
  return {
    hourly: {
      windDirection700: new Float32Array([dir ?? NaN, 90]),
      windSpeed700: new Float32Array([speed ?? NaN, 30]),
    },
    thunderstormCells: cells as ThunderstormCell[] | undefined,
  } as unknown as WeatherData;
}

const cell = (patch: Partial<ThunderstormCell>): Partial<ThunderstormCell> => ({
  id: 'c',
  speedKmh: 40,
  distanceKm: 20,
  approaching: true,
  headingDeg: 45,
  ...patch,
});

describe('compassWord', () => {
  it('nennt die acht Himmelsrichtungen', () => {
    expect(compassWord(0)).toBe('Norden');
    expect(compassWord(90)).toBe('Osten');
    expect(compassWord(200)).toBe('Süden');
    expect(compassWord(250)).toBe('Westen');
    expect(compassWord(-45)).toBe('Nordwesten');
    expect(compassWord(375)).toBe('Norden');
  });
});

describe('precipMotionAt', () => {
  it('zieht mit dem Höhenwind in die Gegenrichtung seiner Herkunft', () => {
    const m = precipMotionAt(makeData(267, 51.4), 0)!;
    expect(m).toEqual({ headingDeg: 87, speedKmh: 51, source: 'steering' });
    expect(motionSentence(m)).toBe('Zieht von Westen nach Osten');
  });

  it('nimmt die nächste ziehende Gewitterzelle vor dem Höhenwind', () => {
    const data = makeData(267, 50, [cell({ id: 'weit', distanceKm: 40, headingDeg: 10 }), cell({ id: 'nah', distanceKm: 12 })]);
    expect(precipMotionAt(data, 0)).toEqual({ headingDeg: 45, speedKmh: 40, source: 'cell' });
  });

  it('übergeht Zellen ohne Zugbahn oder weit weg', () => {
    const data = makeData(267, 50, [
      cell({ headingDeg: undefined }),
      cell({ approaching: false, distanceKm: 80 }),
    ]);
    expect(precipMotionAt(data, 0)?.source).toBe('steering');
  });

  it('liefert nichts ohne Höhenwind oder bei fast stehender Luft', () => {
    expect(precipMotionAt(makeData(null, null), 0)).toBeNull();
    expect(precipMotionAt(makeData(270, 3), 0)).toBeNull();
    expect(precipMotionAt(makeData(270, 40), -1)).toBeNull();
  });
});

describe('isPrecipAround', () => {
  it('ist wahr bei Radar-Regen oder angekündigtem Regen', () => {
    expect(isPrecipAround({ kind: 'raining' })).toBe(true);
    expect(isPrecipAround({ kind: 'rain_in', minutes: 20 })).toBe(true);
    expect(isPrecipAround({ kind: 'dry' })).toBe(false);
    expect(isPrecipAround(null)).toBe(false);
  });
});

describe('rainCountdown', () => {
  const now = new Date('2026-10-26T21:00:00Z');

  it('füllt sich, je näher der Regen kommt', () => {
    expect(rainCountdown({ kind: 'rain_in', minutes: 12 }, now)).toEqual({ kind: 'starts', minutes: 12, progress: 0.9 });
  });

  it('leert sich bis zum Ende des Regens', () => {
    const until = new Date(now.getTime() + 30 * 60_000);
    expect(rainCountdown({ kind: 'rain_until', until }, now)).toEqual({ kind: 'ends', minutes: 30, progress: 0.25 });
  });

  it('zeigt Regen ohne bekanntes Ende als vollen Ring', () => {
    expect(rainCountdown({ kind: 'raining' }, now)).toEqual({ kind: 'now', minutes: null, progress: 1 });
  });

  it('begrenzt auf das Zwei-Stunden-Fenster und blendet sich trocken aus', () => {
    expect(rainCountdown({ kind: 'rain_in', minutes: 300 }, now)?.progress).toBe(0);
    expect(rainCountdown({ kind: 'dry' }, now)).toBeNull();
    expect(rainCountdown(null, now)).toBeNull();
  });
});
