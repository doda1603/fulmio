/**
 * Changes to the shopping list as data. Every change is queued first and shown at
 * once; what the page displays is the last known state of the server with the queued
 * changes on top (`applyOps`). Pure functions, the queue itself is in shoppingQueue.ts.
 */
import type { ShoppingListItem } from './shoppingListService';
import type { Owned } from './shoppingQueueOwner';

type Queued = Owned & {
	/** Time of the change and key in the store, unique and ascending. */
	queued_at: number;
	/** List of the item, '' is the default list. Changes from older versions do not have it. */
	list_id?: string;
};

export type SetPurchasedOp = Queued & { type: 'setPurchased'; id: string; is_purchased: boolean };

export type ItemChanges = {
	name?: string;
	/** '' clears the quantity. */
	quantity?: string;
	category?: string | null;
};

/** "Gab's nicht": the item stays on the list, out of the way until the next trip. */
export type SetUnavailableOp = Queued & { type: 'setUnavailable'; id: string; unavailable: boolean };

export type UpdateItemOp = Queued & { type: 'updateItem'; id: string; changes: ItemChanges };

export type CreateItemOp = Queued & {
	type: 'createItem';
	/** Id of the item on this device. A UUID, which the server keeps; older versions
	 *  queued `temp_…`, for those the server hands out its own. */
	temp_id: string;
	name: string;
	quantity: string | null;
	category?: string | null;
};

export type DeleteItemOp = Queued & { type: 'deleteItem'; id: string };

export type ReorderOp = Queued & { type: 'reorder'; item_ids: string[] };

export type ShoppingQueueOp = SetPurchasedOp | SetUnavailableOp | UpdateItemOp | CreateItemOp | DeleteItemOp | ReorderOp;

/** Omit that keeps the variants of a union apart. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A change before the queue stamps it. */
export type ShoppingChange = DistributiveOmit<ShoppingQueueOp, 'queued_at' | 'owner'>;

/** The item a change is about, null for a new order of the whole list. */
export function opItemId(op: ShoppingQueueOp): string | null {
	if (op.type === 'reorder') return null;
	return op.type === 'createItem' ? op.temp_id : op.id;
}

/** List of a change: null is the default list, undefined means unknown (older versions). */
export function opListId(op: ShoppingQueueOp, item?: ShoppingListItem | null): string | null | undefined {
	if (item) return item.list_id || null;
	if (op.list_id !== undefined) return op.list_id || null;
	return op.type === 'createItem' ? null : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether the server can take over the id. */
export function isServerId(id: string): boolean {
	return UUID.test(id);
}

export function newItemId(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	// Not offered on plain http, for example a phone on the dev server in the local network
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
	return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function withOrder(items: ShoppingListItem[], ids: string[]): ShoppingListItem[] {
	const rank = new Map(ids.map((id, index) => [id, index]));
	return items.map((item) => (rank.has(item.id) ? { ...item, sort_order: rank.get(item.id)! } : item));
}

/**
 * The list as the user sees it: `items` from the server plus everything still queued.
 * Applying a change twice does nothing, copies from older versions already contain them.
 */
export function applyOps(items: ShoppingListItem[], ops: ShoppingQueueOp[], listId: string | null): ShoppingListItem[] {
	let result = items;
	const patch = (id: string, change: (item: ShoppingListItem) => ShoppingListItem) => {
		result = result.map((item) => (item.id === id ? change(item) : item));
	};
	for (const op of ops) {
		const at = new Date(op.queued_at).toISOString();
		switch (op.type) {
			case 'createItem':
				if (opListId(op) !== listId || result.some((item) => item.id === op.temp_id)) break;
				result = [
					...result,
					{
						id: op.temp_id,
						list_id: listId ?? '',
						name: op.name,
						quantity: op.quantity,
						category: op.category ?? null,
						created_by: op.owner ?? null,
						is_purchased: false,
						// At the end until the server has given it its place
						sort_order: Number.MAX_SAFE_INTEGER,
						created_at: at,
						updated_at: at
					}
				];
				break;
			case 'setPurchased':
				patch(op.id, (item) =>
					item.is_purchased === op.is_purchased
						? item
						: {
								...item,
								is_purchased: op.is_purchased,
								purchase_count: (item.purchase_count ?? 0) + (op.is_purchased ? 1 : 0),
								unavailable_at: null,
								updated_at: at
							}
				);
				break;
			case 'setUnavailable':
				patch(op.id, (item) => ({ ...item, unavailable_at: op.unavailable ? at : null }));
				break;
			case 'updateItem':
				patch(op.id, (item) => ({
					...item,
					...op.changes,
					quantity: op.changes.quantity === undefined ? item.quantity : op.changes.quantity || null
				}));
				break;
			case 'deleteItem':
				result = result.filter((item) => item.id !== op.id);
				break;
			case 'reorder':
				if (opListId(op) === listId) result = withOrder(result, op.item_ids);
				break;
		}
	}
	return result;
}

/** The server's state after it accepted a change, `item` is its answer. */
export function confirmOp(
	items: ShoppingListItem[],
	op: ShoppingQueueOp,
	item: ShoppingListItem | null
): ShoppingListItem[] {
	if (op.type === 'deleteItem') return items.filter((entry) => entry.id !== op.id);
	if (op.type === 'reorder') return withOrder(items, op.item_ids);
	if (!item) return items;
	const id = opItemId(op);
	const rest = items.filter((entry) => entry.id !== id && entry.id !== item.id);
	const index = items.findIndex((entry) => entry.id === id || entry.id === item.id);
	return index === -1 ? [...rest, item] : [...rest.slice(0, index), item, ...rest.slice(index)];
}

/** Points a change at the id the server has given an item. */
export function remapOp(op: ShoppingQueueOp, from: string, to: string): ShoppingQueueOp {
	if (op.type === 'reorder') {
		return op.item_ids.includes(from) ? { ...op, item_ids: op.item_ids.map((id) => (id === from ? to : id)) } : op;
	}
	if (op.type === 'createItem' || op.id !== from) return op;
	return { ...op, id: to };
}

/** After this long, a change the server keeps failing on is given up. */
export const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;

const NO_CONNECTION = new Set([401, 408, 429, 502, 503, 504]);

/**
 * What a failed attempt means for the queue:
 * - `wait`: no connection, a server that is starting, or an expired session. Everything
 *   stays in order for the next try. The service worker answers 503 when offline.
 * - `skip`: the server failed on this one change. The others go ahead.
 * - `reject`: the server refused it, trying again will not help.
 */
export function verdictFor(error: unknown, op: ShoppingQueueOp, now: number): 'wait' | 'skip' | 'reject' {
	const status = (error as { status?: unknown } | null)?.status;
	if (typeof status !== 'number' || NO_CONNECTION.has(status)) return 'wait';
	if (status >= 500) return now - op.queued_at > GIVE_UP_AFTER_MS ? 'reject' : 'skip';
	return 'reject';
}
