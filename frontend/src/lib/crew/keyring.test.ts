// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keyProof, newAccountKey, type AccountKey } from '../account/secrets';
import { memoryStore } from './__tests__/memoryStore';
import { oldStored } from './__tests__/oldStored';
import { CrewError } from './api';
import { safetyNumber, type PublicIdentity, type StoredIdentity } from './identity';
import { createKeyring, type KeyringApi } from './keyring';

/** Several accounts, each with as many devices as wanted */
function world() {
	const accounts = new Map<string, StoredIdentity>();
	/** The account key that counts, see account/accountKeys.ts for how it gets onto a device */
	const keys = new Map<string, AccountKey>();
	/** All public keys there ever were, the newest first. Tests of a server that lies change them. */
	const published = new Map<string, PublicIdentity[]>();
	const devices: { user: string; ring: ReturnType<typeof createKeyring> }[] = [];
	const heard = (user: string) => Promise.all(devices.filter((d) => d.user === user).map((d) => d.ring.refresh()));
	const moved = () => new CrewError(409, 'andere Schlüssel');
	const check = async (user: string, stored: StoredIdentity, proof: string) => {
		const key = keys.get(user);
		if (!key || key.id !== stored.key_id || (await keyProof(key)) !== proof) throw moved();
	};

	function device(user: string, peer = '') {
		const { store, accounts: held, own, pins, bonds, names } = memoryStore();
		const api = {
			get: vi.fn(async () => ({ identity: accounts.get(user) ?? null, account: keys.get(user)?.id ?? null })),
			put: vi.fn(async (stored: StoredIdentity, proof: string) => {
				await check(user, stored, proof);
				if (stored.version !== (accounts.get(user)?.version ?? 0) + 1) throw moved();
				accounts.set(user, stored);
				published.set(user, [{ user, version: stored.version, public: stored.public }, ...(published.get(user) ?? [])]);
				void heard(user);
			}),
			putSecret: vi.fn(async (stored: StoredIdentity, was: string, proof: string) => {
				await check(user, stored, proof);
				const before = accounts.get(user);
				if (before?.version !== stored.version || before.public !== stored.public || before.secret.iv !== was) throw moved();
				accounts.set(user, stored);
				void heard(user);
			}),
			peer: vi.fn(async () => ({ user: peer, identities: published.get(peer) ?? [] }))
		} satisfies KeyringApi;
		const account = { signedIn: true };
		const make = () => {
			const ring = createKeyring({ api, store, userId: user, signedIn: () => account.signedIn });
			devices.push({ user, ring });
			return ring;
		};
		return {
			ring: make(), make, api, own, pins, bonds, names, account,
			/** Somebody has signed in here, or typed the password once */
			async signIn() {
				if (!keys.has(user)) keys.set(user, await newAccountKey());
				held.set(user, { ...keys.get(user)!, coded: true });
			}
		};
	}
	return { device, accounts, keys, published };
}

const status = (ring: ReturnType<typeof createKeyring>) => ring.getView().status;
async function open(ring: ReturnType<typeof createKeyring>) {
	ring.offer(true);
	await ring.refresh();
	return ring;
}
/** Signs in and opens Crew. Nobody does anything for the keys. */
async function setUp(device: ReturnType<ReturnType<typeof world>['device']>) {
	await device.signIn();
	await open(device.ring);
	expect(status(device.ring)).toBe('ready');
}

describe('Schlüsselbund', () => {
	let w: ReturnType<typeof world>;
	beforeEach(() => void (w = world()));

	/** Somebody begins anew, on this device */
	async function anew(device: ReturnType<typeof w.device>, user: string) {
		w.keys.delete(user);
		await setUp(device);
		await device.ring.refresh();
	}

	it('fragt nichts, solange er nicht angeboten wird', async () => {
		const { ring, api } = w.device('anna');
		ring.offer(false);
		await ring.refresh();
		expect(status(ring)).toBe('off');
		expect(api.get).not.toHaveBeenCalled();
	});

	it('macht nach dem Anmelden von selbst Schlüssel, und jedes weitere Gerät hat sie auch', async () => {
		const phone = w.device('anna');
		await setUp(phone);
		expect(w.accounts.get('anna')?.version).toBe(1);
		expect(status(await open(phone.make()))).toBe('ready');
		const mac = w.device('anna');
		await setUp(mac);
		expect(mac.ring.current()!.public).toBe(phone.ring.current()!.public);
		expect([mac.api.put.mock.calls.length, mac.api.putSecret.mock.calls.length, mac.ring.getView().coded]).toEqual([0, 0, true]);
	});

	it('wartet auf das Passwort, wenn jemand schon vorher angemeldet war', async () => {
		const phone = w.device('anna');
		await open(phone.ring);
		expect(status(phone.ring)).toBe('none');
		await setUp(w.device('anna'));
		await phone.ring.refresh();
		expect(status(phone.ring)).toBe('locked');
		expect(phone.api.put).not.toHaveBeenCalled();
		await phone.signIn();
		await phone.ring.refresh();
		expect(status(phone.ring)).toBe('ready');
	});

	it('nimmt von zwei Geräten, die im selben Moment beginnen, die Schlüssel des schnelleren', async () => {
		const [phone, mac] = [w.device('anna'), w.device('anna')];
		await phone.signIn();
		await mac.signIn();
		await Promise.all([open(phone.ring), open(mac.ring)]);
		await Promise.all([phone.ring.refresh(), mac.ring.refresh()]);
		expect([status(phone.ring), status(mac.ring), w.accounts.get('anna')!.version]).toEqual(['ready', 'ready', 1]);
		expect(phone.ring.current()!.public).toBe(mac.ring.current()!.public);
	});

	it('behält nach einem Neuanfang alles, was das Gerät noch öffnen kann, und gibt es weiter', async () => {
		const phone = w.device('anna');
		await setUp(phone);
		await anew(phone, 'anna');
		expect(phone.own.get('anna')!.map((o) => o.version)).toEqual([2, 1]);
		// A device that has never seen the first ones
		const mac = w.device('anna');
		await setUp(mac);
		expect(mac.own.get('anna')!.map(({ version, public: point }) => [version, point])).toEqual(phone.own.get('anna')!.map(({ version, public: point }) => [version, point]));
	});

	it('bringt früheren Verlauf zurück, sobald sich ein altes Gerät wieder anmeldet', async () => {
		const tablet = w.device('anna');
		await setUp(tablet);
		const phone = w.device('anna');
		await anew(phone, 'anna');
		expect(phone.own.get('anna')!.map((o) => o.version)).toEqual([2]);
		await tablet.ring.refresh();
		expect(status(tablet.ring)).toBe('locked');
		await setUp(tablet);
		await phone.ring.refresh();
		expect([tablet, phone].map((d) => d.own.get('anna')!.map((o) => o.version))).toEqual([[2, 1], [2, 1]]);
		expect(w.accounts.get('anna')!.version).toBe(2);
	});

	it('übernimmt Schlüssel aus der Zeit des CREW-Codes, ohne dass sie sich ändern', async () => {
		const { stored, own, root } = await oldStored('anna');
		w.accounts.set('anna', stored);
		w.published.set('anna', [stored]);
		const phone = w.device('anna');
		phone.own.set('anna', [own]);
		await open(phone.ring);
		expect([status(phone.ring), phone.ring.getView().loose]).toEqual(['ready', true]);
		// The password makes the root key the account key, see here.ts
		const { accountKeyFrom } = await import('../account/secrets');
		w.keys.set('anna', await accountKeyFrom(root));
		await setUp(phone);
		expect([phone.ring.getView().loose, w.accounts.get('anna')!.key_id, w.accounts.get('anna')!.public]).toEqual([false, w.keys.get('anna')!.id, stored.public]);
		const mac = w.device('anna');
		await setUp(mac);
		expect(mac.ring.current()!.public).toBe(own.public);
	});

	it('beginnt neu, wenn niemand mehr an die Schlüssel von damals kommt', async () => {
		const { stored } = await oldStored('anna');
		w.accounts.set('anna', stored);
		const phone = w.device('anna');
		await setUp(phone);
		expect([phone.ring.current()!.version, w.accounts.get('anna')!.version]).toEqual([2, 2]);
	});

	it('bleibt ohne Verbindung offen, wenn er es schon war', async () => {
		const phone = w.device('anna');
		await setUp(phone);
		phone.api.get.mockRejectedValue(new TypeError('Failed to fetch'));
		await phone.ring.refresh();
		expect(status(phone.ring)).toBe('ready');
		const fresh = w.device('anna');
		await fresh.signIn();
		fresh.api.get.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await open(fresh.ring);
		expect(status(fresh.ring)).toBe('failed');
		await fresh.ring.refresh();
		expect(status(fresh.ring)).toBe('ready');
	});

	it('legt nach dem Abmelden nichts mehr ab, auch wenn das Einrichten noch läuft', async () => {
		const anna = w.device('anna');
		await anna.signIn();
		const { put } = anna.api;
		const real = put.getMockImplementation()!;
		put.mockImplementationOnce(async (...args) => {
			anna.account.signedIn = false;
			return real(...args);
		});
		await open(anna.ring);
		expect(anna.own.size).toBe(0);
	});

	describe('glaubt einem übernommenen Server nicht', () => {
		it('dass die eigenen Schlüssel andere sind, fehlen oder zu einem anderen Kontoschlüssel gehören', async () => {
			const phone = w.device('anna');
			await setUp(phone);
			const real = w.accounts.get('anna')!;
			const mine = phone.ring.current()!.public;
			const calls = () => phone.api.put.mock.calls.length;
			const before = calls();
			for (const lie of [null, { ...real, key_id: 'ab'.repeat(16) }, { ...real, secret: { iv: real.secret.iv, ct: 'AAAA' } }]) {
				phone.api.get.mockResolvedValueOnce({ identity: lie as StoredIdentity, account: w.keys.get('anna')!.id });
				await phone.ring.refresh();
				expect([status(phone.ring), phone.ring.current()?.public]).toEqual(['ready', mine]);
			}
			// Otherwise it could make others get used to new keys
			expect(calls()).toBe(before);
		});

		it('und nimmt auf einem neuen Gerät nichts, was der Kontoschlüssel nicht öffnet', async () => {
			await setUp(w.device('anna'));
			const evil = w.device('mallory');
			await setUp(evil);
			const fresh = w.device('anna');
			await fresh.signIn();
			fresh.api.get.mockResolvedValue({ identity: { ...w.accounts.get('mallory')!, user: 'anna', key_id: w.keys.get('anna')!.id }, account: w.keys.get('anna')!.id });
			await open(fresh.ring);
			expect([status(fresh.ring), fresh.ring.current(), fresh.own.size]).toEqual(['failed', null, 0]);
		});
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
			await setUp(anna);
		});

		it('fehlen, bis er welche hat, dann haben beide dieselbe Nummer', async () => {
			expect(await anna.ring.peer('c', 'Ben')).toMatchObject({ user: 'ben', identity: null, state: 'missing' });
			await setUp(ben);
			const [mine, theirs] = [await again(), await ben.ring.peer('c', 'Anna')];
			expect(mine).toMatchObject({ state: 'known', verified: false });
			expect(await safetyNumber(anna.ring.current()!, mine.identity!)).toEqual(await safetyNumber(ben.ring.current()!, theirs.identity!));
		});

		it('fragt er nicht bei jeder Nachricht neu', async () => {
			await setUp(ben);
			await Promise.all([again(), anna.ring.peer('c', 'Ben')]);
			await anna.ring.peer('c', 'Ben');
			expect(anna.api.peer).toHaveBeenCalledTimes(1);
		});

		it('merkt sich den Vergleich und verlangt ihn neu, sobald sich etwas ändert', async () => {
			await setUp(ben);
			await anna.ring.accept(await again(), true);
			expect(await anna.ring.peer('c', 'Ben')).toMatchObject({ state: 'known', verified: true });

			await anew(ben, 'ben');
			const changed = await again();
			expect(changed).toMatchObject({ state: 'changed', verified: false, compared: true });
			// What was written with the old ones stays readable
			expect(changed.keys.map((k) => k.version)).toEqual([2, 1]);
			// It stays that way until somebody takes note of it
			expect((await again()).state).toBe('changed');
			await anna.ring.accept(changed, false);
			const accepted = await anna.ring.peer('c', 'Ben');
			expect(accepted).toMatchObject({ state: 'known', verified: false });
			expect(accepted.keys.map((k) => k.version)).toEqual([2, 1]);

			await anna.ring.accept(accepted, true);
			await anew(anna, 'anna');
			expect(await anna.ring.peer('c', 'Ben')).toMatchObject({ state: 'known', verified: false });
		});

		it('bestätigt nur die, deren Nummer zu sehen war', async () => {
			await setUp(ben);
			const shown = await again();
			// While somebody compares the server slips in others
			await anew(ben, 'ben');
			await anna.ring.accept(shown, true);
			expect(await again()).toMatchObject({ state: 'changed', verified: false });
		});

		it('glaubt dem Server nicht, dass es plötzlich keine mehr oder ältere gibt', async () => {
			await setUp(ben);
			await anew(ben, 'ben');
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
			await setUp(ben);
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
});
