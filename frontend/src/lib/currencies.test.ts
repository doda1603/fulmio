import { beforeEach, describe, expect, it } from 'vitest';
import { currencyFlag, currencyLabel, readLastPair, rememberLastPair, searchCurrencies } from './currencies';

describe('currencies', () => {
	it('finds by code and by name', () => {
		expect(searchCurrencies('krone').map((c) => c.code)).toEqual(['DKK', 'NOK', 'SEK', 'ISK']);
		expect(searchCurrencies('us').map((c) => c.code)).toContain('USD');
		expect(searchCurrencies('')).toHaveLength(14);
	});

	it('has an answer for unknown codes', () => {
		expect(currencyLabel('XXX')).toBe('XXX');
		expect(currencyFlag('XXX')).toBe('💱');
	});
});

describe('last pair', () => {
	beforeEach(() => localStorage.clear());

	it('is kept per account', () => {
		rememberLastPair('a', { base: 'CHF', quote: 'EUR' });
		expect(readLastPair('a')).toEqual({ base: 'CHF', quote: 'EUR' });
		expect(readLastPair('b')).toBeNull();
	});

	it('ignores what is broken or no longer on offer', () => {
		localStorage.setItem('fx:last:a', '{kaputt');
		expect(readLastPair('a')).toBeNull();
		localStorage.setItem('fx:last:a', '{"base":"DEM","quote":"EUR"}');
		expect(readLastPair('a')).toBeNull();
	});
});
