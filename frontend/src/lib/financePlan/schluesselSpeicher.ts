/**
 * A tiny store in IndexedDB for the finance plan's keys. They are kept here as non-extractable; without
 * IndexedDB (private window) every call fails, and the finance plan asks again the next time it is opened.
 */
function idb<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open('finanzplan', 1);
		open.onupgradeneeded = () => open.result.createObjectStore('kv');
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result, tx = db.transaction('kv', mode), request = fn(tx.objectStore('kv'));
			tx.oncomplete = () => {
				db.close();
				resolve(request.result);
			};
			tx.onerror = () => {
				db.close();
				reject(tx.error);
			};
		};
	});
}

export const schluesselSpeicher = {
	get: (key: string): Promise<unknown> => idb('readonly', (s) => s.get(key) as IDBRequest<unknown>),
	set: (key: string, wert: unknown): Promise<unknown> => idb('readwrite', (s) => s.put(wert, key)),
	del: (key: string): Promise<unknown> => idb('readwrite', (s) => s.delete(key)),
	keys: (): Promise<IDBValidKey[]> => idb('readonly', (s) => s.getAllKeys()),
};
export type SchluesselSpeicher = typeof schluesselSpeicher;
