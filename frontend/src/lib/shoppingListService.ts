import { authService } from './authService';
import { config } from './config';
import { confirmOp, isServerId, opItemId, opListId, type ItemChanges, type ShoppingQueueOp } from './shoppingOps';
import type { QueueEvent } from './shoppingQueue';
import { SHOPPING_LIST_CACHE_PREFIX } from './pwa/accountData';
import { parseHabits, type ShoppingHabits } from './shoppingHabits';
import type { ShoppingTemplate, TemplateItem } from './shoppingTemplates';
import type { Shopper, TripResult } from './shoppingTrip';

export interface ShoppingListItem {
	id: string;
	list_id?: string;
	user_id?: string | null;
	name: string;
	quantity?: string | null;
	category?: string | null;
	created_by?: string | null;
	created_by_name?: string | null;
	is_purchased: boolean;
	sort_order: number;
	purchase_count?: number;
	/** When a store last did not have it, gone once it was bought. */
	unavailable_at?: string | null;
	created_at: string;
	updated_at: string;
}

/** One check-off from the purchase log, the basis of the points and statistics. */
export interface ShoppingPurchaseEvent {
	name: string;
	category?: string | null;
	purchased_by: string;
	purchased_by_name: string;
	purchased_at: string;
}

export interface ShoppingListMember {
	user_id: string;
	username: string;
	is_owner: boolean;
	joined_at: string;
}

export interface ShoppingList {
	id: string;
	owner_id: string;
	name: string;
	share_code?: string | null;
	is_owner: boolean;
	members: ShoppingListMember[];
	/** Items still to buy, as of the answer. */
	open_count?: number;
	created_at: string;
	updated_at: string;
}

export interface ShareListResponse {
	share_code: string;
	share_url: string;
}

/** Error with the HTTP status, so callers can tell conflicts from network problems. */
export class ShoppingApiError extends Error {
	constructor(message: string, readonly status: number) {
		super(message);
	}
}

export function isOnline(): boolean {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

/** Requests that run by themselves give up sooner than the 90 seconds of the app: a
 *  connection that died would hold up the queue, and trying again is harmless. */
export const BACKGROUND_TIMEOUT_MS = 20_000;

function giveUpAfter(ms: number | undefined): AbortSignal | undefined {
	return ms === undefined ? undefined : AbortSignal.timeout?.(ms);
}

const accentBlind = new Intl.Collator('de-DE', { sensitivity: 'base' });

function sameItemName(a: string, b: string): boolean {
	return accentBlind.compare(a.trim(), b.trim()) === 0;
}

/**
 * Creates an item. If the server already has one with this name (someone else was
 * faster, or the answer to an earlier try got lost), that one goes on the list instead.
 */
async function sendCreate(op: ShoppingQueueOp & { type: 'createItem' }): Promise<ShoppingListItem> {
	try {
		return await createShoppingListItem(op);
	} catch (error) {
		if (!(error instanceof ShoppingApiError) || error.status !== 409) throw error;
		const items = await fetchListSnapshot(opListId(op) ?? null, BACKGROUND_TIMEOUT_MS);
		const name = op.name.trim().toLocaleLowerCase('de-DE');
		let item =
			items.find((entry) => entry.name.trim().toLocaleLowerCase('de-DE') === name) ??
			// The database takes "Äpfel" and "Apfel" for the same word
			items.find((entry) => sameItemName(entry.name, op.name));
		if (!item) throw error;
		if (op.quantity && op.quantity !== item.quantity) {
			item = await updateShoppingListItem(item.id, { quantity: op.quantity });
		}
		return item.is_purchased ? setShoppingListItemPurchased(item.id, false) : item;
	}
}

/** Sends one queued change and returns the item as the server has it now. */
export async function sendShoppingOp(op: ShoppingQueueOp): Promise<ShoppingListItem | null> {
	switch (op.type) {
		case 'createItem':
			return sendCreate(op);
		case 'setPurchased':
			return setShoppingListItemPurchased(op.id, op.is_purchased, Date.now() - op.queued_at);
		case 'setUnavailable':
			return setShoppingListItemUnavailable(op.id, op.unavailable, Date.now() - op.queued_at);
		case 'updateItem':
			return updateShoppingListItem(op.id, op.changes);
		case 'deleteItem':
			await deleteShoppingListItem(op.id);
			return null;
		case 'reorder':
			await reorderShoppingListItems(op.item_ids, op.list_id || undefined);
			return null;
	}
}

/** A list as the page polls it: what is on it and who is out shopping for it. */
export interface ShoppingListState {
	items: ShoppingListItem[];
	shoppers: Shopper[];
}

const baseUrl = `${config.apiBaseUrl}/shopping-list`;
const listsBaseUrl = `${config.apiBaseUrl}/shopping-lists`;
// Cleared on logout and on a change of account, see lib/pwa/accountData.ts
const LIST_CACHE_PREFIX = SHOPPING_LIST_CACHE_PREFIX;

function cacheKey(listId?: string | null): string {
    return LIST_CACHE_PREFIX + (listId || 'default');
}

export function writeCachedShoppingList(items: ShoppingListItem[], listId?: string | null): void {
    try {
        if (typeof window !== 'undefined') {
            localStorage.setItem(cacheKey(listId), JSON.stringify({ items, ts: Date.now() }));
        }
    } catch {}
}

export function readCachedShoppingList(listId?: string | null): ShoppingListItem[] | null {
    try {
        if (typeof window === 'undefined') return null;
        const raw = localStorage.getItem(cacheKey(listId));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.items)) return parsed.items as ShoppingListItem[];
        return null;
    } catch {
        return null;
    }
}

/** Keeps the copy of a list up to date when a change went through, also with the list closed. */
export function patchCachedShoppingList(event: QueueEvent): void {
	const { op } = event;
	const item = event.type === 'sent' ? event.item : null;
	const listId = opListId(op, item);
	if (listId === undefined) return;
	const cached = readCachedShoppingList(listId);
	if (!cached) return;
	if (event.type === 'sent') {
		writeCachedShoppingList(confirmOp(cached, op, item), listId);
	} else if (isGone(event.error)) {
		const id = opItemId(op);
		writeCachedShoppingList(cached.filter((entry) => entry.id !== id), listId);
	}
}

/** The server does not know the item (any more). */
export function isGone(error: unknown): boolean {
	return error instanceof ShoppingApiError && error.status === 404;
}

const HABITS_CACHE_PREFIX = LIST_CACHE_PREFIX + '@habits:';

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

const DUE_HIDDEN_PREFIX = LIST_CACHE_PREFIX + '@due-hidden:';

/** Until when "Bald wieder fällig" stays hidden for a list, epoch ms. 0 shows it again. */
export function writeDueHiddenUntil(until: number, listId?: string | null): void {
	try {
		if (typeof window !== 'undefined') localStorage.setItem(DUE_HIDDEN_PREFIX + (listId || 'default'), String(until));
	} catch {}
}

export function readDueHiddenUntil(listId?: string | null): number {
	try {
		return typeof window === 'undefined' ? 0 : Number(localStorage.getItem(DUE_HIDDEN_PREFIX + (listId || 'default'))) || 0;
	} catch {
		return 0;
	}
}

const TEMPLATES_CACHE_PREFIX = LIST_CACHE_PREFIX + '@templates:';

/** Templates can be used without a connection, only changing them needs one. */
export function writeCachedTemplates(templates: ShoppingTemplate[], listId?: string | null): void {
	try {
		if (typeof window !== 'undefined') localStorage.setItem(TEMPLATES_CACHE_PREFIX + (listId || 'default'), JSON.stringify(templates));
	} catch {}
}

export function readCachedTemplates(listId?: string | null): ShoppingTemplate[] {
	try {
		if (typeof window === 'undefined') return [];
		const templates = JSON.parse(localStorage.getItem(TEMPLATES_CACHE_PREFIX + (listId || 'default')) ?? 'null');
		return Array.isArray(templates) ? templates : [];
	} catch {
		return [];
	}
}

const SHOPPERS_CACHE_PREFIX = LIST_CACHE_PREFIX + '@shoppers:';

/** The own trip must survive a restart in a store without reception. */
export function writeCachedShoppers(shoppers: Shopper[], listId?: string | null): void {
	try {
		if (typeof window !== 'undefined') localStorage.setItem(SHOPPERS_CACHE_PREFIX + (listId || 'default'), JSON.stringify(shoppers));
	} catch {}
}

export function readCachedShoppers(listId?: string | null): Shopper[] {
	try {
		if (typeof window === 'undefined') return [];
		const shoppers = JSON.parse(localStorage.getItem(SHOPPERS_CACHE_PREFIX + (listId || 'default')) ?? 'null');
		return Array.isArray(shoppers) ? shoppers : [];
	} catch {
		return [];
	}
}

const LISTS_CACHE_KEY = LIST_CACHE_PREFIX + '@lists';

/** The overview of the lists. Without it the page could not find the shared list offline. */
export function writeCachedShoppingLists(lists: ShoppingList[]): void {
	try {
		if (typeof window !== 'undefined') localStorage.setItem(LISTS_CACHE_KEY, JSON.stringify(lists));
	} catch {}
}

export function readCachedShoppingLists(): ShoppingList[] | null {
	try {
		if (typeof window === 'undefined') return null;
		const lists = JSON.parse(localStorage.getItem(LISTS_CACHE_KEY) ?? 'null');
		return Array.isArray(lists) ? lists : null;
	} catch {
		return null;
	}
}

async function handleResponse<T>(response: Response): Promise<T> {
	if (!response.ok) {
		let message = 'Unbekannter Fehler';
		try {
			const data = await response.json();
			message = data.error ?? message;
		} catch (error) {
			// ignore json parse errors
		}
		throw new ShoppingApiError(message, response.status);
	}
	return response.json() as Promise<T>;
}

async function ensureOk(response: Response, fallback: string): Promise<void> {
	if (!response.ok) {
		const data = await response.json().catch(() => ({ error: fallback }));
		throw new ShoppingApiError(data.error ?? fallback, response.status);
	}
}

/** A list (null: the default list) from the server, never from a copy. */
export async function fetchListState(listId: string | null, timeoutMs?: number): Promise<ShoppingListState> {
	const response = await fetch(listId ? `${listsBaseUrl}/${listId}/items` : baseUrl, {
		headers: authService.getAuthHeaders(),
		signal: giveUpAfter(timeoutMs)
	});
	const data = await handleResponse<Partial<ShoppingListState>>(response);
	return { items: data.items ?? [], shoppers: data.shoppers ?? [] };
}

/** Only the items of a list. */
export async function fetchListSnapshot(listId: string | null, timeoutMs?: number): Promise<ShoppingListItem[]> {
	return (await fetchListState(listId, timeoutMs)).items;
}

async function createShoppingListItem(op: ShoppingQueueOp & { type: 'createItem' }): Promise<ShoppingListItem> {
	const response = await fetch(baseUrl, {
		method: 'POST',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({
			// The server keeps this id, so a second try finds the item of the first
			id: isServerId(op.temp_id) ? op.temp_id : undefined,
			name: op.name,
			quantity: op.quantity,
			list_id: op.list_id || undefined,
			category: op.category || undefined
		}),
		signal: giveUpAfter(BACKGROUND_TIMEOUT_MS)
	});
	return handleResponse<ShoppingListItem>(response);
}

async function updateShoppingListItem(id: string, updates: ItemChanges): Promise<ShoppingListItem> {
	const response = await fetch(`${baseUrl}/${id}`, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify(updates),
		signal: giveUpAfter(BACKGROUND_TIMEOUT_MS)
	});
	return handleResponse<ShoppingListItem>(response);
}

/**
 * `ageMs` is how long ago the tap was. Without reception it arrives much later, and the
 * purchase log needs the moment in the store: the order of the aisles is learned from it.
 */
async function setShoppingListItemPurchased(id: string, isPurchased: boolean, ageMs = 0): Promise<ShoppingListItem> {
	const response = await fetch(`${baseUrl}/${id}/purchased`, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ is_purchased: isPurchased, age_seconds: Math.max(0, Math.round(ageMs / 1000)) }),
		signal: giveUpAfter(BACKGROUND_TIMEOUT_MS)
	});
	return handleResponse<ShoppingListItem>(response);
}

async function setShoppingListItemUnavailable(id: string, unavailable: boolean, ageMs = 0): Promise<ShoppingListItem> {
	const response = await fetch(`${baseUrl}/${id}/unavailable`, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ unavailable, age_seconds: Math.max(0, Math.round(ageMs / 1000)) }),
		signal: giveUpAfter(BACKGROUND_TIMEOUT_MS)
	});
	return handleResponse<ShoppingListItem>(response);
}

async function deleteShoppingListItem(id: string): Promise<void> {
	const response = await fetch(`${baseUrl}/${id}`, {
		method: 'DELETE',
		headers: authService.getAuthHeaders(),
		signal: giveUpAfter(BACKGROUND_TIMEOUT_MS)
	});
	await ensureOk(response, 'Löschen fehlgeschlagen');
}

async function reorderShoppingListItems(itemIds: string[], listId?: string): Promise<void> {
	const url = listId ? `${baseUrl}/reorder?list_id=${listId}` : `${baseUrl}/reorder`;
	const response = await fetch(url, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ item_ids: itemIds }),
		signal: giveUpAfter(BACKGROUND_TIMEOUT_MS)
	});
	await ensureOk(response, 'Sortierung fehlgeschlagen');
}

/** Purchase log of a list, or of the default list without listId. */
export async function fetchPurchaseEvents(listId?: string): Promise<ShoppingPurchaseEvent[]> {
	const url = listId ? `${baseUrl}/stats?list_id=${encodeURIComponent(listId)}` : `${baseUrl}/stats`;
	const response = await fetch(url, {
		headers: authService.getAuthHeaders(),
	});
	const data = await handleResponse<{ events: ShoppingPurchaseEvent[] }>(response);
	return data.events ?? [];
}

export async function fetchShoppingLists(timeoutMs?: number): Promise<ShoppingList[]> {
	const response = await fetch(listsBaseUrl, {
		headers: authService.getAuthHeaders(),
		signal: giveUpAfter(timeoutMs)
	});
	const data = await handleResponse<{ lists: ShoppingList[] }>(response);
	return data.lists ?? [];
}

export async function createShoppingList(name: string): Promise<ShoppingList> {
	const response = await fetch(listsBaseUrl, {
		method: 'POST',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ name }),
	});
	return handleResponse<ShoppingList>(response);
}

export async function getShoppingList(listId: string): Promise<ShoppingList> {
	const response = await fetch(`${listsBaseUrl}/${listId}`, {
		headers: authService.getAuthHeaders(),
	});
	return handleResponse<ShoppingList>(response);
}

export async function updateShoppingList(listId: string, name: string): Promise<ShoppingList> {
	const response = await fetch(`${listsBaseUrl}/${listId}`, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ name }),
	});
	return handleResponse<ShoppingList>(response);
}

export async function deleteShoppingList(listId: string): Promise<void> {
	const response = await fetch(`${listsBaseUrl}/${listId}`, {
		method: 'DELETE',
		headers: authService.getAuthHeaders(),
	});
	if (!response.ok) {
		const data = await response.json().catch(() => ({ error: 'Löschen fehlgeschlagen' }));
		throw new Error(data.error ?? 'Löschen fehlgeschlagen');
	}
}

export async function generateShareCode(listId: string): Promise<ShareListResponse> {
	const response = await fetch(`${listsBaseUrl}/${listId}/share`, {
		method: 'POST',
		headers: authService.getAuthHeaders(),
	});
	return handleResponse<ShareListResponse>(response);
}

export async function revokeShareCode(listId: string): Promise<void> {
	const response = await fetch(`${listsBaseUrl}/${listId}/share`, {
		method: 'DELETE',
		headers: authService.getAuthHeaders(),
	});
	if (!response.ok) {
		const data = await response.json().catch(() => ({ error: 'Fehler beim Deaktivieren' }));
		throw new Error(data.error ?? 'Fehler beim Deaktivieren');
	}
}

/** Where an invitation link leads */
export interface ListInvitation {
	name: string;
	owner_name: string;
	member_count: number;
	/** Only for somebody who is in already, otherwise empty */
	list_id: string;
}

/** Looks a link up without following it. */
export async function shoppingInvitation(shareCode: string): Promise<ListInvitation> {
	const response = await fetch(`${listsBaseUrl}/invitation`, {
		method: 'POST',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ share_code: shareCode }),
	});
	return handleResponse<ListInvitation>(response);
}

export async function joinShoppingList(shareCode: string): Promise<ShoppingList> {
	const response = await fetch(`${listsBaseUrl}/join`, {
		method: 'POST',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ share_code: shareCode }),
	});
	return handleResponse<ShoppingList>(response);
}

export async function removeListMember(listId: string, userId: string): Promise<void> {
	const response = await fetch(`${listsBaseUrl}/${listId}/members/${userId}`, {
		method: 'DELETE',
		headers: authService.getAuthHeaders(),
	});
	if (!response.ok) {
		const data = await response.json().catch(() => ({ error: 'Fehler beim Entfernen' }));
		throw new Error(data.error ?? 'Fehler beim Entfernen');
	}
}

export async function leaveShoppingList(listId: string): Promise<void> {
	const response = await fetch(`${listsBaseUrl}/${listId}/leave`, {
		method: 'POST',
		headers: authService.getAuthHeaders(),
	});
	if (!response.ok) {
		const data = await response.json().catch(() => ({ error: 'Fehler beim Verlassen' }));
		throw new Error(data.error ?? 'Fehler beim Verlassen');
	}
}

// ---------- Together ----------

/** Starts or ends the own trip. Starting tells the others on the list. */
export async function setShoppingTrip(listId: string | null, shopping: boolean): Promise<TripResult> {
	const response = await fetch(`${listsBaseUrl}/trip`, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ list_id: listId ?? '', shopping }),
		signal: giveUpAfter(BACKGROUND_TIMEOUT_MS)
	});
	return handleResponse<TripResult>(response);
}

const listQuery = (listId: string | null) => (listId ? `?list_id=${encodeURIComponent(listId)}` : '');

export async function fetchTemplates(listId: string | null): Promise<ShoppingTemplate[]> {
	const response = await fetch(`${listsBaseUrl}/templates${listQuery(listId)}`, { headers: authService.getAuthHeaders() });
	const data = await handleResponse<{ templates?: ShoppingTemplate[] }>(response);
	return data.templates ?? [];
}

/** Creates the template, or replaces the one with this id. */
export async function saveTemplate(listId: string | null, id: string, name: string, items: TemplateItem[]): Promise<ShoppingTemplate> {
	const response = await fetch(`${listsBaseUrl}/templates/${id}`, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ list_id: listId ?? '', name, items })
	});
	return handleResponse<ShoppingTemplate>(response);
}

export async function deleteTemplate(listId: string | null, id: string): Promise<void> {
	const response = await fetch(`${listsBaseUrl}/templates/${id}${listQuery(listId)}`, {
		method: 'DELETE',
		headers: authService.getAuthHeaders()
	});
	await ensureOk(response, 'Löschen fehlgeschlagen');
}

/** Whether the account wants a message when someone goes shopping. */
export async function fetchTripNotifications(): Promise<boolean> {
	const response = await fetch(`${listsBaseUrl}/notifications`, { headers: authService.getAuthHeaders() });
	return (await handleResponse<{ trips: boolean }>(response)).trips;
}

export async function saveTripNotifications(trips: boolean): Promise<void> {
	const response = await fetch(`${listsBaseUrl}/notifications`, {
		method: 'PUT',
		headers: authService.getAuthHeaders(),
		body: JSON.stringify({ trips })
	});
	await ensureOk(response, 'Speichern fehlgeschlagen');
}
