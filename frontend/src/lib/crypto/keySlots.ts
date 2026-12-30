/**
 * A random key of 32 bytes, wrapped once for every secret that may open it: password, recovery code,
 * code for another device. The finance plan and the keys of Crew both work this way. The server
 * keeps the slots and never sees the secrets.
 */

export const KDF_ITER = 600000;

export interface Slot<T extends string = string> {
	type: T;
	iter: number;
	salt: string;
	iv: string;
	/** the wrapped key */
	wk: string;
}

export function b64(u8: Uint8Array): string {
	let s = '';
	for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 0x8000)));
	return btoa(s);
}
export const unB64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const newSalt = (): string => b64(crypto.getRandomValues(new Uint8Array(16)));

export async function deriveKey(pass: string, salt: string, iter: number): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
	return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unB64(salt), iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export const importDataKey = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
	crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

/** A new data key: the bytes (only in memory, for wrapping) and the key for them */
export async function newDataKey(): Promise<{ raw: Uint8Array<ArrayBuffer>; key: CryptoKey }> {
	const raw = crypto.getRandomValues(new Uint8Array(32));
	return { raw, key: await importDataKey(raw) };
}

/** Wraps the data key with the key from password or code (derived with salt and iter) */
export async function wrapSlot<T extends string>(raw: Uint8Array<ArrayBuffer>, kek: CryptoKey, type: T, salt: string, iter: number): Promise<Slot<T>> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const wk = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, raw));
	return { type, iter, salt, iv: b64(iv), wk: b64(wk) };
}

/**
 * Unwraps the data key. Throws OperationError if the key does not fit, also for anything but 32 bytes: in v1 of the finance
 * plan the same key encrypted the plan itself, and an empty plan is 24 bytes long. A server could pass that off as a data key it knows.
 */
export async function unwrapSlot(slot: Slot, kek: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
	const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unB64(slot.iv) }, kek, unB64(slot.wk)));
	if (raw.length !== 32) throw new DOMException('Not a data key', 'OperationError');
	return raw;
}

/** Crockford Base32: without I, L, O and U, which are easily confused */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A random code of 5 bits per character, in groups of four */
export const newCode = (length: number): string =>
	(Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => CROCKFORD[b & 31]).join('').match(/.{1,4}/g) as string[]).join('-');

/** The characters of an entered code: case, dashes and spaces do not matter, O = 0, I and L = 1. null if there are others in it. */
export function readCode(raw: string): string | null {
	const s = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
	return [...s].every((c) => CROCKFORD.includes(c)) ? s : null;
}
