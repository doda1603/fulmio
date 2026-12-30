import { CrewError } from './api';
import { keyProof, type AccountKey } from '../account/secrets';
import { createIdentity, openStored, storedFrom, type OwnIdentity, type PublicIdentity, type StoredIdentity } from './identity';
import type { IdentityStore, Pin } from './identityStore';

/**
 * The keys of this account on this device, without a surface, and comparing them with others. They come
 * by themselves as soon as the account key is here (account/accountKeys.ts): signing in is enough.
 */

export interface KeyringApi {
	/** What the server has of the account, and which account key counts there */
	get: () => Promise<{ identity: StoredIdentity | null; account: string | null }>;
	/** Fails with 409 if another device was faster. The proof shows that this device has the account key: a stolen session does not. */
	put: (stored: StoredIdentity, proof: string) => Promise<unknown>;
	/** The same keys once more, with earlier ones. Fails with 409 if they are not the ones in `was` any more. */
	putSecret: (stored: StoredIdentity, was: string, proof: string) => Promise<unknown>;
	/** The keys of the other person in a conversation between two, the newest first */
	peer: (channel: string) => Promise<{ user: string; identities: PublicIdentity[] }>;
}

export interface KeyringView {
	/**
	 * `off`: not offered to this account. `none`: it has no keys yet, and no account key here to make some.
	 * `locked`: it has, but not on this device. Both take the password once.
	 */
	status: 'off' | 'loading' | 'failed' | 'none' | 'locked' | 'ready';
	error: unknown;
	/** The keys are here, but no account key that brings them to other devices. The password changes that. */
	loose: boolean;
	/** The recovery code opens them too */
	coded: boolean;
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
	/** Those this device knew were compared. If they change now, a tap is not enough. */
	compared: boolean;
	/** Where they were asked for, and under which name. Both are remembered once somebody has agreed. */
	channel: string;
	name: string;
}

export interface KeyringDeps {
	api: KeyringApi;
	store: IdentityStore;
	userId: string;
	/** Signing out deletes the keys. Whatever still runs then must not put any away again. */
	signedIn?: () => boolean;
}

type Key = Pick<PublicIdentity, 'version' | 'public'>;
const keyOf = ({ version, public: point }: Key): Key => ({ version, public: point });
const same = (a: Key | null, b: Key | null) => !!a && !!b && a.version === b.version && a.public === b.public;
const isSame = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const isMoved = (error: unknown) => error instanceof CrewError && error.status === 409;

export function createKeyring({ api, store, userId, signedIn = () => true }: KeyringDeps) {
	let view: KeyringView = { status: 'off', error: null, loose: false, coded: false, news: 0 };
	const listeners = new Set<() => void>();
	let own: OwnIdentity | null = null;
	let turn: Promise<unknown> = Promise.resolve();
	/** Whether there are keys here although nobody has offered any */
	let looked = false;
	/** The keys of the others, by channel, until something changes */
	const peers = new Map<string, { name: string; asked: Promise<PeerKeys> }>();

	function set(change: Partial<KeyringView>) {
		view = { ...view, ...change };
		for (const listener of listeners) listener();
	}

	async function keep(identities: readonly OwnIdentity[]) {
		if (signedIn()) for (const identity of identities) await store.saveOwn(identity);
	}

	/** New keys, with everything earlier ones on this device can still open */
	async function make(version: number, mine: readonly OwnIdentity[], key: AccountKey): Promise<OwnIdentity> {
		const made = await createIdentity(userId, version, key);
		await api.put(await storedFrom([made, ...mine], key), await keyProof(key));
		await keep([made]);
		return made;
	}

	/** What the server has and what lies here become the same, so that every device can read everything. */
	async function join(stored: StoredIdentity, mine: readonly OwnIdentity[], key: AccountKey): Promise<OwnIdentity[]> {
		const theirs = await openStored(stored, key).catch(() => []);
		const missing = theirs.filter((one) => !mine.some((m) => m.version === one.version));
		await keep(missing);
		// From before: nothing here to hand it on yet, but this is the same one
		const whole = mine.map((one) => (one.secret || stored.key_id || !same(one, stored) ? one : { ...one, secret: stored.secret }));
		const all = [...whole, ...missing].sort((a, b) => b.version - a.version);
		if (same(all.at(0) ?? null, stored) && (stored.key_id !== key.id || all.some((one) => one.secret && !theirs.some((t) => t.version === one.version)))) {
			await keep(whole.filter((one, i) => one !== mine[i]));
			await api.putSecret(await storedFrom(all, key), stored.secret.iv, await keyProof(key));
		}
		return all;
	}

	/** Only asks and compares. Whatever is missing is made or fetched, without anybody noticing. */
	async function look(): Promise<OwnIdentity | 'none' | 'locked'> {
		const [{ identity, account }, mine, here] = await Promise.all([api.get(), store.own(userId), store.account(userId)]);
		// Somebody has begun anew elsewhere, this one opens nothing any more
		const key = here && (!account || here.id === account) ? here : null;
		set({ loose: !here && mine.length > 0, coded: !!here?.coded });
		const newest = mine.at(0) ?? null;
		// The server may hide them or hand out old ones, somebody else may have got hold of those. What lies here goes first.
		if (newest && newest.version > (identity?.version ?? 0)) return newest;
		if (!identity) return key ? make(1, [], key) : 'none';
		const known = mine.find((one) => same(one, identity));
		if (!key || !account) return known ?? 'locked';
		// Somebody has begun anew. Where the keys lie already that is not up to the server: they were made with another account key.
		const anew = known ? !isSame(known.root, key.raw) : identity.key_id !== key.id && !(await openStored(identity, key).catch(() => null));
		if (anew) return make(identity.version + 1, mine, key);
		// Nothing of this must stop somebody from writing whose keys are here
		const all = await join(identity, mine, key).catch((error) => {
			if (!known) throw error;
			return mine;
		});
		const opened = all.find((one) => same(one, identity));
		if (!opened) throw new Error('the server has changed the keys');
		return opened;
	}

	async function load(): Promise<void> {
		try {
			// Of two devices that begin at the same moment one is faster, the other one takes what is there then
			const found = await look().catch((error) => (isMoved(error) ? look() : Promise.reject(error)));
			own = typeof found === 'string' ? null : found;
			set({ status: typeof found === 'string' ? found : 'ready', error: null });
		} catch (error) {
			// What is known already stays true without a connection
			if (view.status === 'loading' || view.status === 'none' || view.status === 'locked') set({ status: 'failed', error });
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

	async function askPeer(channel: string, name: string, known?: string): Promise<PeerKeys & { offline?: boolean }> {
		const bond = await store.bond(userId, channel);
		const expected = bond?.peer || known;
		const here = { channel, name };
		let answer: Awaited<ReturnType<KeyringApi['peer']>>;
		try {
			answer = await api.peer(channel);
		} catch (error) {
			const pin = expected ? await store.pin(userId, expected) : null;
			if (!pin) throw error;
			const found = pinned(expected!, pin, here);
			return { ...((await isTaken(name, expected!)) ? unheard(found) : found), offline: true };
		}
		const { user } = answer;
		// A conversation never changes hands. Without this the server could name anybody it has the keys of.
		if (expected && user !== expected) {
			const pin = await store.pin(userId, expected);
			return { ...(pin ? pinned(expected, pin, here) : { ...here, user: expected, identity: null, keys: [], agreed: 0, compared: false }), state: 'withheld', verified: false };
		}
		const identities = inOrder(user, answer.identities);
		const newest = identities[0] ?? null;
		const pin = await store.pin(userId, user);
		if (!pin) {
			if (!newest) return { ...here, user, identity: null, keys: [], agreed: 0, state: 'missing', verified: false, compared: false };
			const found: PeerKeys = { ...here, user, identity: newest, keys: identities, agreed: newest.version, state: 'known', verified: false, compared: false };
			if (await isTaken(name, user)) return unheard(found);
			// Whom this device has never seen it takes as they are, there is nothing to compare them with
			await agree(found, false);
			return found;
		}
		const before = pinned(user, pin, here);
		if (await isTaken(name, user)) return unheard(before);
		if (!bond?.peer) await remember(here, user);
		if (!newest) return { ...before, state: 'withheld', verified: false };
		if (same(newest, before.identity)) return before;
		// Only newer ones can be real. An older one that turns up now would let somebody write into the past.
		return { ...before, identity: newest, keys: [...identities.filter((i) => i.version > pin.keys[0].version), ...before.keys], state: 'changed', verified: false };
	}

	const pinned = (user: string, pin: Pin, here: Pick<PeerKeys, 'channel' | 'name'>): PeerKeys => {
		const keys = pin.keys.map((key) => ({ ...key, user }));
		return { ...here, user, identity: keys[0], keys, agreed: keys[0].version, state: 'known', verified: pin.verified && pin.mine === own?.version, compared: pin.verified };
	};

	/** Somebody else goes by this name on this device: it is a new account, or the server has put another person in the place of that one. */
	async function isTaken(name: string, user: string): Promise<boolean> {
		const known = name && (await store.named(userId, name));
		return !!known && known !== user;
	}

	/** Somebody has to look at them first, and nothing they have written counts until then. */
	const unheard = (found: PeerKeys): PeerKeys => ({ ...found, agreed: 0, state: 'changed', verified: false });

	/** The newest first, each version once. The server decides about the order, and which one is the newest must not be up to it. */
	const inOrder = (user: string, list: readonly PublicIdentity[]): PublicIdentity[] =>
		[...list]
			.filter(({ version }) => Number.isInteger(version) && version > 0)
			.sort((a, b) => b.version - a.version)
			.filter((key, i, all) => key.version !== all[i - 1]?.version)
			.map((key) => ({ ...keyOf(key), user }));

	async function remember({ channel, name }: Pick<PeerKeys, 'channel' | 'name'>, user: string) {
		if (!signedIn()) return;
		await store.bind(userId, channel, { peer: user });
		if (name) await store.saveName(userId, name, user);
	}

	/** From now on these are the keys of that person. */
	async function agree(peer: Pick<PeerKeys, 'user' | 'identity' | 'keys' | 'channel' | 'name'>, verified: boolean) {
		const { user, identity, keys } = peer;
		if (!identity || !signedIn()) return;
		await store.savePin(userId, user, { keys: [identity, ...keys.filter((k) => k.version !== identity.version)].map(keyOf), verified, mine: own?.version ?? 0 });
		await remember(peer, user);
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		/** Whether this account may use it is up to the server. */
		offer(on: boolean) {
			if (!on && view.status === 'none') set({ status: 'off' });
			if (view.status !== 'off') return;
			if (on) {
				set({ status: 'loading' });
				void refresh();
				return;
			}
			// Who has keys here keeps the use of them. Otherwise a word of the server would be enough to have everything readable again.
			if (looked) return;
			looked = true;
			void inTurn(async () => {
				if (view.status !== 'off' || (await store.own(userId).catch(() => [])).length === 0) return;
				set({ status: 'loading' });
				await load();
			});
		},

		/** Something has changed on another device, or with somebody this account writes to. Also for trying again. */
		refresh() {
			if (view.status === 'off') return Promise.resolve();
			peers.clear();
			set({ news: view.news + 1 });
			if (view.status === 'failed') set({ status: 'loading' });
			return refresh();
		},

		/** Done once it is known what this device has, whether the server answers or not. */
		settled: () => turn.then(() => {}),

		/** The own keys that count now, null without them on this device */
		current: () => (view.status === 'ready' ? own : null),

		/** The answer from before is too old, a text was encrypted with keys it does not know. */
		lookAgain: (channel: string) => void peers.delete(channel),

		/** The keys of the other person, compared with what this device knows of them. `name` is what stands above the conversation, `user` who the server says that is. */
		peer(channel: string, name: string, user?: string): Promise<PeerKeys> {
			const known = peers.get(channel);
			// The first message of a conversation can be here before its name is
			if (known?.name === name) return known.asked;
			const asked = askPeer(channel, name, user);
			peers.set(channel, { name, asked });
			// Without an answer the next one asks again
			const drop = () => peers.get(channel)?.asked === asked && peers.delete(channel);
			asked.then((found) => found.offline && drop(), drop);
			return asked;
		},

		/** Takes the keys of the other person as they are now. `verified`: the number was compared. */
		async accept(peer: PeerKeys, verified: boolean): Promise<void> {
			if (!own) return;
			await agree(peer, verified);
			peers.clear();
			set({ news: view.news + 1 });
		}
	};
}

export type Keyring = ReturnType<typeof createKeyring>;
