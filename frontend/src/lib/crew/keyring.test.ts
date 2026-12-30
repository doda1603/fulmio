// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Slot } from '../crypto/keySlots';
import type { PublicIdentity, StoredIdentity } from './identity';
import { memoryStore } from './__tests__/memoryStore';
import { createKeyring, NoCode, NoPass, type KeyringApi } from './keyring';
import { safetyNumber, WrongCode } from './identity';

/** Several accounts, each with as many devices as wanted */
function world() {
	const accounts = new Map<string, StoredIdentity>();
	/** All public keys there ever were, the newest first. Tests of a server that lies change them. */
	const published = new Map<string, PublicIdentity[]>();
	const passes = new Map<string, Slot<'device'>>();
	const devices: { user: string; ring: ReturnType<typeof createKeyring> }[] = [];
	const heard = (user: string) => Promise.all(devices.filter((d) => d.user === user).map((d) => d.ring.refresh()));
	const until = () => new Date(Date.now() + 600_000).toISOString();

	function device(user: string, peer = '') {
		const { store, own, pins, bonds, names } = memoryStore();
		const api = {
			get: vi.fn(async () => ({ identity: accounts.get(user) ?? null, pass_until: passes.has(user) ? until() : null })),
			put: vi.fn(async (stored: StoredIdentity, password: string) => {
				if (stored.version !== (accounts.get(user)?.version ?? 0) + 1) throw new Error('409');
				if (password !== 'richtig') throw new Error('403');
				accounts.set(user, stored);
				published.set(user, [{ user, version: stored.version, public: stored.public }, ...(published.get(user) ?? [])]);
				passes.delete(user);
				void heard(user);
			}),
			putRecovery: vi.fn(async (_version: number, recovery: Slot<'recovery'>, password: string) => {
				if (password !== 'richtig') throw new Error('403');
				accounts.set(user, { ...accounts.get(user)!, recovery });
			}),
			putPass: vi.fn(async (_version: number, slot: Slot<'device'>) => (passes.set(user, slot), { until: until() })),
			dropPass: vi.fn(async () => passes.delete(user)),
			claimPass: vi.fn(async () => {
				const slot = passes.get(user) ?? null;
				passes.delete(user);
				if (slot) void heard(user);
				return slot;
			}),
			peer: vi.fn(async () => ({ user: peer, identities: published.get(peer) ?? [] }))
		} satisfies KeyringApi;
		const account = { signedIn: true };
		const make = () => {
			const ring = createKeyring({ api, store, userId: user, signedIn: () => account.signedIn, iter: 1000 });
			devices.push({ user, ring });
			return ring;
		};
		return { ring: make(), make, api, own, pins, bonds, names, account };
	}
	return { device, accounts, passes, published };
}

const status = (ring: ReturnType<typeof createKeyring>) => ring.getView().status;
async function open(ring: ReturnType<typeof createKeyring>) {
	ring.offer(true);
	await ring.refresh();
	return ring;
}
/** Sets up keys and gives back the code */
async function setUp(ring: ReturnType<typeof createKeyring>, password = 'richtig'): Promise<string> {
	await open(ring);
	await ring.prepare(true);
	const { code } = ring.getView().draft!;
	await ring.confirm(password);
	return code;
}

describe('Schlüsselbund', () => {
	let w: ReturnType<typeof world>;
	beforeEach(() => void (w = world()));
	afterEach(() => vi.useRealTimers());

	it('fragt nichts, solange er nicht angeboten wird', async () => {
		const { ring, api } = w.device('anna');
		ring.offer(false);
		await ring.refresh();
		expect(status(ring)).toBe('off');
		expect(api.get).not.toHaveBeenCalled();
	});

	it('legt erst ab, was notiert ist', async () => {
		const { ring, api, own } = w.device('anna');
		await open(ring);
		expect(status(ring)).toBe('none');
		// Drawn twice at the same time: one code
		await Promise.all([ring.prepare(true), ring.prepare(true)]);
		const { draft } = ring.getView();
		await ring.prepare(true);
		expect(ring.getView().draft).toBe(draft);
		expect([api.put.mock.calls.length, own.size]).toEqual([0, 0]);
		await ring.confirm('richtig');
		expect([status(ring), ring.getView().draft]).toEqual(['ready', null]);
		expect(w.accounts.get('anna')?.version).toBe(1);
	});

	it('behält den Entwurf, wenn das Speichern scheitert', async () => {
		const { ring, api, own } = w.device('anna');
		await open(ring);
		await ring.prepare(true);
		const { code } = ring.getView().draft!;
		api.put.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(ring.confirm('richtig')).rejects.toThrow();
		expect([status(ring), own.size, ring.getView().draft?.code]).toEqual(['none', 0, code]);
		await ring.confirm('richtig');
		expect(status(ring)).toBe('ready');
	});

	it('ist nach einem Neustart gleich offen, ein anderes Gerät braucht einen Code', async () => {
		const phone = w.device('anna');
		const code = await setUp(phone.ring);
		expect(status(await open(phone.make()))).toBe('ready');
		const mac = await open(w.device('anna').ring);
		expect(status(mac)).toBe('locked');
		await expect(mac.open('irgendwas')).rejects.toBeInstanceOf(NoCode);
		await expect(mac.open('CREW-0000-0000-0000-0000')).rejects.toBeInstanceOf(WrongCode);
		await mac.open(code);
		expect(status(mac)).toBe('ready');
	});

	it('lässt mit einem Gerätecode herein, einmal, und das alte erfährt es', async () => {
		const phone = w.device('anna').ring;
		await setUp(phone);
		const mac = await open(w.device('anna').ring);
		await expect(mac.open('0000-0000-0000')).rejects.toBeInstanceOf(NoPass);
		await phone.addDevice();
		const { code } = phone.getView().pass!;
		// A typing error does not cost it, although the server has handed it out already
		await expect(mac.open('0000-0000-0000')).rejects.toBeInstanceOf(WrongCode);
		await mac.open(code);
		await vi.waitFor(() => expect(phone.getView()).toMatchObject({ pass: null, passUsed: true }));
		const third = await open(w.device('anna').ring);
		await expect(third.open(code)).rejects.toBeInstanceOf(NoPass);
	});

	it('nimmt nach einem abgelaufenen Code den neuen', async () => {
		const phone = w.device('anna').ring;
		await setUp(phone);
		const mac = await open(w.device('anna').ring);
		await phone.addDevice();
		await expect(mac.open('0000-0000-0000')).rejects.toBeInstanceOf(WrongCode);
		await phone.addDevice();
		await mac.open(phone.getView().pass!.code);
		expect(status(mac)).toBe('ready');
	});

	it('zeigt einen Gerätecode nur zehn Minuten', async () => {
		const phone = w.device('anna').ring;
		await setUp(phone);
		await phone.addDevice();
		vi.useFakeTimers();
		await phone.endPass();
		expect(w.passes.size).toBe(0);
		await vi.waitFor(async () => await phone.addDevice());
		vi.advanceTimersByTime(600_001);
		expect(phone.getView()).toMatchObject({ pass: null, passUsed: false });
	});

	it('macht einen neuen Wiederherstellungscode, der alte gilt nicht mehr', async () => {
		const phone = w.device('anna').ring;
		const old = await setUp(phone);
		await phone.prepare(false);
		const { code } = phone.getView().draft!;
		await expect(phone.confirm('falsch')).rejects.toThrow('403');
		await phone.confirm('richtig');
		const mac = await open(w.device('anna').ring);
		await expect(mac.open(old)).rejects.toBeInstanceOf(WrongCode);
		await mac.open(code);
		expect(status(mac)).toBe('ready');
	});

	it('beginnt mit dem Passwort neu, das andere Gerät hat dann alte Schlüssel und behält sie', async () => {
		const phone = w.device('anna');
		await setUp(phone.ring);
		const mac = w.device('anna');
		await open(mac.ring);
		await mac.ring.prepare(true);
		await expect(mac.ring.confirm('falsch')).rejects.toThrow('403');
		const { code } = mac.ring.getView().draft!;
		await mac.ring.confirm('richtig');
		await phone.ring.refresh();
		expect(status(phone.ring)).toBe('replaced');
		await phone.ring.open(code);
		expect(status(phone.ring)).toBe('ready');
		expect(phone.own.get('anna')!.map((o) => o.version)).toEqual([2, 1]);
	});

	it('bleibt ohne Verbindung offen, wenn er es schon war', async () => {
		const { ring, api } = w.device('anna');
		await setUp(ring);
		api.get.mockRejectedValue(new TypeError('Failed to fetch'));
		await ring.refresh();
		expect(status(ring)).toBe('ready');
		const fresh = w.device('anna');
		fresh.api.get.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await open(fresh.ring);
		await fresh.ring.refresh();
		expect(status(fresh.ring)).toBe('locked');
	});

	describe('die Schlüssel des anderen', () => {
		let anna: ReturnType<typeof w.device>;
		let ben: ReturnType<typeof w.device>;
		/** What the live connection does as soon as something has changed */
		const again = async () => {
			await anna.ring.refresh();
			return anna.ring.peer('c', 'Ben');
		};
		beforeEach(async () => {
			[anna, ben] = [w.device('anna', 'ben'), w.device('ben', 'anna')];
			await setUp(anna.ring);
		});

		it('fehlen, bis er welche hat, dann haben beide dieselbe Nummer', async () => {
			expect(await anna.ring.peer('c', 'Ben')).toMatchObject({ user: 'ben', identity: null, state: 'missing' });
			await setUp(ben.ring);
			const [mine, theirs] = [await again(), await ben.ring.peer('c', 'Anna')];
			expect(mine).toMatchObject({ state: 'known', verified: false });
			expect(await safetyNumber(anna.ring.current()!, mine.identity!)).toEqual(await safetyNumber(ben.ring.current()!, theirs.identity!));
		});

		it('fragt er nicht bei jeder Nachricht neu', async () => {
			await setUp(ben.ring);
			await Promise.all([again(), anna.ring.peer('c', 'Ben')]);
			await anna.ring.peer('c', 'Ben');
			expect(anna.api.peer).toHaveBeenCalledTimes(1);
		});

		it('merkt sich den Vergleich und verlangt ihn neu, sobald sich etwas ändert', async () => {
			await setUp(ben.ring);
			await anna.ring.accept(await again(), true);
			expect(await anna.ring.peer('c', 'Ben')).toMatchObject({ state: 'known', verified: true });

			await setUp(ben.ring);
			const changed = await again();
			expect(changed).toMatchObject({ state: 'changed', verified: false });
			// What was written with the old ones stays readable
			expect(changed.keys.map((k) => k.version)).toEqual([2, 1]);
			// It stays that way until somebody takes note of it
			expect((await again()).state).toBe('changed');
			await anna.ring.accept(changed, false);
			const accepted = await anna.ring.peer('c', 'Ben');
			expect(accepted).toMatchObject({ state: 'known', verified: false });
			expect(accepted.keys.map((k) => k.version)).toEqual([2, 1]);

			await anna.ring.accept(accepted, true);
			await setUp(anna.ring);
			expect(await anna.ring.peer('c', 'Ben')).toMatchObject({ state: 'known', verified: false });
		});

		it('bestätigt nur die, deren Nummer zu sehen war', async () => {
			await setUp(ben.ring);
			const shown = await again();
			// While somebody compares the server slips in others
			await setUp(ben.ring);
			await anna.ring.accept(shown, true);
			expect(await again()).toMatchObject({ state: 'changed', verified: false });
		});

		it('glaubt dem Server nicht, dass es plötzlich keine mehr oder ältere gibt', async () => {
			await setUp(ben.ring);
			await setUp(ben.ring);
			const real = w.published.get('ben')!;
			await again();
			w.published.set('ben', []);
			expect(await again()).toMatchObject({ state: 'withheld', keys: [{ version: 2 }, { version: 1 }] });
			const forged = { user: 'ben', version: 1, public: 'untergeschoben' };
			w.published.set('ben', [real[0], forged]);
			expect(await again()).toMatchObject({ state: 'known', keys: [real[0], real[1]] });
			w.published.set('ben', [{ ...real[0], public: 'untergeschoben' }, real[1]]);
			const swapped = await again();
			expect(swapped).toMatchObject({ state: 'changed', keys: [real[0], real[1]] });
		});

		it('kennt sie auch ohne Verbindung, wenn sie schon einmal da waren', async () => {
			await setUp(ben.ring);
			await again();
			anna.api.peer.mockRejectedValue(new TypeError('Failed to fetch'));
			await anna.ring.refresh();
			await expect(anna.ring.peer('d', 'Ben')).rejects.toThrow('Failed to fetch');
			expect((await anna.ring.peer('c', 'Ben')).state).toBe('known');
			expect(await anna.ring.peer('c', 'Ben', 'ben')).toMatchObject({ state: 'known', keys: [{ version: 1 }] });
			anna.api.peer.mockResolvedValue({ user: 'ben', identities: [] });
			expect((await anna.ring.peer('c', 'Ben', 'ben')).state).toBe('withheld');
		});
	});

	it('legt nach dem Abmelden nichts mehr ab, auch wenn das Einrichten noch läuft', async () => {
		const { device } = world();
		const anna = device('anna');
		await open(anna.ring);
		await anna.ring.prepare(true);
		anna.api.put.mockImplementationOnce(async () => void (anna.account.signedIn = false));
		await anna.ring.confirm('richtig');
		expect(anna.own.size).toBe(0);
	});
});
