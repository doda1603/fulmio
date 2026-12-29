/**
 * Shopping together: who is out for a list right now, what the store did not have, and
 * what the others added meanwhile. Pure functions, the server keeps the trips.
 */
import type { ShoppingListItem } from './shoppingListService';

/** Someone who is out shopping for a list. */
export interface Shopper {
	user_id: string;
	username: string;
	since: string;
}

/** Answer to starting or ending a trip. */
export interface TripResult {
	shoppers: Shopper[];
	/** Everyone else on the list. */
	others: string[];
	/** Those of them whose phone or computer took the message. */
	notified: string[];
	/** A message about this list reached someone just before, so none was sent this time. */
	already_told: boolean;
}

/** A trip nobody ends counts this long, like on the server. */
export const TRIP_MS = 3 * 60 * 60_000;
/** While nobody is out, "Gab's nicht" keeps an item out of the way this long. */
export const ASIDE_MS = 6 * 60 * 60_000;

const list = new Intl.ListFormat('de-DE', { type: 'conjunction' });
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Trips still going on, also when the list comes from the copy on this device. */
export function activeShoppers(shoppers: Shopper[], now: number): Shopper[] {
	return shoppers.filter((shopper) => now - Date.parse(shopper.since) < TRIP_MS);
}

/** Since when the current shopping goes on: the own trip, otherwise the first of the others'. */
export function tripStart(shoppers: Shopper[], userId: string | undefined): string | null {
	const own = shoppers.find((shopper) => shopper.user_id === userId);
	if (own) return own.since;
	return shoppers.reduce<string | null>((first, { since }) => (first && Date.parse(first) <= Date.parse(since) ? first : since), null);
}

/**
 * Whether an item is out of the way because the store did not have it. What was missing
 * before the current shopping began is wanted again, it may be another store.
 */
export function isAside(item: ShoppingListItem, tripSince: string | null, now: number): boolean {
	if (item.is_purchased || !item.unavailable_at) return false;
	const at = Date.parse(item.unavailable_at);
	return tripSince ? at >= Date.parse(tripSince) : now - at < ASIDE_MS;
}

/** What is open now and was not before. `before` holds the own changes already, so this is from others. */
export function arrivals(before: ShoppingListItem[], after: ShoppingListItem[]): ShoppingListItem[] {
	const open = new Set(before.filter((item) => !item.is_purchased).map((item) => item.id));
	return after.filter((item) => !item.is_purchased && !open.has(item.id));
}

/** "Ben kauft gerade ein, seit 10:12", "Anna und Ben kaufen gerade ein". */
export function shoppersLine(shoppers: Shopper[]): string {
	if (shoppers.length === 1) return `${shoppers[0].username} kauft gerade ein, seit ${clock.format(Date.parse(shoppers[0].since))}`;
	return `${list.format(shoppers.map((shopper) => shopper.username))} kaufen gerade ein`;
}

export function sinceLabel(shopper: Shopper): string {
	return `seit ${clock.format(Date.parse(shopper.since))}`;
}

const know = (names: string[]) => `${list.format(names)} ${names.length === 1 ? 'weiß' : 'wissen'}`;

/** Says honestly who heard of it: a message only reaches devices with push switched on. */
export function tripMessage(result: TripResult): string {
	const { others, notified } = result;
	if (!others.length) return 'Viel Spaß beim Einkaufen';
	if (result.already_told) return 'Die Nachricht ging eben schon raus';
	const missed = others.filter((name) => !notified.includes(name));
	if (!missed.length) return `${know(others)} Bescheid`;
	const unheard = `${list.format(missed)} ${missed.length === 1 ? 'sieht' : 'sehen'} es nur in der Liste`;
	return notified.length ? `${know(notified)} Bescheid, ${unheard}` : `${unheard}, eine Nachricht kam nicht an`;
}

/** "Neu auf der Liste: Butter, Eier und 3 weitere" */
export function arrivalsMessage(items: ShoppingListItem[]): string {
	const names = items.map((item) => item.name);
	if (names.length > 3) return `Neu auf der Liste: ${names.slice(0, 2).join(', ')} und ${names.length - 2} weitere`;
	return `Neu auf der Liste: ${list.format(names)}`;
}
