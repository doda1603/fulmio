import type { Slot } from '../crypto/keySlots';
import { createIdentity, newDevicePass, newRecovery, openIdentity, readKeyCode, WrongCode, type OwnIdentity, type PublicIdentity, type StoredIdentity } from './identity';
import type { IdentityStore, Pin } from './identityStore';

/** The keys of this account on this device, without a surface: making them, letting devices in, comparing them with others. */

export interface KeyringApi {
	/** What the server has of the account, and until when a code for another device is valid */
	get: () => Promise<{ identity: StoredIdentity | null; pass_until: string | null }>;
	/** Fails if somebody else was faster. The password of the account is only needed to replace existing ones. */
	put: (stored: StoredIdentity, password?: string) => Promise<unknown>;
	putRecovery: (version: number, slot: Slot<'recovery'>, password: string) => Promise<unknown>;
	putPass: (version: number, slot: Slot<'device'>) => Promise<{ until: string }>;
	dropPass: () => Promise<unknown>;
	/** Hands out the slot of the code once, null without one */
	claimPass: () => Promise<Slot<'device'> | null>;
	/** The keys of the other person in a conversation between two, the newest first */
	peer: (channel: string) => Promise<{ user: string; identities: PublicIdentity[] }>;
}

export interface KeyringView {
	/**
	 * `off`: not offered to this account. `none`: it has no keys yet. `locked`: it has, but not on this
	 * device. `replaced`: somebody has begun anew on another device, the ones here are the old ones.
	 */
	status: 'off' | 'loading' | 'failed' | 'none' | 'locked' | 'replaced' | 'ready';
	error: unknown;
	/** A recovery code that has to be written down before it counts. `keys`: with new keys, otherwise only the code is new. */
	draft: { code: string; keys: boolean } | null;
	/** Code for another device, as long as it is valid */
	pass: { code: string; until: number } | null;
	/** Another device has just come in with it */
	passUsed: boolean;
	/** Counts up with everything that changes, here or with somebody else. What was asked before may be old. */
	news: number;
}

export interface PeerKeys {
	user: string;
	/** The newest ones. Accepting them must not mean others that came in between. */
	identity: PublicIdentity | null;
	/** All of them that count, older ones too. Among them are new ones nobody has agreed to yet, see `state`. */
	keys: readonly PublicIdentity[];
	/** Version of the newest ones this device has agreed to. Whatever was written with later ones could be from somebody else. */
	agreed: number;
	/** `missing`: has none yet. `changed`: others than this device knows. `withheld`: the server says there are none, but this device has seen some. */
	state: 'missing' | 'known' | 'changed' | 'withheld';
	/** Somebody has compared exactly these two on this device */
	verified: boolean;
}

/** What somebody has typed cannot be one of the two codes */
export class NoCode extends Error {}
/** Right form, but no other device has made one, or not lately */
export class NoPass extends Error {}

export interface KeyringDeps {
	api: KeyringApi;
	store: IdentityStore;
	userId: string;
	now?: () => number;
	/** Signing out deletes the keys. Whatever still runs then must not put any away again. */
	signedIn?: () => boolean;
	/** Rounds of the derivation, less of them in the tests */
	iter?: number;
}

type Key = Pick<PublicIdentity, 'version' | 'public'>;
const keyOf = ({ version, public: point }: Key): Key => ({ version, public: point });

export function createKeyring({ api, store, userId, signedIn = () => true, now = () => Date.now(), iter }: KeyringDeps) {
	let view: KeyringView = { status: 'off', error: null, draft: null, pass: null, passUsed: false, news: 0 };
	const listeners = new Set<() => void>();
	let stored: StoredIdentity | null = null;
	let own: OwnIdentity | null = null;
	/** What the draft becomes once it is written down */
	let confirmDraft: ((password?: string) => Promise<void>) | null = null;
	/** The server hands it out once, a typing error must not cost it */
	let claimed: Slot<'device'> | null = null;
	let expiry: ReturnType<typeof setTimeout> | undefined;
	let turn: Promise<unknown> = Promise.resolve();
	let preparing: Promise<void> | null = null;
	/** The keys of the others, by channel, until something changes */
	const peers = new Map<string, Promise<PeerKeys>>();

	function set(change: Partial<KeyringView>) {
		view = { ...view, ...change };
		for (const listener of listeners) listener();
	}

	const same = (a: Key | null, b: Key | null) => !!a && !!b && a.version === b.version && a.public === b.public;

	function showPass(pass: KeyringView['pass'], used = false) {
		clearTimeout(expiry);
		if (pass) expiry = setTimeout(() => showPass(null), pass.until - now());
		set({ pass, passUsed: used });
	}

	async function load(): Promise<void> {
		try {
			const [{ identity, pass_until }, mine] = await Promise.all([api.get(), store.own(userId)]);
			stored = identity;
			own = mine.find((o) => same(o, identity)) ?? null;
			// Before its time is over only another device can have made it go away
			if (view.pass && !pass_until && now() < view.pass.until) showPass(null, true);
			set({ status: !identity ? 'none' : own ? 'ready' : mine.length > 0 ? 'replaced' : 'locked', error: null });
		} catch (error) {
			// What is known already stays true without a connection
			if (view.status === 'loading') set({ status: 'failed', error });
		}
	}

	/**
	 * One after the other. The server tells of a change before its answer to it is here: a question in
	 * between would find new keys that this device has not put away yet, and take it for a locked one.
	 */
	function inTurn<T>(act: () => Promise<T>): Promise<T> {
		const next = turn.then(act);
		turn = next.catch(() => {});
		return next;
	}

	const refresh = () => inTurn(load);

	async function askPeer(channel: string, known?: string): Promise<PeerKeys & { offline?: boolean }> {
		let answer: Awaited<ReturnType<KeyringApi['peer']>>;
		try {
			answer = await api.peer(channel);
		} catch (error) {
			const pin = known ? await store.pin(userId, known) : null;
			if (!pin) throw error;
			return { ...pinned(known!, pin), offline: true };
		}
		const { user, identities } = answer;
		const newest = identities[0] ?? null;
		const pin = await store.pin(userId, user);
		if (!pin) {
			if (!newest) return { user, identity: null, keys: [], agreed: 0, state: 'missing', verified: false };
			// Whom this device has never seen it takes as they are, there is nothing to compare them with
			if (signedIn()) await store.savePin(userId, user, { keys: identities.map(keyOf), verified: false, mine: own?.version ?? 0 });
			return { user, identity: newest, keys: identities, agreed: newest.version, state: 'known', verified: false };
		}
		const before = pinned(user, pin);
		if (!newest) return { ...before, state: 'withheld', verified: false };
		if (same(newest, before.identity)) return before;
		// Only newer ones can be real. An older one that turns up now would let somebody write into the past.
		return { ...before, identity: newest, keys: [...identities.filter((i) => i.version > pin.keys[0].version), ...before.keys], state: 'changed', verified: false };
	}

	const pinned = (user: string, pin: Pin): PeerKeys => {
		const keys = pin.keys.map((key) => ({ ...key, user }));
		return { user, identity: keys[0], keys, agreed: keys[0].version, state: 'known', verified: pin.verified && pin.mine === own?.version };
	};

	async function keep(identity: OwnIdentity) {
		if (!signedIn()) return;
		await store.saveOwn(identity);
		own = identity;
		claimed = null;
		set({ status: 'ready' });
	}

	/** The one that was handed out already first. If another device has made a new code meanwhile, that one. */
	async function openWithPass(code: string): Promise<OwnIdentity> {
		let any = false;
		for (const next of [async () => claimed, () => api.claimPass()]) {
			const slot = await next();
			if (!slot) continue;
			any = true;
			claimed = slot;
			try {
				return await openIdentity(stored!, slot, { type: 'device', code });
			} catch (error) {
				if (!(error instanceof WrongCode)) throw error;
			}
		}
		throw any ? new WrongCode() : new NoPass();
	}

	async function prepare(keys: boolean): Promise<void> {
		if (keys) {
			const { code, own: made, stored: sealed } = await createIdentity(userId, (stored?.version ?? 0) + 1, iter);
			confirmDraft = async (password) => {
				await api.put(sealed, password);
				stored = sealed;
				await keep(made);
			};
			set({ draft: { code, keys } });
			return;
		}
		const mine = own!;
		const { code, slot } = await newRecovery(mine, iter);
		confirmDraft = async (password) => void (await api.putRecovery(mine.version, slot, password!));
		set({ draft: { code, keys } });
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		/** Whether this account may use it is up to the server. */
		offer(on: boolean) {
			if (!on && view.status !== 'off') set({ status: 'off' });
			if (!on || view.status !== 'off') return;
			set({ status: 'loading' });
			void refresh();
		},

		/** Something has changed on another device, or with somebody this account writes to. Also for trying again. */
		refresh() {
			if (view.status === 'off') return Promise.resolve();
			peers.clear();
			set({ news: view.news + 1 });
			if (view.status === 'failed') set({ status: 'loading' });
			return refresh();
		},

		/** Makes new keys, or only a new code for those that are open here. Nothing counts before confirm(). */
		prepare(keys: boolean): Promise<void> {
			if (view.draft?.keys === keys) return Promise.resolve();
			preparing ??= prepare(keys).finally(() => (preparing = null));
			return preparing;
		},

		/** Somebody has written the code down. */
		confirm: (password?: string): Promise<void> =>
			inTurn(async () => {
				await confirmDraft?.(password);
				confirmDraft = null;
				set({ draft: null });
			}),

		drop() {
			confirmDraft = null;
			set({ draft: null });
		},

		/** Opens the keys on this device, with the recovery code or the code of another device. */
		async open(raw: string): Promise<void> {
			const code = readKeyCode(raw);
			if (!code) throw new NoCode();
			await inTurn(async () => keep(code.type === 'recovery' ? await openIdentity(stored!, stored!.recovery, code) : await openWithPass(code.code)));
		},

		/** Shows a code that lets in one more device. */
		async addDevice(): Promise<void> {
			const { code, slot } = await newDevicePass(own!, iter);
			const { until } = await api.putPass(own!.version, slot);
			showPass({ code, until: Date.parse(until) });
		},

		async endPass(): Promise<void> {
			showPass(null);
			await api.dropPass();
		},

		/** Done once it is known what this device has, whether the server answers or not. */
		settled: () => turn.then(() => {}),

		/** The own keys that count now, null without them on this device */
		current: () => (view.status === 'ready' ? own : null),

		/** The answer from before is too old, a text was encrypted with keys it does not know. */
		lookAgain: (channel: string) => void peers.delete(channel),

		/** The keys of the other person, compared with what this device knows of them. `user`: who that is, for a time without a connection. */
		peer(channel: string, user?: string): Promise<PeerKeys> {
			const known = peers.get(channel);
			if (known) return known;
			const asked = askPeer(channel, user);
			peers.set(channel, asked);
			// Without an answer the next one asks again
			const drop = () => peers.get(channel) === asked && peers.delete(channel);
			asked.then((found) => found.offline && drop(), drop);
			return asked;
		},

		/** Takes the keys of the other person as they are now. `verified`: the number was compared. */
		async accept({ user, identity, keys }: PeerKeys, verified: boolean): Promise<void> {
			if (!identity || !own || !signedIn()) return;
			await store.savePin(userId, user, { keys: [identity, ...keys.filter((k) => k.version !== identity.version)].map(keyOf), verified, mine: own.version });
			peers.clear();
			set({ news: view.news + 1 });
		},

		stop: () => clearTimeout(expiry)
	};
}

export type Keyring = ReturnType<typeof createKeyring>;
