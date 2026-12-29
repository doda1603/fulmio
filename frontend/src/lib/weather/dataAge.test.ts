import { describe, expect, it } from 'vitest';
import { dataAgeLabel, fetchedAtLabel } from './dataAge';

const now = new Date(2026, 11, 22, 7, 45);
const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).getTime();

describe('dataAgeLabel', () => {
  it('nennt frische Daten in Minuten', () => {
    expect(dataAgeLabel(now.getTime() - 20_000, now)).toBe('gerade eben');
    expect(dataAgeLabel(at(22, 7, 33), now)).toBe('vor 12 Min.');
  });

  it('nennt ab einer Stunde die Uhrzeit, an anderen Tagen mit Tag', () => {
    expect(dataAgeLabel(at(22, 6, 5), now)).toBe('06:05');
    expect(dataAgeLabel(at(21, 22, 10), now)).toBe('gestern, 22:10');
    expect(dataAgeLabel(at(20, 22, 10), now)).toBe('20.12., 22:10');
  });

  it('ist leer ohne Zeitpunkt', () => {
    expect(dataAgeLabel(null, now)).toBe('');
    expect(fetchedAtLabel(undefined, now)).toBe('');
  });
});
