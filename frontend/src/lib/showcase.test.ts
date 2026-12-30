import { describe, expect, it } from 'vitest';
import { timeOfDayCelestial, timeOfDayScene } from './dashboardInsights';
import { SELECTABLE_MODULES } from './moduleCatalog';
import { besides, scenesFor, sceneTime, tourOn, type ShowState } from './showcase';

const all = scenesFor(null);

describe('scenesFor', () => {
	it('shows the four it is all about, Crew first', () => {
		expect(all).toEqual(['crew', 'weather', 'shopping_list', 'finance_plan']);
	});

	it('knows a module for each of them', () => {
		const keys = SELECTABLE_MODULES.map((mod) => mod.key);
		expect(all.filter((scene) => !keys.includes(scene))).toEqual([]);
	});

	it('names nothing an invite does not grant', () => {
		expect(scenesFor(['finance_plan', 'weather', 'forex'])).toEqual(['weather', 'finance_plan']);
		expect(scenesFor(['forex'])).toEqual([]);
		expect(scenesFor([])).toEqual([]);
	});
});

describe('sceneTime', () => {
	const today = new Date(2026, 11, 30, 3, 17, 42);
	const sky = (scene: (typeof all)[number]) => timeOfDayScene(sceneTime(scene, today)).key;

	it('has a sky of its own for every scene, whatever the clock says', () => {
		expect(all.map(sky)).toEqual(['golden', 'dawn', 'clear', 'night']);
	});

	it('has the sun up by day and the moon at night', () => {
		expect(all.map((scene) => timeOfDayCelestial(sceneTime(scene, today)).body)).toEqual(['sun', 'sun', 'sun', 'moon']);
	});

	it('leaves the date it was given alone', () => {
		sceneTime('crew', today);
		expect(today).toEqual(new Date(2026, 11, 30, 3, 17, 42));
	});
});

describe('besides', () => {
	it('goes around both ends', () => {
		expect(besides(all, 'crew', 1)).toBe('weather');
		expect(besides(all, 'finance_plan', 1)).toBe('crew');
		expect(besides(all, 'crew', -1)).toBe('finance_plan');
		expect(besides(['weather'], 'weather', 1)).toBe('weather');
	});
});

describe('tourOn', () => {
	it('passes every scene once and ends where it began', () => {
		const seen: ShowState[] = [{ at: 'crew', touring: true }];
		while (seen.at(-1)!.touring && seen.length < 20) seen.push(tourOn(all, seen.at(-1)!));
		expect(seen.map((state) => state.at)).toEqual([...all, 'crew']);
	});

	it('is over at once with a single scene', () => {
		expect(tourOn(['weather'], { at: 'weather', touring: true })).toEqual({ at: 'weather', touring: false });
	});
});
