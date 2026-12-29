import { describe, expect, it } from 'vitest';
import { buildTodayHints, greetingFor, timeOfDayCelestial, timeOfDayScene } from './dashboardInsights';

const evening = new Date(2026, 9, 30, 19, 30);
const morning = new Date(2026, 9, 30, 9, 0);

describe('greetingFor', () => {
	it.each([
		[2, 'Gute Nacht'],
		[5, 'Guten Morgen'],
		[10, 'Guten Morgen'],
		[11, 'Guten Tag'],
		[17, 'Guten Tag'],
		[18, 'Guten Abend'],
		[23, 'Guten Abend']
	])('um %i Uhr', (hour, text) => {
		expect(greetingFor(hour)).toBe(text);
	});
});

describe('timeOfDayScene', () => {
	it('follows the day', () => {
		expect(timeOfDayScene(new Date(2026, 9, 30, 12, 0)).key).toBe('clear');
		expect(timeOfDayScene(new Date(2026, 9, 30, 7, 15)).key).toBe('dawn');
		expect(timeOfDayScene(new Date(2026, 9, 30, 18, 30)).key).toBe('golden');
		expect(timeOfDayScene(new Date(2026, 9, 30, 19, 20)).key).toBe('dusk');
		expect(timeOfDayScene(new Date(2026, 9, 30, 23, 0)).key).toBe('night');
	});
});

describe('timeOfDayCelestial', () => {
	it('puts the sun high at noon and the moon up at night', () => {
		const noon = timeOfDayCelestial(new Date(2026, 9, 30, 13, 0));
		expect(noon.body).toBe('sun');
		expect(noon.progress).toBeCloseTo(0.5, 5);
		expect(noon.altitude).toBeCloseTo(1, 5);

		const night = timeOfDayCelestial(new Date(2026, 9, 30, 1, 0));
		expect(night.body).toBe('moon');
		expect(night.progress).toBeCloseTo(0.5, 5);

		expect(timeOfDayCelestial(new Date(2026, 9, 30, 18, 30)).altitude).toBeLessThan(0.2);
	});
});

describe('buildTodayHints', () => {
	it('stays empty without data or without anything due', () => {
		expect(buildTodayHints(null, evening)).toEqual([]);
		expect(
			buildTodayHints(
				{
					consumption: { meter_count: 2, location_count: 1, days_since_last: 12 }
				},
				evening
			)
		).toEqual([]);
	});

	it('reminds of the meter reading after 30 days', () => {
		const hints = buildTodayHints({ consumption: { meter_count: 1, location_count: 1, days_since_last: 34 } }, morning);
		expect(hints.map((h) => h.detail)).toEqual(['Letzte Ablesung vor 34 Tagen']);
	});
});
