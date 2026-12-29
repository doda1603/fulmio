import { describe, expect, it } from 'vitest';
import {
  findTideExtrema,
  formatTideDayHeading,
  formatTideClockTime,
  groupTideEventsByDay,
  startOfLocalDay,
  type TideEvent,
} from './marineService';

function event(at: string, type: 'high' | 'low', heightM = 1): TideEvent {
  return { type, time: new Date(at), heightM };
}

describe('formatTideDayHeading', () => {
  const now = new Date('2026-05-30T14:00:00');

  it('labels today and tomorrow', () => {
    expect(formatTideDayHeading(new Date('2026-05-30T08:00:00'), now)).toBe('Heute');
    expect(formatTideDayHeading(new Date('2026-05-31T08:00:00'), now)).toBe('Morgen');
  });

  it('labels later days with weekday and date', () => {
    const label = formatTideDayHeading(new Date('2026-06-02T08:00:00'), now);
    expect(label).toMatch(/Di/);
    expect(label).toMatch(/02/);
  });
});

describe('formatTideClockTime', () => {
  it('formats time only', () => {
    const s = formatTideClockTime(new Date('2026-05-30T06:45:00'));
    expect(s).toMatch(/06:45/);
  });
});

function syntheticSemidiurnalHours(hours: number): { times: Date[]; heightsM: number[] } {
  const times: Date[] = [];
  const heightsM: number[] = [];
  const periodH = 12.42;
  const start = new Date('2026-05-30T00:00:00');
  for (let i = 0; i < hours; i++) {
    const t = new Date(start);
    t.setHours(start.getHours() + i);
    times.push(t);
    heightsM.push(1.2 * Math.sin((2 * Math.PI * i) / periodH));
  }
  return { times, heightsM };
}

function syntheticFlatNoisyHours(hours: number): { times: Date[]; heightsM: number[] } {
  const times: Date[] = [];
  const heightsM: number[] = [];
  const periodH = 12.42;
  const start = new Date('2026-05-30T00:00:00');
  for (let i = 0; i < hours; i++) {
    const t = new Date(start);
    t.setHours(start.getHours() + i);
    times.push(t);
    const base = 0.04 * Math.sin((2 * Math.PI * i) / periodH);
    const noise =
      (i % 3 === 0 ? 0.012 : 0) -
      (i % 5 === 0 ? 0.01 : 0) +
      (i % 7 === 2 ? 0.008 : 0);
    heightsM.push(0.1 + base + noise);
  }
  return { times, heightsM };
}

const MIN_GAP_MS = 90 * 60 * 1000;
const OPPOSITE_COLLISION_MS = 45 * 60 * 1000;

function assertExtremaQuality(extrema: TideEvent[]): void {
  for (let i = 1; i < extrema.length; i++) {
    expect(extrema[i].type).not.toBe(extrema[i - 1].type);
    const gap = extrema[i].time.getTime() - extrema[i - 1].time.getTime();
    expect(gap).toBeGreaterThanOrEqual(MIN_GAP_MS - 1000);
  }

  for (let i = 0; i < extrema.length; i++) {
    for (let j = i + 1; j < extrema.length; j++) {
      const gap = Math.abs(extrema[i].time.getTime() - extrema[j].time.getTime());
      if (extrema[i].type !== extrema[j].type && gap < OPPOSITE_COLLISION_MS) {
        expect(formatTideClockTime(extrema[i].time)).not.toBe(
          formatTideClockTime(extrema[j].time)
        );
      }
    }
  }
}

describe('findTideExtrema', () => {
  it('detects about four extrema per day on semidiurnal signal', () => {
    const { times, heightsM } = syntheticSemidiurnalHours(7 * 24);
    const extrema = findTideExtrema(times, heightsM);
    const perDay = extrema.length / 7;

    expect(extrema.length).toBeGreaterThanOrEqual(24);
    expect(perDay).toBeGreaterThanOrEqual(3.2);
    expect(perDay).toBeLessThanOrEqual(5);

    assertExtremaQuality(extrema);
  });

  it('keeps alternating extrema with minimum gap on flat noisy coast signal', () => {
    const { times, heightsM } = syntheticFlatNoisyHours(7 * 24);
    const extrema = findTideExtrema(times, heightsM);

    expect(extrema.length).toBeGreaterThan(0);
    assertExtremaQuality(extrema);
  });

  it('does not pair opposite types at the same clock minute', () => {
    const { times, heightsM } = syntheticFlatNoisyHours(7 * 24);
    const extrema = findTideExtrema(times, heightsM);

    for (let i = 0; i < extrema.length; i++) {
      for (let j = i + 1; j < extrema.length; j++) {
        if (extrema[i].type === extrema[j].type) continue;
        const sameMinute =
          formatTideClockTime(extrema[i].time) === formatTideClockTime(extrema[j].time);
        expect(sameMinute).toBe(false);
      }
    }
  });
});

describe('groupTideEventsByDay', () => {
  const now = new Date('2026-05-30T12:00:00');

  it('includes all events from start of today through 7 days', () => {
    const events: TideEvent[] = [
      event('2026-05-30T04:00:00', 'low'),
      event('2026-05-30T10:30:00', 'high'),
      event('2026-05-30T16:45:00', 'low'),
      event('2026-05-30T23:00:00', 'high'),
    ];
    for (let i = 1; i < 7; i++) {
      const d = new Date(2026, 4, 30 + i, 10, 0, 0);
      events.push({ type: i % 2 === 0 ? 'high' : 'low', time: d, heightM: 1 });
    }

    const groups = groupTideEventsByDay(events, { now, dayCount: 7 });

    expect(groups).toHaveLength(7);
    expect(groups[0].heading).toBe('Heute');
    expect(groups[0].events).toHaveLength(4);
    expect(groups[1].heading).toBe('Morgen');
    expect(groups[groups.length - 1].dayStart.getDate()).toBe(5);
  });

  it('excludes events before today and on or after day 8', () => {
    const events: TideEvent[] = [
      event('2026-05-29T22:00:00', 'high'),
      event('2026-05-30T10:00:00', 'high'),
      event('2026-06-06T10:00:00', 'high'),
    ];

    const groups = groupTideEventsByDay(events, { now, dayCount: 7 });
    const flat = groups.flatMap((g) => g.events);

    expect(flat).toHaveLength(1);
    expect(flat[0].time.getDate()).toBe(30);
  });

  it('sorts events within each day by time', () => {
    const events: TideEvent[] = [
      event('2026-05-30T18:00:00', 'low'),
      event('2026-05-30T06:00:00', 'high'),
      event('2026-05-30T12:00:00', 'low'),
    ];

    const groups = groupTideEventsByDay(events, { now, dayCount: 7 });
    const times = groups[0].events.map((e) => e.time.getHours());

    expect(times).toEqual([6, 12, 18]);
  });

  it('uses startOfLocalDay for window start', () => {
    const midnight = startOfLocalDay(now);
    expect(midnight.getHours()).toBe(0);
    expect(midnight.getMinutes()).toBe(0);
  });
});

describe('tide times in the location timezone', () => {
  it('groups and labels by the calendar day of the given zone', () => {
    // 2026-10-03 20:00 UTC = 2026-10-04 07:00 in Sydney
    const now = new Date('2026-10-03T20:00:00Z');
    const events: TideEvent[] = [
      { type: 'high', time: new Date('2026-10-03T22:00:00Z'), heightM: 1 }, // 04.10. 09:00
      { type: 'low', time: new Date('2026-10-04T14:30:00Z'), heightM: 0 }, // 05.10. 01:30
    ];
    const groups = groupTideEventsByDay(events, {
      now,
      dayCount: 3,
      timeZone: 'Australia/Sydney',
    });
    expect(groups.map((g) => g.heading)).toEqual(['Heute', 'Morgen']);
    expect(groups[0].dayStart.toISOString()).toBe('2026-10-03T14:00:00.000Z');
    expect(formatTideClockTime(events[1].time, 'Australia/Sydney')).toBe('01:30');
  });
});
