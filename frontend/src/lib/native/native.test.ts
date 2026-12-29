import { afterEach, describe, expect, it, vi } from 'vitest';
import { neverCached } from '../pwa/apiRoutes';
import { closeOnBack, goBack, type BackDeps } from './back';
import { OFFLINE_MAX_AGE_MS, PATIENCE_MS, SLOW_MAX_AGE_MS, withOfflineCopies, type CopyStore } from './offlineCopies';
import { createShare, PIECE } from './sharing';
import { cacheKey } from './shell';
import { groundOf, isDark, rgbOf } from './statusBar';

afterEach(() => vi.useRealTimers());

describe('withOfflineCopies', () => {
	const API = 'https://api.example/api';

	function setup() {
		const kept = new Map<string, Response>();
		const store: CopyStore = {
			match: async (url) => kept.get(url)?.clone(),
			put: async (url, response) => void kept.set(url, response),
			keys: async () => [...kept.keys()].map((url) => ({ url })),
			delete: async (url) => kept.delete(url)
		};
		const net = vi.fn<typeof fetch>();
		let time = 1_000_000;
		const get = withOfflineCopies(net, API, async () => store, () => time);
		return { kept, net, get, later: (ms: number) => (time += ms) };
	}
	const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

	it('zeigt ohne Verbindung den letzten Stand, aber nur einen Tag lang', async () => {
		const { net, get, later } = setup();
		net.mockResolvedValueOnce(new Response('eins'));
		expect(await (await get(`${API}/dashboard`)).text()).toBe('eins');
		await settle();
		net.mockRejectedValue(new TypeError('Failed to fetch'));
		later(OFFLINE_MAX_AGE_MS);
		expect(await (await get(`${API}/dashboard`)).text()).toBe('eins');
		later(1);
		await expect(get(`${API}/dashboard`)).rejects.toThrow('Failed to fetch');
	});

	it('nimmt den letzten Stand auch, wenn der Server lange braucht, solange er frisch ist', async () => {
		const { net, get, later } = setup();
		net.mockResolvedValueOnce(new Response('alt'));
		await get(`${API}/dashboard`);
		await settle();
		vi.useFakeTimers();
		net.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(new Response('neu')), PATIENCE_MS * 2)));
		const soon = get(`${API}/dashboard`);
		await vi.advanceTimersByTimeAsync(PATIENCE_MS);
		expect(await (await soon).text()).toBe('alt');
		later(SLOW_MAX_AGE_MS + 1);
		const late = get(`${API}/dashboard`);
		await vi.advanceTimersByTimeAsync(PATIENCE_MS * 2);
		expect(await (await late).text()).toBe('neu');
	});

	it('hebt nichts auf, was frisch sein muss, keine Fehler und nichts Fremdes', async () => {
		const { kept, net, get } = setup();
		net.mockImplementation(async () => new Response('x'));
		await get(`${API}/crew/state`);
		await get(`${API}/auth/me`);
		await get(`${API}/favorites`, { method: 'POST' });
		await get('https://api.open-meteo.com/v1/forecast');
		net.mockImplementation(async () => new Response('kaputt', { status: 500 }));
		await get(`${API}/dashboard`);
		await settle();
		expect([...kept.keys()]).toEqual([]);
	});

	it('gibt nach einem Abbruch keinen alten Stand heraus', async () => {
		const { net, get } = setup();
		net.mockResolvedValueOnce(new Response('eins'));
		await get(`${API}/dashboard`);
		await settle();
		net.mockRejectedValue(new DOMException('weg', 'AbortError'));
		await expect(get(`${API}/dashboard`, { signal: AbortSignal.abort() })).rejects.toThrow('weg');
	});
});

it('weiß, was nie aus einer Kopie kommen darf', () => {
	expect(['/api/auth/me', '/api/shopping-list', '/api/shopping-lists/trip', '/api/finance-plan/version', '/api/push/status', '/api/crew/state', '/api/weather/warnings'].map(neverCached)).toEqual(Array(7).fill(true));
	expect(['/api/shopping-list/stats', '/api/dashboard', '/api/favorites', '/api/weather'].map(neverCached)).toEqual(Array(4).fill(false));
});

describe('createShare', () => {
	const system = () => ({ openFile: vi.fn(async ({ name }: { name: string }) => ({ id: `id-${name}` })), addToFile: vi.fn(async (_: { id: string; data: string }) => {}), share: vi.fn(async (_: object) => ({ shared: true })) });

	it('gibt eine Datei in Stücken weiter, die zusammen wieder die Datei sind', async () => {
		const to = system();
		const bytes = Uint8Array.from({ length: PIECE + 10 }, (_, i) => i % 251);
		await createShare(to)({ files: [new File([bytes], 'plan.csv')] });
		expect(to.share).toHaveBeenCalledWith({ title: undefined, text: undefined, url: undefined, files: ['id-plan.csv'] });
		const parts = to.addToFile.mock.calls.map(([{ data }]) => data);
		expect(parts).toHaveLength(2);
		const back = Uint8Array.from(atob(parts.join('')), (c) => c.charCodeAt(0));
		expect(back.length).toBe(bytes.length);
		expect(back.every((b, i) => b === bytes[i])).toBe(true);
	});

	it('meldet Abbrechen wie ein Browser', async () => {
		const to = system();
		to.share.mockResolvedValue({ shared: false });
		await expect(createShare(to)({ text: 'Hallo' })).rejects.toMatchObject({ name: 'AbortError' });
	});
});

describe('goBack', () => {
	const deps = (change: Partial<BackDeps> = {}) => ({ dialogOpen: vi.fn(() => false), escape: vi.fn(), pageBack: vi.fn(() => true), leave: vi.fn(), ...change });

	it('schließt zuerst, was oben liegt, dann geht es Seite für Seite zurück', () => {
		const lower = vi.fn(), upper = vi.fn(), all = deps();
		const first = closeOnBack(lower), second = closeOnBack(upper);
		goBack(all);
		second();
		goBack(all);
		first();
		goBack(all);
		expect(upper).toHaveBeenCalledOnce();
		expect(lower).toHaveBeenCalledOnce();
		expect(all.pageBack).toHaveBeenCalledOnce();
	});

	it('schließt andere Dialoge mit Escape und legt am Anfang die App weg', () => {
		const open = deps({ dialogOpen: () => true });
		goBack(open);
		expect(open.escape).toHaveBeenCalledOnce();
		expect(open.pageBack).not.toHaveBeenCalled();
		const start = deps({ pageBack: () => false });
		goBack(start);
		expect(start.leave).toHaveBeenCalledOnce();
	});
});

it('liest Farben und sagt, ob Weiß darauf lesbar ist', () => {
	expect(rgbOf('#ffd43b')).toEqual([255, 212, 59]);
	expect(rgbOf('rgba(12, 16, 51, 0.8)')).toEqual([12, 16, 51]);
	expect(rgbOf('rgb(1 2 3 / 0.5)')).toEqual([1, 2, 3]);
	expect(rgbOf('oklch(0.5 0.1 20)')).toBeNull();
	expect([isDark([12, 16, 51]), isDark([255, 255, 255]), isDark([255, 212, 59])]).toEqual([true, false, false]);
});

it('sieht durch Durchsichtiges hindurch und nimmt vom Verlauf den Anfang', () => {
	const clear = 'rgba(0, 0, 0, 0)';
	expect(groundOf({ backgroundImage: 'none', backgroundColor: clear })).toBeNull();
	expect(groundOf({ backgroundImage: 'none', backgroundColor: 'rgb(9, 9, 9)' })).toEqual([9, 9, 9]);
	expect(groundOf({ backgroundImage: 'linear-gradient(rgb(5, 8, 30) 0%, rgb(255, 255, 255) 100%)', backgroundColor: clear })).toEqual([5, 8, 30]);
	expect(groundOf({ backgroundImage: 'linear-gradient(rgba(0, 0, 0, 0.1), rgb(1, 1, 1))', backgroundColor: 'rgb(9, 9, 9)' })).toBeNull();
});

it('gibt dem Zwischenspeicher auf iOS eine Adresse, die er nimmt', () => {
	expect(cacheKey('/weather-start', true)).toBe('https://localhost/weather-start');
	expect(cacheKey('/weather-start', false)).toBe('/weather-start');
});
