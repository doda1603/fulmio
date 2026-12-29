import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FavoritesService } from '../favoritesService';
import { forexService } from '../forexService';
import type { Location } from '../geocodingService';

vi.mock('../authService', () => ({ authService: { getAuthHeaders: () => ({}) } }));

const says = (body: unknown, status: number) =>
	vi.stubGlobal('fetch', vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })));
const noNetwork = () => vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
const OFFLINE = 'Keine Verbindung. Bitte später noch einmal.';

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	localStorage.clear();
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('Meine Orte sagen, was nicht ging', () => {
	const place = { name: 'Berlin', latitude: 52.5, longitude: 13.4 } as Location;
	const ways: [string, () => Promise<unknown>, string][] = [
		['merken', () => FavoritesService.addFavorite(place), 'Fehler beim Hinzufügen'],
		['entfernen', () => FavoritesService.removeFavorite('f1'), 'Fehler beim Löschen'],
		['Standard', () => FavoritesService.setDefaultFavorite('f1'), 'Fehler beim Setzen des Standard-Favoriten'],
		['umbenennen', () => FavoritesService.updateFavorite('f1', { nickname: 'Zuhause' }), 'Fehler beim Aktualisieren']
	];

	it.each(ways)('%s: der Satz des Servers in der Sprache auf dem Bildschirm', async (_, send, fallback) => {
		says({ error: 'Diesen Ort hast du schon gemerkt', lang: 'de' }, 409);
		await expect(send()).rejects.toThrow('Diesen Ort hast du schon gemerkt');
		says({ error: 'You have already saved this place', lang: 'en' }, 409);
		await expect(send()).rejects.toThrow(fallback);
	});

	it.each(ways)('%s: ohne Verbindung und bei der Seite eines Servers dazwischen', async (_, send, fallback) => {
		noNetwork();
		await expect(send()).rejects.toThrow(OFFLINE);
		says({ error: 'offline' }, 503);
		await expect(send()).rejects.toThrow(OFFLINE);
		says('<html>502 Bad Gateway</html>', 502);
		await expect(send()).rejects.toThrow(fallback);
	});
});

describe('Währungsrechner sagt, was nicht ging', () => {
	const ask = () => forexService.getRateWithMeta('EUR', 'USD', true);

	it('ohne Verbindung, ohne Kurs und wenn die Quelle ausfällt', async () => {
		noNetwork();
		await expect(ask()).rejects.toThrow(OFFLINE);
		says({ error: 'offline' }, 503);
		await expect(ask()).rejects.toThrow(OFFLINE);
		says({ error: 'whatever', lang: 'en' }, 404);
		await expect(ask()).rejects.toThrow('Für dieses Währungspaar gibt es keinen Kurs.');
		says({ code: 200, rates: {} }, 200);
		await expect(ask()).rejects.toThrow('Für dieses Währungspaar gibt es keinen Kurs.');
		says({ error: 'too many requests' , lang: 'en' }, 429);
		await expect(ask()).rejects.toThrow('Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal.');
	});

	it('liefert sonst den Kurs', async () => {
		says({ code: 200, rates: { EURUSD: { rate: 1.1, timestamp: 5 } } }, 200);
		await expect(ask()).resolves.toEqual({ rate: 1.1, timestamp: 5, pair: 'EURUSD' });
	});
});
