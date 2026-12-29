// Apart from shoppingListService.ts: every page loads that one, and the habits bring all words for the aisles along.
import { SHOPPING_LIST_CACHE_PREFIX } from './pwa/accountData';
import { parseHabits, type ShoppingHabits } from './shoppingHabits';

const HABITS_CACHE_PREFIX = SHOPPING_LIST_CACHE_PREFIX + '@habits:';

/** What was learned from the purchases of a list, so the page starts with it, also without a connection. */
export function writeCachedHabits(habits: ShoppingHabits, listId?: string | null): void {
	try {
		if (typeof window !== 'undefined') localStorage.setItem(HABITS_CACHE_PREFIX + (listId || 'default'), JSON.stringify(habits));
	} catch {}
}

export function readCachedHabits(listId?: string | null): ShoppingHabits | null {
	try {
		if (typeof window === 'undefined') return null;
		return parseHabits(JSON.parse(localStorage.getItem(HABITS_CACHE_PREFIX + (listId || 'default')) ?? 'null'));
	} catch {
		return null;
	}
}
