/**
 * What the purchase log tells about a list: in which order the aisles come in your
 * store, and how often an item is needed again. Pure functions over the events, the
 * result is small enough to be kept on the device.
 */
import { plural, t } from '@lingui/core/macro';
import { locale } from './i18n/language';
import type { ShoppingPurchaseEvent } from './shoppingListService';
import { FALLBACK_CATEGORY_ID, SHOPPING_CATEGORIES, categoryIdFor } from './shoppingCategories';
import { TRIP_GAP_MS } from './shoppingGamification';

const DAY_MS = 86_400_000;

/** How often an item is bought. */
export interface Rhythm {
	/** Name in lower case, see `nameKey`. */
	key: string;
	/** Typical number of days between two purchases. */
	days: number;
	/** Last purchase, epoch ms. */
	lastAt: number;
}

export interface ShoppingHabits {
	/** Aisle ids in walking order. */
	aisles: string[];
	/** Shopping trips the order was learned from. */
	trips: number;
	rhythms: Rhythm[];
}

export const NO_HABITS: ShoppingHabits = { aisles: SHOPPING_CATEGORIES.map((c) => c.id), trips: 0, rhythms: [] };

export function nameKey(name: string): string {
	return name.trim().toLocaleLowerCase('de-DE');
}

// ---------- Walking order ----------

/** Taps closer together than this say nothing about the way: several things go in the cart, then come the taps. */
const SAME_SPOT_MS = 4_000;
/** Ticking off the whole list at home takes less than that. */
const MIN_TRIP_MS = 3 * 60_000;
const MIN_SPOTS = 3;
/** The trip that is still going must not move the aisles while someone is in them. */
export const SETTLED_MS = 2 * 60 * 60_000;
/** After this time a trip counts half: stores get rebuilt, people move. */
const HALF_LIFE_DAYS = 120;
/** Two aisles swap once about three trips more say so than not. */
const SWAP_AFTER_TRIPS = 2.5;
/** Decides where the trips do not: aisles never seen on the same trip stay in the usual order. */
const USUAL_ORDER_VOTE = 0.01;

interface Stop {
	aisle: string;
	/** Number of the spot along the way. */
	spot: number;
}

interface Trip {
	stops: Stop[];
	endAt: number;
}

/** Trips of each shopper on their own: two who split up in the store have two ways. */
function walkedTrips(events: ShoppingPurchaseEvent[], now: number): Trip[] {
	const byShopper = new Map<string, { at: number; aisle: string }[]>();
	for (const event of events) {
		const at = new Date(event.purchased_at).getTime();
		if (!Number.isFinite(at)) continue;
		const own = byShopper.get(event.purchased_by) ?? [];
		own.push({ at, aisle: categoryIdFor(event) });
		byShopper.set(event.purchased_by, own);
	}

	const trips: Trip[] = [];
	for (const taps of byShopper.values()) {
		taps.sort((a, b) => a.at - b.at);
		let start = 0;
		for (let i = 1; i <= taps.length; i += 1) {
			if (i < taps.length && taps[i].at - taps[i - 1].at <= TRIP_GAP_MS) continue;
			const trip = taps.slice(start, i);
			start = i;
			const endAt = trip[trip.length - 1].at;
			if (endAt - trip[0].at < MIN_TRIP_MS || now - endAt < SETTLED_MS) continue;
			let spot = 0;
			const stops = trip.map((tap, index) => {
				if (index > 0 && tap.at - trip[index - 1].at > SAME_SPOT_MS) spot += 1;
				return { aisle: tap.aisle, spot };
			});
			if (spot + 1 >= MIN_SPOTS) trips.push({ stops, endAt });
		}
	}
	return trips;
}

/**
 * The order that contradicts the trips least. For every two aisles the trips vote which
 * one comes first, and of all possible orders the one with the most votes on its side
 * wins. An aisle hardly ever visited stays behind its usual neighbour. "Sonstiges" stays
 * last, those things lie anywhere.
 */
function walkingOrder(trips: Trip[], now: number): string[] {
	const all = SHOPPING_CATEGORIES.map((c) => c.id).filter((id) => id !== FALLBACK_CATEGORY_ID);
	const weightOf = (trip: Trip) => 0.5 ** ((now - trip.endAt) / DAY_MS / HALF_LIFE_DAYS);
	const visits = new Map<string, number>();
	for (const trip of trips) {
		for (const aisle of new Set(trip.stops.map((stop) => stop.aisle))) {
			visits.set(aisle, (visits.get(aisle) ?? 0) + weightOf(trip));
		}
	}
	const ids = all.filter((id) => (visits.get(id) ?? 0) >= SWAP_AFTER_TRIPS);
	const index = new Map(ids.map((id, i) => [id, i]));
	const count = ids.length;
	/** seen[a][b] > 0: on that many trips more a came before b than after it. */
	const seen = ids.map(() => new Array<number>(count).fill(0));

	for (const trip of trips) {
		const weight = weightOf(trip);
		const spots = new Map<number, number[]>();
		for (const { aisle, spot } of trip.stops) {
			const a = index.get(aisle);
			if (a !== undefined) spots.set(a, [...(spots.get(a) ?? []), spot]);
		}
		for (const [a, spotsA] of spots) {
			for (const [b, spotsB] of spots) {
				if (a >= b) continue;
				// Each trip has one vote per pair, shared between its items: one item fetched later
				// from the first aisle does not turn the order around
				let sum = 0;
				for (const x of spotsA) for (const y of spotsB) sum += Math.sign(y - x);
				seen[a][b] += (weight * sum) / (spotsA.length * spotsB.length);
			}
		}
	}

	/** votes[a][b] > 0: a comes before b. */
	const votes = ids.map(() => new Array<number>(count).fill(0));
	for (let a = 0; a < count; a += 1) {
		for (let b = a + 1; b < count; b += 1) {
			const trips = seen[a][b];
			votes[a][b] = trips >= 0 ? trips + USUAL_ORDER_VOTE : Math.min(USUAL_ORDER_VOTE, trips + SWAP_AFTER_TRIPS);
			votes[b][a] = -votes[a][b];
		}
	}

	// Best order of every set of aisles as the first part of the way, built up one aisle at a time
	const size = 1 << count;
	const best = new Float64Array(size).fill(-Infinity);
	const last = new Int8Array(size).fill(-1);
	best[0] = 0;
	for (let set = 0; set < size; set += 1) {
		for (let next = 0; next < count; next += 1) {
			if (set & (1 << next)) continue;
			let score = best[set];
			for (let a = 0; a < count; a += 1) if (set & (1 << a)) score += votes[a][next];
			const grown = set | (1 << next);
			if (score > best[grown]) {
				best[grown] = score;
				last[grown] = next;
			}
		}
	}
	const order: string[] = [];
	for (let set = size - 1; set > 0; set &= ~(1 << last[set])) order.unshift(ids[last[set]]);
	for (const [i, id] of all.entries()) {
		if (!index.has(id)) order.splice(i > 0 ? order.indexOf(all[i - 1]) + 1 : 0, 0, id);
	}
	return [...order, FALLBACK_CATEGORY_ID];
}

/** Whether the order differs from the usual one. */
export function isOwnOrder(aisles: string[]): boolean {
	return aisles.some((id, index) => id !== NO_HABITS.aisles[index]);
}

// ---------- Due again ----------

/** Purchases closer together are one: forgot something, or two people bought it. */
const SAME_PURCHASE_MS = DAY_MS / 2;
const MIN_PURCHASES = 3;
/** Only the last ones count, habits change. */
const RECENT_GAPS = 8;
const MIN_DAYS = 1.5;
const MAX_DAYS = 70;
/** So many of the gaps have to be close to the typical one. */
const MIN_REGULAR_SHARE = 0.6;

function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function rhythmOf(key: string, times: number[]): Rhythm | null {
	const purchases: number[] = [];
	for (const at of [...times].sort((a, b) => a - b)) {
		if (!purchases.length || at - purchases[purchases.length - 1] > SAME_PURCHASE_MS) purchases.push(at);
	}
	if (purchases.length < MIN_PURCHASES) return null;
	const gaps = purchases
		.slice(1)
		.map((at, i) => (at - purchases[i]) / DAY_MS)
		.slice(-RECENT_GAPS);
	const days = median(gaps);
	if (days < MIN_DAYS || days > MAX_DAYS) return null;
	const regular = gaps.filter((gap) => gap >= days * 0.5 && gap <= days * 1.75).length;
	if (regular / gaps.length < MIN_REGULAR_SHARE) return null;
	return { key, days: Math.round(days * 10) / 10, lastAt: purchases[purchases.length - 1] };
}

export function learnHabits(events: ShoppingPurchaseEvent[], now = Date.now()): ShoppingHabits {
	const trips = walkedTrips(events, now);
	const times = new Map<string, number[]>();
	for (const event of events) {
		const at = new Date(event.purchased_at).getTime();
		if (!Number.isFinite(at)) continue;
		const key = nameKey(event.name);
		times.set(key, [...(times.get(key) ?? []), at]);
	}
	return {
		aisles: trips.length ? walkingOrder(trips, now) : NO_HABITS.aisles,
		trips: trips.length,
		rhythms: [...times].map(([key, at]) => rhythmOf(key, at)).filter((rhythm): rhythm is Rhythm => rhythm !== null)
	};
}

export interface DueItem<T> {
	item: T;
	days: number;
	lastAt: number;
}

/** A day early for a weekly item, a few days for a monthly one: the next trip may be too late. */
function dueAfter(days: number): number {
	return days - Math.max(1, days * 0.15);
}

/** Past this nobody forgot it, it is just not bought any more. */
function droppedAfter(days: number): number {
	return Math.max(days * 2.5, days + 7);
}

/**
 * Items bought regularly whose time has come again, the most overdue first. `bought` are
 * the ones not on the list right now; what was deleted there is not suggested any more.
 */
export function dueItems<T extends { name: string; updated_at: string }>(
	bought: T[],
	rhythms: Rhythm[],
	now = Date.now(),
	limit = 8
): DueItem<T>[] {
	const byKey = new Map(rhythms.map((rhythm) => [rhythm.key, rhythm]));
	const due: (DueItem<T> & { late: number })[] = [];
	for (const item of bought) {
		const rhythm = byKey.get(nameKey(item.name));
		if (!rhythm) continue;
		// The rhythms are from the start of the page, the item knows about a purchase since then
		const lastAt = Math.max(rhythm.lastAt, new Date(item.updated_at).getTime() || 0);
		const since = (now - lastAt) / DAY_MS;
		if (since < dueAfter(rhythm.days) || since > droppedAfter(rhythm.days)) continue;
		due.push({ item, days: rhythm.days, lastAt, late: since / rhythm.days });
	}
	return due
		.sort((a, b) => b.late - a.late || a.item.name.localeCompare(b.item.name, locale))
		.slice(0, limit)
		.map(({ item, days, lastAt }) => ({ item, days, lastAt }));
}

/** "alle 5 Tage", "jede Woche", "alle 2 Wochen", "jeden Monat" */
export function rhythmLabel(days: number): string {
	const whole = Math.round(days);
	if (whole >= 27 && whole <= 33) return t`jeden Monat`;
	if (whole >= 56) return t`alle 2 Monate`;
	const weeks = Math.round(whole / 7);
	if (weeks >= 1 && Math.abs(whole - weeks * 7) <= (weeks > 1 ? 1 : 0)) return weeks === 1 ? t`jede Woche` : t`alle ${weeks} Wochen`;
	return plural(whole, { one: 'jeden Tag', other: 'alle # Tage' });
}

// ---------- Kept on the device ----------

/** Checks a stored copy; null when it is not usable, for example after the aisles changed. */
export function parseHabits(value: unknown): ShoppingHabits | null {
	const habits = value as ShoppingHabits | null;
	if (!habits || !Array.isArray(habits.aisles) || !Array.isArray(habits.rhythms)) return null;
	const known = new Set(NO_HABITS.aisles);
	if (habits.aisles.length !== known.size || !habits.aisles.every((id) => known.delete(id))) return null;
	return { aisles: habits.aisles, trips: Number(habits.trips) || 0, rhythms: habits.rhythms };
}
