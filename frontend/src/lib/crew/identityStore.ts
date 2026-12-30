import type { OwnIdentity, PublicIdentity } from './identity';

/**
 * Where a device keeps the keys of Crew: IndexedDB, because it can hold a key that cannot be read out.
 * Signing out deletes all of it (lib/pwa/accountData.ts), so this file has to stay free of texts and small.
 */

const NAME = 'crew-keys';
const STORE = 'kv';

/** The keys of somebody else as this device has first seen or last accepted them */
export interface Pin {
	/** Old ones too, for what was written with them. The newest first. */
	keys: Pick<PublicIdentity, 'version' | 'public'>[];
	/** The safety number was compared */
	verified: boolean;
	/** Version of the own keys at that time. With new ones the number is another. */
	mine: number;
}

function run<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(NAME, 1);
		open.onupgradeneeded = () => void open.result.createObjectStore(STORE);
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const change = db.transaction(STORE, mode);
			const request = use(change.objectStore(STORE));
			const end = (act: () => void) => () => {
				db.close();
				act();
			};
			change.oncomplete = end(() => resolve(request.result));
			change.onabort = end(() => reject(change.error));
		};
	});
}

export const identityStore = {
	/** All versions this device knows, the newest first: what was written with older ones stays readable here */
	own: async (user: string) => ((await run('readonly', (s) => s.get(`own:${user}`))) as OwnIdentity[] | undefined) ?? [],
	async saveOwn(own: OwnIdentity): Promise<void> {
		const others = (await identityStore.own(own.user)).filter((o) => o.version !== own.version);
		await run('readwrite', (s) => s.put([own, ...others].sort((a, b) => b.version - a.version), `own:${own.user}`));
	},
	pin: async (user: string, peer: string) => ((await run('readonly', (s) => s.get(`pin:${user}:${peer}`))) as Pin | undefined) ?? null,
	savePin: async (user: string, peer: string, pin: Pin) => void (await run('readwrite', (s) => s.put(pin, `pin:${user}:${peer}`))),
	/** Number of the first encrypted message of a conversation this device has opened. After it nothing readable comes in any more. */
	since: async (user: string, channel: string) => ((await run('readonly', (s) => s.get(`since:${user}:${channel}`))) as number | undefined) ?? null,
	saveSince: async (user: string, channel: string, id: number) => void (await run('readwrite', (s) => s.put(id, `since:${user}:${channel}`)))
};

export type IdentityStore = typeof identityStore;

/** Whether signing out here would take keys away. */
export const hasCrewKeys = (user: string): Promise<boolean> => identityStore.own(user).then((own) => own.length > 0, () => false);

/** Everything of it, whoever it belongs to. Never fails: in a private window there is nothing to delete. */
export function clearCrewKeys(idb: IDBFactory | undefined = globalThis.indexedDB): void {
	try {
		idb?.deleteDatabase(NAME);
	} catch {}
}
