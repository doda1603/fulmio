/**
 * The queue of the shopping list with its real parts: IndexedDB, the API and the
 * signed-in account. The layout starts it for the whole app, so changes from the
 * store go out with the next opening, whichever page that is.
 */
import { get } from './store';
import { currentUser } from './authService';
import {
	BACKGROUND_TIMEOUT_MS,
	fetchListState,
	fetchShoppingLists,
	isOnline,
	patchCachedShoppingList,
	readCachedShoppers,
	readCachedShoppingList,
	readCachedShoppingLists,
	sendShoppingOp,
	writeCachedShoppers,
	writeCachedShoppingList,
	writeCachedShoppingLists
} from './shoppingListService';
import { idbQueueStorage } from './shoppingOfflineQueue';
import { applyOps } from './shoppingOps';
import type { ListOverview } from './shoppingOverview';
import { createShoppingQueue } from './shoppingQueue';
import { opsOf } from './shoppingQueueOwner';
import { activeShoppers } from './shoppingTrip';

const accountId = () => get(currentUser)?.id || undefined;

export const shoppingQueue = createShoppingQueue({
	storage: idbQueueStorage,
	owner: accountId,
	online: isOnline,
	send: sendShoppingOp,
	onSettled: patchCachedShoppingList
});

/** One list as the user last saw it, with the changes still waiting on this device. Never throws. */
async function loadOverview(id: string | null, name: string): Promise<ListOverview> {
	const kept = readCachedShoppingList(id);
	const version = shoppingQueue.version();
	let items = kept ?? [];
	let shoppers = readCachedShoppers(id);
	try {
		const fresh = await fetchListState(id, kept ? BACKGROUND_TIMEOUT_MS : undefined);
		shoppers = fresh.shoppers;
		writeCachedShoppers(shoppers, id);
		if (version === shoppingQueue.version()) {
			writeCachedShoppingList(fresh.items, id);
			items = fresh.items;
		} else {
			// A change went through meanwhile, the copy already has it
			items = readCachedShoppingList(id) ?? fresh.items;
		}
	} catch {
		// No connection: the copy on this device
	}
	const open = applyOps(items, opsOf(get(shoppingQueue.queued), accountId()), id)
		.filter((item) => !item.is_purchased)
		.sort((a, b) => a.sort_order - b.sort_order);
	return { id, name, open, shoppers: activeShoppers(shoppers, Date.now()) };
}

/** More than this many lists with something on them are not looked into. */
const MAX_OVERVIEW_LISTS = 8;

/** Every list with what is open on it, the default list first, for the dashboard. Never throws. */
export async function loadShoppingOverview(defaultName: string): Promise<ListOverview[]> {
	await shoppingQueue.load();
	const others = async () => {
		const keptLists = readCachedShoppingLists();
		const lists = await fetchShoppingLists(keptLists ? BACKGROUND_TIMEOUT_MS : undefined).then(
			(fresh) => {
				writeCachedShoppingLists(fresh);
				return fresh;
			},
			() => keptLists ?? []
		);
		const waiting = new Set(opsOf(get(shoppingQueue.queued), accountId()).map((op) => op.list_id));
		return Promise.all(
			lists
				.filter((list) => list.open_count !== 0 || waiting.has(list.id))
				.slice(0, MAX_OVERVIEW_LISTS)
				.map((list) => loadOverview(list.id, list.name))
		);
	};
	const [standard, rest] = await Promise.all([loadOverview(null, defaultName), others()]);
	return [standard, ...rest];
}

let started = false;

/** Sends what an earlier visit left behind: at the start, when the connection or the app comes back. */
export function startShoppingSync(): void {
	if (started) return;
	started = true;
	const send = () => {
		if (accountId() && isOnline()) void shoppingQueue.sync();
	};
	currentUser.subscribe(send);
	window.addEventListener('online', send);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') send();
	});
}
