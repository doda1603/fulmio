/**
 * Finance plan: what the page (components/FinancePlan.tsx, written by financePlan/speicher.ts) stores
 * on a device, and the cleanup on logout. The plan itself is on the server, encrypted.
 */

/**
 * Plaintext local copy per account: `{ unsynced, data }`. With
 * unsaved changes also `base`, `baseVersion` and `planId`: the server state they build on,
 * for merging, and `unterwegs`: IDs of the envelopes whose response is still missing.
 * `data.aktivesSzenario` is the scenario this device shows.
 */
export const DEVICE_CACHE_PREFIX = 'finanzplan:daten:superapp:';
/** Plan state per account: `{ planId, version, salt, iter, keys }` (keys: key slots of a plan in format v2) */
export const DEVICE_META_PREFIX = 'finanzplan:superapp-meta:';
/** Plan ID for which the notice about the missing recovery code has already appeared */
export const DEVICE_CODE_HINT_PREFIX = 'finanzplan:code-hinweis:';
const DEVICE_PREFIXES = [DEVICE_CACHE_PREFIX, DEVICE_META_PREFIX, DEVICE_CODE_HINT_PREFIX];
/** IndexedDB with the keys derived from the finance plan password */
const DEVICE_DB = 'finanzplan';

/** On logout: delete the finance plan's keys and cached states on this device. */
export function clearFinancePlanDevice(storage: Storage = localStorage, idb: IDBFactory | undefined = globalThis.indexedDB): void {
	const doomed: string[] = [];
	for (let i = 0; i < storage.length; i++) {
		const key = storage.key(i);
		if (key && DEVICE_PREFIXES.some((p) => key.startsWith(p))) doomed.push(key);
	}
	for (const key of doomed) storage.removeItem(key);
	try {
		idb?.deleteDatabase(DEVICE_DB);
	} catch {
		// private window without IndexedDB: nothing to delete
	}
}

/** What this device knows about an account's plan: the last decrypted state and its version. */
export interface DevicePlan {
	data: unknown;
	/** Changes that are not on the server yet */
	unsynced: boolean;
	planId: string | null;
	version: number;
}

/** Reads this device's plaintext state (for the dashboard). null if the plan was never open here. */
export function readDevicePlan(userId: string | null | undefined, storage?: Storage): DevicePlan | null {
	if (!userId) return null;
	try {
		// Even accessing localStorage can throw if the browser blocks storage
		storage ??= globalThis.localStorage;
		if (!storage) return null;
		const cache = JSON.parse(storage.getItem(DEVICE_CACHE_PREFIX + userId) || 'null');
		if (!cache || typeof cache !== 'object' || !cache.data) return null;
		const meta = JSON.parse(storage.getItem(DEVICE_META_PREFIX + userId) || 'null');
		return {
			data: cache.data,
			unsynced: !!cache.unsynced,
			planId: typeof meta?.planId === 'string' ? meta.planId : null,
			version: Number(meta?.version) || 0
		};
	} catch {
		// blocked storage or broken JSON: as if never opened
		return null;
	}
}
