import { describe, expect, it } from 'vitest';
import { NO_HABITS } from './shoppingHabits';
import type { ShoppingList, ShoppingListItem } from './shoppingListService';
import type { ShoppingQueueOp } from './shoppingOps';
import { createShoppingView, groupItems, heroCaption, type ShoppingState } from './shoppingView';

const NOW = Date.parse('2026-12-23T15:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function item(id: string, more: Partial<ShoppingListItem> = {}): ShoppingListItem {
	return { id, name: id, is_purchased: false, sort_order: 0, created_at: ago(600), updated_at: ago(600), ...more };
}

const EMPTY: ShoppingState = {
	snapshot: [],
	snapshotKnown: true,
	listId: null,
	hiddenIds: new Set(),
	queued: [],
	stuck: false,
	online: true,
	loading: false,
	lists: [],
	currentList: null,
	defaultOpen: null,
	shoppers: [],
	newIds: new Set(),
	templates: [],
	events: [],
	eventsLoading: false,
	eventsError: null,
	habits: NO_HABITS,
	dueHiddenUntil: 0,
	editingId: null,
	completingIds: new Set(),
	flash: null,
	undo: null,
	now: NOW
};

const viewOf = (state: Partial<ShoppingState>, sharesDefault = false) => createShoppingView({ userId: 'ich', sharesDefault })({ ...EMPTY, ...state });
const ids = (items: ShoppingListItem[]) => items.map((entry) => entry.id).join(' ');

describe('createShoppingView', () => {
	it('legt die eigenen wartenden Änderungen über den Stand vom Server', () => {
		const queued: ShoppingQueueOp[] = [
			{ type: 'createItem', temp_id: 'neu', name: 'Neu', quantity: null, list_id: '', queued_at: NOW, owner: 'ich' },
			{ type: 'deleteItem', id: 'a', list_id: '', queued_at: NOW + 1, owner: 'jemand-anders' }
		];
		const view = viewOf({ snapshot: [item('a', { sort_order: 2 }), item('b', { sort_order: 1 })], queued });
		expect(ids(view.items)).toBe('b a neu');
		expect(view.ops).toHaveLength(1);
	});

	it('teilt die Liste auf: offen, gab es nicht, im Wagen, früher', () => {
		const view = viewOf({
			snapshot: [
				item('offen'),
				item('fehlt', { unavailable_at: ago(30) }),
				item('fehlte gestern', { unavailable_at: ago(1500) }),
				item('eben', { is_purchased: true, updated_at: ago(5) }),
				item('gerade', { is_purchased: true, updated_at: ago(1) }),
				item('früher', { is_purchased: true, updated_at: ago(3000) })
			]
		});
		expect(ids(view.activeItems)).toBe('offen fehlte gestern');
		expect(ids(view.asideItems)).toBe('fehlt');
		expect(ids(view.recentlyDone)).toBe('gerade eben');
		expect(ids(view.olderPurchased)).toBe('früher');
	});

	it('blendet aus, was sich noch zurückholen lässt', () => {
		expect(ids(viewOf({ snapshot: [item('a'), item('b')], hiddenIds: new Set(['a']) }).items)).toBe('b');
	});

	it('bringt zurück, was vor dem laufenden Einkauf fehlte', () => {
		const snapshot = [item('a', { unavailable_at: ago(30) })];
		const shoppers = [{ user_id: 'ich', username: 'Ich', since: ago(10) }];
		expect(ids(viewOf({ snapshot }).asideItems)).toBe('a');
		const view = viewOf({ snapshot, shoppers });
		expect(ids(view.activeItems)).toBe('a');
		expect(view.myTrip?.user_id).toBe('ich');
		expect(view.inStore).toBe(true);
	});

	it('weiß, wer die Liste mitbenutzt', () => {
		const member = (user_id: string, username: string) => ({ user_id, username, is_owner: false, joined_at: ago(9000) });
		const list = { id: 'l', name: 'WG', owner_id: 'ich', is_owner: true, created_at: '', updated_at: '', members: [member('ich', 'Ich'), member('ben', 'Ben')] } as ShoppingList;
		expect(viewOf({ currentList: list })).toMatchObject({ isShared: true, otherMembers: ['Ben'], listTitle: 'WG' });
		expect(viewOf({ currentList: { ...list, members: [member('ich', 'Ich')] } }).isShared).toBe(false);
		expect(viewOf({}, true)).toMatchObject({ isShared: true, listTitle: 'Gemeinsame Liste' });
		expect(viewOf({})).toMatchObject({ isShared: false, listTitle: 'Meine Liste' });
	});

	it('rechnet nur neu, was sich geändert hat', () => {
		const view = createShoppingView({ userId: 'ich', sharesDefault: false });
		const state = { ...EMPTY, snapshot: [item('a'), item('b', { is_purchased: true })] };
		const before = view(state);
		const after = view({ ...state, loading: true, flash: { id: 'a' } });
		expect(after.items).toBe(before.items);
		expect(after.shopperStats).toBe(before.shopperStats);
		expect(after.due).toBe(before.due);
	});
});

describe('groupItems', () => {
	const items = [item('Milch'), item('Brot'), item('Butter')];

	it('ordnet nach Gängen in der gewünschten Reihenfolge', () => {
		const usual = groupItems(items, NO_HABITS.aisles);
		const turned = groupItems(items, [...NO_HABITS.aisles].reverse());
		expect(usual.map((group) => ids(group.items)).sort()).toEqual(['Brot', 'Milch Butter']);
		expect(turned.map((group) => group.id)).toEqual(usual.map((group) => group.id).reverse());
	});

	it('lässt die eigene Reihenfolge, wie sie ist', () => {
		expect(groupItems(items, null)).toEqual([{ id: 'all', label: '', icon: null, items }]);
	});
});

describe('heroCaption', () => {
	const at = (active: number, done: number, aside: number, aisles: number | null = 2, loading = false) => {
		const some = (n: number) => Array.from({ length: n }, (_, i) => item(String(i)));
		return heroCaption({ loading, items: some(active + done + aside), activeItems: some(active), recentlyDone: some(done), asideItems: some(aside) }, aisles);
	};

	it('sagt, wie weit der Einkauf ist', () => {
		expect(at(0, 0, 0, 0, true)).toBe('Lade Liste …');
		expect(at(0, 0, 0)).toBe('Nichts zu besorgen');
		expect(at(1, 0, 0, 1)).toBe('1 Artikel in einem Gang');
		expect(at(5, 0, 0)).toBe('5 Artikel in 2 Gängen');
		expect(at(5, 0, 0, null)).toBe('5 Artikel in eigener Reihenfolge');
		expect(at(3, 2, 0)).toBe('2 von 5 im Wagen');
		expect(at(0, 2, 0)).toBe('Alles im Wagen');
		expect(at(0, 2, 1)).toBe('2 von 2 im Wagen, 1 gab’s nicht');
		expect(at(4, 0, 1)).toBe('4 Artikel, 1 gab’s nicht');
		expect(at(0, 0, 1)).toBe('1 gab’s nicht');
	});
});
