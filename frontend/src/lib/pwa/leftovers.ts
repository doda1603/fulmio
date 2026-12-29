/**
 * Modules that are gone since December 28, 2026. What they kept on the device goes too: the tours
 * and tiles of Maps take many megabytes, and its entries say where somebody lives and walks. Marktpuls
 * has left its settings. Runs at every start, a device may not have been opened for months.
 */

const CACHES = ['map-tiles', 'map-tile-index', 'pulse-cache'];
/** One cache for each downloaded tour */
const TOUR_CACHE = 'maps-tour:';
const KEYS = [
	'maps_running_tour',
	'maps_running_tour_progress',
	'maps.navApp',
	'maps.settings.v1',
	'maps.tourVoice',
	'superapp_route_favorites_cache'
];

/** Never throws. */
export async function clearLeftovers(storage: Storage | undefined, cacheStorage: CacheStorage | undefined): Promise<void> {
	try {
		for (const key of KEYS) storage?.removeItem(key);
	} catch {
		// nothing to clear without storage
	}
	const names = await cacheStorage?.keys().catch(() => []);
	const old = (names ?? []).filter((name) => CACHES.includes(name) || name.startsWith(TOUR_CACHE));
	await Promise.all(old.map((name) => cacheStorage!.delete(name).catch(() => false)));
}
