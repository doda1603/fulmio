import { describe, expect, it } from 'vitest';
import { clearLeftovers } from './leftovers';

describe('clearLeftovers', () => {
	it('räumt weg, was Maps und Marktpuls hinterlassen haben, und lässt alles andere stehen', async () => {
		localStorage.setItem('maps_running_tour', '{}');
		localStorage.setItem('superapp_route_favorites_cache', '[]');
		localStorage.setItem('auth_token', 't');
		const open = new Set(['maps-tour:7c1f', 'maps-tour:9a', 'map-tiles', 'map-tile-index', 'pulse-cache', 'terrain-tiles', 'crew-cache']);
		const caches = { keys: async () => [...open], delete: async (name: string) => open.delete(name) } as unknown as CacheStorage;
		await clearLeftovers(localStorage, caches);
		expect([...open]).toEqual(['terrain-tiles', 'crew-cache']);
		expect(localStorage.getItem('maps_running_tour')).toBeNull();
		expect(localStorage.getItem('superapp_route_favorites_cache')).toBeNull();
		expect(localStorage.getItem('auth_token')).toBe('t');
	});

	it('wirft nicht ohne Speicher und Caches', async () => {
		await expect(clearLeftovers(undefined, undefined)).resolves.toBeUndefined();
	});
});
