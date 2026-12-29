import { describe, expect, it } from 'vitest';
import type { WeatherData } from './types';
import { ACTIVITIES, findActivityWindows, windowDayLabel, windowTimeLabel } from './activityWindows';

const TZ = 'Europe/Berlin';
/** Mon, July 13, 2026, 0:00 Berlin summer time */
const START = Date.UTC(2026, 6, 12, 22);
const at = (hour: number) => new Date(START + hour * 3600_000);

type Series = Partial<Record<'temperature' | 'precipitation' | 'precipitationProbability' | 'windGusts' | 'cloudCover' | 'weatherCode', (i: number) => number>>;

function makeData(series: Series = {}, hours = 24 * 8): WeatherData {
  const time = Array.from({ length: hours }, (_, i) => at(i));
  const s = (key: keyof Series, fallback: number) => new Float32Array(time.map((_, i) => series[key]?.(i) ?? fallback));
  return {
    location: { latitude: 52.5, longitude: 13.4, elevation: 40, timezone: TZ, timezoneAbbreviation: 'CEST' },
    hourly: {
      time,
      temperature: s('temperature', 20),
      precipitation: s('precipitation', 0),
      precipitationProbability: s('precipitationProbability', 5),
      windSpeed: new Float32Array(hours).fill(6),
      windGusts: s('windGusts', 12),
      humidity: new Float32Array(hours).fill(55),
      cloudCover: s('cloudCover', 30),
      weatherCode: s('weatherCode', 1),
    },
    daily: { time: [], dateKey: [] },
  } as unknown as WeatherData;
}

const activity = (id: string) => ACTIVITIES.find((a) => a.id === id)!;

describe('findActivityWindows', () => {
  it('findet bei gutem Wetter höchstens drei Tage, nach Datum sortiert', () => {
    const windows = findActivityWindows(makeData(), activity('bike'), at(8));
    expect(windows).toHaveLength(3);
    const starts = windows.map((w) => w.start.getTime());
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it('hält die Tageszeiten der Aktivität ein', () => {
    const [first] = findActivityWindows(makeData(), activity('grill'), at(0));
    const hour = new Intl.DateTimeFormat('de-DE', { hour: 'numeric', hourCycle: 'h23', timeZone: TZ }).format(first.start);
    expect(parseInt(hour, 10)).toBeGreaterThanOrEqual(11);
  });

  it('meidet Regen, auch wenn nur die Wahrscheinlichkeit hoch ist', () => {
    const data = makeData({ precipitationProbability: (i) => (i < 24 ? 80 : 5) });
    const windows = findActivityWindows(data, activity('jogging'), at(8));
    expect(windows.every((w) => w.start.getTime() >= at(24).getTime())).toBe(true);
  });

  it('teilt ein Fenster nicht über Mitternacht', () => {
    const windows = findActivityWindows(makeData(), activity('jogging'), at(0));
    for (const w of windows) expect(w.end.getTime() - w.start.getTime()).toBeLessThanOrEqual(16 * 3600_000);
  });

  it('verlangt die Mindestdauer', () => {
    // Only 2 dry hours per day, a bike tour needs 3.
    const data = makeData({ precipitation: (i) => (i % 24 === 12 || i % 24 === 13 ? 0 : 1) });
    expect(findActivityWindows(data, activity('bike'), at(0))).toEqual([]);
    expect(findActivityWindows(data, activity('walk'), at(0)).length).toBeGreaterThan(0);
  });

  it('schließt Gewitter und starken Wind aus', () => {
    expect(findActivityWindows(makeData({ weatherCode: () => 95 }), activity('walk'), at(8))).toEqual([]);
    expect(findActivityWindows(makeData({ windGusts: () => 70 }), activity('walk'), at(8))).toEqual([]);
  });

  it('will zum Baden Wärme und Sonne', () => {
    expect(findActivityWindows(makeData({ temperature: () => 18 }), activity('swim'), at(8))).toEqual([]);
    expect(findActivityWindows(makeData({ temperature: () => 28, cloudCover: () => 95 }), activity('swim'), at(8))).toEqual([]);
    expect(findActivityWindows(makeData({ temperature: () => 28, cloudCover: () => 10 }), activity('swim'), at(8)).length).toBeGreaterThan(0);
  });

  it('bleibt ohne Stundenwerte leer', () => {
    expect(findActivityWindows(makeData({}, 0), activity('walk'), at(0))).toEqual([]);
  });
});

describe('Beschriftung', () => {
  const window = (startHour: number) => ({
    start: at(startHour),
    end: at(startHour + 3),
    dateKey: new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(at(startHour)),
    score: 80,
    feelsLike: 20,
    rainChance: 5,
  });

  it('nennt heute, morgen und Wochentage', () => {
    expect(windowDayLabel(window(14), at(8), TZ)).toBe('Heute');
    expect(windowDayLabel(window(38), at(8), TZ)).toBe('Morgen');
    expect(windowDayLabel(window(62), at(8), TZ)).toBe('Mittwoch');
  });

  it('zeigt die Uhrzeiten', () => {
    expect(windowTimeLabel(window(14), TZ)).toBe('14:00–17:00 Uhr');
  });
});
