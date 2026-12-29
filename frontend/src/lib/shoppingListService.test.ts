import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./authService', () => ({ authService: { getAuthHeaders: () => ({}) } }));

import {
	ShoppingApiError,
	patchCachedShoppingList,
	readCachedShoppingList,
	readCachedShoppingLists,
	sendShoppingOp,
	writeCachedShoppingList,
	writeCachedShoppingLists,
	type ShoppingList,
	type ShoppingListItem
} from './shoppingListService';
import type { ShoppingQueueOp } from './shoppingOps';

const ID = '3b1f8a52-7f3e-4a52-9d53-0c1f6a1b2c3d';
const item = (id: string, over: Partial<ShoppingListItem> = {}): ShoppingListItem => ({
	id,
	list_id: 'wg',
	name: 'Milch',
	quantity: null,
	is_purchased: false,
	sort_order: 1,
	created_at: '',
	updated_at: '',
	...over
});
const create = (over = {}): ShoppingQueueOp => ({
	type: 'createItem',
	temp_id: ID,
	name: 'Milch',
	quantity: null,
	list_id: 'wg',
	queued_at: 1,
	...over
});

/** Answers in order and notes the requests as "METHOD path body". */
function server(...answers: [number, unknown][]) {
	const calls: { method: string; path: string; body: any }[] = [];
	vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
		calls.push({
			method: init.method ?? 'GET',
			path: url.replace(/^.*\/api/, ''),
			body: init.body ? JSON.parse(String(init.body)) : undefined
		});
		const [status, body] = answers.shift()!;
		return new Response(JSON.stringify(body), { status });
	});
	return calls;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('sendShoppingOp', () => {
	it('schickt die eigene Kennung mit, die alten temp_… nicht', async () => {
		const calls = server([201, item(ID)], [201, item('server')]);
		await sendShoppingOp(create());
		await sendShoppingOp(create({ temp_id: 'temp_17_x' }));
		expect(calls[0]).toMatchObject({ method: 'POST', path: '/shopping-list', body: { id: ID, name: 'Milch', list_id: 'wg' } });
		expect(calls[1].body).not.toHaveProperty('id');
	});

	it('sagt dem Server, wie lange das Abhaken her ist', async () => {
		const calls = server([200, item('a', { is_purchased: true })]);
		await sendShoppingOp({ type: 'setPurchased', id: 'a', is_purchased: true, queued_at: Date.now() - 90 * 60_000, list_id: 'wg' });
		expect(calls[0].body).toMatchObject({ is_purchased: true });
		expect((calls[0].body as { age_seconds: number }).age_seconds).toBeCloseTo(5400, -1);
	});

	it('nimmt den vorhandenen Artikel, wenn jemand schneller war, und setzt ihn wieder auf die Liste', async () => {
		const calls = server(
			[409, { error: 'gibt es' }],
			[200, { items: [item('a', { name: 'Brot' }), item('b', { name: 'milch', is_purchased: true })] }],
			[200, item('b', { quantity: '2', is_purchased: true })],
			[200, item('b', { quantity: '2' })]
		);
		const result = await sendShoppingOp(create({ quantity: '2' }));
		expect(result).toMatchObject({ id: 'b', quantity: '2', is_purchased: false });
		expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			'POST /shopping-list',
			'GET /shopping-lists/wg/items',
			'PUT /shopping-list/b',
			'PUT /shopping-list/b/purchased'
		]);
	});

	it('vergleicht Namen wie die Datenbank', async () => {
		server([409, { error: 'gibt es' }], [200, { items: [item('a', { name: 'Creme fraiche' })] }]);
		expect(await sendShoppingOp(create({ name: 'Crème fraîche' }))).toMatchObject({ id: 'a' });
		server([409, { error: 'gibt es' }], [200, { items: [item('a', { name: 'Brot' })] }]);
		await expect(sendShoppingOp(create({ name: 'Milch' }))).rejects.toMatchObject({ status: 409 });
	});

	it('gibt den Status weiter, damit die Warteschlange entscheiden kann', async () => {
		server([503, { error: 'offline' }]);
		const error = await sendShoppingOp({ type: 'deleteItem', id: 'a', queued_at: 1 }).catch((e) => e);
		expect(error).toBeInstanceOf(ShoppingApiError);
		expect(error.status).toBe(503);
	});
});

describe('Kopien auf dem Gerät', () => {
	it('ziehen nach, auch wenn die Liste gerade nicht offen ist', () => {
		writeCachedShoppingList([item('a'), item('b')], 'wg');
		const op: ShoppingQueueOp = { type: 'setPurchased', id: 'a', is_purchased: true, queued_at: 1, list_id: 'wg' };
		patchCachedShoppingList({ type: 'sent', op, item: item('a', { is_purchased: true }) });
		expect(readCachedShoppingList('wg')).toEqual([item('a', { is_purchased: true }), item('b')]);
		patchCachedShoppingList({ type: 'rejected', op, error: new ShoppingApiError('weg', 404) });
		expect(readCachedShoppingList('wg')).toEqual([item('b')]);
		// No copy, nothing to patch
		patchCachedShoppingList({ type: 'sent', op, item: item('a', { list_id: 'andere' }) });
		expect(readCachedShoppingList('andere')).toBeNull();
	});

	it('kennen die Übersicht der Listen', () => {
		expect(readCachedShoppingLists()).toBeNull();
		const lists = [{ id: 'wg', name: 'WG' }] as ShoppingList[];
		writeCachedShoppingLists(lists);
		expect(readCachedShoppingLists()).toEqual(lists);
	});
});
