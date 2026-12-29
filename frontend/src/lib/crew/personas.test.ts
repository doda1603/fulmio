import { describe, expect, it } from 'vitest';
import { MAX_PERSONA, PERSONA_IDEAS, scheduleLabel } from './personas';

describe('Personas und Aufträge', () => {
	it('nennt den Termin in Worten', () => {
		expect(scheduleLabel(127, '08:00', '')).toBe('Jeden Tag um 08:00 Uhr');
		expect(scheduleLabel(31, '07:30', '')).toBe('Werktags um 07:30 Uhr');
		expect(scheduleLabel(1 | 64, '18:00', '')).toBe('Immer Mo, So um 18:00 Uhr');
		expect(scheduleLabel(0, '09:15', '2027-01-05')).toBe('Am 5. Januar 2027 um 09:15 Uhr');
		expect(scheduleLabel(0, '09:15', '')).toBe('Noch kein Datum');
	});

	it('hat nur Vorlagen, die der Server annimmt', () => {
		for (const idea of PERSONA_IDEAS) expect(idea.text.length).toBeLessThan(MAX_PERSONA);
	});
});
