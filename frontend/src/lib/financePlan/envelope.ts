/**
 * Finance plan: end-to-end encryption (AES-GCM 256), compressed beforehand if the browser can.
 * The server only gets the envelope and checks its shape (`ValidateFinanceEnvelope` in the backend).
 *
 * - v1 (until December 2026): the plan is encrypted with the key from the finance plan password
 *   (PBKDF2-SHA256): {v: 1, kdf, iter, salt, iv, ct, z?}.
 * - v2: the plan is encrypted with a random data key, {v: 2, kdf, keys, iv, ct, z?}. Every member has it
 *   wrapped with their account key, outside of the envelope (account/planKey.ts).
 *   Until December 30, 2026 it lay in `keys`, wrapped with a finance plan password and a
 *   recovery code: [{type, iter, salt, iv, wk}]. What is left of that still opens the plan once more.
 * The key from the password is the data key in v1 and the key of the key slot in v2, derived with
 * the same salt. A device that knows it therefore also opens the converted plan.
 */

import { t } from '@lingui/core/macro';
import { b64, deriveKey, readCode, unB64, unwrapSlot, wrapSlot as wrap, type Slot } from '../crypto/keySlots';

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
 * data key and the matching slot.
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

/* ───────── Recovery code from before December 30, 2026: PLAN-XXXX-XXXX-XXXX-XXXX ───────── */

/** Reads an entered code, with or without the prefix. null if it does not fit */
export function normalizeFinanceCode(raw: string): string | null {
	const compact = String(raw).toUpperCase().replace(/[^0-9A-Z]/g, '');
	const code = readCode(compact.length === 20 && compact.startsWith('PLAN') ? compact.slice(4) : compact);
	return code?.length === 16 ? code : null;
}
