/**
 * Points, levels and badges for the shopping list. Everything is derived from the purchase log,
 * so the rules can be changed here without touching stored data.
 */
import { t } from '@lingui/core/macro';
import { locale } from './i18n/language';
import type { IconName } from './icons/glyphs';
import type { ShoppingPurchaseEvent } from './shoppingListService';
import { FALLBACK_CATEGORY_ID, categoryIdFor, getCategory } from './shoppingCategories';

export const POINTS_PER_ITEM = 10;
export const BADGE_POINTS = 50;
/** Purchases closer together than this count as one shopping trip. */
export const TRIP_GAP_MS = 60 * 60_000;
/** Bonus once a trip reaches the number of items; the bonuses add up. */
export const TRIP_BONUSES = [
	{ items: 5, points: 20 },
	{ items: 10, points: 30 }
];

export const LEVELS = [
	{ min: 0, title: t`Einkaufs-Neuling` },
	{ min: 100, title: t`Korbträger` },
	{ min: 300, title: t`Wagenschieber` },
	{ min: 600, title: t`Regal-Kenner` },
	{ min: 1000, title: t`Angebots-Jäger` },
	{ min: 1600, title: t`Kassen-Profi` },
	{ min: 2500, title: t`Vorrats-Meister` },
	{ min: 4000, title: t`Markt-Stratege` },
	{ min: 6000, title: t`Einkaufs-Held` },
	{ min: 9000, title: t`Einkaufs-Legende` }
];

export interface Badge {
	id: string;
	emoji: string;
	label: string;
	description: string;
}

interface ShopperState {
	items: number;
	trips: number;
	tripItems: number;
	tripStart: number;
	categoryCounts: Map<string, number>;
	/** Weeks in a row with a purchase, up to the current event. */
	streak: number;
}

interface BadgeRule extends Badge {
	earned: (state: ShopperState, at: Date) => boolean;
}

const BADGE_RULES: BadgeRule[] = [
	{ id: 'first', emoji: '🛒', label: t`Erster Einkauf`, description: t`Den ersten Artikel abgehakt`, earned: (s) => s.items >= 1 },
	{ id: 'regular', emoji: '🧾', label: t`Stammkunde`, description: t`10 Einkäufe erledigt`, earned: (s) => s.trips >= 10 },
	{ id: 'hundred', emoji: '💯', label: t`Hunderter`, description: t`100 Artikel gekauft`, earned: (s) => s.items >= 100 },
	{ id: 'pro', emoji: '🏅', label: t`Einkaufsprofi`, description: t`500 Artikel gekauft`, earned: (s) => s.items >= 500 },
	{ id: 'bigTrip', emoji: '🧺', label: t`Großeinkauf`, description: t`15 Artikel in einem Einkauf`, earned: (s) => s.tripItems >= 15 },
	{
		id: 'speed',
		emoji: '⚡',
		label: t`Blitzeinkauf`,
		description: t`10 Artikel in unter 15 Minuten`,
		earned: (s, at) => s.tripItems >= 10 && at.getTime() - s.tripStart <= 15 * 60_000
	},
	{ id: 'early', emoji: '🌅', label: t`Frühaufsteher`, description: t`Vor 8 Uhr eingekauft`, earned: (_, at) => at.getHours() >= 4 && at.getHours() < 8 },
	{ id: 'night', emoji: '🦉', label: t`Nachteule`, description: t`Ab 21 Uhr eingekauft`, earned: (_, at) => at.getHours() >= 21 },
	{ id: 'streak', emoji: '🔥', label: t`Dranbleiber`, description: t`4 Wochen in Folge eingekauft`, earned: (s) => s.streak >= 4 },
	{ id: 'veggie', emoji: '🥦', label: t`Vitaminbombe`, description: t`50-mal Obst & Gemüse`, earned: (s) => (s.categoryCounts.get('obst') ?? 0) >= 50 },
	{
		id: 'allrounder',
		emoji: '🧭',
		label: t`Allrounder`,
		description: t`Artikel aus 8 Bereichen gekauft`,
		earned: (s) => [...s.categoryCounts.keys()].filter((id) => id !== FALLBACK_CATEGORY_ID).length >= 8
	}
];

export const BADGES: Badge[] = BADGE_RULES.map(({ id, emoji, label, description }) => ({ id, emoji, label, description }));

export interface LevelInfo {
	level: number;
	title: string;
	min: number;
	/** Points needed for the next level, null at the top. */
	next: number | null;
	/** 0..1 on the way to the next level. */
	progress: number;
}

export interface PointEntry {
	at: number;
	points: number;
	reason: 'item' | 'trip' | 'badge';
	badge?: Badge;
}

export interface ShopperStats {
	userId: string;
	name: string;
	points: number;
	items: number;
	trips: number;
	level: LevelInfo;
	badges: { badge: Badge; at: number }[];
	/** Weeks in a row with a purchase; 0 once a whole week was skipped. */
	streak: number;
	/** Start, items and points of the latest trip. */
	tripStart: number;
	tripItems: number;
	tripPoints: number;
	lastAt: number;
	entries: PointEntry[];
}

export type StatsPeriod = 'week' | 'month' | 'all';

export function levelFor(points: number): LevelInfo {
	let index = 0;
	while (index + 1 < LEVELS.length && points >= LEVELS[index + 1].min) index += 1;
	const current = LEVELS[index];
	const next = LEVELS[index + 1]?.min ?? null;
	return {
		level: index + 1,
		title: current.title,
		min: current.min,
		next,
		progress: next === null ? 1 : (points - current.min) / (next - current.min)
	};
}

function startOfWeek(time: number): Date {
	const date = new Date(time);
	const weekday = (date.getDay() + 6) % 7;
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() - weekday);
}

/** Number of the Monday-based week; rounding absorbs daylight saving shifts. */
function weekIndex(time: number): number {
	return Math.round(startOfWeek(time).getTime() / (7 * 86_400_000));
}

export function periodStart(period: StatsPeriod, now = Date.now()): number {
	if (period === 'week') return startOfWeek(now).getTime();
	if (period === 'month') {
		const date = new Date(now);
		return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
	}
	return 0;
}

function byTime(a: ShoppingPurchaseEvent, b: ShoppingPurchaseEvent): number {
	return new Date(a.purchased_at).getTime() - new Date(b.purchased_at).getTime();
}

function scoreShopper(userId: string, events: ShoppingPurchaseEvent[], now: number): ShopperStats {
	const state: ShopperState = { items: 0, trips: 0, tripItems: 0, tripStart: 0, categoryCounts: new Map(), streak: 0 };
	const entries: PointEntry[] = [];
	const badges: ShopperStats['badges'] = [];
	const earned = new Set<string>();
	let lastAt = -Infinity;
	let lastWeek = Number.NaN;
	let tripPoints = 0;

	for (const event of [...events].sort(byTime)) {
		const at = new Date(event.purchased_at);
		const time = at.getTime();
		if (time - lastAt > TRIP_GAP_MS) {
			state.trips += 1;
			state.tripItems = 0;
			state.tripStart = time;
			tripPoints = 0;
		}
		const week = weekIndex(time);
		if (week !== lastWeek) {
			state.streak = week === lastWeek + 1 ? state.streak + 1 : 1;
			lastWeek = week;
		}
		lastAt = time;
		state.items += 1;
		state.tripItems += 1;
		const category = categoryIdFor(event);
		state.categoryCounts.set(category, (state.categoryCounts.get(category) ?? 0) + 1);

		const earnedNow: PointEntry[] = [{ at: time, points: POINTS_PER_ITEM, reason: 'item' }];
		for (const bonus of TRIP_BONUSES) {
			if (state.tripItems === bonus.items) earnedNow.push({ at: time, points: bonus.points, reason: 'trip' });
		}
		for (const rule of BADGE_RULES) {
			if (earned.has(rule.id) || !rule.earned(state, at)) continue;
			earned.add(rule.id);
			const badge = BADGES.find((entry) => entry.id === rule.id)!;
			badges.push({ badge, at: time });
			earnedNow.push({ at: time, points: BADGE_POINTS, reason: 'badge', badge });
		}
		for (const entry of earnedNow) tripPoints += entry.points;
		entries.push(...earnedNow);
	}

	const points = entries.reduce((sum, entry) => sum + entry.points, 0);
	const latest = events.reduce<ShoppingPurchaseEvent | null>((a, b) => (a && byTime(a, b) >= 0 ? a : b), null);
	return {
		userId,
		name: latest?.purchased_by_name || t`Unbekannt`,
		points,
		items: state.items,
		trips: state.trips,
		level: levelFor(points),
		badges,
		// A streak stays alive while there was a purchase this week or last week
		streak: lastWeek >= weekIndex(now) - 1 ? state.streak : 0,
		tripStart: state.tripStart,
		tripItems: state.tripItems,
		tripPoints,
		lastAt,
		entries
	};
}

/** Stats per shopper, best first. */
export function computeShopperStats(events: ShoppingPurchaseEvent[], now = Date.now()): ShopperStats[] {
	const byUser = new Map<string, ShoppingPurchaseEvent[]>();
	for (const event of events) {
		byUser.set(event.purchased_by, [...(byUser.get(event.purchased_by) ?? []), event]);
	}
	return [...byUser.entries()]
		.map(([userId, own]) => scoreShopper(userId, own, now))
		.sort((a, b) => b.points - a.points || b.items - a.items);
}

export function pointsSince(stats: ShopperStats, since: number): number {
	return stats.entries.reduce((sum, entry) => (entry.at >= since ? sum + entry.points : sum), 0);
}

export function itemsSince(stats: ShopperStats, since: number): number {
	return stats.entries.filter((entry) => entry.reason === 'item' && entry.at >= since).length;
}

export interface Reward {
	points: number;
	badges: Badge[];
	levelUp: LevelInfo | null;
}

/** What a purchase earned, for the feedback right after checking an item off. */
export function rewardBetween(before: ShopperStats | undefined, after: ShopperStats): Reward {
	const known = new Set(before?.badges.map((entry) => entry.badge.id));
	return {
		points: after.points - (before?.points ?? 0),
		badges: after.badges.filter((entry) => !known.has(entry.badge.id)).map((entry) => entry.badge),
		levelUp: after.level.level > (before?.level.level ?? 1) ? after.level : null
	};
}

export function topItems(events: ShoppingPurchaseEvent[], since: number, limit = 5): { name: string; count: number }[] {
	const counts = new Map<string, { name: string; count: number }>();
	for (const event of events) {
		if (new Date(event.purchased_at).getTime() < since) continue;
		const key = event.name.trim().toLocaleLowerCase('de-DE');
		const entry = counts.get(key) ?? { name: event.name.trim(), count: 0 };
		entry.count += 1;
		counts.set(key, entry);
	}
	return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, locale)).slice(0, limit);
}

export function topCategories(
	events: ShoppingPurchaseEvent[],
	since: number,
	limit = 5
): { id: string; label: string; icon: IconName; count: number }[] {
	const counts = new Map<string, number>();
	for (const event of events) {
		if (new Date(event.purchased_at).getTime() < since) continue;
		const id = categoryIdFor(event);
		counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	return [...counts.entries()]
		.map(([id, count]) => {
			const category = getCategory(id);
			return { id, label: category.label, icon: category.icon, count };
		})
		.sort((a, b) => b.count - a.count)
		.slice(0, limit);
}

/** Items per shopper for each of the last weeks, oldest first. */
export function weeklyActivity(
	events: ShoppingPurchaseEvent[],
	weeks = 8,
	now = Date.now()
): { start: number; counts: Map<string, number>; total: number }[] {
	const current = weekIndex(now);
	const result = Array.from({ length: weeks }, (_, index) => {
		const start = startOfWeek(now);
		start.setDate(start.getDate() - (weeks - 1 - index) * 7);
		return { start: start.getTime(), counts: new Map<string, number>(), total: 0 };
	});
	for (const event of events) {
		const offset = current - weekIndex(new Date(event.purchased_at).getTime());
		if (offset < 0 || offset >= weeks) continue;
		const bucket = result[weeks - 1 - offset];
		bucket.counts.set(event.purchased_by, (bucket.counts.get(event.purchased_by) ?? 0) + 1);
		bucket.total += 1;
	}
	return result;
}
