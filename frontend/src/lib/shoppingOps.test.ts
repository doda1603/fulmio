import { describe, expect, it } from 'vitest';
import type { ShoppingListItem } from './shoppingListService';
import {
	GIVE_UP_AFTER_MS,
	applyOps,
	confirmOp,
	isServerId,
	newItemId,
	opListId,
	remapOp,
	verdictFor,
	type ShoppingQueueOp
} from './shoppingOps';

const T = Date.parse('2026-12-22T10:00:00Z');

function item(id: string, over: Partial<ShoppingListItem> = {}): ShoppingListItem {
	return {
		id,
		list_id: '',
		name: id,
		quantity: null,
		is_purchased: false,
		sort_order: 1,
		purchase_count: 2,
		created_at: '2026-12-01T00:00:00Z',
		updated_at: '2026-12-01T00:00:00Z',
		...over
	};
}

const check = (id: string, is_purchased = true, queued_at = T): ShoppingQueueOp => ({
	type: 'setPurchased',
	id,
	is_purchased,
	queued_at,
	list_id: ''
});

describe('applyOps', () => {
	it('zeigt Abgehaktes sofort, mit Zeitpunkt und Zähler', () => {
		const [milk, bread] = applyOps([item('milch'), item('brot')], [check('milch')], null);
		expect(milk).toMatchObject({ is_purchased: true, purchase_count: 3, updated_at: '2026-12-22T10:00:00.000Z' });
		expect(bread).toEqual(item('brot'));
	});

	it('merkt sich „Gab\'s nicht“ mit Zeitpunkt, bis es zurückgenommen oder gekauft ist', () => {
		const gone: ShoppingQueueOp = { type: 'setUnavailable', id: 'hefe', unavailable: true, queued_at: T, list_id: '' };
		const missing = applyOps([item('hefe')], [gone], null);
		expect(missing[0]).toMatchObject({ is_purchased: false, unavailable_at: '2026-12-22T10:00:00.000Z' });
		expect(applyOps(missing, [{ ...gone, unavailable: false, queued_at: T + 1 }], null)[0].unavailable_at).toBeNull();
		expect(applyOps(missing, [check('hefe')], null)[0]).toMatchObject({ is_purchased: true, unavailable_at: null });
	});

	it('ändert nichts, wenn die Kopie die Änderung schon enthält', () => {
		const done = item('milch', { is_purchased: true, purchase_count: 3 });
		expect(applyOps([done], [check('milch')], null)).toEqual([done]);
	});

	it('hakt offline Angelegtes ab, ändert die Menge und löscht es', () => {
		const create: ShoppingQueueOp = { type: 'createItem', temp_id: 'neu', name: 'Eier', quantity: '6', queued_at: T, list_id: '' };
		const change: ShoppingQueueOp = { type: 'updateItem', id: 'neu', changes: { quantity: '10' }, queued_at: T + 1 };
		expect(applyOps([], [create, change, check('neu', true, T + 2)], null)).toMatchObject([
			{ id: 'neu', name: 'Eier', quantity: '10', is_purchased: true }
		]);
		expect(applyOps([], [create, { type: 'deleteItem', id: 'neu', queued_at: T + 3 }], null)).toEqual([]);
	});

	it('zeigt Neues nur in seiner Liste', () => {
		const create: ShoppingQueueOp = { type: 'createItem', temp_id: 'neu', name: 'Eier', quantity: null, queued_at: T, list_id: 'wg' };
		expect(applyOps([], [create], null)).toEqual([]);
		expect(applyOps([], [create], 'wg')).toHaveLength(1);
		// Older versions left the list out for the default list
		expect(applyOps([], [{ ...create, list_id: undefined }], null)).toHaveLength(1);
	});

	it('leert die Menge und lässt sie sonst stehen', () => {
		const milk = item('milch', { quantity: '2' });
		const update = (changes: object): ShoppingQueueOp => ({ type: 'updateItem', id: 'milch', changes, queued_at: T });
		expect(applyOps([milk], [update({ quantity: '' })], null)[0].quantity).toBeNull();
		expect(applyOps([milk], [update({ name: 'Hafermilch' })], null)[0]).toMatchObject({ name: 'Hafermilch', quantity: '2' });
	});

	it('übernimmt eine neue Reihenfolge nur in ihrer Liste', () => {
		const order: ShoppingQueueOp = { type: 'reorder', item_ids: ['b', 'a'], queued_at: T, list_id: '' };
		const items = [item('a', { sort_order: 4 }), item('b', { sort_order: 5 }), item('c', { sort_order: 6 })];
		expect(applyOps(items, [order], null).map((i) => i.sort_order)).toEqual([1, 0, 6]);
		expect(applyOps(items, [order], 'wg')).toEqual(items);
	});
});

describe('confirmOp', () => {
	it('ersetzt an derselben Stelle und hängt Neues an', () => {
		const bought = item('b', { is_purchased: true });
		expect(confirmOp([item('a'), item('b'), item('c')], check('b'), bought)).toEqual([item('a'), bought, item('c')]);
		const create: ShoppingQueueOp = { type: 'createItem', temp_id: 'temp_1', name: 'd', quantity: null, queued_at: T };
		expect(confirmOp([item('a')], create, item('d')).map((i) => i.id)).toEqual(['a', 'd']);
	});

	it('lässt keinen Doppelgänger stehen, wenn der Server eine andere Kennung vergibt', () => {
		const create: ShoppingQueueOp = { type: 'createItem', temp_id: 'temp_1', name: 'd', quantity: null, queued_at: T };
		expect(confirmOp([item('temp_1'), item('a'), item('d')], create, item('d')).map((i) => i.id)).toEqual(['d', 'a']);
	});

	it('entfernt Gelöschtes', () => {
		expect(confirmOp([item('a'), item('b')], { type: 'deleteItem', id: 'a', queued_at: T }, null)).toEqual([item('b')]);
	});
});

describe('remapOp', () => {
	it('zeigt auf die neue Kennung, auch in der Reihenfolge', () => {
		expect(remapOp(check('alt'), 'alt', 'neu')).toMatchObject({ id: 'neu' });
		expect(remapOp({ type: 'reorder', item_ids: ['x', 'alt'], queued_at: T }, 'alt', 'neu')).toMatchObject({ item_ids: ['x', 'neu'] });
		const other = check('x');
		expect(remapOp(other, 'alt', 'neu')).toBe(other);
	});
});

describe('opListId', () => {
	it('kennt Standardliste, geteilte Liste und Unbekanntes aus alten Versionen', () => {
		expect(opListId(check('a'))).toBeNull();
		expect(opListId({ ...check('a'), list_id: 'wg' })).toBe('wg');
		expect(opListId({ ...check('a'), list_id: undefined })).toBeUndefined();
		expect(opListId({ ...check('a'), list_id: undefined }, item('a', { list_id: 'wg' }))).toBe('wg');
	});
});

describe('newItemId', () => {
	it('ist eine Kennung, die der Server übernimmt, auch ohne randomUUID', () => {
		expect(isServerId(newItemId())).toBe(true);
		const original = crypto.randomUUID;
		Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
		try {
			const id = newItemId();
			expect(isServerId(id)).toBe(true);
			expect(id[14]).toBe('4');
		} finally {
			Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
		}
		expect(isServerId('temp_1734_abc')).toBe(false);
	});
});

describe('verdictFor', () => {
	const failure = (status: number) => Object.assign(new Error('x'), { status });

	it('wartet ohne Verbindung, bei Zeitüberschreitung, beim Aufwachen und bei abgelaufener Sitzung', () => {
		expect(verdictFor(new TypeError('Load failed'), check('a'), T)).toBe('wait');
		expect(verdictFor(new DOMException('zu lange', 'TimeoutError'), check('a'), T)).toBe('wait');
		for (const status of [401, 408, 429, 502, 503, 504]) expect(verdictFor(failure(status), check('a'), T)).toBe('wait');
	});

	it('überspringt einen Serverfehler und gibt nach einem Tag auf', () => {
		expect(verdictFor(failure(500), check('a'), T + 1_000)).toBe('skip');
		expect(verdictFor(failure(500), check('a'), T + GIVE_UP_AFTER_MS + 1)).toBe('reject');
	});

	it('verwirft, was der Server ablehnt', () => {
		for (const status of [400, 403, 404, 409]) expect(verdictFor(failure(status), check('a'), T)).toBe('reject');
	});
});
