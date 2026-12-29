import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WeatherData } from './types';
import {
  addDaysToDateKey,
  buildDailyDates,
  formatDate,
  formatWeekdayShort,
  getCurrentSlotIndex,
  getDailyDayRange,
  getDateKeyInTimezone,
  getHourInTimezone,
  getRelativeDayLabel,
  zonedMidnight,
} from './utils';
import { getSelectedDayIndex, resolveSelectedHourIndex } from './virtualCurrent';
import { WeatherService } from '../weatherService';

vi.mock('../authService', () => ({ authService: {} }));

const DAY = 86_400;

/** Open-Meteo style daily axis: first entry is local midnight at a fixed offset. */
function openMeteoStart(localDate: string, utcOffsetSeconds: number): number {
  return Date.parse(`${localDate}T00:00:00Z`) / 1000 - utcOffsetSeconds;
}

function expectContiguous(keys: string[]) {
  expect(new Set(keys).size).toBe(keys.length);
  for (let i = 1; i < keys.length; i++) {
    expect(keys[i]).toBe(addDaysToDateKey(keys[i - 1], 1));
  }
}

function labels(dates: { time: Date[]; dateKey: string[] }, tz: string, now: Date) {
  const todayKey = getDateKeyInTimezone(now, tz);
  return dates.dateKey.map(
    (key, i) => getRelativeDayLabel(key, todayKey) ?? formatDate(dates.time[i], tz),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('buildDailyDates – Berlin, end of summer time 2026-10-25', () => {
  const tz = 'Europe/Berlin';

  it('keeps every calendar day exactly once across the DST change', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-20T12:00:00+02:00'));

    // Open-Meteo keeps +7200 for the whole response
    const start = openMeteoStart('2026-10-20', 7200);
    const dates = buildDailyDates(start, 7200, 14, tz);

    // The old axis (start + i*86400) produced 2026-10-25 twice
    const naive = Array.from({ length: 14 }, (_, i) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date((start + i * DAY) * 1000)),
    );
    expect(naive.filter((k) => k === '2026-10-25')).toHaveLength(2);

    expect(dates.dateKey).toHaveLength(14);
    expect(dates.dateKey[0]).toBe('2026-10-20');
    expect(dates.dateKey[13]).toBe('2026-11-02');
    expectContiguous(dates.dateKey);
    expect(dates.dateKey.filter((k) => k === '2026-10-25')).toHaveLength(1);
    const idx25 = dates.dateKey.indexOf('2026-10-25');
    expect(dates.dateKey[idx25 + 1]).toBe('2026-10-26');

    // time[i] is the real local midnight (CEST before, CET after the change)
    expect(dates.time[5].toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(dates.time[6].toISOString()).toBe('2026-10-25T23:00:00.000Z');

    const l = labels(dates, tz, new Date());
    expect(l[0]).toBe('Heute');
    expect(l[1]).toBe('Morgen');
    expect(l[5]).toBe('So., 25. Okt.');
    expect(l[6]).toBe('Mo., 26. Okt.');
    expect(new Set(l).size).toBe(l.length);
  });

  it('day range of the DST day is 25 hours long', () => {
    const dates = buildDailyDates(openMeteoStart('2026-10-20', 7200), 7200, 14, tz);
    const data = { daily: dates, location: { timezone: tz } };
    const range = getDailyDayRange(data, 5)!;
    expect(range.end.getTime() + 1 - range.start.getTime()).toBe(25 * 3600_000);
  });

  it('hero day index after the change does not jump to the next day', () => {
    const dates = buildDailyDates(openMeteoStart('2026-10-20', 7200), 7200, 14, tz);
    const hourly: Date[] = [];
    for (let h = 0; h < 14 * 24; h++) {
      hourly.push(new Date((openMeteoStart('2026-10-20', 7200) + h * 3600) * 1000));
    }
    const data = {
      location: { timezone: tz },
      hourly: { time: hourly },
      daily: { ...dates, temperatureMax: null },
    } as unknown as WeatherData;

    // 2026-10-26 12:00 CET
    const noon = new Date('2026-10-26T12:00:00+01:00');
    const hourIdx = hourly.findIndex((t) => t.getTime() === noon.getTime());
    expect(hourIdx).toBeGreaterThan(0);
    expect(getSelectedDayIndex(data, hourIdx)).toBe(dates.dateKey.indexOf('2026-10-26'));

    // 00:30 CET on 2026-10-26 still belongs to the 26th, 23:30 on the 25th to the 25th
    const lateOn25 = new Date('2026-10-25T23:30:00+01:00');
    const idx25 = getCurrentSlotIndex(hourly, lateOn25);
    expect(getSelectedDayIndex(data, idx25)).toBe(dates.dateKey.indexOf('2026-10-25'));
  });
});

describe('buildDailyDates – Sydney, start of summer time 2026-10-04', () => {
  const tz = 'Australia/Sydney';

  it('index 0 is today in Sydney regardless of the process timezone', () => {
    vi.useFakeTimers();
    // 2026-10-04 07:00 in Sydney (AEDT), still 2026-10-03 in Europe and UTC
    vi.setSystemTime(new Date('2026-10-03T20:00:00Z'));

    const start = openMeteoStart('2026-10-04', 36000);
    const dates = buildDailyDates(start, 36000, 14, tz);

    expect(getDateKeyInTimezone(new Date(), tz)).toBe('2026-10-04');
    expect(dates.dateKey[0]).toBe('2026-10-04');
    expectContiguous(dates.dateKey);
    // Midnight before the change is AEST (+10), afterwards AEDT (+11)
    expect(dates.time[0].toISOString()).toBe('2026-10-03T14:00:00.000Z');
    expect(dates.time[1].toISOString()).toBe('2026-10-04T13:00:00.000Z');

    const l = labels(dates, tz, new Date());
    expect(l[0]).toBe('Heute');
    expect(l[1]).toBe('Morgen');
    expect(l[2]).toBe(formatDate(zonedMidnight('2026-10-06', tz), tz));
    expect(l[2]).toBe('Di., 6. Okt.');
  });
});

describe('buildDailyDates – New York, end of DST 2026-11-01', () => {
  const tz = 'America/New_York';

  it('keeps calendar days and today in New York late in the evening', () => {
    vi.useFakeTimers();
    // 2026-10-28 22:00 in New York = 2026-10-29 in Europe and UTC
    vi.setSystemTime(new Date('2026-10-29T02:00:00Z'));

    const start = openMeteoStart('2026-10-28', -14400);
    const dates = buildDailyDates(start, -14400, 14, tz);

    expect(dates.dateKey[0]).toBe('2026-10-28');
    expectContiguous(dates.dateKey);
    expect(dates.dateKey.filter((k) => k === '2026-11-01')).toHaveLength(1);
    expect(dates.time[dates.dateKey.indexOf('2026-11-02')].toISOString()).toBe(
      '2026-11-02T05:00:00.000Z',
    );

    const l = labels(dates, tz, new Date());
    expect(l[0]).toBe('Heute');
    expect(l[1]).toBe('Morgen');
    expect(l[4]).toBe('So., 1. Nov.');
  });
});

describe('buildDailyDates – Lord Howe, half-hour DST change 2026-10-04', () => {
  const tz = 'Australia/Lord_Howe';

  it('keeps midnight and makes the DST day 23.5 hours long', () => {
    const dates = buildDailyDates(openMeteoStart('2026-10-03', 37800), 37800, 5, tz);
    expectContiguous(dates.dateKey);
    // +10:30 before, +11:00 after the change at 02:00
    expect(dates.time[1].toISOString()).toBe('2026-10-03T13:30:00.000Z');
    expect(dates.time[2].toISOString()).toBe('2026-10-04T13:00:00.000Z');
    const range = getDailyDayRange({ daily: dates, location: { timezone: tz } }, 1)!;
    expect(range.end.getTime() + 1 - range.start.getTime()).toBe(23.5 * 3600_000);
  });
});

describe('zonedMidnight – midnight skipped by DST', () => {
  it('America/Santiago 2026-09-06 starts at 01:00 local time', () => {
    const tz = 'America/Santiago';
    expect(zonedMidnight('2026-09-06', tz).toISOString()).toBe('2026-09-06T04:00:00.000Z');
    expect(zonedMidnight('2026-09-05', tz).toISOString()).toBe('2026-09-05T04:00:00.000Z');
    expect(zonedMidnight('2026-09-07', tz).toISOString()).toBe('2026-09-07T03:00:00.000Z');
  });

  it('America/Santiago: unique days and weekdays, 23 h on the change day', () => {
    const tz = 'America/Santiago';
    const dates = buildDailyDates(openMeteoStart('2026-09-05', -14400), -14400, 4, tz);
    expect(dates.dateKey).toEqual(['2026-09-05', '2026-09-06', '2026-09-07', '2026-09-08']);
    expect(dates.time.map((t) => getDateKeyInTimezone(t, tz))).toEqual(dates.dateKey);
    expect(dates.time.map((t) => formatWeekdayShort(t, tz).replace('.', ''))).toEqual([
      'Sa',
      'So',
      'Mo',
      'Di',
    ]);

    const data = { daily: dates, location: { timezone: tz } };
    const hours = (i: number) => {
      const r = getDailyDayRange(data, i)!;
      return (r.end.getTime() + 1 - r.start.getTime()) / 3600_000;
    };
    expect(hours(0)).toBe(24);
    expect(hours(1)).toBe(23);
    expect(hours(2)).toBe(24);
  });

  it('America/Havana 2026-03-08 starts at 01:00 local time', () => {
    const tz = 'America/Havana';
    const start = zonedMidnight('2026-03-08', tz);
    expect(start.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(getDateKeyInTimezone(start, tz)).toBe('2026-03-08');
    expect(getHourInTimezone(start, tz)).toBe(1);
  });

  it('America/Santiago end of summer time (April 2026) gives a 25 h day', () => {
    const tz = 'America/Santiago';
    const dates = buildDailyDates(openMeteoStart('2026-04-03', -10800), -10800, 4, tz);
    expectContiguous(dates.dateKey);
    const idx = dates.dateKey.indexOf('2026-04-04');
    const r = getDailyDayRange({ daily: dates, location: { timezone: tz } }, idx)!;
    expect(r.start.toISOString()).toBe('2026-04-04T03:00:00.000Z');
    expect(r.end.getTime() + 1 - r.start.getTime()).toBe(25 * 3600_000);
  });
});

describe('buildEnsemblePlume – Open-Meteo wall times with a fixed offset', () => {
  type PlumeBuilder = {
    buildEnsemblePlume(
      hourly: Record<string, unknown>,
      utcOffsetSeconds?: number,
    ): { time: number[] } | undefined;
  };
  const build = (WeatherService as unknown as PlumeBuilder).buildEnsemblePlume.bind(WeatherService);

  /** Hourly local strings as Open-Meteo writes them: UTC + one fixed offset. */
  function wallTimes(firstLocal: string, utcOffsetSeconds: number, hours: number): string[] {
    const start = Date.parse(`${firstLocal}Z`);
    return Array.from({ length: hours }, (_, h) =>
      new Date(start + h * 3600_000).toISOString().slice(0, 16),
    );
  }

  function plumeTimes(time: string[], utcOffsetSeconds?: number): number[] {
    const hourly = { time, temperature_2m: time.map(() => 10) };
    return build(hourly, utcOffsetSeconds)!.time;
  }

  it('Sydney 2026-10-05T00:00 is 2026-10-04T13:00Z regardless of the process zone', () => {
    const [t] = plumeTimes(['2026-10-05T00:00'], 39600);
    expect(new Date(t * 1000).toISOString()).toBe('2026-10-04T13:00:00.000Z');
  });

  it.each([
    ['Australia/Sydney', '2026-10-03T00:00', 39600],
    ['Europe/Berlin', '2026-10-24T00:00', 7200],
  ])('%s: every hour across the DST change is unique and ascending', (tz, first, offset) => {
    const times = plumeTimes(wallTimes(first, offset, 72), offset);
    expect(times).toHaveLength(72);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBe(3600);
    // Day boundaries in the location zone come out once per calendar day
    const keys = new Set(times.map((t) => getDateKeyInTimezone(new Date(t * 1000), tz)));
    expect(keys.size).toBeGreaterThanOrEqual(3);
  });

  it('without an offset the browser-zone parsing stays as before', () => {
    const [t] = plumeTimes(['2026-10-05T00:00']);
    expect(t).toBe(Math.floor(new Date('2026-10-05T00:00').getTime() / 1000));
  });
});

describe('getCurrentSlotIndex', () => {
  const times = ['14:00', '15:00', '16:00'].map((h) => new Date(`2026-10-20T${h}:00Z`));

  it('returns the last slot with time <= now', () => {
    expect(getCurrentSlotIndex(times, new Date('2026-10-20T15:40:00Z'))).toBe(1);
    expect(getCurrentSlotIndex(times, new Date('2026-10-20T16:00:00Z'))).toBe(2);
    expect(getCurrentSlotIndex(times, new Date('2026-10-20T19:00:00Z'))).toBe(2);
  });

  it('clamps before the first slot and handles empty series', () => {
    expect(getCurrentSlotIndex(times, new Date('2026-10-20T10:00:00Z'))).toBe(0);
    expect(getCurrentSlotIndex([], new Date())).toBe(-1);
    expect(getCurrentSlotIndex(null, new Date())).toBe(-1);
  });

  it('uses the fake system time as default "now"', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-20T15:40:00Z'));
    expect(getCurrentSlotIndex(times)).toBe(1);
    const data = { hourly: { time: times } } as unknown as WeatherData;
    expect(resolveSelectedHourIndex(data, null)).toBe(1);
  });
});
