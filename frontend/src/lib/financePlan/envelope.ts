/**
 * Finance plan: end-to-end encryption (AES-GCM 256), compressed beforehand if the browser can.
 * The server only gets the envelope and checks its shape (`ValidateFinanceEnvelope` in the backend).
 *
 * - v1 (until December 2026): the plan is encrypted with the key from the finance plan password
 *   (PBKDF2-SHA256): {v: 1, kdf, iter, salt, iv, ct, z?}.
 * - v2: the plan is encrypted with a random data key. Key slots in the envelope carry it,
 *   wrapped with the key from the password and, if created, from the
 *   recovery code: {v: 2, kdf, keys: [{type, iter, salt, iv, wk}], iv, ct, z?}.
 *   A password change or a new code only rewraps the data key; earlier states remain
 *   readable with it.
 * The key from the password is the data key in v1 and the key of the key slot in v2, derived with
 * the same salt. A device that knows it therefore also opens the converted plan.
 */

import { t } from '@lingui/core/macro';

export const KDF_ITER = 600000;

export interface Envelope {
	v: 1;
	kdf: 'PBKDF2-SHA256';
	iter: number;
	salt: string;
	iv: string;
	ct: string;
	/** 'gzip' if it was compressed before encrypting */
	z?: 'gzip';
}

/** A key slot to the data key: with password or recovery code */
export interface KeySlot {
	type: 'password' | 'recovery';
	iter: number;
	salt: string;
	iv: string;
	/** the wrapped data key */
	wk: string;
}

export interface EnvelopeV2 {
	v: 2;
	kdf: 'PBKDF2-SHA256';
	keys: KeySlot[];
	iv: string;
	ct: string;
	z?: 'gzip';
}

export type AnyEnvelope = Envelope | EnvelopeV2;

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

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: GenericTransformStream): Promise<Uint8Array<ArrayBuffer>> {
	return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Compresses and encrypts a state: iv, ct and z for the envelope */
async function seal(data: unknown, key: CryptoKey): Promise<{ iv: string; ct: string; z?: 'gzip' }> {
	const plain = new TextEncoder().encode(JSON.stringify(data));
	let packed: Uint8Array<ArrayBuffer> | null = null;
	if (typeof CompressionStream === 'function') {
		try {
			packed = await pipe(plain, new CompressionStream('gzip'));
		} catch {
			packed = null;
		}
	}
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed || plain));
	return packed ? { iv: b64(iv), ct: b64(ct), z: 'gzip' } : { iv: b64(iv), ct: b64(ct) };
}

/** Encrypts a state in format v1. Salt and rounds are in the envelope so that every device finds the key. */
export async function encrypt(data: unknown, key: CryptoKey, salt: string, iter: number): Promise<string> {
	const env: Envelope = { v: 1, kdf: 'PBKDF2-SHA256', iter, salt, ...(await seal(data, key)) };
	return JSON.stringify(env);
}

/** Encrypts a state with the data key; the key slots go into the envelope unchanged. */
export async function encryptV2(data: unknown, dataKey: CryptoKey, keys: KeySlot[]): Promise<string> {
	const env: EnvelopeV2 = { v: 2, kdf: 'PBKDF2-SHA256', keys, ...(await seal(data, dataKey)) };
	return JSON.stringify(env);
}

/** Decrypts with the key of the state (v1: from the password, v2: data key). Throws OperationError if it does not fit */
export async function decrypt(env: AnyEnvelope, key: CryptoKey): Promise<unknown> {
	let bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unB64(env.iv) }, key, unB64(env.ct)));
	if (env.z === 'gzip') {
		if (typeof DecompressionStream !== 'function') throw new Error(t`Dieser Browser ist zu alt, um den Plan zu öffnen.`);
		bytes = await pipe(bytes, new DecompressionStream('gzip'));
	}
	return JSON.parse(new TextDecoder().decode(bytes));
}

/** ID of an envelope: the iv is new and random on every encryption. '' for unreadable text */
export function umschlagId(text: string | null | undefined): string {
	try {
		const iv = text ? JSON.parse(text)?.iv : '';
		return typeof iv === 'string' ? iv : '';
	} catch {
		return '';
	}
}

/** Is the state on the server a save by this device? `kennungen`: what has gone out since the last confirmed one */
export function eigeneSpeicherung(text: string | null | undefined, kennungen: unknown): boolean {
	const id = umschlagId(text);
	return !!id && Array.isArray(kennungen) && kennungen.includes(id);
}

/** Like decrypt, but a wrong key becomes the message "Das Passwort passt nicht." */
export async function tryKey(env: AnyEnvelope, key: CryptoKey): Promise<unknown> {
	try {
		return await decrypt(env, key);
	} catch (e) {
		throw e && (e as Error).name === 'OperationError' ? new Error(t`Das Passwort passt nicht.`) : e;
	}
}

/* ───────── Data key and key slots (v2) ───────── */

export const importDataKey = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
	crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

/** A new data key: the bytes (only in memory, for wrapping) and the key for them */
export async function newDataKey(): Promise<{ raw: Uint8Array<ArrayBuffer>; key: CryptoKey }> {
	const raw = crypto.getRandomValues(new Uint8Array(32));
	return { raw, key: await importDataKey(raw) };
}

/** Wraps the data key with the key from password or code (derived with salt and iter) */
export async function wrapSlot(raw: Uint8Array<ArrayBuffer>, kek: CryptoKey, type: KeySlot['type'], salt: string, iter: number): Promise<KeySlot> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const wk = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, raw));
	return { type, iter, salt, iv: b64(iv), wk: b64(wk) };
}

/**
 * Unwraps the data key. Throws OperationError if the key does not fit, also for anything but 32 bytes: in v1 the same key
 * encrypted the plan itself, and an empty plan is 24 bytes long. A server could pass that off as a data key it knows.
 */
export async function unwrapSlot(slot: KeySlot, kek: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
	const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unB64(slot.iv) }, kek, unB64(slot.wk)));
	if (raw.length !== 32) throw new DOMException('Not a data key', 'OperationError');
	return raw;
}

/**
 * Opens the key slots of a v2 envelope with password or recovery code. The result is the
 * data key and the key of the matching slot (to be remembered on the device).
 */
export async function openSlot(env: EnvelopeV2, secret: string, type: KeySlot['type']): Promise<{ raw: Uint8Array<ArrayBuffer>; kek: CryptoKey; slot: KeySlot }> {
	const geheim = type === 'recovery' ? normalizeFinanceCode(secret) : secret;
	if (geheim !== null) {
		for (const slot of env.keys.filter((k) => k.type === type)) {
			const kek = await deriveKey(geheim, slot.salt, slot.iter);
			try {
				return { raw: await unwrapSlot(slot, kek), kek, slot };
			} catch (e) {
				if ((e as Error).name !== 'OperationError') throw e;
			}
		}
	}
	throw new Error(type === 'recovery' ? t`Der Wiederherstellungscode passt nicht.` : t`Das Passwort passt nicht.`);
}

/** A key slot newly created here and not saved yet: key from password or code, with salt and rounds */
export interface PendingSlot {
	kek: CryptoKey;
	salt: string;
	iter: number;
	/** Salts of the slots of the same type that it replaces (those known when it was created). Missing: all of this type. */
	ersetzt?: string[];
}

/** The server accepts at most this many key slots (FinanceEnvelopeMaxKeys in models/finance_plan.go) */
export const MAX_KEYS = 4;

/**
 * Take over key slots from the server without losing the ones newly created here: for each type in `pending`
 * one's own slot applies, rewrapped around the data key `raw` (after a conflict it may be a
 * different one than at creation). From the server only what one's own replaces (`ersetzt`) is dropped; what
 * was added on the other device in the meantime stays, such as a code that another device created at the same time:
 * otherwise the code written down there would silently stop working. Password slots come first.
 */
export async function applyPendingSlots(remote: KeySlot[], raw: Uint8Array<ArrayBuffer>, pending: Map<KeySlot['type'], PendingSlot>): Promise<KeySlot[]> {
	const out = remote.filter((k) => {
		const p = pending.get(k.type);
		if (!p) return true;
		if (k.salt === p.salt) return false; // one's own, it gets rewrapped
		return Array.isArray(p.ersetzt) ? !p.ersetzt.includes(k.salt) : false;
	});
	for (const [type, p] of pending) out.push(await wrapSlot(raw, p.kek, type, p.salt, p.iter));
	// More than the server accepts: those of the same type added on the other device are dropped, one's own never
	const eigene = new Set([...pending.values()].map((p) => p.salt));
	while (out.length > MAX_KEYS) {
		const i = out.findIndex((k) => pending.has(k.type) && !eigene.has(k.salt));
		if (i < 0) break;
		out.splice(i, 1);
	}
	return [...out.filter((k) => k.type === 'password'), ...out.filter((k) => k.type !== 'password')];
}

/* ───────── Recovery code ───────── */

/** Crockford Base32: without I, L, O and U, which are easily confused */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A new recovery code: PLAN-XXXX-XXXX-XXXX-XXXX, 16 characters of 5 bits each, so 80 bits of
 * randomness. The server never sees it and cannot throttle attempts; only the length
 * and the 600,000 derivation rounds protect against that.
 */
export function newFinanceCode(): string {
	const zeichen = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => CROCKFORD[b & 31]).join('');
	return 'PLAN-' + (zeichen.match(/.{4}/g) as string[]).join('-');
}

/** Reads an entered code: case, dashes, spaces and the prefix do not matter, O = 0, I and L = 1. null if it does not fit */
export function normalizeFinanceCode(raw: string): string | null {
	let s = String(raw).toUpperCase().replace(/[^0-9A-Z]/g, '');
	if (s.length === 20 && s.startsWith('PLAN')) s = s.slice(4);
	s = s.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
	return s.length === 16 && [...s].every((c) => CROCKFORD.includes(c)) ? s : null;
}
