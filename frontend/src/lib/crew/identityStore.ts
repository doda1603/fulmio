import type { OwnIdentity, PublicIdentity } from './identity';

/**
 * Where a device keeps the account key and the keys of Crew: IndexedDB, because it can hold a key that cannot be read out.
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

/**
 * What this device has seen of a conversation. From then on it is encrypted, and with this person,
 * whatever the server says about it later.
 */
export interface Bond {
	peer: string;
	/** Number of the first encrypted message this device has opened. After it nothing readable comes in any more. */
	first: number | null;
}

/** The account key on this device, see account/secrets.ts */
export interface StoredAccount {
	id: string;
	raw: Uint8Array<ArrayBuffer>;
	/** The recovery code opens it too */
	coded: boolean;
	/** Those that counted before, the newest first: something may still be wrapped with them */
	earlier?: { id: string; raw: Uint8Array<ArrayBuffer> }[];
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
	account: async (user: string) => ((await run('readonly', (s) => s.get(`account:${user}`))) as StoredAccount | undefined) ?? null,
	saveAccount: async (user: string, account: StoredAccount) => void (await run('readwrite', (s) => s.put(account, `account:${user}`))),
	/** All versions this device knows, the newest first: what was written with older ones stays readable here */
	own: async (user: string) => ((await run('readonly', (s) => s.get(`own:${user}`))) as OwnIdentity[] | undefined) ?? [],
	async saveOwn(own: OwnIdentity): Promise<void> {
		const others = (await identityStore.own(own.user)).filter((o) => o.version !== own.version);
		await run('readwrite', (s) => s.put([own, ...others].sort((a, b) => b.version - a.version), `own:${own.user}`));
	},
	pin: async (user: string, peer: string) => ((await run('readonly', (s) => s.get(`pin:${user}:${peer}`))) as Pin | undefined) ?? null,
	savePin: async (user: string, peer: string, pin: Pin) => void (await run('readwrite', (s) => s.put(pin, `pin:${user}:${peer}`))),
	bond: async (user: string, channel: string) => ((await run('readonly', (s) => s.get(`bond:${user}:${channel}`))) as Bond | undefined) ?? null,
	/** Adds to what is known. A conversation never changes hands, and its beginning only moves back. */
	bind: async (user: string, channel: string, more: Partial<Bond>) =>
		void (await run('readwrite', (s) => {
			const known = s.get(`bond:${user}:${channel}`) as IDBRequest<Bond | undefined>;
			known.onsuccess = () => s.put(tighter(known.result, more), `bond:${user}:${channel}`);
			return known;
		})),
	/** Who somebody is that goes by a name. People tell each other apart by it, so nobody else may take its place unnoticed. */
	named: async (user: string, name: string) => ((await run('readonly', (s) => s.get(`name:${user}:${name.toLowerCase()}`))) as string | undefined) ?? null,
	saveName: async (user: string, name: string, peer: string) => void (await run('readwrite', (s) => s.put(peer, `name:${user}:${name.toLowerCase()}`)))
};

export function tighter(known: Bond | undefined, { peer = '', first = null }: Partial<Bond>): Bond {
	const least = Math.min(known?.first ?? Infinity, first ?? Infinity);
	return { peer: known?.peer || peer, first: least === Infinity ? null : least };
}

export type IdentityStore = typeof identityStore;

/** Whether anything here can be opened */
export const hasCrewKeys = (user: string): Promise<boolean> => identityStore.own(user).then((own) => own.length > 0, () => false);

/**
 * Whether signing out here would take away keys that nothing else brings back: only on a device from before
 * December 30, 2026 that has not asked for the password since.
 */
export const hasLooseKeys = async (user: string): Promise<boolean> => {
	try {
		return !(await identityStore.account(user)) && (await identityStore.own(user)).length > 0;
	} catch {
		return false;
	}
};

/** Everything of it, whoever it belongs to. Never fails: in a private window there is nothing to delete. */
export function clearCrewKeys(idb: IDBFactory | undefined = globalThis.indexedDB): void {
	try {
		idb?.deleteDatabase(NAME);
	} catch {}
}
