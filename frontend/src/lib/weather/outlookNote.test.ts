import { describe, expect, it, vi } from 'vitest';
import {
  climateDelta,
  climateSentence,
  dayHighShifts,
  fetchDayHighShifts,
  noteDay,
  shiftSentence,
  type NoteDay,
} from './outlookNote';
import type { WeatherData } from './types';

const TZ = 'Europe/Berlin';
const today: NoteDay = { dateKey: '2026-12-22', tomorrow: false };
const tomorrow: NoteDay = { dateKey: '2026-12-23', tomorrow: true };
// 4 degrees all year
const normal = { c: [4, 0, 0, 0, 0, 0, 0] };

function dataFrom(startIso: string, temperatures: number[]): WeatherData {
  const start = Date.parse(startIso);
  return {
    location: { timezone: TZ },
    hourly: {
      time: temperatures.map((_, i) => new Date(start + i * 3600_000)),
      temperature: Float32Array.from(temperatures),
    },
  } as unknown as WeatherData;
}

describe('noteDay', () => {
  it('nimmt ab 18 Uhr Ortszeit den nächsten Tag', () => {
    expect(noteDay(new Date('2026-12-22T16:59:00Z'), TZ)).toEqual(today);
    expect(noteDay(new Date('2026-12-22T17:00:00Z'), TZ)).toEqual(tomorrow);
    expect(noteDay(new Date('2026-12-31T20:00:00Z'), TZ).dateKey).toBe('2027-01-01');
  });
});

describe('climateDelta', () => {
  const day = Array.from({ length: 24 }, (_, i) => (i < 12 ? 7 : 11));

  it('vergleicht das Mittel des Kalendertags', () => {
    const data = dataFrom('2026-12-21T23:00:00Z', [...day, ...Array(24).fill(30)]);
    expect(climateDelta(data, '2026-12-22', normal)).toBeCloseTo(5);
  });

  it('sagt nichts ohne vollen Tag', () => {
    expect(climateDelta(dataFrom('2026-12-22T11:00:00Z', day.slice(12)), '2026-12-22', normal)).toBeNull();
    expect(climateDelta(dataFrom('2026-12-21T23:00:00Z', day.map(() => NaN)), '2026-12-22', normal)).toBeNull();
  });
});

describe('climateSentence', () => {
  it('nennt Richtung, Tag und Jahreszeit', () => {
    expect(climateSentence(5.2, today)).toBe('Heute ist es 5 Grad wärmer, als es hier Ende Dezember üblich ist.');
    expect(climateSentence(-3.6, { dateKey: '2026-03-05', tomorrow: true })).toBe(
      'Morgen wird es 4 Grad kälter, als es hier Anfang März üblich ist.',
    );
  });

  it('schweigt bei kleinen Unterschieden', () => {
    expect(climateSentence(2.9, today)).toBeNull();
    expect(climateSentence(null, today)).toBeNull();
  });
});

describe('geänderte Prognose', () => {
  const start = Date.parse('2026-12-21T23:00:00Z') / 1000;
  const times = Array.from({ length: 48 }, (_, i) => start + i * 3600);

  it('vergleicht die Höchstwerte beider Läufe je Kalendertag', () => {
    const now = times.map((_, i) => (i === 14 ? 6 : i === 38 ? 9 : 2));
    const before = times.map((_, i) => (i === 12 ? 9 : i === 38 ? 9.5 : 2));
    const shifts = dayHighShifts(times, now, before, TZ);
    expect(shifts.get('2026-12-22')).toEqual({ now: 6, before: 9 });
    expect(shiftSentence(shifts.get('2026-12-22'), today)).toBe('Die Prognose für heute wurde um 3 Grad gesenkt.');
    expect(shiftSentence(shifts.get('2026-12-23'), tomorrow)).toBeNull();
  });

  it('lässt Tage weg, für die der vorige Lauf nicht reicht', () => {
    const now = times.map(() => 5);
    const before = times.map((_, i) => (i < 30 ? 1 : null));
    const shifts = dayHighShifts(times, now, before, TZ);
    expect([...shifts.keys()]).toEqual(['2026-12-22']);
    expect(shiftSentence(shifts.get('2026-12-22'), today)).toBe('Die Prognose für heute wurde um 4 Grad angehoben.');
    expect(shiftSentence(shifts.get('2026-12-23'), tomorrow)).toBeNull();
  });

  it('teilt gleichzeitige Abrufe und gibt bei Fehlern null zurück', async () => {
    const ok = vi.fn(async () =>
      new Response(
        JSON.stringify({
          hourly: { time: times, temperature_2m: times.map(() => 5), temperature_2m_previous_day1: times.map(() => 1) },
        }),
      ),
    ) as unknown as typeof fetch;
    const [a, b] = await Promise.all([fetchDayHighShifts(48, 7.8, TZ, ok), fetchDayHighShifts(48, 7.8, TZ, ok)]);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(a?.get('2026-12-22')).toEqual({ now: 5, before: 1 });
    expect(b).toBe(a);
    const down = vi.fn(async () => new Response('', { status: 429 })) as unknown as typeof fetch;
    expect(await fetchDayHighShifts(48, 7.8, TZ, down)).toBeNull();
  });
});
