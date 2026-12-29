import { get } from './store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShoppingListItem } from './shoppingListService';
import { opItemId, type ShoppingQueueOp } from './shoppingOps';
import { createShoppingQueue, type QueueDeps, type QueueEvent, type QueueStorage } from './shoppingQueue';

afterEach(() => vi.restoreAllMocks());

function memoryStorage(start: ShoppingQueueOp[] = []) {
	const ops = new Map(start.map((op) => [op.queued_at, op]));
	const storage: QueueStorage = {
		all: async () => [...ops.values()].sort((a, b) => a.queued_at - b.queued_at),
		put: async (op) => void ops.set(op.queued_at, structuredClone(op)),
		remove: async (key) => void ops.delete(key)
	};
	return { ops, storage };
}

const answer = (id: string): ShoppingListItem => ({
	id,
	list_id: '',
	name: id,
	is_purchased: false,
	sort_order: 1,
	created_at: '',
	updated_at: ''
});
const failure = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
const noConnection = () => new TypeError('Load failed');

/** A queue whose sender does what `respond` says and notes every attempt. */
function setup(over: Partial<QueueDeps> = {}, start: ShoppingQueueOp[] = []) {
	const { ops, storage } = memoryStorage(start);
	const attempts: ShoppingQueueOp[] = [];
	const events: QueueEvent[] = [];
	const net = {
		online: true,
		respond: (op: ShoppingQueueOp): ShoppingListItem | null => answer(opItemId(op) ?? 'x')
	};
	const queue = createShoppingQueue({
		storage,
		owner: () => 'anna',
		online: () => net.online,
		send: async (op) => {
			attempts.push(op);
			return net.respond(op);
		},
		...over
	});
	queue.subscribe((event) => events.push(event));
	return { queue, net, attempts, events, ops };
}

const check = (id: string) => ({ type: 'setPurchased', id, is_purchased: true, list_id: '' }) as const;
const create = (temp_id: string, name = temp_id) => ({ type: 'createItem', temp_id, name, quantity: null, list_id: '' }) as const;

describe('shoppingQueue', () => {
	it('zeigt eine Änderung sofort und sendet sie im Hintergrund', async () => {
		const { queue, events, ops } = setup();
		queue.add(check('milch'));
		expect(get(queue.queued)).toHaveLength(1);
		expect(await queue.sync()).toBe(true);
		expect(get(queue.queued)).toEqual([]);
		expect(events).toMatchObject([{ type: 'sent', op: { id: 'milch' }, item: { id: 'milch' } }]);
		await queue.load();
		expect(ops.size).toBe(0);
		expect(queue.version()).toBe(1);
	});

	it('behält bei totem Netz alles, obwohl das Gerät online meldet, und sendet später in Reihenfolge', async () => {
		const { queue, net, attempts, events, ops } = setup();
		net.respond = () => {
			throw noConnection();
		};
		queue.add(create('eier'));
		queue.add(check('eier'));
		queue.add(check('milch'));
		expect(await queue.sync()).toBe(false);
		expect(get(queue.stuck)).toBe(true);
		expect(events).toEqual([]);
		await queue.load();
		expect(ops.size).toBe(3);

		attempts.length = 0;
		net.respond = (op) => answer(opItemId(op)!);
		expect(await queue.sync()).toBe(true);
		expect(attempts.map((op) => [op.type, opItemId(op)])).toEqual([
			['createItem', 'eier'],
			['setPurchased', 'eier'],
			['setPurchased', 'milch']
		]);
		expect(get(queue.stuck)).toBe(false);
	});

	it('versucht es gar nicht erst, wenn das Gerät offline ist', async () => {
		const { queue, net, attempts } = setup();
		net.online = false;
		queue.add(check('milch'));
		expect(await queue.sync()).toBe(false);
		expect(attempts).toEqual([]);
	});

	it('sendet nach einem Neustart, was liegen geblieben ist', async () => {
		const before = setup();
		before.net.online = false;
		before.queue.add(check('milch'));
		await before.queue.load();

		const after = setup({}, [...before.ops.values()]);
		expect(await after.queue.sync()).toBe(true);
		expect(after.attempts).toMatchObject([{ id: 'milch', owner: 'anna' }]);
	});

	it('merkt sich die Kennung des Servers, auch wenn danach die Verbindung abreißt', async () => {
		const first = setup();
		let sent = 0;
		first.net.respond = () => {
			if (++sent > 1) throw noConnection();
			return answer('server-1');
		};
		first.queue.add(create('temp_1', 'Eier'));
		first.queue.add(check('temp_1'));
		expect(await first.queue.sync()).toBe(false);
		expect(get(first.queue.queued)).toMatchObject([{ type: 'setPurchased', id: 'server-1' }]);
		await first.queue.load();

		// The next start knows it as well
		const second = setup({}, [...first.ops.values()]);
		await second.queue.sync();
		expect(second.attempts).toMatchObject([{ type: 'setPurchased', id: 'server-1' }]);
	});

	it('meldet Abgelehntes und lässt mit dem Artikel auch fallen, was auf ihn folgt', async () => {
		const { queue, net, attempts, events } = setup();
		net.respond = (op) => {
			if (op.type === 'createItem') throw failure(404);
			return answer(opItemId(op)!);
		};
		queue.add(create('eier'));
		queue.add(check('eier'));
		queue.add(check('milch'));
		expect(await queue.sync()).toBe(true);
		expect(events.map((e) => [e.type, opItemId(e.op)])).toEqual([
			['rejected', 'eier'],
			['sent', 'milch']
		]);
		expect(attempts).toHaveLength(2);
	});

	it('lässt sich von einem Serverfehler nicht aufhalten, hält aber die Reihenfolge je Artikel', async () => {
		const { queue, net, attempts } = setup();
		net.respond = (op) => {
			if (opItemId(op) === 'eier') throw failure(500);
			return answer(opItemId(op)!);
		};
		queue.add(create('eier'));
		queue.add(check('eier'));
		queue.add(check('milch'));
		expect(await queue.sync()).toBe(false);
		expect(attempts.filter((op) => opItemId(op) === 'eier').every((op) => op.type === 'createItem')).toBe(true);
		expect(get(queue.queued).map(opItemId)).toEqual(['eier', 'eier']);
	});

	it('sendet nur für das angemeldete Konto', async () => {
		const foreign: ShoppingQueueOp = { ...check('fremd'), queued_at: 1, owner: 'ben' };
		const { queue, attempts, ops } = setup({}, [foreign]);
		queue.add(check('milch'));
		expect(await queue.sync()).toBe(true);
		expect(attempts.map(opItemId)).toEqual(['milch']);
		expect([...ops.values()]).toEqual([foreign]);
	});

	it('sendet nicht noch einmal, was ein anderer Tab erledigt hat', async () => {
		const { queue, net, attempts, ops } = setup();
		net.online = false;
		queue.add(check('milch'));
		await queue.sync();
		ops.clear();
		net.online = true;
		expect(await queue.sync()).toBe(true);
		expect(attempts).toEqual([]);
		expect(get(queue.queued)).toEqual([]);
	});

	it('behält nur die letzte Reihenfolge einer Liste', async () => {
		const { queue, net, attempts } = setup();
		net.online = false;
		queue.add({ type: 'reorder', item_ids: ['a', 'b'], list_id: '' });
		queue.add({ type: 'reorder', item_ids: ['x'], list_id: 'wg' });
		queue.add({ type: 'reorder', item_ids: ['b', 'a'], list_id: '' });
		net.online = true;
		await queue.sync();
		expect(attempts).toMatchObject([{ item_ids: ['x'] }, { item_ids: ['b', 'a'] }]);
	});

	it('arbeitet ohne Speicher weiter', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const broken = async () => {
			throw new Error('kein Speicher');
		};
		const { queue, attempts } = setup({ storage: { all: broken, put: broken, remove: broken } });
		queue.add(check('milch'));
		queue.add(check('brot'));
		expect(await queue.sync()).toBe(true);
		expect(attempts.map(opItemId)).toEqual(['milch', 'brot']);
	});

	it('wartet nicht ewig auf einen Speicher, der nie antwortet', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const never = () => new Promise<never>(() => {});
		const { queue, attempts } = setup({ storage: { all: never, put: never, remove: never }, storageTimeoutMs: 5 });
		queue.add(check('milch'));
		expect(await queue.sync()).toBe(true);
		expect(attempts).toHaveLength(1);
	});

	it('nimmt mit, was während des Sendens dazukommt', async () => {
		const { queue, net, attempts } = setup();
		net.respond = (op) => {
			if (opItemId(op) === 'milch') queue.add(check('brot'));
			return answer(opItemId(op)!);
		};
		queue.add(check('milch'));
		expect(await queue.sync()).toBe(true);
		expect(attempts.map(opItemId)).toEqual(['milch', 'brot']);
	});
});
