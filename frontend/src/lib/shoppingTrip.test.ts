import { describe, expect, it } from 'vitest';
import type { ShoppingListItem } from './shoppingListService';
import { ASIDE_MS, TRIP_MS, activeShoppers, arrivals, arrivalsMessage, isAside, shoppersLine, tripMessage, tripStart, type Shopper, type TripResult } from './shoppingTrip';

const NOW = new Date(2026, 11, 22, 11, 0).getTime();
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const item = (name: string, over: Partial<ShoppingListItem> = {}): ShoppingListItem => ({
	id: name, name, is_purchased: false, sort_order: 0, created_at: at(1000), updated_at: at(1000), ...over
});
const ben: Shopper = { user_id: 'b', username: 'Ben', since: at(48) };
const anna: Shopper = { user_id: 'a', username: 'Anna', since: at(5) };

describe('isAside', () => {
	it('räumt aus dem Weg, was es im Laden gerade nicht gab', () => {
		expect(isAside(item('Hefe', { unavailable_at: at(10) }), ben.since, NOW)).toBe(true);
		expect(isAside(item('Hefe'), ben.since, NOW)).toBe(false);
	});
	it('holt es zum nächsten Einkauf zurück, auch im zweiten Laden gleich danach', () => {
		expect(isAside(item('Hefe', { unavailable_at: at(10) }), anna.since, NOW)).toBe(false);
	});
	it('gilt ein paar Stunden, solange niemand unterwegs ist', () => {
		expect(isAside(item('Hefe', { unavailable_at: at(10) }), null, NOW)).toBe(true);
		expect(isAside(item('Hefe', { unavailable_at: at(ASIDE_MS / 60_000 + 1) }), null, NOW)).toBe(false);
	});
	it('gilt nicht für Gekauftes', () => {
		expect(isAside(item('Hefe', { unavailable_at: at(1), is_purchased: true }), null, NOW)).toBe(false);
	});
});

describe('tripStart', () => {
	it('nimmt den eigenen Einkauf, sonst den ersten der anderen', () => {
		expect(tripStart([ben, anna], 'a')).toBe(anna.since);
		expect(tripStart([anna, ben], 'c')).toBe(ben.since);
		expect(tripStart([], 'c')).toBeNull();
	});
});

describe('activeShoppers', () => {
	it('vergisst einen Einkauf, den niemand beendet hat', () => {
		const old = { ...anna, since: at(TRIP_MS / 60_000 + 1) };
		expect(activeShoppers([ben, old], NOW)).toEqual([ben]);
	});
});

describe('arrivals', () => {
	it('findet Neues und wieder Geöffnetes, nicht was schon offen war', () => {
		const before = [item('Milch'), item('Butter', { is_purchased: true })];
		const after = [item('Milch', { quantity: '2' }), item('Butter'), item('Eier'), item('Brot', { is_purchased: true })];
		expect(arrivals(before, after).map((entry) => entry.name)).toEqual(['Butter', 'Eier']);
	});
	it('nennt höchstens drei beim Namen', () => {
		expect(arrivalsMessage([item('Butter')])).toBe('Neu auf der Liste: Butter');
		expect(arrivalsMessage(['A', 'B', 'C'].map((n) => item(n)))).toBe('Neu auf der Liste: A, B und C');
		expect(arrivalsMessage(['A', 'B', 'C', 'D'].map((n) => item(n)))).toBe('Neu auf der Liste: A, B und 2 weitere');
	});
});

describe('Texte', () => {
	const result = (over: Partial<TripResult>): TripResult => ({ shoppers: [], others: [], notified: [], already_told: false, ...over });
	it('sagt, wer einkauft', () => {
		expect(shoppersLine([ben])).toBe('Ben kauft gerade ein, seit 10:12');
		expect(shoppersLine([ben, anna])).toBe('Ben und Anna kaufen gerade ein');
	});
	it('verspricht nur, was angekommen ist', () => {
		expect(tripMessage(result({ others: ['Anna'], notified: ['Anna'] }))).toBe('Anna weiß Bescheid');
		expect(tripMessage(result({ others: ['Anna', 'Ben'], notified: ['Anna', 'Ben'] }))).toBe('Anna und Ben wissen Bescheid');
		expect(tripMessage(result({ others: ['Anna', 'Ben'], notified: ['Anna'] }))).toBe('Anna weiß Bescheid, Ben sieht es nur in der Liste');
		expect(tripMessage(result({ others: ['Ben'] }))).toBe('Ben sieht es nur in der Liste, eine Nachricht kam nicht an');
		expect(tripMessage(result({ others: ['Ben'], already_told: true }))).toBe('Die Nachricht ging eben schon raus');
	});
});
