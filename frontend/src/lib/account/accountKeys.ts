import type { StoredAccount } from '../crew/identityStore';
import {
	accountKeyFrom, fromCode, fromPassword, keyProof, newAccountKey, newRecoveryCode, newSignIn, oldProof, readRecoveryCode, unwrapKey, wrapKey,
	type AccountKey, type Derived, type KeySlot, type SignIn
} from './secrets';

/**
 * Signing in, and with it the account key on this device. Without a surface.
 *
 * Nobody has to know that there is a key: signing in brings it here or, for an account that has none
 * yet, makes one. If the server has it wrapped for a password that does not count any more, because an
 * admin has set a new one, a device that still has it wraps it again.
 */

/** What the server has of the key */
export interface ServerKey {
	id: string;
	/** null once somebody has set a password without having the key */
	password: KeySlot | null;
	/** null as long as the recovery code only resets the password */
	recovery: KeySlot | null;
}

export interface KeysAnswer {
	key: ServerKey | null;
	/** There is no account key, but Crew has keys from before there was one. They must not be lost. */
	crew_only: boolean;
}

export interface NewKey {
	id: string;
	/** Later shows that a device has the key */
	proof: string;
	password: KeySlot;
	recovery?: KeySlot;
}

type Code = { code: string } | { recovery_code: string };

export interface AccountApi {
	/** How the server recognises the password of an account. Says the same kind of thing for a name nobody has. */
	salt: (username: string) => Promise<{ salt?: string; old?: string }>;
	/** What the key of a signed-in account opens with. `next`: from now on the server recognises the password this way. */
	open: (proof: string, next?: SignIn) => Promise<KeysAnswer>;
	/** Fails with `Moved` if the server has another one than `was` */
	put: (body: { proof: string; was: string; key: NewKey; code?: string }) => Promise<unknown>;
	rewrap: (body: { proof: string; id: string; key_proof: string; slot: KeySlot }) => Promise<unknown>;
	setCode: (body: { proof: string; code: string; key?: { id: string; proof: string; recovery: KeySlot } }) => Promise<unknown>;
	/** Ends all other sessions, this one goes on with the token it returns */
	changePassword: (body: { proof: string; login: SignIn; key?: NewKey }) => Promise<{ token: string }>;
	openRecovery: (body: { username: string } & Code) => Promise<KeysAnswer>;
	recover: (body: { username: string; login: SignIn; new_code: string; key?: NewKey } & Code) => Promise<unknown>;
}

export interface AccountStore {
	account: (user: string) => Promise<StoredAccount | null>;
	saveAccount: (user: string, account: StoredAccount) => Promise<void>;
}

export interface Who {
	id: string;
	username: string;
}

/** Another device was faster */
export class Moved extends Error {}
/** The code does not open the key */
export class WrongCode extends Error {}
/** A code from before December 30, 2026: it resets the password and opens nothing */
export class OldCode extends Error {}

/** A password that was right, and what it opens */
export interface Shown extends Derived {
	next?: SignIn;
}

/** How many earlier keys a device keeps */
const EARLIER = 5;

interface Deps {
	api: AccountApi;
	store: AccountStore;
	/** Opens the root key Crew had before, with the code of that time. Fails with `WrongCode`. */
	openCrew: (code: string) => Promise<Uint8Array<ArrayBuffer>>;
	/** Another key counts now. Whatever the one before was used for is wrapped again, see planKey.ts. */
	moved?: (before: AccountKey, now: AccountKey) => Promise<unknown>;
	/** Signing out deletes the key. Whatever still runs then must not put it away again. */
	signedIn?: () => boolean;
	/** Rounds of the derivation, less of them in the tests */
	iter?: number;
}

export function createAccountKeys({ api, store, openCrew, moved, signedIn = () => true, iter }: Deps) {
	/** The password never goes along, not even for accounts from before. */
	async function show(username: string, password: string): Promise<Shown> {
		const { salt = '', old } = await api.salt(username);
		if (old === undefined) return fromPassword(password, salt, iter);
		const [proof, { signIn, kek }] = [await oldProof(password, old), await newSignIn(password, iter)];
		return { proof, kek, next: signIn };
	}

	/** For somebody who is signed in. After that the password is recognised in the new way. */
	async function check({ username }: Who, password: string): Promise<{ shown: Derived; keys: KeysAnswer }> {
		const { proof, kek, next } = await show(username, password);
		const keys = await api.open(proof, next);
		return { shown: { proof: next?.proof ?? proof, kek }, keys };
	}

	/** `before`: what the server had until now, if this device did not have it anyway */
	async function keep(user: string, { id, raw }: AccountKey, coded: boolean, before?: AccountKey | null) {
		const here = await store.account(user);
		const earlier = [here, before, ...(here?.earlier ?? [])].flatMap((key, i, all) => (key && key.id !== id && all.findIndex((other) => other?.id === key.id) === i ? [{ id: key.id, raw: key.raw }] : []));
		if (!signedIn()) return;
		await store.saveAccount(user, { id, raw, coded, ...(earlier.length > 0 && { earlier: earlier.slice(0, EARLIER) }) });
		// If that fails now, the next one who opens it does it: the old key is still here
		const last = before ?? here;
		if (last && last.id !== id) await moved?.({ id: last.id, raw: last.raw }, { id, raw }).catch((error) => console.error('Account key:', error));
	}

	const inDevice = async (user: string): Promise<AccountKey | null> => {
		const here = await store.account(user);
		return here && { id: here.id, raw: here.raw };
	};

	async function wrapped(key: AccountKey, kek: CryptoKey, code?: Derived): Promise<NewKey> {
		return { id: key.id, proof: await keyProof(key), password: await wrapKey(key, kek, 'password'), ...(code && { recovery: await wrapKey(key, code.kek, 'recovery') }) };
	}

	/** What this password opens, or what this device has anyway */
	async function find(user: string, { kek }: Derived, { key }: KeysAnswer): Promise<AccountKey | null> {
		const opened = key?.password && (await unwrapKey(key.password, key.id, kek, 'password'));
		if (opened) return opened;
		const here = await inDevice(user);
		return here && (!key || key.id === here.id) ? here : null;
	}

	/** After the right password. false: this device cannot open the key, that takes the recovery code or another device. */
	async function settle(user: string, shown: Derived, keys: KeysAnswer, again = true): Promise<boolean> {
		const { key, crew_only } = keys;
		const found = await find(user, shown, keys);
		if (!found && (key || crew_only)) return false;
		const mine = found ?? (await newAccountKey());
		if (!key) {
			try {
				await api.put({ proof: shown.proof, was: '', key: await wrapped(mine, shown.kek) });
			} catch (error) {
				if (!(error instanceof Moved) || !again) throw error;
				return settle(user, shown, await api.open(shown.proof), false);
			}
		} else if (!key.password || !(await unwrapKey(key.password, key.id, shown.kek, 'password'))) {
			await api.rewrap({ proof: shown.proof, id: mine.id, key_proof: await keyProof(mine), slot: await wrapKey(mine, shown.kek, 'password') });
		}
		await keep(user, mine, !!key?.recovery);
		return true;
	}

	return {
		show,
		settle: (user: string, shown: Shown, keys: KeysAnswer) => settle(user, { proof: shown.next?.proof ?? shown.proof, kek: shown.kek }, keys),

		/** For a device that is signed in and does not have the key: asks for the password once. */
		async open(who: Who, password: string): Promise<boolean> {
			const { shown, keys } = await check(who, password);
			return settle(who.id, shown, keys);
		},

		/** If the password does not open it. From then on it does. */
		async openWithCode(who: Who, password: string, typed: string): Promise<void> {
			const read = readRecoveryCode(typed);
			if (read?.kind === 'old') throw new OldCode();
			if (!read) throw new WrongCode();
			const { shown, keys } = await check(who, password);
			if (!keys.key) {
				if (read.kind !== 'crew' || !keys.crew_only) throw new WrongCode();
				const root = await accountKeyFrom(await openCrew(read.code));
				await api.put({ proof: shown.proof, was: '', key: await wrapped(root, shown.kek) });
				return keep(who.id, root, false);
			}
			const { id, recovery } = keys.key;
			const key = recovery && read.kind === 'code' ? await unwrapKey(recovery, id, (await fromCode(typed, iter)).kek, 'recovery') : null;
			if (!key) throw new WrongCode();
			await api.rewrap({ proof: shown.proof, id, key_proof: await keyProof(key), slot: await wrapKey(key, shown.kek, 'password') });
			await keep(who.id, key, true);
		},

		/** Counts only once somebody has written it down and it has gone out with one of the next two. */
		newCode: newRecoveryCode,

		/** One code for the account and for everything the key opens. The one before does not count any more. */
		async setCode(who: Who, password: string, code: string): Promise<void> {
			const { shown, keys } = await check(who, password);
			const [derived, open] = [await fromCode(code, iter), await settle(who.id, shown, keys)];
			const key = open ? await inDevice(who.id) : null;
			await api.setCode({ proof: shown.proof, code: derived.proof, ...(key && { key: { id: key.id, proof: await keyProof(key), recovery: await wrapKey(key, derived.kek, 'recovery') } }) });
			if (key) await keep(who.id, key, true);
		},

		/** A new key, if nobody can open the old one any more or if somebody else can. */
		async beginAnew(who: Who, password: string, code: string): Promise<void> {
			const { shown, keys } = await check(who, password);
			const [key, derived, before] = [await newAccountKey(), await fromCode(code, iter), await find(who.id, shown, keys)];
			await api.put({ proof: shown.proof, was: keys.key?.id ?? '', key: await wrapped(key, shown.kek, derived), code: derived.proof });
			await keep(who.id, key, true, before);
		},

		/** Gives back the token of the session that goes on. */
		async changePassword(who: Who, before: string, after: string): Promise<string> {
			const { shown, keys } = await check(who, before);
			const [key, { signIn, kek }] = [await find(who.id, shown, keys), await newSignIn(after, iter)];
			// Without the key in hand there is nothing to wrap, a device that has it does that when it signs in
			return (await api.changePassword({ proof: shown.proof, login: signIn, ...(key && keys.key && { key: await wrapped(key, kek) }) })).token;
		},

		/** For a new account: what goes to the server, and what stays here */
		async make(password: string) {
			const [key, { signIn, kek }, code] = [await newAccountKey(), await newSignIn(password, iter), newRecoveryCode()];
			const derived = await fromCode(code, iter);
			return { login: signIn, code: derived.proof, key: await wrapped(key, kek, derived), recoveryCode: code, keep: (user: string) => keep(user, key, true) };
		},

		/** Sets a new password with the code, and gives back the next one. */
		async recover(username: string, typed: string, password: string): Promise<string> {
			const read = readRecoveryCode(typed);
			if (!read || read.kind === 'crew') throw new WrongCode();
			const given = read.kind === 'code' ? await fromCode(typed, iter) : null;
			const code: Code = given ? { code: given.proof } : { recovery_code: read.code };
			const { key, crew_only } = await api.openRecovery({ username, ...code });
			const opened = key ? given && key.recovery && (await unwrapKey(key.recovery, key.id, given.kek, 'recovery')) : crew_only ? null : await newAccountKey();
			const [{ signIn, kek }, next] = [await newSignIn(password, iter), newRecoveryCode()];
			const derived = await fromCode(next, iter);
			await api.recover({ username, ...code, login: signIn, new_code: derived.proof, ...(opened && { key: await wrapped(opened, kek, derived) }) });
			return next;
		}
	};
}

export type AccountKeys = ReturnType<typeof createAccountKeys>;
