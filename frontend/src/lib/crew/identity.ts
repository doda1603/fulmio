import { b64, deriveKey, importDataKey, KDF_ITER, newCode, newDataKey, newSalt, readCode, unB64, unwrapSlot, wrapSlot, type Slot } from '../crypto/keySlots';

/**
 * The keys of an account for encrypted conversations between two people. No browser storage and no
 * server here, only what is calculated.
 *
 * Every account has one pair of keys (ECDH on P-256, the only curve all browsers know that Crew runs
 * in). The private one lies encrypted on the server, with a random root key. That one is wrapped in a
 * slot for the recovery code, and for ten minutes in another one when somebody adds a device. Both
 * codes are made here and never leave the devices, so the server can hand all of this out without
 * being able to open it.
 */

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;

/** What everybody may know of an account */
export interface PublicIdentity {
	user: string;
	/** Counts up when somebody has to begin anew */
	version: number;
	/** The point itself, 65 bytes */
	public: string;
}

export interface Sealed {
	iv: string;
	ct: string;
}

/** As it lies on the server, for the account alone */
export interface StoredIdentity extends PublicIdentity {
	secret: Sealed;
	recovery: Slot<'recovery'>;
}

/** What a device has once it is open */
export interface OwnIdentity extends PublicIdentity {
	/** For calculating, it cannot be read out */
	private: CryptoKey;
	/** To let in another device or to make a new code. Has to be readable for that. */
	root: Uint8Array<ArrayBuffer>;
}

/** The code does not open it */
export class WrongCode extends Error {}

/** Binds the private key to its account: the server cannot pass off one that belongs elsewhere or is older. */
// eslint-disable-next-line no-restricted-syntax -- nobody sees it, and all versions of the app have to write it alike
const bound = ({ user, version, public: point }: PublicIdentity) => new TextEncoder().encode(`fulmio crew identity 1|${user}|${version}|${point}`);

const urlB64 = (text: string) => unB64(text.replace(/-/g, '+').replace(/_/g, '/'));

function pointOf({ x, y }: JsonWebKey): string {
	const [left, right] = [urlB64(x!), urlB64(y!)];
	const point = new Uint8Array(65);
	point[0] = 4;
	point.set(left, 33 - left.length);
	point.set(right, 65 - right.length);
	return b64(point);
}

const importPrivate = (jwk: JsonWebKey) => crypto.subtle.importKey('jwk', jwk, CURVE, false, ['deriveBits']);

// ---- Codes

/** 80 bits, for years on paper */
const RECOVERY_LENGTH = 16;
/** 60 bits, together with the rounds of the derivation far beyond guessing, even for the server that keeps the slot */
const DEVICE_LENGTH = 12;
const PREFIX = 'CREW';

export interface KeyCode {
	type: 'recovery' | 'device';
	code: string;
}

/** Tells by its length which of the two somebody has entered. null for neither, such as the code of the account or of the finance plan. */
export function readKeyCode(raw: string): KeyCode | null {
	const compact = raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
	const code = readCode(compact.length === PREFIX.length + RECOVERY_LENGTH && compact.startsWith(PREFIX) ? compact.slice(PREFIX.length) : compact);
	if (code?.length === RECOVERY_LENGTH) return { type: 'recovery', code };
	return code?.length === DEVICE_LENGTH ? { type: 'device', code } : null;
}

async function slotFor<T extends KeyCode['type']>(root: Uint8Array<ArrayBuffer>, type: T, iter: number): Promise<{ code: string; slot: Slot<T> }> {
	const code = newCode(type === 'recovery' ? RECOVERY_LENGTH : DEVICE_LENGTH);
	const salt = newSalt();
	const slot = await wrapSlot(root, await deriveKey(readCode(code)!, salt, iter), type, salt, iter);
	return { code: type === 'recovery' ? `${PREFIX}-${code}` : code, slot };
}

/** A new recovery code. The server forgets the slot of the one before, so that one opens nothing any more. */
export const newRecovery = ({ root }: OwnIdentity, iter = KDF_ITER) => slotFor(root, 'recovery', iter);

/** A code that lets in one more device */
export const newDevicePass = ({ root }: OwnIdentity, iter = KDF_ITER) => slotFor(root, 'device', iter);

// ---- The keys themselves

export async function createIdentity(user: string, version: number, iter = KDF_ITER): Promise<{ code: string; own: OwnIdentity; stored: StoredIdentity }> {
	const pair = await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
	const { crv, kty, d, x, y } = await crypto.subtle.exportKey('jwk', pair.privateKey);
	const jwk = { crv, kty, d, x, y };
	const identity = { user, version, public: pointOf(jwk) };
	const { raw: root, key } = await newDataKey();
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(identity) }, key, new TextEncoder().encode(JSON.stringify(jwk)));
	const own = { ...identity, private: await importPrivate(jwk), root };
	const { code, slot } = await newRecovery(own, iter);
	return { code, own, stored: { ...identity, secret: { iv: b64(iv), ct: b64(new Uint8Array(ct)) }, recovery: slot } };
}

/** Opens what the server has with one of the two codes. Fails with `WrongCode`, and with anything else if the server has changed something. */
export async function openIdentity(stored: StoredIdentity, slot: Slot, { code }: KeyCode): Promise<OwnIdentity> {
	let root: Uint8Array<ArrayBuffer>;
	try {
		root = await unwrapSlot(slot, await deriveKey(code, slot.salt, slot.iter));
	} catch (error) {
		throw error instanceof Error && error.name === 'OperationError' ? new WrongCode() : error;
	}
	const { user, version, public: point } = stored;
	const identity = { user, version, public: point };
	const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unB64(stored.secret.iv), additionalData: bound(identity) }, await importDataKey(root), unB64(stored.secret.ct));
	const jwk = JSON.parse(new TextDecoder().decode(plain)) as JsonWebKey;
	if (pointOf(jwk) !== point) throw new Error('the two keys do not belong together');
	return { ...identity, private: await importPrivate(jwk), root };
}

// ---- Safety number

const ROUNDS = 100_000;
const GROUPS = 6;

/** Thirty digits for one key. The rounds make it expensive to look for another key with the same ones. */
async function digitsOf({ user, public: point }: PublicIdentity): Promise<string[]> {
	const base = await crypto.subtle.importKey('raw', unB64(point), 'PBKDF2', false, ['deriveBits']);
	// eslint-disable-next-line no-restricted-syntax -- as above
	const salt = new TextEncoder().encode(`fulmio crew number 1|${user}`);
	const bytes = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations: ROUNDS }, base, GROUPS * 5 * 8));
	return Array.from({ length: GROUPS }, (_, i) => {
		const value = bytes.subarray(i * 5, i * 5 + 5).reduce((sum, byte) => sum * 256 + byte, 0);
		return String(value % 100_000).padStart(5, '0');
	});
}

/** The same twelve groups on both sides, whoever asks. If they differ, somebody stands in between. */
export async function safetyNumber(one: PublicIdentity, other: PublicIdentity): Promise<string[]> {
	return (await Promise.all([one, other].sort((a, b) => (a.user < b.user ? -1 : 1)).map(digitsOf))).flat();
}
