import { describe, it, expect } from 'vitest';
import type { WeatherData } from './types';
import type { DayRow } from './simpleForecast';
import { zonedMidnight } from './utils';
import {
  bandRuns,
  buildDayBand,
  summarizeRuns,
  type BandRun,
  buildSunArc,
  findBestDay,
  formatDuration,
  lightHours,
} from './dayOverview';

const TZ = 'Europe/Berlin';
const KEYS = ['2026-10-26', '2026-10-27'];

/** Local Berlin time (winter time, UTC+1). */
function local(day: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 9, 26 + day, hour - 1, minute));
}

/** Two days of hourly values from 26.10. 00:00, clear; rain from 14:00 to 15:00 on the first day. */
function makeData(): WeatherData {
  const time = Array.from({ length: 48 }, (_, i) => new Date(local(0, 0).getTime() + i * 3600_000));
  const hour = (i: number) => i % 24;
  const series = (fn: (i: number) => number) => new Float32Array(time.map((_, i) => fn(i)));
  return {
    location: { latitude: 53.5, longitude: 10, elevation: 10, timezone: TZ, timezoneAbbreviation: 'CET' },
    hourly: {
      time,
      precipitation: series((i) => (i === 14 || i === 15 ? 1.2 : 0)),
      cloudCover: series((i) => (i === 14 || i === 15 ? 90 : 10)),
      snowfall: series(() => 0),
      weatherCode: series((i) => (i === 14 || i === 15 ? 61 : 1)),
      thunderstormProbability: series(() => 0),
      isDay: series((i) => (hour(i) >= 7 && hour(i) < 17 ? 1 : 0)),
    },
    daily: {
      time: KEYS.map((k) => zonedMidnight(k, TZ)),
      dateKey: [...KEYS],
      sunrise: [local(0, 7, 6), local(1, 7, 8)],
      sunset: [local(0, 16, 48), local(1, 16, 46)],
    },
  } as unknown as WeatherData;
}

describe('buildDayBand', () => {
  it('ordnet jeder Stunde ab jetzt ein Wetter zu', () => {
    const band = buildDayBand(makeData(), local(0, 12, 30), 24);
    expect(band).toHaveLength(24);
    expect(band[0].category).toBe('sun');
    expect(band[2].category).toBe('rain');
    expect(band[4].category).toBe('twilight');
    expect(band[10].category).toBe('night');
  });

  it('fasst gleiche Stunden zu Abschnitten zusammen', () => {
    const runs = bandRuns(buildDayBand(makeData(), local(0, 12), 6));
    expect(runs.map((r) => [r.category, r.hours])).toEqual([
      ['sun', 2],
      ['rain', 2],
      ['twilight', 2],
    ]);
    expect(runs[1].end).toEqual(local(0, 16));
  });
});

describe('summarizeRuns', () => {
  const run = (category: BandRun['category'], startHour: number, hours: number): BandRun => ({
    category,
    start: local(0, startHour),
    end: local(0, startHour + hours),
    hours,
  });

  it('nimmt eine Einzelstunde zwischen gleichem Wetter in den Block auf', () => {
    const runs = [run('night', 20, 3), run('rain', 23, 3), run('night', 2, 1), run('rain', 3, 1), run('night', 4, 3)];
    // 2:00 to 3:00 are on the following day; for the summary only the order counts
    const out = summarizeRuns(runs);
    expect(out.map((r) => [r.category, r.hours])).toEqual([
      ['night', 3],
      ['rain', 5],
      ['night', 3],
    ]);
  });

  it('gibt eine Einzelstunde an den längeren Nachbarn', () => {
    const out = summarizeRuns([run('sun', 8, 4), run('fair', 12, 1), run('cloudy', 13, 2)]);
    expect(out.map((r) => [r.category, r.hours])).toEqual([
      ['sun', 5],
      ['cloudy', 2],
    ]);
    expect(out[0].end).toEqual(local(0, 13));
  });

  it('lässt einen einzelnen Abschnitt stehen', () => {
    expect(summarizeRuns([run('rain', 8, 1)])).toHaveLength(1);
  });
});

describe('buildSunArc', () => {
  it('zeigt tagsüber Fortschritt, Resttageslicht und Regen auf dem Bogen', () => {
    const arc = buildSunArc(makeData(), local(0, 12))!;
    expect(arc.phase).toBe('day');
    expect(arc.daylightMinutes).toBe(582);
    expect(arc.remainingMinutes).toBe(288);
    expect(arc.progress).toBeCloseTo(294 / 582, 5);
    expect(arc.rainSegments).toHaveLength(1);
    expect(arc.rainSegments[0].from).toBeCloseTo((14 * 60 - (7 * 60 + 6)) / 582, 5);
    expect(arc.rainSegments[0].to).toBeCloseTo((16 * 60 - (7 * 60 + 6)) / 582, 5);
  });

  it('zählt vor Sonnenaufgang bis zum Aufgang', () => {
    const arc = buildSunArc(makeData(), local(0, 6))!;
    expect(arc.phase).toBe('before');
    expect(arc.progress).toBe(0);
    expect(arc.untilSunriseMinutes).toBe(66);
  });

  it('zeigt nach Sonnenuntergang den Bogen von morgen', () => {
    const arc = buildSunArc(makeData(), local(0, 21))!;
    expect(arc.phase).toBe('tomorrow');
    expect(arc.sunrise).toEqual(local(1, 7, 8));
    expect(arc.untilSunriseMinutes).toBe(608);
    expect(arc.rainSegments).toEqual([]);
  });

  it('liefert null ohne Sonnenzeiten', () => {
    const data = makeData();
    data.daily.sunrise = [] as unknown as Date[];
    expect(buildSunArc(data, local(0, 12))).toBeNull();
  });
});

describe('formatDuration', () => {
  it('formatiert Stunden und Minuten', () => {
    expect(formatDuration(228)).toBe('3 Std. 48 Min.');
    expect(formatDuration(120)).toBe('2 Std.');
    expect(formatDuration(45)).toBe('45 Min.');
  });
});

function row(index: number, patch: Partial<DayRow>): DayRow {
  return {
    index,
    label: `Tag ${index}`,
    dateLabel: '',
    isToday: index === 0,
    icon: '',
    tempMax: 12,
    tempMin: 5,
    precipProbability: 70,
    precipitation: 4,
    sunshineHours: 1,
    windSpeedMax: 20,
    windGustsMax: 45,
    storm: false,
    windDirection: 240,
    uvIndexMax: 1,
    sunrise: null,
    sunset: null,
    agreement: null,
    ...patch,
  };
}

describe('findBestDay', () => {
  it('findet den klar schönsten Tag', () => {
    const rows = [0, 1, 2, 3, 4, 5, 6].map((i) => row(i, {}));
    rows[5] = row(5, { tempMax: 15, precipProbability: 5, sunshineHours: 7, windGustsMax: 20 });
    expect(findBestDay(rows)?.index).toBe(5);
  });

  it('meldet keinen, wenn kein Tag heraussticht', () => {
    const rows = [0, 1, 2, 3, 4, 5, 6].map((i) => row(i, {}));
    expect(findBestDay(rows)).toBeNull();
  });

  it('wählt keinen Tag mit hohem Regenrisiko oder wenig Sonne', () => {
    const rows = [0, 1, 2, 3, 4, 5, 6].map((i) => row(i, {}));
    rows[2] = row(2, { precipProbability: 55, sunshineHours: 8, tempMax: 16 });
    expect(findBestDay(rows)).toBeNull();
  });

  it('wertet Hitze nicht als schön', () => {
    const sunny = { precipProbability: 0, sunshineHours: 12, windGustsMax: 15 };
    const rows = [0, 1, 2, 3, 4, 5, 6].map((i) => row(i, { ...sunny, tempMax: 24, precipProbability: 60, sunshineHours: 4 }));
    rows[1] = row(1, { ...sunny, tempMax: 36 });
    rows[3] = row(3, { ...sunny, tempMax: 26 });
    expect(findBestDay(rows)?.index).toBe(3);
  });

  it('braucht mindestens drei Tage', () => {
    expect(findBestDay([row(0, { sunshineHours: 9, precipProbability: 0 }), row(1, {})])).toBeNull();
  });
});

describe('lightHours', () => {
  it('legt goldene und blaue Stunde um Auf- und Untergang', () => {
    const { golden, blue } = lightHours(local(0, 7, 6), local(0, 16, 48));
    expect(golden).toEqual([
      { from: local(0, 7, 6), to: local(0, 8, 6) },
      { from: local(0, 15, 48), to: local(0, 16, 48) },
    ]);
    expect(blue).toEqual([
      { from: local(0, 6, 36), to: local(0, 7, 6) },
      { from: local(0, 16, 48), to: local(0, 17, 18) },
    ]);
  });

  it('ist an sehr kurzen Tagen durchgehend golden', () => {
    expect(lightHours(local(0, 11), local(0, 12, 30)).golden).toEqual([{ from: local(0, 11), to: local(0, 12, 30) }]);
  });
});
