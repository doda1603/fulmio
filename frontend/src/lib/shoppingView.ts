/**
 * What the shopping list shows, worked out from what is known (`ShoppingState`, kept by
 * shoppingSession.ts). Pure, and every part is only worked out again when something it
 * depends on has changed: points and rhythms come from the whole purchase log.
 */
import { plural, t } from '@lingui/core/macro';
import type { IconName } from './icons/glyphs';
import { categoryIdFor, getCategory } from './shoppingCategories';
import { computeShopperStats, type ShopperStats } from './shoppingGamification';
import { dueItems, type DueItem, type Rhythm, type ShoppingHabits } from './shoppingHabits';
import { frequentItems } from './shoppingInput';
import type { ShoppingList, ShoppingListItem, ShoppingPurchaseEvent } from './shoppingListService';
import { applyOps, type ShoppingQueueOp } from './shoppingOps';
import { opsOf } from './shoppingQueueOwner';
import type { ShoppingTemplate } from './shoppingTemplates';
import { activeShoppers, isAside, tripStart, type Shopper } from './shoppingTrip';

/** Items checked off within this window count as the current shopping trip; unchecking them
 *  takes the points back (same window as the backend). */
export const RECENT_DONE_MS = 2 * 60 * 60_000;
/** After the last check-off someone is still in the store for this long. */
const IN_STORE_MS = 30 * 60_000;
const MAX_QUICK_PICKS = 8;

export interface Undo {
	id: number;
	message: string;
	action: () => void;
}

export interface ShoppingState {
	/** The list as the server had it last. What the page shows is `items`, with the queued changes on top. */
	snapshot: ShoppingListItem[];
	/** False while there is neither an answer nor a copy on this device. */
	snapshotKnown: boolean;
	/** List the snapshot belongs to, null is the default list. */
	listId: string | null;
	/** Deleted, but still within the undo window: hidden, not queued yet. */
	hiddenIds: ReadonlySet<string>;
	/** Changes of this device that are not through yet, of every account. */
	queued: ShoppingQueueOp[];
	/** The last attempt to send left changes behind. */
	stuck: boolean;
	online: boolean;
	loading: boolean;
	lists: ShoppingList[];
	currentList: ShoppingList | null;
	/** Open on the default list, for the picker while another list is shown. */
	defaultOpen: number | null;
	/** Who is out for the open list, as of the last answer. */
	shoppers: Shopper[];
	/** Put on the list by others during the own trip. */
	newIds: ReadonlySet<string>;
	templates: ShoppingTemplate[];
	events: ShoppingPurchaseEvent[];
	eventsLoading: boolean;
	eventsError: string | null;
	/** Walking order and rhythms, from the copy on this device until the purchases are loaded. */
	habits: ShoppingHabits;
	dueHiddenUntil: number;
	editingId: string | null;
	/** Just checked off, about to move to the cart. */
	completingIds: ReadonlySet<string>;
	/** A new object for every flash, also when it is the same row again. */
	flash: { id: string } | null;
	undo: Undo | null;
	now: number;
}

export interface ShoppingView extends ShoppingState {
	/** Own changes that are not through yet. */
	ops: ShoppingQueueOp[];
	items: ShoppingListItem[];
	activeItems: ShoppingListItem[];
	/** The store did not have it: still to buy, but not now. */
	asideItems: ShoppingListItem[];
	purchasedItems: ShoppingListItem[];
	/** Checked off during the current trip: stays visible in the list, newest first, so a wrong tap is easy to undo. */
	recentlyDone: ShoppingListItem[];
	olderPurchased: ShoppingListItem[];
	editingItem: ShoppingListItem | null;
	myTrip: Shopper | null;
	othersOut: Shopper[];
	shopperStats: ShopperStats[];
	myStats: ShopperStats | undefined;
	inStore: boolean;
	tripJustDone: boolean;
	due: DueItem<ShoppingListItem>[];
	quickPicks: ShoppingListItem[];
	/** Others use this list too, the default list included. */
	isShared: boolean;
	otherMembers: string[];
	listTitle: string;
}

/** Keeps the last result for as long as the arguments stay the same. */
function remember<A extends unknown[], R>(work: (...args: A) => R): (...args: A) => R {
	let last: { args: A; result: R } | null = null;
	return (...args) => {
		if (!last || args.some((arg, index) => !Object.is(arg, last!.args[index]))) last = { args, result: work(...args) };
		return last.result;
	};
}

function sortItems(list: ShoppingListItem[]): ShoppingListItem[] {
	return [...list].sort((a, b) => a.sort_order - b.sort_order || Date.parse(a.created_at) - Date.parse(b.created_at));
}

export interface ViewOwner {
	userId: string;
	/** Accounts that share the default list. */
	sharesDefault: boolean;
}

export function defaultListLabel({ sharesDefault }: ViewOwner): string {
	return sharesDefault ? t`Gemeinsame Liste` : t`Meine Liste`;
}

/** Works out the view of one account. Remembers its parts, so every page needs its own. */
export function createShoppingView(owner: ViewOwner): (state: ShoppingState) => ShoppingView {
	const { userId } = owner;
	const ownOps = remember((queued: ShoppingQueueOp[]) => opsOf(queued, userId));
	const itemsOf = remember((snapshot: ShoppingListItem[], ops: ShoppingQueueOp[], listId: string | null, hidden: ReadonlySet<string>) =>
		sortItems(applyOps(snapshot, ops, listId).filter((item) => !hidden.has(item.id)))
	);
	const tripOf = remember((shoppers: Shopper[], now: number) => {
		const out = activeShoppers(shoppers, now);
		return {
			myTrip: out.find((shopper) => shopper.user_id === userId) ?? null,
			othersOut: out.filter((shopper) => shopper.user_id !== userId),
			since: tripStart(out, userId)
		};
	});
	const partsOf = remember((items: ShoppingListItem[], since: string | null, now: number) => {
		const asideItems = items.filter((item) => isAside(item, since, now));
		const purchasedItems = items.filter((item) => item.is_purchased);
		const recentlyDone = purchasedItems
			.filter((item) => now - Date.parse(item.updated_at) < RECENT_DONE_MS)
			.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
		return {
			asideItems,
			purchasedItems,
			recentlyDone,
			activeItems: items.filter((item) => !item.is_purchased && !asideItems.includes(item)),
			olderPurchased: purchasedItems.filter((item) => !recentlyDone.includes(item))
		};
	});
	const statsOf = remember((events: ShoppingPurchaseEvent[], now: number) => computeShopperStats(events, now));
	const dueOf = remember((purchased: ShoppingListItem[], rhythms: Rhythm[], hiddenUntil: number, now: number) =>
		now < hiddenUntil ? [] : dueItems(purchased, rhythms, now)
	);
	const quickPicksOf = remember((purchased: ShoppingListItem[], due: DueItem<ShoppingListItem>[]) =>
		frequentItems(
			purchased.filter((item) => !due.some((entry) => entry.item.id === item.id)),
			MAX_QUICK_PICKS
		)
	);
	const othersOn = remember((list: ShoppingList | null) => (list?.members ?? []).filter((member) => member.user_id !== userId).map((member) => member.username));

	return (state) => {
		const { currentList, now } = state;
		const ops = ownOps(state.queued);
		const items = itemsOf(state.snapshot, ops, state.listId, state.hiddenIds);
		const { myTrip, othersOut, since } = tripOf(state.shoppers, now);
		const parts = partsOf(items, since, now);
		const shopperStats = statsOf(state.events, now);
		const myStats = shopperStats.find((entry) => entry.userId === userId);
		const due = dueOf(parts.purchasedItems, state.habits.rhythms, state.dueHiddenUntil, now);
		return {
			...state,
			...parts,
			ops,
			items,
			editingItem: (state.editingId && items.find((item) => item.id === state.editingId)) || null,
			myTrip,
			othersOut,
			shopperStats,
			myStats,
			inStore: myTrip !== null || (myStats !== undefined && now - myStats.lastAt < IN_STORE_MS),
			tripJustDone: myStats !== undefined && myStats.tripItems > 0 && now - myStats.lastAt < RECENT_DONE_MS,
			due,
			quickPicks: quickPicksOf(parts.purchasedItems, due),
			isShared: currentList ? (currentList.members?.length ?? 0) >= 2 : owner.sharesDefault,
			otherMembers: othersOn(currentList),
			listTitle: currentList?.name ?? defaultListLabel(owner)
		};
	};
}

export interface ItemGroup {
	id: string;
	label: string;
	icon: IconName | null;
	items: ShoppingListItem[];
}

/** The open items by aisle, in the given order. Without an order they are one group as they stand. */
export function groupItems(items: ShoppingListItem[], aisles: string[] | null): ItemGroup[] {
	if (!aisles) return [{ id: 'all', label: '', icon: null, items }];
	const byAisle = new Map<string, ShoppingListItem[]>();
	for (const item of items) {
		const id = categoryIdFor(item);
		byAisle.set(id, [...(byAisle.get(id) ?? []), item]);
	}
	return [...byAisle]
		.sort(([a], [b]) => aisles.indexOf(a) - aisles.indexOf(b))
		.map(([id, inAisle]) => {
			const { label, icon } = getCategory(id);
			return { id, label, icon, items: inAisle };
		});
}

type Captioned = Pick<ShoppingView, 'loading' | 'items' | 'activeItems' | 'asideItems' | 'recentlyDone'>;

/** The line below the ticks. `aisles` is how many the open items are in, null in the own order. */
export function heroCaption({ loading, items, activeItems, asideItems, recentlyDone }: Captioned, aisles: number | null): string {
	if (loading && !items.length) return t`Lade Liste …`;
	const missing = asideItems.length > 0 ? t`${asideItems.length} gab’s nicht` : '';
	if (recentlyDone.length > 0) {
		const inCart = activeItems.length || missing ? t`${recentlyDone.length} von ${activeItems.length + recentlyDone.length} im Wagen` : t`Alles im Wagen`;
		return missing ? `${inCart}, ${missing}` : inCart;
	}
	if (!activeItems.length) return missing || t`Nichts zu besorgen`;
	const count = plural(activeItems.length, { one: '# Artikel', other: '# Artikel' });
	if (missing) return `${count}, ${missing}`;
	if (aisles === null) return t`${count} in eigener Reihenfolge`;
	return t`${count} in ${plural(aisles, { one: 'einem Gang', other: '# Gängen' })}`;
}
