import { describe, expect, it, vi } from 'vitest';
import { neverCached } from '../pwa/apiRoutes';
import { ASK_AGAIN_MS, ASK_EVERY_MS, REMIND_MS, createVersionCheck, updateFor, type AppUpdate } from './appVersion';

const STORE = 'https://apps.apple.com/app/id123456789';
const answer = (ios: object) => ({ ios, android: { newest: '99.0.0', oldest: '99.0.0' } });

describe('updateFor', () => {
	it('bietet eine neuere Fassung an und verlangt sie erst unter der ältesten, die noch geht', () => {
		const of = (installed: string) => updateFor(installed, answer({ oldest: '10.49.0', newest: '10.52.1', store: STORE }), 'ios');
		expect(of('10.9.0')).toEqual({ must: true, installed: '10.9.0', newest: '10.52.1', platform: 'ios', store: STORE });
		expect(of('10.49.0')).toMatchObject({ must: false });
		expect(of('10.52.0')).toMatchObject({ must: false });
		expect(of('10.52.1')).toBeNull();
		// Installed by cable before the store has it
		expect(of('10.60.0')).toBeNull();
	});

	it('sperrt niemanden aus, dem der Store nichts Neueres geben kann', () => {
		expect(updateFor('10.50.0', answer({ oldest: '10.60.0', newest: '10.51.0' }), 'ios')).toMatchObject({ must: false });
		expect(updateFor('10.50.0', answer({ oldest: '10.60.0' }), 'ios')).toBeNull();
	});

	it.each([null, 'offline', {}, [], { ios: null }, { ios: 'x' }, answer({}), answer({ newest: 11 }), answer({ newest: '11.0' }), answer({ newest: '11.0.0-beta' })])('übergeht, was keinen Sinn ergibt: %j', (nonsense) => {
		expect(updateFor('10.50.0', nonsense, 'ios')).toBeNull();
	});

	it('schickt nur in den eigenen Store', () => {
		const store = (address: unknown, platform: 'ios' | 'android' = 'ios') => updateFor('1.0.0', { [platform]: { newest: '2.0.0', store: address } }, platform)?.store;
		expect(store(STORE)).toBe(STORE);
		expect(store('https://play.google.com/store/apps/details?id=app.fulmio', 'android')).toContain('app.fulmio');
		for (const wrong of ['https://apps.apple.com.evil.example/app', 'http://apps.apple.com/app', 'javascript:alert(1)', 'https://play.google.com/store/apps/details?id=app.fulmio', 7, undefined]) expect(store(wrong)).toBeNull();
	});
});

describe('createVersionCheck', () => {
	function setup(first: unknown = answer({ newest: '10.51.0' })) {
		const kept = new Map<string, string>();
		const ask = vi.fn(async () => first);
		const shown: (AppUpdate | null)[] = [];
		let time = 1_000_000;
		const check = createVersionCheck({
			platform: 'ios',
			installed: async () => '10.50.0',
			ask,
			storage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) },
			show: (update) => void shown.push(update),
			now: () => time
		});
		return { kept, ask, shown, check, later: (ms: number) => (time += ms) };
	}

	it('fragt höchstens einmal in der Stunde, auch wenn zwei zugleich fragen', async () => {
		const { ask, check, later } = setup();
		await Promise.all([check(), check()]);
		later(ASK_EVERY_MS - 1);
		await check();
		expect(ask).toHaveBeenCalledTimes(1);
		later(1);
		await check();
		expect(ask).toHaveBeenCalledTimes(2);
	});

	it('fragt nach einem Fehler bald wieder und lässt stehen, was da war', async () => {
		const { ask, check, later, shown } = setup();
		await check();
		later(ASK_EVERY_MS);
		ask.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await check();
		expect(shown).toHaveLength(1);
		later(ASK_AGAIN_MS);
		await check();
		expect(shown).toHaveLength(2);
	});

	it('gibt die App bald wieder frei, wenn der Server es sich anders überlegt', async () => {
		const { ask, check, later, shown } = setup(answer({ oldest: '10.51.0', newest: '10.51.0' }));
		await check();
		expect(shown.at(-1)).toMatchObject({ must: true });
		ask.mockResolvedValue(answer({ newest: '10.50.0' }));
		later(ASK_AGAIN_MS);
		await check();
		expect(shown.at(-1)).toBeNull();
	});

	it('bietet nach „Später“ erst die übernächste Fassung wieder an, verlangt aber weiter', async () => {
		const { kept, ask, check, later, shown } = setup();
		kept.set('app_update_later', '10.51.0');
		const next = async (ios: object) => {
			ask.mockResolvedValue(answer(ios));
			later(ASK_EVERY_MS);
			await check();
			return shown.at(-1);
		};
		expect(await next({ newest: '10.51.0' })).toBeNull();
		expect(await next({ newest: '10.52.0' })).toMatchObject({ newest: '10.52.0' });
		expect(await next({ newest: '10.51.0', oldest: '10.51.0' })).toMatchObject({ must: true });
	});
});

it('nimmt die Antwort nie aus einer Kopie', () => {
	expect(neverCached('/api/app/versions')).toBe(true);
});

describe('ohne Store', () => {
	const direct = (change: object = {}) => ({ android: { newest: '99.0.0', store: STORE }, direct: { newest: '10.54.0', size: 5_000_000, sha256: 'ab', ...change } });

	it('kennt nur, was der Server selbst ausliefert, und nie einen Store', () => {
		expect(updateFor('10.53.0', direct({ store: 'https://evil.example/', oldest: '10.53.1' }), 'direct')).toEqual({
			must: true,
			installed: '10.53.0',
			newest: '10.54.0',
			platform: 'direct',
			store: null,
			file: { size: 5_000_000, sha256: 'ab' },
			scanned: false
		});
		expect(updateFor('10.53.0', direct({ quiet: true }), 'direct')).toMatchObject({ scanned: true });
		expect(updateFor('10.53.0', direct({ sha256: undefined }), 'direct')).toBeNull();
		expect(updateFor('10.53.0', { android: { newest: '99.0.0' } }, 'direct')).toBeNull();
	});

	it('erinnert nach ein paar Tagen wieder, die Stores tun das selbst', async () => {
		for (const [platform, again] of [['direct', true], ['android', false]] as const) {
			let time = 1_000_000;
			const shown: (AppUpdate | null)[] = [];
			const check = createVersionCheck({
				platform,
				installed: async () => '10.53.0',
				ask: async () => ({ android: { newest: '10.54.0' }, direct: direct().direct }),
				storage: { getItem: () => '10.54.0@1000000', setItem() {} },
				show: (update) => void shown.push(update),
				now: () => time
			});
			await check();
			time += REMIND_MS;
			await check();
			expect([platform, ...shown.map(Boolean)]).toEqual([platform, false, again]);
		}
	});
});
