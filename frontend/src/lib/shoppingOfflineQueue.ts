/** Where the queue of the shopping list outlives a restart: IndexedDB. See shoppingQueue.ts. */
import type { ShoppingQueueOp } from './shoppingOps';
import type { QueueStorage } from './shoppingQueue';

const DB_NAME = 'superapp-shopping';
const STORE_NAME = 'shoppingQueue';
const DB_VERSION = 1;

function openDB(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME, { keyPath: 'queued_at' });
			}
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

/** Opens anew each time: iOS cuts a connection that was left open in the background. */
async function run<T>(mode: IDBTransactionMode, job: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const db = await openDB();
	try {
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction(STORE_NAME, mode);
			const request = job(tx.objectStore(STORE_NAME));
			tx.oncomplete = () => resolve(request.result);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error ?? new Error('IndexedDB abgebrochen'));
		});
	} finally {
		db.close();
	}
}

export const idbQueueStorage: QueueStorage = {
	all: async () => ((await run('readonly', (store) => store.getAll())) as ShoppingQueueOp[]) ?? [],
	put: async (op) => {
		await run('readwrite', (store) => store.put(op));
	},
	remove: async (queuedAt) => {
		await run('readwrite', (store) => store.delete(queuedAt));
	}
};

/** An account was deleted: nobody will ever send what it had changed. */
export async function forgetQueueOf(owner: string): Promise<void> {
	for (const op of await idbQueueStorage.all()) {
		if (op.owner === owner) await idbQueueStorage.remove(op.queued_at);
	}
}
