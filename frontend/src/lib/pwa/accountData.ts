/**
 * What this device keeps of the signed-in account, apart from the finance plan
 * (that one clears itself, see financePlanDevice.ts). The keys of Crew lie in
 * IndexedDB (crew/identityStore.ts).
 *
 * The service worker keys its caches by URL only, not by token. After a change
 * of account, a slow (over 3 seconds) or offline request answered with the
 * previous account's data: its shopping list, favorites, courses.
 * Logging out clears all of it, logging in clears it when the device last
 * belonged to someone else. A session that only expired keeps it for the same
 * account.
 */

import { clearCrewKeys } from '../crew/identityStore';

/** Runtime caches in service-worker.ts that hold API answers for the signed-in account. */
export const ACCOUNT_CACHES = {
	shoppingList: 'shopping-list-cache',
	courses: 'courses-cache',
	favorites: 'favorites-cache',
	apiFallback: 'api-fallback-cache',
	prodApi: 'prod-api-cache'
} as const;

/** Caches the pages write themselves, without the service worker. */
export const ACCOUNT_PAGE_CACHES = {
	/** Last weather of the start place (lib/weather/startSnapshot.ts) */
	weatherStart: 'weather-start-cache',
	/** Channels, last messages and images of Crew (lib/crew/deviceCache.ts) */
	crew: 'crew-cache'
} as const;

/** Caches of earlier versions that held account data (`/api/auth/me`). */
const RETIRED_CACHES = ['user-cache'];

/** Prefix of the shopping lists kept for offline use (shoppingListService.ts). */
export const SHOPPING_LIST_CACHE_PREFIX = 'shopping_list_cache_v2:';

/** localStorage entries that belong to the account. */
const ACCOUNT_KEYS = [
	'shopping_last_list_id', 'consumption_last_location', 'dashboard_weather_cache', 'crew_last_channel', 'crew_last_channels',
	// Which places somebody looks at: climateBaseline, tideAvailability, elevationTiles. Where the device is stays, that is no account's
	'wx-climate-baseline-v1', 'wx-tide-availability', 'wx-world-terrain-v2'
];

/** Which account the data on this device belongs to. */
const OWNER_KEY = 'account_data_owner';
/** That somebody has signed in here before, not who: the start page then begins with the form instead of what Fulmio can do. */
const VISITED_KEY = 'signed_in_before';

function localStore(): Storage | undefined {
	try {
		return typeof localStorage === 'undefined' ? undefined : localStorage;
	} catch {
		// Safari with storage disabled throws on access
		return undefined;
	}
}

/** Whether an account is signed in on this device, whichever tab has done it. Without that nothing of it may be put away here any more. */
export function holdsSession(storage: Storage | undefined = localStore()): boolean {
	try {
		return storage?.getItem('auth_token') != null;
	} catch {
		return false;
	}
}

/** Whether anybody has ever signed in on this device. Outlives signing out, not the deletion of the account. */
export function signedInBefore(storage: Storage | undefined = localStore()): boolean {
	try {
		// Before 10.52 only the owner was noted, it is still there if the session just expired
		return storage?.getItem(VISITED_KEY) != null || storage?.getItem(OWNER_KEY) != null;
	} catch {
		return false;
	}
}

function cacheStore(): CacheStorage | undefined {
	return typeof caches === 'undefined' ? undefined : caches;
}

/** Removes the account's caches and localStorage entries. Never throws. */
export async function clearAccountData(
	storage: Storage | undefined = localStore(),
	cacheStorage: CacheStorage | undefined = cacheStore()
): Promise<void> {
	if (storage) {
		try {
			const keys: string[] = [];
			for (let i = 0; i < storage.length; i++) {
				const key = storage.key(i);
				if (key) keys.push(key);
			}
			for (const key of keys) {
				if (ACCOUNT_KEYS.includes(key) || key.startsWith(SHOPPING_LIST_CACHE_PREFIX)) {
					storage.removeItem(key);
				}
			}
		} catch {
			// nothing to clear without storage
		}
	}
	clearCrewKeys();
	if (cacheStorage) {
		const names = [
			...Object.values(ACCOUNT_CACHES),
			...Object.values(ACCOUNT_PAGE_CACHES),
			...RETIRED_CACHES
		];
		await Promise.all(names.map((name) => cacheStorage.delete(name).catch(() => false)));
	}
}

/** Before an account signs in: clears what another account left on this device. */
export async function claimDeviceFor(
	userId: string,
	storage: Storage | undefined = localStore(),
	cacheStorage: CacheStorage | undefined = cacheStore()
): Promise<void> {
	let owner: string | null = null;
	try {
		owner = storage?.getItem(OWNER_KEY) ?? null;
	} catch {
		owner = null;
	}
	if (owner !== userId) {
		await clearAccountData(storage, cacheStorage);
	}
	try {
		storage?.setItem(OWNER_KEY, userId);
		storage?.setItem(VISITED_KEY, '1');
	} catch {
		// a full storage only means the next login clears once more
	}
}

/** On logout: nothing of the account stays on the device. */
export async function releaseDevice(
	storage: Storage | undefined = localStore(),
	cacheStorage: CacheStorage | undefined = cacheStore()
): Promise<void> {
	await clearAccountData(storage, cacheStorage);
	try {
		storage?.removeItem(OWNER_KEY);
		storage?.setItem(VISITED_KEY, '1');
	} catch {
		// ignore
	}
}

/**
 * After an account was deleted: also what outlives signing out goes, such as how good its calls
 * should be or that push belongs to it. All of that carries the ID of the account in its name or in
 * what it holds. Never throws.
 */
export function forgetAccount(userId: string, storage: Storage | undefined = localStore()): void {
	if (!storage || !userId) return;
	try {
		const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '');
		for (const key of keys) {
			if (key.includes(userId) || storage.getItem(key)?.includes(userId)) storage.removeItem(key);
		}
		storage.removeItem(VISITED_KEY);
	} catch {
		// nothing to clear without storage
	}
}
