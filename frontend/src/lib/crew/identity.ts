import { WrongCode } from '../account/accountKeys';
import { sealingKey, type AccountKey } from '../account/secrets';
import { b64, deriveKey, importDataKey, unB64, unwrapSlot, type Slot } from '../crypto/keySlots';

/**
 * The keys of an account for encrypted conversations between two people. No browser storage and no
 * server here, only what is calculated.
 *
 * Every account has one pair of keys (ECDH on P-256, the only curve all browsers know that Crew runs
 * in), and a new one if somebody begins anew. All private ones lie on the server in one piece,
 * encrypted with the account key (account/secrets.ts). That one comes with signing in, so every
 * device has them without anybody having to do something for it.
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

/** As it lies on the server, for the account alone. The secret holds this private key and all earlier ones that are known. */
export interface StoredIdentity extends PublicIdentity {
	secret: Sealed;
	/** Which account key opens it. Empty: from before December 30, 2026, then there is only one private key inside. */
	key_id: string;
	/** Only in one from before, for the code Crew had of its own */
	recovery?: Slot<'recovery'>;
}

/** What a device has once it is open */
export interface OwnIdentity extends PublicIdentity {
	/** For calculating, it cannot be read out */
	private: CryptoKey;
	/** The key `secret` was encrypted with: the account key of that time */
	root: Uint8Array<ArrayBuffer>;
	/** The private key once more, to put it into the next secret. Missing on devices from before. */
	secret?: Sealed;
}

/** Binds the private key to its account: the server cannot pass off one that belongs elsewhere or is older. */
// eslint-disable-next-line no-restricted-syntax -- nobody sees it, and all versions of the app have to write it alike
const boundOne = ({ user, version, public: point }: PublicIdentity) => new TextEncoder().encode(`fulmio crew identity 1|${user}|${version}|${point}`);
// eslint-disable-next-line no-restricted-syntax -- as above
const boundAll = ({ user, version, public: point }: PublicIdentity, key: string) => new TextEncoder().encode(`fulmio crew identity 2|${user}|${version}|${point}|${key}`);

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

async function seal(key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, value: unknown): Promise<Sealed> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	return { iv: b64(iv), ct: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, new TextEncoder().encode(JSON.stringify(value))))) };
}

async function unseal<T>(key: CryptoKey, additionalData: Uint8Array<ArrayBuffer>, { iv, ct }: Sealed): Promise<T> {
	return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unB64(iv), additionalData }, key, unB64(ct)))) as T;
}

// ---- The keys themselves

/** How many earlier ones go along. Who begins anew more often than that has other worries. */
const MOST = 20;

async function ownFrom(user: string, version: number, jwk: JsonWebKey, { raw }: Pick<AccountKey, 'raw'>): Promise<OwnIdentity> {
	const identity = { user, version, public: pointOf(jwk) };
	return { ...identity, private: await importPrivate(jwk), root: raw, secret: await seal(await importDataKey(raw), boundOne(identity), jwk) };
}

export async function createIdentity(user: string, version: number, key: AccountKey): Promise<OwnIdentity> {
	const pair = await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
	const { crv, kty, d, x, y } = await crypto.subtle.exportKey('jwk', pair.privateKey);
	return ownFrom(user, version, { crv, kty, d, x, y }, key);
}

/** The private keys in there, the newest first */
type Ring = { version: number; jwk: JsonWebKey }[];

/** Everything this device can hand on, for the server. The first one is the one that counts. */
export async function storedFrom(own: readonly OwnIdentity[], key: AccountKey): Promise<StoredIdentity> {
	const { user, version, public: point } = own[0];
	const identity = { user, version, public: point };
	const ring: Ring = [];
	for (const one of own.slice(0, MOST)) {
		if (one.secret) ring.push({ version: one.version, jwk: await unseal<JsonWebKey>(await importDataKey(one.root), boundOne(one), one.secret) });
	}
	return { ...identity, key_id: key.id, secret: await seal(await sealingKey(key), boundAll(identity, key.id), ring) };
}

/** Opens what the server has. Fails if this is not the key for it, or if the server has changed something. */
export async function openStored(stored: StoredIdentity, key: AccountKey): Promise<OwnIdentity[]> {
	const { user, version, public: point, secret, key_id } = stored;
	const identity = { user, version, public: point };
	const cipher = await sealingKey(key);
	const ring = key_id ? await unseal<Ring>(cipher, boundAll(identity, key.id), secret) : [{ version, jwk: await unseal<JsonWebKey>(cipher, boundOne(identity), secret) }];
	const own = await Promise.all(ring.map((one) => ownFrom(user, one.version, one.jwk, key)));
	if (own[0]?.version !== version || own[0].public !== point) throw new Error('the two keys do not belong together');
	return own;
}

/** The root key from before there was an account key. It becomes the account key. */
export async function openWithCrewCode(stored: StoredIdentity | null, code: string): Promise<Uint8Array<ArrayBuffer>> {
	const slot = stored?.recovery;
	if (!slot) throw new WrongCode();
	try {
		return await unwrapSlot(slot, await deriveKey(code, slot.salt, slot.iter));
	} catch (error) {
		throw error instanceof Error && error.name === 'OperationError' ? new WrongCode() : error;
	}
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
