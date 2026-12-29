import { describe, expect, it } from 'vitest';
import type { ShoppingPurchaseEvent } from './shoppingListService';
import {
	BADGE_POINTS,
	POINTS_PER_ITEM,
	computeShopperStats,
	itemsSince,
	levelFor,
	periodStart,
	pointsSince,
	rewardBetween,
	topItems,
	weeklyActivity
} from './shoppingGamification';

// Wednesday, 28 Oct 2026, local time
const NOW = new Date(2026, 9, 28, 12, 0).getTime();

function at(day: number, hour: number, minute = 0): string {
	return new Date(2026, 9, day, hour, minute).toISOString();
}

function buy(name: string, time: string, user = 'anna', category: string | null = null): ShoppingPurchaseEvent {
	return { name, category, purchased_by: user, purchased_by_name: user === 'anna' ? 'Anna' : 'Ben', purchased_at: time };
}

/** count purchases one minute apart, starting at the given time */
function trip(count: number, day: number, hour: number, user = 'anna'): ShoppingPurchaseEvent[] {
	return Array.from({ length: count }, (_, i) => buy(`Artikel ${i}`, at(day, hour, i), user));
}

const badgeIds = (events: ShoppingPurchaseEvent[]) => computeShopperStats(events, NOW)[0].badges.map((b) => b.badge.id);

describe('computeShopperStats', () => {
	it('gives points per item plus the first-purchase badge', () => {
		const [anna] = computeShopperStats([buy('Milch', at(28, 10))], NOW);
		expect(anna.items).toBe(1);
		expect(anna.points).toBe(POINTS_PER_ITEM + BADGE_POINTS);
		expect(anna.name).toBe('Anna');
	});

	it('adds trip bonuses at 5 and 10 items', () => {
		const five = computeShopperStats(trip(5, 28, 10), NOW)[0];
		const ten = computeShopperStats(trip(10, 28, 10), NOW)[0];
		expect(five.points).toBe(5 * POINTS_PER_ITEM + 20 + BADGE_POINTS);
		// 10 items in 9 minutes also earns the speed badge
		expect(ten.points).toBe(10 * POINTS_PER_ITEM + 20 + 30 + 2 * BADGE_POINTS);
		expect(ten.tripItems).toBe(10);
	});

	it('splits trips after an hour without purchases', () => {
		const [anna] = computeShopperStats([...trip(3, 27, 10), ...trip(3, 27, 15)], NOW);
		expect(anna.trips).toBe(2);
		expect(anna.tripItems).toBe(3);
	});

	it('awards time and size badges', () => {
		expect(badgeIds([buy('Brot', at(28, 7))])).toContain('early');
		expect(badgeIds([buy('Brot', at(28, 22))])).toContain('night');
		expect(badgeIds([buy('Brot', at(28, 12))])).not.toContain('early');
		expect(badgeIds(trip(15, 28, 10))).toContain('bigTrip');
	});

	it('uses the category of the item or guesses it from the name', () => {
		const veggies = Array.from({ length: 50 }, (_, i) => buy('Tomaten', at(1 + (i % 27), 10, i)));
		expect(badgeIds(veggies)).toContain('veggie');
	});

	it('keeps a weekly streak alive only while it is not broken', () => {
		const weekly = [at(7, 10), at(14, 10), at(21, 10), at(28, 10)].map((t) => buy('Milch', t));
		const [anna] = computeShopperStats(weekly, NOW);
		expect(anna.streak).toBe(4);
		expect(anna.badges.map((b) => b.badge.id)).toContain('streak');

		const old = computeShopperStats([buy('Milch', at(7, 10))], NOW)[0];
		expect(old.streak).toBe(0);
	});

	it('ranks shoppers by points', () => {
		const stats = computeShopperStats([...trip(2, 28, 10, 'anna'), ...trip(6, 28, 11, 'ben')], NOW);
		expect(stats.map((s) => s.userId)).toEqual(['ben', 'anna']);
	});
});

describe('periods', () => {
	it('counts only points and items inside the period', () => {
		const [anna] = computeShopperStats([buy('Milch', at(20, 10)), buy('Brot', at(27, 10))], NOW);
		const week = periodStart('week', NOW);
		expect(new Date(week).getDay()).toBe(1);
		expect(itemsSince(anna, week)).toBe(1);
		expect(pointsSince(anna, week)).toBe(POINTS_PER_ITEM);
		expect(itemsSince(anna, periodStart('month', NOW))).toBe(2);
	});
});

describe('levelFor', () => {
	it.each([
		[0, 1],
		[99, 1],
		[100, 2],
		[650, 4],
		[100_000, 10]
	])('%i points are level %i', (points, level) => {
		expect(levelFor(points).level).toBe(level);
	});

	it('reports the progress to the next level', () => {
		expect(levelFor(200).progress).toBeCloseTo(0.5);
		expect(levelFor(100_000).next).toBeNull();
	});
});

describe('rewardBetween', () => {
	it('reports points, new badges and a level-up', () => {
		const events = trip(4, 28, 10);
		const before = computeShopperStats(events, NOW)[0];
		const after = computeShopperStats([...events, buy('Käse', at(28, 10, 5))], NOW)[0];
		const reward = rewardBetween(before, after);
		expect(reward.points).toBe(POINTS_PER_ITEM + 20);
		expect(reward.badges).toEqual([]);
		expect(reward.levelUp?.level).toBe(2);
	});

	it('treats the very first purchase as a new badge', () => {
		const after = computeShopperStats([buy('Milch', at(28, 10))], NOW)[0];
		expect(rewardBetween(undefined, after).badges.map((b) => b.id)).toEqual(['first']);
	});
});

describe('topItems and weeklyActivity', () => {
	it('groups items by name regardless of case', () => {
		const events = [buy('Milch', at(28, 9)), buy('milch', at(27, 9)), buy('Brot', at(27, 9))];
		expect(topItems(events, 0)).toEqual([
			{ name: 'Milch', count: 2 },
			{ name: 'Brot', count: 1 }
		]);
	});

	it('buckets purchases into weeks, oldest first', () => {
		const events = [buy('Milch', at(28, 9)), buy('Brot', at(20, 9), 'ben'), buy('Alt', at(1, 9))];
		const weeks = weeklyActivity(events, 2, NOW);
		expect(weeks.map((w) => w.total)).toEqual([1, 1]);
		expect(weeks[0].counts.get('ben')).toBe(1);
	});
});
