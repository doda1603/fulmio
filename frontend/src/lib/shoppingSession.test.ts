import { get } from './store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Item = import('./shoppingListService').ShoppingListItem;
type Op = import('./shoppingOps').ShoppingQueueOp;

/** Server that answers on demand, and a queue that sends nothing by itself. */
const server = vi.hoisted(() => ({
	states: [] as { listId: string | null; answer: (items: Item[], shoppers?: { user_id: string; username: string; since: string }[]) => void; fail: () => void }[],
	lists: [] as { answer: (lists: unknown[]) => void; fail: () => void }[],
	trip: vi.fn(),
	version: 0,
	report: null as null | ((event: unknown) => void)
}));

vi.mock('./authService', async () => {
	const { writable } = await import('./store');
	return { currentUser: writable(null), authService: { getAuthHeaders: () => ({}) } };
});

vi.mock('./shoppingListService', async (original) => {
	const real = await original<typeof import('./shoppingListService')>();
	const pending = (add: (resolve: (value: never) => void, reject: (error: Error) => void) => void) => new Promise<never>((resolve, reject) => add(resolve, reject));
	return {
		...real,
		fetchListState: (listId: string | null) =>
			pending((resolve, reject) =>
				server.states.push({ listId, answer: (items, shoppers = []) => resolve({ items, shoppers } as never), fail: () => reject(new TypeError('Failed to fetch')) })
			),
		fetchShoppingLists: () => pending((resolve, reject) => server.lists.push({ answer: (lists) => resolve(lists as never), fail: () => reject(new TypeError('Failed to fetch')) })),
		fetchPurchaseEvents: async () => [],
		fetchTemplates: async () => [],
		setShoppingTrip: server.trip
	};
});

vi.mock('./shoppingSync', async () => {
	const { writable } = await import('./store');
	const queued = writable<Op[]>([]);
	let key = 0;
	return {
		shoppingQueue: {
			queued,
			stuck: writable(false),
			add: (change: object) => queued.update((ops) => [...ops, { ...change, queued_at: Date.now() + (key += 1), owner: 'ich' } as Op]),
			load: async () => {},
			sync: async () => true,
			version: () => server.version,
			subscribe: (listener: (event: unknown) => void) => {
				server.report = listener;
				return () => {};
			}
		}
	};
});

import { currentUser, type User } from './authService';
import { readCachedShoppingList, writeCachedShoppingList, writeCachedShoppingLists, type ShoppingList } from './shoppingListService';
import { COMPLETE_ANIMATION_MS, createShoppingSession, POLL_INTERVAL_MS, UNDO_TIMEOUT_MS } from './shoppingSession';
import { shoppingQueue } from './shoppingSync';
import { toast } from './ui/toast';

const item = (id: string, more: Partial<Item> = {}): Item => ({ id, name: id, is_purchased: false, sort_order: 0, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', ...more });
const list = (id: string, name: string): ShoppingList => ({ id, name, owner_id: 'ich', is_owner: true, members: [], created_at: '', updated_at: '' });
const queuedOps = () => get(shoppingQueue.queued) as Op[];
const messages = () => get(toast).map((entry) => entry.message);
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

let stop: () => void;
const urls: (string | null)[] = [];

function open(wantedList: string | null = null) {
	const session = createShoppingSession({ userId: 'ich', username: 'Ich', sharesDefault: false, wantedList, showInUrl: (id) => urls.push(id) });
	stop = session.start();
	return session;
}

/** Open page with these items on it. */
async function openWith(...items: Item[]) {
	const session = open();
	await tick();
	server.states.at(-1)!.answer(items);
	server.lists.at(-1)!.answer([]);
	await tick();
	return session;
}

beforeEach(() => {
	vi.useFakeTimers({ now: Date.parse('2026-12-23T15:00:00Z') });
	localStorage.clear();
	Object.assign(server, { states: [], lists: [], version: 0 });
	server.trip.mockReset();
	urls.length = 0;
	(shoppingQueue.queued as unknown as { set: (ops: Op[]) => void }).set([]);
	currentUser.set({ id: 'ich', username: 'Ich' } as User);
});

afterEach(async () => {
	stop();
	await tick(20_000);
	vi.useRealTimers();
});

describe('Laden', () => {
	it('zeigt zuerst die Kopie vom Gerät, dann den Stand vom Server', async () => {
		writeCachedShoppingList([item('alt')], null);
		const session = open();
		expect(session.getView().loading).toBe(true);
		await tick();
		expect(session.getView().items.map((entry) => entry.id)).toEqual(['alt']);
		server.states[0].answer([item('neu')]);
		await tick();
		expect(session.getView()).toMatchObject({ loading: false, items: [{ id: 'neu' }] });
		expect(readCachedShoppingList(null)).toMatchObject([{ id: 'neu' }]);
	});

	it('lädt nur einmal, auch wenn die Seite zweimal startet (StrictMode)', async () => {
		const session = open();
		stop();
		stop = session.start();
		await tick();
		expect(server.states).toHaveLength(1);
	});

	it('öffnet die Liste aus dem Link und wirft die Antwort der vorigen weg', async () => {
		writeCachedShoppingLists([list('wg', 'WG')]);
		const session = open('wg');
		await tick();
		expect(session.getView().listTitle).toBe('WG');
		void session.selectList(null);
		server.states.find((request) => request.listId === 'wg')!.answer([item('aus der WG')]);
		await tick();
		expect(session.getView().items).toEqual([]);
		server.states.find((request) => request.listId === null)!.answer([item('eigenes')]);
		await tick();
		expect(session.getView()).toMatchObject({ listTitle: 'Meine Liste', items: [{ id: 'eigenes' }] });
		expect(urls).toEqual([null]);
	});

	it('fragt noch einmal, wenn während der Abfrage eine Änderung durchging', async () => {
		writeCachedShoppingList([item('a')], null);
		const session = open();
		await tick();
		server.version += 1;
		server.states[0].answer([item('von vorher')]);
		await tick();
		expect(session.getView().items.map((entry) => entry.id)).toEqual(['a']);
		expect(server.states).toHaveLength(2);
	});

	it('schreibt nach dem Abmelden nichts mehr aufs Gerät', async () => {
		open();
		await tick();
		currentUser.set(null);
		// What signing out does with the copies, see lib/pwa/accountData.ts
		localStorage.clear();
		server.states[0].answer([item('geheim')]);
		server.lists[0].answer([list('wg', 'WG')]);
		await tick();
		expect(Object.keys(localStorage).filter((key) => key.startsWith('shopping_list_cache'))).toEqual([]);
	});

	it('fragt alle 15 Sekunden nach, aber nicht, solange jemand bearbeitet oder zieht', async () => {
		const session = await openWith(item('a'));
		await tick(POLL_INTERVAL_MS);
		expect(server.states).toHaveLength(2);
		server.states[1].answer([item('a'), item('b')]);
		await tick();
		expect(session.getView().items).toHaveLength(2);
		session.edit('a');
		await tick(POLL_INTERVAL_MS);
		session.edit(null);
		session.setDragging(true);
		await tick(POLL_INTERVAL_MS);
		expect(server.states).toHaveLength(2);
		session.setDragging(false);
		await tick(POLL_INTERVAL_MS);
		expect(server.states).toHaveLength(3);
	});

	it('sagt, wenn eine Liste nicht mehr da ist, und geht zur Standardliste', async () => {
		writeCachedShoppingLists([list('wg', 'WG')]);
		const session = open('wg');
		await tick();
		server.lists[0].answer([]);
		await tick();
		server.states.at(-1)!.answer([]);
		await tick();
		expect(session.getView().currentList).toBeNull();
		expect(messages()).toContain('„WG“ gibt es nicht mehr oder du bist kein Mitglied mehr');
	});
});

describe('Artikel', () => {
	it('fügt hinzu, holt Gekauftes zurück und ändert Mengen, statt zu verdoppeln', async () => {
		const session = await openWith(item('m', { name: 'Milch', quantity: '1' }), item('b', { name: 'Brot', is_purchased: true }));
		expect(session.addText('milch, 2 Brot, Eier')).toBe(true);
		expect(queuedOps().map((op) => op.type)).toEqual(['setPurchased', 'updateItem', 'createItem']);
		expect(messages()).toContain('2 Artikel hinzugefügt');
		session.addText('Eier');
		expect(messages()).toContain('„Eier“ steht schon auf der Liste');
		expect(session.addText('x'.repeat(300))).toBe(false);
	});

	it('hakt nach dem Häkchen ab, zählt Punkte und nimmt beides zurück', async () => {
		// Afternoon wherever the test runs: badges for early and late shopping go by the clock of the device
		vi.setSystemTime(new Date(2026, 11, 23, 16));
		const session = await openWith(item('a'), item('b'));
		session.completeItem(session.getView().items[0]);
		expect(session.getView().completingIds.has('a')).toBe(true);
		expect(queuedOps()).toEqual([]);
		await tick(COMPLETE_ANIMATION_MS);
		expect(session.getView()).toMatchObject({ recentlyDone: [{ id: 'a' }], myStats: { items: 1 } });
		expect(session.getView().undo?.message).toBe('„a“ erledigt · +60 P');
		session.runUndo();
		expect(session.getView()).toMatchObject({ undo: null, recentlyDone: [], events: [] });
	});

	it('löscht erst, wenn sich nichts mehr zurücknehmen lässt', async () => {
		const session = await openWith(item('a'), item('b'));
		session.deleteItem(session.getView().items[0]);
		expect(session.getView().items.map((entry) => entry.id)).toEqual(['b']);
		session.runUndo();
		expect(session.getView().items).toHaveLength(2);
		await tick(UNDO_TIMEOUT_MS);
		expect(queuedOps()).toEqual([]);

		session.deleteItem(session.getView().items[0]);
		await tick(UNDO_TIMEOUT_MS);
		expect(queuedOps()).toMatchObject([{ type: 'deleteItem', id: 'a' }]);
	});

	it('holt etwas Gelöschtes zurück, wenn man es neu eintippt', async () => {
		const session = await openWith(item('a', { name: 'Milch' }));
		session.deleteItem(session.getView().items[0]);
		session.addText('Milch');
		await tick(UNDO_TIMEOUT_MS);
		expect(session.getView().items).toHaveLength(1);
		expect(queuedOps()).toEqual([]);
	});

	it('löscht beim Verlassen sofort, was noch in der Bedenkzeit steckt', async () => {
		const session = await openWith(item('a'));
		session.deleteItem(session.getView().items[0]);
		stop();
		expect(queuedOps()).toMatchObject([{ type: 'deleteItem', id: 'a' }]);
	});

	it('lehnt leere und doppelte Namen ab und schickt nur, was sich geändert hat', async () => {
		const session = await openWith(item('a', { name: 'Milch', quantity: '1' }), item('b', { name: 'Brot' }));
		const [milk] = session.getView().items;
		session.edit('a');
		expect(session.saveEdit(milk, { name: ' ', quantity: '1' })).toBe(false);
		expect(session.saveEdit(milk, { name: 'brot', quantity: '1' })).toBe(false);
		expect(session.getView().editingItem?.id).toBe('a');
		expect(session.saveEdit(milk, { name: 'Milch', quantity: '' })).toBe(true);
		expect(queuedOps()).toMatchObject([{ type: 'updateItem', id: 'a', changes: { quantity: '' } }]);
		expect(session.getView().editingItem).toBeNull();
	});
});

describe('Zu zweit', () => {
	const ben = { user_id: 'ben', username: 'Ben', since: '2026-12-23T14:50:00Z' };
	const me = { user_id: 'ich', username: 'Ich', since: '2026-12-23T15:00:00Z' };

	it('meldet nur während des eigenen Einkaufs, was andere ergänzen', async () => {
		const session = await openWith(item('a'));
		await tick(POLL_INTERVAL_MS);
		server.states.at(-1)!.answer([item('a'), item('b')], [ben]);
		await tick();
		expect(session.getView()).toMatchObject({ newIds: new Set(), othersOut: [ben] });

		server.trip.mockResolvedValue({ shoppers: [me], others: ['Ben'], notified: ['Ben'], already_told: false });
		await session.setTrip(true);
		expect(messages()).toContain('Ben weiß Bescheid');
		await tick(POLL_INTERVAL_MS);
		server.states.at(-1)!.answer([item('a'), item('b'), item('Butter')], [me]);
		await tick();
		expect(session.getView().newIds).toEqual(new Set(['Butter']));
		expect(messages()).toContain('Neu auf der Liste: Butter');
	});

	it('lässt eine ältere Antwort den eben begonnenen Einkauf nicht beenden', async () => {
		const session = await openWith(item('a'));
		await tick(POLL_INTERVAL_MS);
		server.trip.mockResolvedValue({ shoppers: [me], others: [], notified: [], already_told: false });
		await session.setTrip(true);
		server.states.at(-1)!.answer([item('a')], []);
		await tick();
		expect(session.getView().myTrip).toEqual(me);
	});
});

describe('Abgelehnte Änderungen', () => {
	it('sagt, was nicht ging, und nimmt Gelöschtes von der Liste', async () => {
		const { ShoppingApiError } = await import('./shoppingListService');
		const session = await openWith(item('a', { name: 'Milch' }));
		server.report!({ type: 'rejected', op: { type: 'setPurchased', id: 'a', is_purchased: true, queued_at: 1 }, error: new ShoppingApiError('weg', 404) });
		expect(session.getView().items).toEqual([]);
		expect(messages()).toContain('„Milch“ wurde inzwischen gelöscht');
		server.report!({ type: 'rejected', op: { type: 'createItem', temp_id: 'x', name: 'Eier', quantity: null, queued_at: 2 }, error: new ShoppingApiError('nein', 400) });
		expect(messages()).toContain('„Eier“ konnte nicht hinzugefügt werden');
	});
});
