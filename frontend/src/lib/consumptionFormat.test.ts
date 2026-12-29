import { describe, expect, it } from 'vitest';
import { daysSince, parseDecimal, relativeDay } from './consumptionFormat';

describe('parseDecimal', () => {
    it.each([
        ['12345,6', 12345.6],
        ['12.345,6', 12345.6],
        ['12345.6', 12345.6],
        ['12 345,6', 12345.6],
        ['12.345', 12345],
        ['1.5', 1.5],
        ['0', 0],
        [',5', 0.5],
        ['1,234.5', 1234.5],
    ])('%s → %d', (raw, expected) => {
        expect(parseDecimal(raw)).toBe(expected);
    });

    it.each(['', '  ', 'abc', '12,3,4', '1e5'])('rejects %j', (raw) => {
        expect(parseDecimal(raw)).toBeNull();
    });
});

describe('relative dates', () => {
    const today = new Date(2026, 9, 28, 9, 0);

    it('counts calendar days', () => {
        expect(daysSince('2026-10-28', today)).toBe(0);
        expect(daysSince('2026-10-27T00:00:00Z', today)).toBe(1);
        expect(daysSince('2026-10-01', today)).toBe(27);
    });

    it('phrases them', () => {
        expect(relativeDay('2026-10-28', today)).toBe('heute');
        expect(relativeDay('2026-10-27', today)).toBe('gestern');
        expect(relativeDay('2026-10-20', today)).toBe('vor 8 Tagen');
        expect(relativeDay('2026-09-28', today)).toBe('vor 4 Wochen');
        expect(relativeDay('2026-06-28', today)).toBe('vor 4 Monaten');
    });
});
