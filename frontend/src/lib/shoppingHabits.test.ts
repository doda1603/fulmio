import { describe, expect, it } from 'vitest';
import { NO_HABITS, dueItems, isOwnOrder, learnHabits, nameKey, parseHabits, rhythmLabel } from './shoppingHabits';
import type { ShoppingPurchaseEvent } from './shoppingListService';

const DAY = 86_400_000;
const MINUTE = 60_000;
const NOW = new Date('2026-12-22T12:00:00Z').getTime();

const event = (name: string, at: number, by = 'anna'): ShoppingPurchaseEvent => ({
	name,
	category: null,
	purchased_by: by,
	purchased_by_name: by,
	purchased_at: new Date(at).toISOString()
});

/** One trip: the items in the order they were checked off, two minutes apart. */
const trip = (names: string[], daysAgo: number, step = 2 * MINUTE, by = 'anna') =>
	names.map((name, i) => event(name, NOW - daysAgo * DAY + i * step, by));

const position = (aisles: string[], id: string) => aisles.indexOf(id);

// Frozen food first, then drinks, vegetables and milk last
const OUR_STORE = ['Tiefkühlpizza', 'Pommes', 'Cola', 'Wasser', 'Tomaten', 'Bananen', 'Milch', 'Joghurt'];

describe('walking order', () => {
	it('stays the usual one without purchases', () => {
		const habits = learnHabits([], NOW);
		expect(habits.aisles).toEqual(NO_HABITS.aisles);
		expect(isOwnOrder(habits.aisles)).toBe(false);
	});

	it('follows the order in which things are checked off', () => {
		const habits = learnHabits([1, 8, 15, 22].flatMap((days) => trip(OUR_STORE, days)), NOW);
		expect(habits.trips).toBe(4);
		expect(isOwnOrder(habits.aisles)).toBe(true);
		const learned = ['tiefkuehl', 'getraenke', 'obst', 'kuehlregal'].map((id) => position(habits.aisles, id));
		expect(learned).toEqual([...learned].sort((a, b) => a - b));
		// Every aisle is still there, once, and the rest at the end
		expect([...habits.aisles].sort()).toEqual([...NO_HABITS.aisles].sort());
		expect(habits.aisles.at(-1)).toBe('sonstiges');
	});

	it('leaves an aisle nobody was in next to its usual neighbour', () => {
		const { aisles } = learnHabits([1, 8, 15, 22].flatMap((days) => trip(OUR_STORE, days)), NOW);
		expect(aisles.slice(position(aisles, 'kuehlregal'))).toEqual(['kuehlregal', 'fleisch', 'vorrat', 'snacks', 'fruehstueck', 'sonstiges']);
		expect(position(aisles, 'backwaren')).toBe(position(aisles, 'obst') + 1);
	});

	it('needs more than two trips to leave the usual order', () => {
		expect(isOwnOrder(learnHabits([1, 8].flatMap((days) => trip(OUR_STORE, days)), NOW).aisles)).toBe(false);
	});

	it('does not turn around for one item fetched later', () => {
		const usual = ['Tomaten', 'Gurken', 'Brot', 'Milch', 'Butter', 'Bananen'];
		const habits = learnHabits([1, 8, 15, 22, 29].flatMap((days) => trip(usual, days)), NOW);
		expect(position(habits.aisles, 'obst')).toBeLessThan(position(habits.aisles, 'kuehlregal'));
	});

	it('ignores a list ticked off in one go at home', () => {
		const atHome = [1, 8, 15, 22, 29].flatMap((days) => trip(OUR_STORE, days, 1_500));
		expect(learnHabits(atHome, NOW).trips).toBe(0);
		const slowly = [1, 8, 15, 22, 29].flatMap((days) => trip(OUR_STORE, days, 6_000));
		expect(learnHabits(slowly, NOW).trips).toBe(0);
	});

	it('does not count the trip that is still going', () => {
		const before = [1, 8].flatMap((days) => trip(OUR_STORE, days));
		const current = trip(OUR_STORE, 30 / 1440);
		expect(learnHabits([...before, ...current], NOW).trips).toBe(2);
	});

	it('keeps the ways of two shoppers apart', () => {
		// Split up in the store: each one alone walks frozen food before vegetables
		const together = [1, 8, 15].flatMap((days) => [
			...trip(['Pommes', 'Tomaten', 'Gurken'], days, 3 * MINUTE, 'anna'),
			...trip(['Bananen', 'Milch', 'Butter'], days, 3 * MINUTE, 'ben')
		]);
		const { aisles, trips } = learnHabits(together, NOW);
		expect(trips).toBe(6);
		expect(position(aisles, 'tiefkuehl')).toBeLessThan(position(aisles, 'obst'));
		expect(position(aisles, 'obst')).toBeLessThan(position(aisles, 'kuehlregal'));
	});

	it('follows a move to another store', () => {
		const old = Array.from({ length: 20 }, (_, i) => trip([...OUR_STORE].reverse(), 400 + i * 7)).flat();
		const fresh = Array.from({ length: 8 }, (_, i) => trip(OUR_STORE, 1 + i * 7)).flat();
		const { aisles } = learnHabits([...old, ...fresh], NOW);
		expect(position(aisles, 'tiefkuehl')).toBeLessThan(position(aisles, 'kuehlregal'));
	});

	it('uses the aisle someone chose for an item', () => {
		const chosen = [1, 8, 15, 22].flatMap((days) =>
			trip(['Zeug', 'Tomaten', 'Gurken'], days).map((e) => (e.name === 'Zeug' ? { ...e, category: 'haushalt' } : e))
		);
		const { aisles } = learnHabits(chosen, NOW);
		expect(position(aisles, 'haushalt')).toBeLessThan(position(aisles, 'obst'));
	});
});

describe('due again', () => {
	const bought = (name: string, daysAgo: number) => ({ name, updated_at: new Date(NOW - daysAgo * DAY).toISOString() });
	const every = (name: string, days: number[]) => days.map((d) => event(name, NOW - d * DAY));
	const due = (events: ShoppingPurchaseEvent[], items: { name: string; updated_at: string }[]) =>
		dueItems(items, learnHabits(events, NOW).rhythms, NOW).map((entry) => entry.item.name);

	it('knows how often something is bought', () => {
		const { rhythms } = learnHabits(every('Milch', [21, 16, 11, 6]), NOW);
		expect(rhythms).toEqual([{ key: 'milch', days: 5, lastAt: NOW - 6 * DAY }]);
	});

	it('suggests it when the time has come, and a little before', () => {
		const events = every('Milch', [19, 14, 9, 4]);
		expect(due(events, [bought('Milch', 4)])).toEqual(['Milch']);
		expect(due(every('Milch', [18, 13, 8, 3]), [bought('milch', 3)])).toEqual([]);
	});

	it('leaves out what is not bought any more', () => {
		expect(due(every('Milch', [55, 50, 45, 40]), [bought('Milch', 40)])).toEqual([]);
	});

	it('needs three purchases and some regularity', () => {
		expect(learnHabits(every('Milch', [12, 6]), NOW).rhythms).toEqual([]);
		expect(learnHabits(every('Kerzen', [90, 88, 40, 39, 5]), NOW).rhythms).toEqual([]);
	});

	it('takes two purchases on one day as one', () => {
		const events = [...every('Brot', [14, 7]), event('Brot', NOW - 7 * DAY + 2 * 3_600_000, 'ben'), ...every('Brot', [0.5])];
		expect(learnHabits(events, NOW).rhythms[0].days).toBeCloseTo(6.7, 0);
	});

	it('forgives a holiday', () => {
		expect(learnHabits(every('Milch', [62, 55, 48, 20, 13, 6]), NOW).rhythms[0].days).toBe(7);
	});

	it('knows about a purchase after the habits were learned', () => {
		const events = every('Milch', [21, 16, 11, 6]);
		expect(due(events, [bought('Milch', 0.01)])).toEqual([]);
	});

	it('puts the most overdue first and respects the limit', () => {
		const events = [...every('Milch', [21, 16, 11, 6]), ...every('Kaffee', [51, 37, 23, 13]), ...every('Brot', [15, 12, 9, 6])];
		const items = [bought('Kaffee', 13), bought('Milch', 6), bought('Brot', 6)];
		expect(due(events, items)).toEqual(['Brot', 'Milch', 'Kaffee']);
		expect(dueItems(items, learnHabits(events, NOW).rhythms, NOW, 1)).toHaveLength(1);
	});

	it.each([
		[2, 'alle 2 Tage'],
		[5.4, 'alle 5 Tage'],
		[7, 'jede Woche'],
		[8, 'alle 8 Tage'],
		[13.6, 'alle 2 Wochen'],
		[17, 'alle 17 Tage'],
		[30, 'jeden Monat'],
		[60, 'alle 2 Monate']
	])('%s days: %s', (days, expected) => {
		expect(rhythmLabel(days)).toBe(expected);
	});
});

describe('stored copy', () => {
	it('comes back as it was', () => {
		const habits = learnHabits([1, 8, 15, 22].flatMap((days) => trip(OUR_STORE, days)), NOW);
		expect(parseHabits(JSON.parse(JSON.stringify(habits)))).toEqual(habits);
	});
	it('is dropped when the aisles do not fit any more', () => {
		expect(parseHabits(null)).toBeNull();
		expect(parseHabits({ aisles: ['obst'], trips: 1, rhythms: [] })).toBeNull();
		expect(parseHabits({ ...NO_HABITS, aisles: NO_HABITS.aisles.map(() => 'obst') })).toBeNull();
	});
	it('compares names without case', () => {
		expect(nameKey(' Äpfel ')).toBe('äpfel');
	});
});
