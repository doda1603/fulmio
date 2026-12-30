import { b64, unB64 } from '../crypto/keySlots';
import type { OwnIdentity, PublicIdentity } from './identity';

/**
 * Encrypted texts between two people. No browser storage and no server here, only what is calculated.
 *
 * Both devices work out the same keys from their own private key and the public one of the other
 * person, so none goes over the line. Every text is bound to its channel, its author and its own
 * name: the server can neither move it nor pass it off as somebody else's.
 *
 * The proof is for reporting. It is made with a random key that lies next to the text inside the
 * envelope, and the server keeps it from the start. Whoever reports a message hands out text and
 * key, and the server can check that the author has sent exactly that (backend models/crew_sealed.go).
 */

/** As it goes over the line. `by` and `to` name the versions of the keys of the author and of the other person. */
export interface Envelope {
	/** 2 with attachments */
	v: 1 | 2;
	by: number;
	to: number;
	iv: string;
	ct: string;
	proof: string;
}

/** Names a message before the server has given it a number */
export interface Place {
	channel: string;
	author: string;
	/** `client_id` of the message */
	name: string;
}

export interface Letter {
	text: string;
	/** `client_id` of the message it answers. The server says too which one that is, but it could say another one. */
	answers?: string;
	/** What it says about its attachments, see enclosures.ts. As one text: the server has to check it to the letter. */
	files?: string;
	/** If what it answers was readable: what it said. Nothing else vouches for that. */
	quote?: { by: string; text: string };
	/** When it was written, by the clock of its author. The server can hand out an old one once more. */
	at?: number;
	/** If it replaces what stood there before: when that was written */
	first?: number;
}

/** What somebody has to hand out to prove what was written */
export interface Opened extends Letter {
	key: string;
}

/** Between two versions of the keys of two people, in one channel */
export interface PairKeys {
	texts: CryptoKey;
	marks: CryptoKey;
}

/** Opened, but not what its author has sent */
export class NotGenuine extends Error {}

const MAX_TEXT = 4000;
/** Bytes, the server takes no longer ones with a report (CrewMaxSealedFiles) */
const MAX_FILES = 10 << 10;
/** Lengths are rounded up to this, so that "ja" and "nein" look the same */
const BLOCK = 128;

const encoder = new TextEncoder();
const HMAC = { name: 'HMAC', hash: 'SHA-256', length: 256 } as const;

/* eslint-disable no-restricted-syntax -- nobody sees these, and all versions of the app and the server have to write them alike */
const nameOfPair = (channel: string, people: PublicIdentity[]) =>
	`fulmio crew pair 1|${channel}|${[...people]
		.sort((a, b) => (a.user < b.user ? -1 : 1))
		.map((p) => `${p.user}:${p.version}:${p.public}`)
		.join('|')}`;
const bound = ({ channel, author, name }: Place, { v, by, to, proof }: Pick<Envelope, 'v' | 'by' | 'to' | 'proof'>) =>
	encoder.encode(`fulmio crew message ${v}|${channel}|${author}|${name}|${by}|${to}|${proof}`);
const proven = ({ channel, author, name }: Place, text: string, files: string | undefined) => {
	const place = `${channel}|${author}|${name}|`;
	// The length keeps the two apart
	return encoder.encode(files === undefined ? `fulmio crew proof 1|${place}${text}` : `fulmio crew proof 2|${place}${encoder.encode(files).length}|${files}|${text}`);
};
/* eslint-enable no-restricted-syntax */

export async function pairKeys(channel: string, own: OwnIdentity, other: PublicIdentity): Promise<PairKeys> {
	const theirs = await crypto.subtle.importKey('raw', unB64(other.public), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, own.private, 256);
	const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
	const pair = nameOfPair(channel, [own, other]);
	const from = (what: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode(`${pair}|${what}`) });
	const [texts, marks] = await Promise.all([
		crypto.subtle.deriveKey(from('texts'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
		crypto.subtle.deriveKey(from('marks'), base, HMAC, false, ['sign'])
	]);
	return { texts, marks };
}

/**
 * The same as CleanCrewBody on the server, which cannot do it here any more: no invisible control
 * characters, no broken ones, nothing around it. Also for what comes in, the other device may be anything.
 */
export const cleanText = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').replace(/\p{Surrogate}/gu, '\ufffd').trim();

export async function proofOf(place: Place, text: string, key: string, files?: string): Promise<string> {
	const secret = await crypto.subtle.importKey('raw', unB64(key), HMAC, false, ['sign']);
	return b64(new Uint8Array(await crypto.subtle.sign('HMAC', secret, proven(place, text, files))));
}

export async function sealLetter(keys: PairKeys, place: Place, versions: { by: number; to: number }, letter: Letter): Promise<Envelope> {
	const text = cleanText(letter.text);
	const key = b64(crypto.getRandomValues(new Uint8Array(32)));
	const { files, answers, quote, at, first } = letter;
	const head = { v: files === undefined ? (1 as const) : (2 as const), ...versions, proof: await proofOf(place, text, key, files) };
	const content = encoder.encode(JSON.stringify({ text, answers, files, quote, at, first, key }));
	// JSON does not mind spaces behind it
	const padded = new Uint8Array(Math.ceil(content.length / BLOCK) * BLOCK).fill(32);
	padded.set(content);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(place, head) }, keys.texts, padded);
	return { ...head, iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

/** Fails if anything about it is not as its author has made it. */
export async function openLetter(keys: PairKeys, place: Place, envelope: Envelope): Promise<Opened> {
	const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unB64(envelope.iv), additionalData: bound(place, envelope) }, keys.texts, unB64(envelope.ct));
	const { text, answers, files, quote, at, first, key } = JSON.parse(new TextDecoder().decode(plain)) as Record<keyof Opened, unknown>;
	// Everything below is about the same: nobody may write what is shown but cannot be reported afterwards. So
	// nothing goes through here the server would read in another way, such as a list in place of a text.
	if (envelope.v === 2 ? typeof files !== 'string' || encoder.encode(files).length > MAX_FILES : files !== undefined) throw new NotGenuine();
	const enclosed = files as string | undefined;
	if (typeof text !== 'string' || typeof key !== 'string' || !isKey(key)) throw new NotGenuine();
	if ((await proofOf(place, text, key, enclosed)) !== envelope.proof || text.length > MAX_TEXT || cleanText(text) !== text) throw new NotGenuine();
	const { by, text: said } = (quote ?? {}) as Partial<Record<'by' | 'text', unknown>>;
	return {
		text,
		key,
		...(typeof answers === 'string' && { answers }),
		...(enclosed !== undefined && { files: enclosed }),
		...(typeof by === 'string' && typeof said === 'string' && { quote: { by, text: cleanText(said) } }),
		...(Number.isSafeInteger(at) && { at: at as number }),
		...(Number.isSafeInteger(first) && { first: first as number })
	};
}

/** 32 bytes, written the only way there is. Browsers also read it with gaps or without its end, the server does not. */
export function isKey(key: string): boolean {
	try {
		const bytes = unB64(key);
		return bytes.length === 32 && b64(bytes) === key;
	} catch {
		return false;
	}
}

/**
 * A reaction as the server sees it: it can count and take it back, but not read it, move it to
 * another message or give it to the other person.
 */
export async function markOf(keys: PairKeys, message: string, user: string, reaction: string): Promise<string> {
	const mark = new Uint8Array(await crypto.subtle.sign('HMAC', keys.marks, encoder.encode(`${message}|${user}|${reaction}`)));
	return Array.from(mark.subarray(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
