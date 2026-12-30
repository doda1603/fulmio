import { b64, importDataKey, KDF_ITER, newCode, readCode, unB64 } from '../crypto/keySlots';

/**
 * What a password and a recovery code are turned into. No browser storage and no server here, only
 * what is calculated.
 *
 * Neither of them ever leaves the device. Two values are made of each: a proof, which signs in, and a
 * key, which opens the account key. The server gets the proof and can calculate neither the key nor the
 * password from it. The account key is random and opens everything else, so far the keys of Crew
 * (crew/identity.ts). It lies on the server, wrapped once for the password and once for the code.
 */

/** What the server keeps to recognise a password */
export interface SignIn {
	salt: string;
	proof: string;
}

/** The account key, wrapped */
export interface KeySlot {
	iv: string;
	wk: string;
}

export interface AccountKey {
	/** Which one it is, says nothing about the key itself */
	id: string;
	/** Readable, because it has to be wrapped again for every new password */
	raw: Uint8Array<ArrayBuffer>;
}

export interface Derived {
	proof: string;
	/** Opens the account key. Cannot be read out. */
	kek: CryptoKey;
}

type Way = 'password' | 'recovery';

/** An answer of the server that no honest one gives. Nothing is sent then. */
export class Untrustworthy extends Error {}

/* eslint-disable no-restricted-syntax -- nobody sees these, and all versions of the app have to write them alike */
const SIGN_IN = 'fulmio sign-in 1';
const OPEN = 'fulmio keys 1';
const KEY_ID = 'fulmio account key id 1';
const KEY_PROOF = 'fulmio account key proof 1';
const RECOVERY_SALT = 'fulmio recovery 1';
const slotOf = (way: Way, id: string) => bytes(`fulmio account key 1|${way}|${id}`);
/* eslint-enable no-restricted-syntax */

const bytes = (text: string) => new TextEncoder().encode(text);
export const hex = (data: Uint8Array) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('');

const spread = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: bytes(info) });

async function derive(secret: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<Derived> {
	const typed = await crypto.subtle.importKey('raw', bytes(secret), 'PBKDF2', false, ['deriveBits']);
	const stretched = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, typed, 256);
	const base = await crypto.subtle.importKey('raw', stretched, 'HKDF', false, ['deriveBits', 'deriveKey']);
	const proof = await crypto.subtle.deriveBits(spread(SIGN_IN), base, 256);
	const kek = await crypto.subtle.deriveKey(spread(OPEN), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
	return { proof: b64(new Uint8Array(proof)), kek };
}

// ---- Password

/** Keyboards write the same letter in two ways, and some leave a space at the end. */
const cleaned = (password: string) => password.normalize('NFC').trim();

/** The number of rounds is not up to the server: with few of them the password could be guessed from the proof. */
export async function fromPassword(password: string, salt: string, iter = KDF_ITER): Promise<Derived> {
	const raw = readBytes(salt);
	if (raw?.length !== 16) throw new Untrustworthy('salt');
	return derive(cleaned(password), raw, iter);
}

/** For a new password */
export async function newSignIn(password: string, iter = KDF_ITER): Promise<{ signIn: SignIn; kek: CryptoKey }> {
	const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
	const { proof, kek } = await fromPassword(password, salt, iter);
	return { signIn: { salt, proof }, kek };
}

/** bcrypt with 2^10 to 2^12 rounds. Less would be easy to guess, more would only keep the device busy. */
const OLD_SALT = /^\$2[aby]\$1[0-2]\$[./A-Za-z0-9]{22}$/;

/**
 * Accounts from before December 30, 2026: the server has a bcrypt hash of the password itself. The device
 * calculates the same one, so the password stays here for them too, and the server learns nothing it does not have.
 */
export async function oldProof(password: string, salt: string): Promise<string> {
	if (!OLD_SALT.test(salt)) throw new Untrustworthy('old salt');
	const { hash } = await import('bcryptjs');
	return hash(password, salt);
}

function readBytes(text: string): Uint8Array<ArrayBuffer> | null {
	try {
		return unB64(text);
	} catch {
		return null;
	}
}

// ---- Recovery code

/** 80 bits, for years on paper */
const CODE_LENGTH = 16;
const PREFIX = 'FULMIO';

export const newRecoveryCode = (): string => `${PREFIX}-${newCode(CODE_LENGTH)}`;

/**
 * What somebody has typed. `old`: one from before December 30, 2026, made by the server. It resets the
 * password, but opens no messages. `crew`: from the few days when Crew had a code of its own.
 */
export type TypedCode = { kind: 'code' | 'old' | 'crew'; code: string };

const OLD_PREFIX = 'SUPER';
const OLD_LENGTH = 12;
const CREW_PREFIX = 'CREW';

export function readRecoveryCode(raw: string): TypedCode | null {
	const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
	const after = (prefix: string, length: number) => (compact.length === prefix.length + length && compact.startsWith(prefix) ? compact.slice(prefix.length) : null);
	const old = after(OLD_PREFIX, OLD_LENGTH) ?? (compact.length === OLD_LENGTH ? compact : null);
	if (old) return { kind: 'old', code: `${OLD_PREFIX}-${old.match(/.{4}/g)!.join('-')}` };
	const crew = readCode(after(CREW_PREFIX, CODE_LENGTH) ?? '?');
	if (crew) return { kind: 'crew', code: crew };
	const code = readCode(after(PREFIX, CODE_LENGTH) ?? compact);
	return code?.length === CODE_LENGTH ? { kind: 'code', code } : null;
}

/** With 80 bits nobody guesses anything, so all codes can share a salt. That way nobody has to ask for one first. */
export async function fromCode(typed: string, iter = KDF_ITER): Promise<Derived> {
	const read = readRecoveryCode(typed);
	if (read?.kind !== 'code') throw new TypeError('not a recovery code');
	return derive(read.code, bytes(RECOVERY_SALT), iter);
}

// ---- Account key

/** Something of its own that is calculated from a key, and from which nobody can calculate the key */
export async function fromKey(raw: Uint8Array<ArrayBuffer>, info: string, length: number): Promise<Uint8Array> {
	const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
	return new Uint8Array(await crypto.subtle.deriveBits(spread(info), base, length * 8));
}

export const accountKeyFrom = async (raw: Uint8Array<ArrayBuffer>): Promise<AccountKey> => ({ id: hex(await fromKey(raw, KEY_ID, 16)), raw });
export const newAccountKey = () => accountKeyFrom(crypto.getRandomValues(new Uint8Array(32)));

/** Shows the server that this device has the key: whoever has only stolen a session cannot replace what it protects. */
export const keyProof = async ({ raw }: AccountKey): Promise<string> => b64(await fromKey(raw, KEY_PROOF, 32));

async function wrap(raw: Uint8Array<ArrayBuffer>, kek: CryptoKey, additionalData: Uint8Array<ArrayBuffer>): Promise<KeySlot> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	return { iv: b64(iv), wk: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, kek, raw))) };
}

/** null if the key does not fit, or if there is anything but 32 bytes inside */
async function unwrap({ iv, wk }: KeySlot, kek: CryptoKey, additionalData: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
	try {
		const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unB64(iv), additionalData }, kek, unB64(wk)));
		return raw.length === 32 ? raw : null;
	} catch {
		return null;
	}
}

export const wrapKey = ({ id, raw }: AccountKey, kek: CryptoKey, way: Way): Promise<KeySlot> => wrap(raw, kek, slotOf(way, id));

/** null if this key does not open it, or if there is something else inside than what it says */
export async function unwrapKey(slot: KeySlot, id: string, kek: CryptoKey, way: Way): Promise<AccountKey | null> {
	const raw = await unwrap(slot, kek, slotOf(way, id));
	const key = raw && (await accountKeyFrom(raw));
	return key?.id === id ? key : null;
}

export const sealingKey = ({ raw }: AccountKey) => importDataKey(raw);

/** Another key, wrapped with the account key. `bound` says what it is for, so that nobody can swap two of them. */
export const sealed = async (key: AccountKey, bound: string, raw: Uint8Array<ArrayBuffer>): Promise<KeySlot> => wrap(raw, await sealingKey(key), bytes(bound));
export const unsealed = async (key: AccountKey, bound: string, slot: KeySlot): Promise<Uint8Array<ArrayBuffer> | null> => unwrap(slot, await sealingKey(key), bytes(bound));
