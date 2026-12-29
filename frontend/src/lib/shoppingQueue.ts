/**
 * The queue every change of the shopping list goes through, with or without a
 * connection. Asking `navigator.onLine` first and sending directly lost changes in
 * the store: with one bar of reception the phone still says it is online, the request
 * fails, and the item jumped back.
 *
 * Changes are kept in memory for the page and in the storage for the next start. A
 * storage that fails only costs the second part. Everything that touches the storage
 * runs one after the other, so no change is ever sent before the one it builds on.
 *
 * Storage, sender and account are passed in (shoppingSync.ts wires the real ones).
 */
import { get, writable, type Readable } from './store';
import type { ShoppingListItem } from './shoppingListService';
import { opItemId, remapOp, verdictFor, type ShoppingChange, type ShoppingQueueOp } from './shoppingOps';
import { opsOf } from './shoppingQueueOwner';

export interface QueueStorage {
	all(): Promise<ShoppingQueueOp[]>;
	/** Adds a change or replaces the one with the same `queued_at`. */
	put(op: ShoppingQueueOp): Promise<void>;
	remove(queuedAt: number): Promise<void>;
}

export type QueueEvent =
	| { type: 'sent'; op: ShoppingQueueOp; item: ShoppingListItem | null }
	| { type: 'rejected'; op: ShoppingQueueOp; error: unknown };

export interface QueueDeps {
	storage: QueueStorage;
	/** Account that is signed in, only its changes are sent. */
	owner: () => string | undefined;
	online: () => boolean;
	/** Sends a change and returns the item as the server has it now. */
	send: (op: ShoppingQueueOp) => Promise<ShoppingListItem | null>;
	/** Runs for every settled change, also while the shopping list is not open. */
	onSettled?: (event: QueueEvent) => void;
	now?: () => number;
	storageTimeoutMs?: number;
}

export interface ShoppingQueue {
	/** All queued changes of this device, use `opsOf` for those of an account. */
	queued: Readable<ShoppingQueueOp[]>;
	/** The last attempt left changes behind. */
	stuck: Readable<boolean>;
	/** Queues a change and starts sending. The change shows in `queued` at once. */
	add(change: ShoppingChange): ShoppingQueueOp;
	/** Reads the storage: changes from the last visit and from other tabs. */
	load(): Promise<void>;
	/** Sends what is queued. True when nothing is left. */
	sync(): Promise<boolean>;
	/** Goes up with every settled change. A list that was requested before is out of date. */
	version(): number;
	/** Reports settled changes until the returned function is called. */
	subscribe(listener: (event: QueueEvent) => void): () => void;
}

export function createShoppingQueue(deps: QueueDeps): ShoppingQueue {
	const now = deps.now ?? Date.now;
	const storageTimeoutMs = deps.storageTimeoutMs ?? 4_000;
	const queued = writable<ShoppingQueueOp[]>([]);
	const stuck = writable(false);
	const listeners = new Set<(event: QueueEvent) => void>();

	/** Keys known to be in the storage. One that is gone from there was sent by another tab. */
	let stored = new Set<number>();
	/** Keys that are done, in case the storage did not let go of them. */
	const settled = new Set<number>();
	/** Ids the server has given to items created here. */
	const renamed = new Map<string, string>();
	let lastKey = 0;
	let version = 0;
	let chain: Promise<unknown> = Promise.resolve();
	let running: Promise<boolean> | null = null;
	let again = false;

	/** One storage job after the other. Safari sometimes never answers, so each has a limit. */
	function serial(job: () => Promise<void>): Promise<void> {
		const next = chain.then(async () => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([
					job(),
					new Promise<never>((_, reject) => {
						timer = setTimeout(() => reject(new Error('Speicher antwortet nicht')), storageTimeoutMs);
					})
				]);
			} catch (error) {
				console.warn('[Einkaufsliste] Warteschlange nicht gespeichert:', error);
			} finally {
				clearTimeout(timer);
			}
		});
		chain = next;
		return next;
	}

	function rename(op: ShoppingQueueOp): ShoppingQueueOp {
		let result = op;
		for (const [from, to] of renamed) result = remapOp(result, from, to);
		return result;
	}

	function load(): Promise<void> {
		return serial(async () => {
			const found = (await deps.storage.all()).filter((op) => !settled.has(op.queued_at)).map(rename);
			const keys = new Set(found.map((op) => op.queued_at));
			queued.update((ops) =>
				[...found, ...ops.filter((op) => !keys.has(op.queued_at) && !stored.has(op.queued_at))].sort(
					(a, b) => a.queued_at - b.queued_at
				)
			);
			stored = keys;
		});
	}

	function drop(op: ShoppingQueueOp) {
		settled.add(op.queued_at);
		queued.update((ops) => ops.filter((entry) => entry.queued_at !== op.queued_at));
		void serial(() => deps.storage.remove(op.queued_at));
	}

	function add(change: ShoppingChange): ShoppingQueueOp {
		lastKey = Math.max(now(), lastKey + 1);
		const op = { ...change, queued_at: lastKey, owner: deps.owner() } as ShoppingQueueOp;
		if (op.type === 'reorder') {
			// Only the last order counts
			for (const old of get(queued)) {
				if (old.type === 'reorder' && old.list_id === op.list_id && old.owner === op.owner) drop(old);
			}
		}
		queued.update((ops) => [...ops, op]);
		void serial(async () => {
			await deps.storage.put(op);
			stored.add(op.queued_at);
		});
		void sync();
		return op;
	}

	function settle(event: QueueEvent) {
		const { op } = event;
		version += 1;
		drop(op);
		if (op.type === 'createItem') {
			if (event.type === 'rejected') {
				// Without the item, what was done to it afterwards has no target
				for (const follower of get(queued)) {
					if (opItemId(follower) === op.temp_id) drop(follower);
				}
			} else if (event.item && event.item.id !== op.temp_id) {
				renamed.set(op.temp_id, event.item.id);
				const before = get(queued);
				queued.set(before.map(rename));
				for (const [index, entry] of get(queued).entries()) {
					if (entry !== before[index]) void serial(() => deps.storage.put(entry));
				}
			}
		}
		deps.onSettled?.(event);
		for (const listener of listeners) listener(event);
	}

	/** Sends in order until the queue is empty (true) or the connection fails (false). */
	async function drain(): Promise<boolean> {
		const passed = new Set<number>();
		const waiting = new Set<string>();
		for (;;) {
			// Read again before every change: another tab may have sent it by now
			await load();
			const op = opsOf(get(queued), deps.owner()).find((entry) => !passed.has(entry.queued_at));
			if (!op) return passed.size === 0;
			if (!deps.online()) return false;
			const id = opItemId(op);
			if (id && waiting.has(id)) {
				passed.add(op.queued_at);
				continue;
			}
			let event: QueueEvent;
			try {
				event = { type: 'sent', op, item: await deps.send(op) };
			} catch (error) {
				const verdict = verdictFor(error, op, now());
				if (verdict === 'wait') return false;
				if (verdict === 'skip') {
					passed.add(op.queued_at);
					if (id) waiting.add(id);
					continue;
				}
				event = { type: 'rejected', op, error };
			}
			settle(event);
		}
	}

	function sync(): Promise<boolean> {
		if (running) {
			again = true;
			return running;
		}
		running = (async () => {
			let clear = false;
			try {
				do {
					again = false;
					clear = await drain();
				} while (again && clear);
			} finally {
				running = null;
			}
			stuck.set(!clear);
			return clear;
		})();
		return running;
	}

	return {
		queued: { subscribe: queued.subscribe },
		stuck: { subscribe: stuck.subscribe },
		add,
		load,
		sync,
		version: () => version,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		}
	};
}
