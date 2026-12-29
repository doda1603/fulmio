import { describe, expect, it } from 'vitest';
import { daysSince, parseDecimal, periodLabel, relativeDay } from './consumptionFormat';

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

describe('parseDecimal in English', () => {
	it.each([
		['12345.6', 12345.6],
		['12,345.6', 12345.6],
		['12,345', 12345],
		['1,234,567', 1234567],
		['12.345', 12.345],
		['12345,6', 12345.6],
		['0.32', 0.32],
		['abc', null]
	])('%s', (raw, value) => {
		expect(parseDecimal(raw, '.')).toBe(value);
	});

	it('keeps thousands apart from decimals in German', () => {
		expect(parseDecimal('12.345')).toBe(12345);
		expect(parseDecimal('12,345')).toBe(12.345);
	});
});

it('keeps the names of the server in German', () => {
	expect(['KW 50', 'Dez 26', 'Mär', 'Mai 2026'].map(periodLabel)).toEqual(['KW 50', 'Dez 26', 'Mär', 'Mai 2026']);
});
