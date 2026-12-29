import { expect, it } from 'vitest';
import { clockTime, listOf } from './format';

it('joins like a sentence', () => {
	expect(listOf([])).toBe('');
	expect(listOf(['Wetter'])).toBe('Wetter');
	expect(listOf(['Wetter', 'Einkaufsliste'])).toBe('Wetter und Einkaufsliste');
	expect(listOf(['Wetter', 'Einkaufsliste', 'Crew'])).toBe('Wetter, Einkaufsliste und Crew');
});

it('says the time like a German clock', () => {
	expect(clockTime(new Date('2026-12-29T07:05:00Z'), 'Europe/Berlin')).toBe('08:05 Uhr');
});
