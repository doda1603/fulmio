import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	ACCOUNT_CACHES,
	ACCOUNT_PAGE_CACHES,
	claimDeviceFor,
	clearAccountData,
	forgetAccount,
	releaseDevice,
	signedInBefore
} from './accountData';

function fakeStorage(entries: Record<string, string> = {}): Storage {
	const map = new Map(Object.entries(entries));
	return {
		get length() {
			return map.size;
		},
		key: (i: number) => [...map.keys()][i] ?? null,
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
		removeItem: (k: string) => void map.delete(k),
		clear: () => map.clear()
	};
}

function fakeCaches(names: string[]) {
	const open = new Set(names);
	return {
		open,
		storage: {
			keys: async () => [...open],
			delete: async (name: string) => open.delete(name)
		} as unknown as CacheStorage
	};
}

const ACCOUNT_ENTRIES = {
	'shopping_list_cache_v2:default': '{"items":[]}',
	'shopping_list_cache_v2:list-2': '{"items":[]}',
	shopping_last_list_id: 'list-2',
	consumption_last_location: 'loc-1',
	dashboard_weather_cache: '{}',
	'wx-tide-availability': '{}',
	'wx-world-terrain-v2': '{}'
};
const DEVICE_ENTRIES = { theme: 'dark', 'pwa-installed': '1', gps_position_cache: '{}', auth_token: 't' };

describe('clearAccountData', () => {
	it('löscht Caches und Einträge des Kontos, Geräte-Einstellungen bleiben', async () => {
		const storage = fakeStorage({ ...ACCOUNT_ENTRIES, ...DEVICE_ENTRIES });
		const caches = fakeCaches([
			...Object.values(ACCOUNT_CACHES),
			...Object.values(ACCOUNT_PAGE_CACHES),
			'user-cache',
			'terrain-tiles',
			'weather-api-cache'
		]);
		await clearAccountData(storage, caches.storage);
		expect([...caches.open].sort()).toEqual(['terrain-tiles', 'weather-api-cache']);
		for (const key of Object.keys(ACCOUNT_ENTRIES)) expect(storage.getItem(key)).toBeNull();
		for (const [key, value] of Object.entries(DEVICE_ENTRIES)) expect(storage.getItem(key)).toBe(value);
	});

	it('wirft nicht ohne Speicher und Caches', async () => {
		await expect(clearAccountData(undefined, undefined)).resolves.toBeUndefined();
	});
});

describe('Schlüssel aus Crew', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('gehen beim Abmelden mit, auch wenn der Browser keine Datenbank hergibt', async () => {
		const deleteDatabase = vi.fn();
		vi.stubGlobal('indexedDB', { deleteDatabase });
		await clearAccountData(fakeStorage(), fakeCaches([]).storage);
		expect(deleteDatabase).toHaveBeenCalledWith('crew-keys');
		deleteDatabase.mockImplementation(() => {
			throw new Error('SecurityError');
		});
		await expect(clearAccountData(fakeStorage(), fakeCaches([]).storage)).resolves.toBeUndefined();
	});
});

describe('claimDeviceFor', () => {
	it('leert, wenn das Gerät zuletzt einem anderen Konto gehörte', async () => {
		const storage = fakeStorage({ ...ACCOUNT_ENTRIES, account_data_owner: 'anna' });
		const caches = fakeCaches(Object.values(ACCOUNT_CACHES));
		await claimDeviceFor('ben', storage, caches.storage);
		expect(storage.getItem('shopping_last_list_id')).toBeNull();
		expect(caches.open.size).toBe(0);
		expect(storage.getItem('account_data_owner')).toBe('ben');
	});

	it('lässt alles stehen, wenn dasselbe Konto sich nach abgelaufener Sitzung wieder anmeldet', async () => {
		const storage = fakeStorage({ ...ACCOUNT_ENTRIES, account_data_owner: 'anna' });
		const caches = fakeCaches(Object.values(ACCOUNT_CACHES));
		await claimDeviceFor('anna', storage, caches.storage);
		expect(storage.getItem('shopping_last_list_id')).toBe('list-2');
		expect(caches.open.size).toBe(Object.values(ACCOUNT_CACHES).length);
	});

	it('leert einmal, wenn noch kein Konto vermerkt ist', async () => {
		const storage = fakeStorage({ ...ACCOUNT_ENTRIES });
		await claimDeviceFor('anna', storage, fakeCaches([]).storage);
		expect(storage.getItem('shopping_last_list_id')).toBeNull();
		expect(storage.getItem('account_data_owner')).toBe('anna');
	});
});

describe('releaseDevice', () => {
	it('leert und vergisst das Konto', async () => {
		const storage = fakeStorage({ ...ACCOUNT_ENTRIES, account_data_owner: 'anna' });
		await releaseDevice(storage, fakeCaches([]).storage);
		expect(storage.getItem('account_data_owner')).toBeNull();
		expect(storage.getItem('consumption_last_location')).toBeNull();
	});
});

describe('forgetAccount', () => {
	it('nimmt alles mit, was zum Konto gehört, auch was ein Abmelden übersteht', () => {
		const storage = fakeStorage({ ...DEVICE_ENTRIES, 'crew_media:anna-1': '{}', push_device: '{"user":"anna-1"}', 'crew_media:ben-2': '{}' });
		forgetAccount('anna-1', storage);
		expect(storage.getItem('crew_media:anna-1')).toBeNull();
		expect(storage.getItem('push_device')).toBeNull();
		expect(storage.getItem('crew_media:ben-2')).toBe('{}');
		expect(storage.getItem('theme')).toBe('dark');
	});

	it('rührt ohne Konto nichts an', () => {
		const storage = fakeStorage(DEVICE_ENTRIES);
		forgetAccount('', storage);
		expect(storage.length).toBe(Object.keys(DEVICE_ENTRIES).length);
	});
});

describe('signedInBefore', () => {
	const none = fakeCaches([]).storage;

	it('is no on a new device, and without storage', () => {
		expect(signedInBefore(fakeStorage({ theme: 'dark' }))).toBe(false);
		expect(signedInBefore(undefined)).toBe(false);
	});

	it('stays after signing out, without saying who it was', async () => {
		const storage = fakeStorage();
		await claimDeviceFor('anna-1', storage, none);
		await releaseDevice(storage, none);
		expect(signedInBefore(storage)).toBe(true);
		expect(Array.from({ length: storage.length }, (_, i) => storage.getItem(storage.key(i)!)).join()).not.toContain('anna-1');
	});

	it('also counts for whoever signed in before this was noted', async () => {
		expect(signedInBefore(fakeStorage({ account_data_owner: 'anna-1' }))).toBe(true);
		const storage = fakeStorage({ account_data_owner: 'anna-1' });
		await releaseDevice(storage, none);
		expect(signedInBefore(storage)).toBe(true);
	});

	it('goes with the account once that is deleted', async () => {
		const storage = fakeStorage();
		await claimDeviceFor('anna-1', storage, none);
		await releaseDevice(storage, none);
		forgetAccount('anna-1', storage);
		expect(signedInBefore(storage)).toBe(false);
	});
});

describe('service-worker.ts', () => {
	it('legt Antworten des Kontos nur in Caches aus ACCOUNT_CACHES', () => {
		const sw = readFileSync(resolve(process.cwd(), 'src/service-worker.ts'), 'utf8');
		// Literal cache names are public data only. A new cache for API answers of the
		// account belongs in ACCOUNT_CACHES, so logout and a change of account clear it.
		const literal = [...sw.matchAll(/cacheName:\s*'([^']+)'/g)].map((m) => m[1]).sort();
		expect(literal).toEqual([
			'air-quality-cache',
			'backend-weather-cache',
			'marine-api-cache',
			'terrain-tiles',
			'weather-api-cache'
		]);
		for (const key of Object.keys(ACCOUNT_CACHES)) {
			expect(sw).toContain(`cacheName: ACCOUNT_CACHES.${key}`);
		}
		// Who is signed in must never come from a cache.
		expect(sw).not.toMatch(/'\/api\/auth\/me'[\s\S]{0,120}NetworkFirst/);
	});
});
