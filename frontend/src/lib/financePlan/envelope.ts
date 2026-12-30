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
import { b64, deriveKey, newCode, readCode, unB64, unwrapSlot, wrapSlot as wrap, type Slot } from '../crypto/keySlots';

export { b64, deriveKey, importDataKey, KDF_ITER, newDataKey, newSalt, unB64, unwrapSlot } from '../crypto/keySlots';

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
export type KeySlot = Slot<'password' | 'recovery'>;

export const wrapSlot: (raw: Uint8Array<ArrayBuffer>, kek: CryptoKey, type: KeySlot['type'], salt: string, iter: number) => Promise<KeySlot> = wrap;

export interface EnvelopeV2 {
	v: 2;
	kdf: 'PBKDF2-SHA256';
	keys: KeySlot[];
	iv: string;
	ct: string;
	z?: 'gzip';
}

export type AnyEnvelope = Envelope | EnvelopeV2;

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

/**
 * A new recovery code: PLAN-XXXX-XXXX-XXXX-XXXX, 16 characters of 5 bits each, so 80 bits of
 * randomness. The server never sees it and cannot throttle attempts; only the length
 * and the 600,000 derivation rounds protect against that.
 */
export const newFinanceCode = (): string => `PLAN-${newCode(16)}`;

/** Reads an entered code, with or without the prefix. null if it does not fit */
export function normalizeFinanceCode(raw: string): string | null {
	const compact = String(raw).toUpperCase().replace(/[^0-9A-Z]/g, '');
	const code = readCode(compact.length === 20 && compact.startsWith('PLAN') ? compact.slice(4) : compact);
	return code?.length === 16 ? code : null;
}
