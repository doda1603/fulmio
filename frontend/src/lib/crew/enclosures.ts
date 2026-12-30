import { b64, unB64 } from '../crypto/keySlots';
import { MAX_FILE_BYTES } from './files';
import { isRecording, type Recording } from './recording';
import { isKey } from './sealing';
import type { CrewFile, CrewImage, GoneWhy } from './types';

/**
 * Encrypted attachments between two people. Each has a key of its own, used once, and what it is
 * stands in the text it comes with: the server only learns how large something is. So everything the
 * server otherwise looks at is checked here, on the device that gets it. The one that sent it may be
 * anything, not only this app.
 */

/** What the text says about an attachment. `id` is what the server calls it. */
export interface Enclosure extends Partial<Recording> {
	id: string;
	key: string;
	/** Of the content, before it was encrypted */
	size: number;
	/** Without one it is a picture */
	name?: string;
	width?: number;
	height?: number;
}

/** Not what it says, or damaged */
export class BadEnclosure extends Error {}

const MOST = 12;
const MAX_NAME = 120;
const MAX_SIDE = 8000;
const MAX_LENGTH_MS = 605_000;
const IV = 12;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// ---- The content

export async function lockFile(content: Blob): Promise<{ blob: Blob; key: string }> {
	const key = crypto.getRandomValues(new Uint8Array(32));
	const iv = crypto.getRandomValues(new Uint8Array(IV));
	const secret = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
	const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, await content.arrayBuffer());
	return { blob: new Blob([iv, ct], { type: 'application/octet-stream' }), key: b64(key) };
}

export async function unlockFile(blob: Blob, key: string): Promise<Uint8Array<ArrayBuffer>> {
	const all = new Uint8Array(await blob.arrayBuffer());
	const secret = await crypto.subtle.importKey('raw', unB64(key), 'AES-GCM', false, ['decrypt']);
	return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, IV) }, secret, all.subarray(IV)));
}

const begins = (bytes: Uint8Array, with_: readonly number[], at = 0) => with_.every((byte, i) => bytes[at + i] === byte);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** Type and size of a picture as its content says. Null for anything but the three the app sends. */
export function pictureIn(bytes: Uint8Array): { type: string; width: number; height: number } | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const sized = (type: string, width: number, height: number) => (width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE ? { type, width, height } : null);
	if (begins(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && bytes.length >= 24) return sized('image/png', view.getUint32(16), view.getUint32(20));
	if (begins(bytes, ascii('GIF8')) && bytes.length >= 10) return sized('image/gif', view.getUint16(6, true), view.getUint16(8, true));
	if (!begins(bytes, [0xff, 0xd8, 0xff])) return null;
	// A JPEG is a chain of pieces, one of those that begin with C0 to CF has the size
	for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; ) {
		const kind = bytes[at + 1];
		if (kind === 0xff) at++;
		else if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return sized('image/jpeg', view.getUint16(at + 7), view.getUint16(at + 5));
		else at += 2 + view.getUint16(at + 2);
	}
	return null;
}

/** What a voice message is, by its content. The two that apps record, as on the server (CrewRecordingName). */
const soundIn = (bytes: Uint8Array) => (begins(bytes, ascii('ftyp'), 4) ? 'audio/mp4' : begins(bytes, [0x1a, 0x45, 0xdf, 0xa3]) ? 'audio/webm' : null);

/**
 * The content with a type nobody else has chosen. Whatever is no picture, no voice message and no PDF
 * stays a mere file, `playable` is what its name may make of it for the player.
 */
export function typed(bytes: Uint8Array<ArrayBuffer>, file: Pick<Enclosure, 'name' | 'length_ms'>, playable: string): Blob {
	const type = !file.name ? pictureIn(bytes)?.type : isRecording(file) ? soundIn(bytes) : begins(bytes, ascii('%PDF-')) ? 'application/pdf' : playable;
	if (!type) throw new BadEnclosure();
	return new Blob([bytes], { type });
}

// ---- What the text says about them

/** Folders and invisible characters go, some of those turn "exe.pdf" into something that ends in .exe. The same as CleanCrewFileName on the server. */
export function cleanFileName(name: string): string {
	const last = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
	const clean = last
		.replace(/[\p{Cc}\p{Cf}]/gu, '')
		.replace(/\p{Surrogate}/gu, '\ufffd')
		.split(/\p{White_Space}+/u)
		.filter(Boolean)
		.join(' ')
		.replace(/[. ]+$/, '');
	// eslint-disable-next-line lingui/no-unlocalized-strings -- as the server calls it, for everybody alike
	if (!clean) return 'Datei';
	const letters = [...clean];
	if (letters.length <= MAX_NAME) return clean;
	const dot = clean.lastIndexOf('.');
	let ending = dot < 0 ? [] : [...clean.slice(dot)];
	if (ending.length > 12) ending = [];
	return `${letters.slice(0, MAX_NAME - 1 - ending.length).join('').trim()}…${ending.join('')}`;
}

const whole = (value: unknown, most: number) => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= most ? value : 0);

/** Reads what a text says about its attachments. Fails if anything is not in order: nobody but another program would write that. */
export function readEnclosures(json: string): Enclosure[] {
	const list: unknown = JSON.parse(json);
	if (!Array.isArray(list) || list.length === 0 || list.length > MOST) throw new BadEnclosure();
	const seen = new Set<string>();
	return list.map((entry: Partial<Record<keyof Enclosure, unknown>> | null): Enclosure => {
		const { id, key, name, wave } = entry ?? {};
		const size = whole(entry?.size, MAX_FILE_BYTES);
		if (typeof id !== 'string' || !UUID.test(id) || seen.has(id) || typeof key !== 'string' || !isKey(key) || !size) throw new BadEnclosure();
		seen.add(id);
		if (name === undefined) {
			const [width, height] = [whole(entry?.width, MAX_SIDE), whole(entry?.height, MAX_SIDE)];
			if (!width || !height) throw new BadEnclosure();
			return { id, key, size, width, height };
		}
		if (typeof name !== 'string') throw new BadEnclosure();
		const file = { id, key, size, name: cleanFileName(name) };
		if (entry?.length_ms === undefined) return file;
		const length_ms = whole(entry.length_ms, MAX_LENGTH_MS);
		if (!length_ms || typeof wave !== 'string' || !/^[0-9a-f]{64}$/.test(wave)) throw new BadEnclosure();
		return { ...file, length_ms, wave };
	});
}

/** Only for the symbol next to its name. What it really is `typed` says, once it is loaded and opened. */
export const mimeHint = (name: string) => (/\.pdf$/i.test(name) ? 'application/pdf' : '');

/** An attachment as the server names it, encrypted or not */
type Row = Pick<CrewFile, 'id' | 'name' | 'mime' | 'size' | 'gone' | 'sealed'>;

export interface Attached {
	images: CrewImage[];
	files: CrewFile[];
	/** Something is there the text says nothing about */
	extra: boolean;
}

/** Puts together what the text says and what the server still has. */
export function attach(enclosures: readonly Enclosure[], images: readonly CrewImage[], files: readonly CrewFile[]): Attached {
	// Those with a key were put together here before, a message can come through more than once
	const plain = images.filter((image) => !image.key);
	const rows = new Map<string, Row>([...files, ...images.filter((image) => image.key).map((image) => ({ ...image, name: '' }))].map((file) => [file.id, file]));
	const attached: Attached = { images: [], files: [], extra: false };
	for (const { id, key, size, name, width = 0, height = 0, length_ms, wave } of enclosures) {
		const row = rows.get(id);
		rows.delete(id);
		// It says that something was there, so that has to be told, whatever has become of it
		const gone: GoneWhy | undefined = row ? row.gone : 'removed';
		if (name === undefined) attached.images.push({ id, key, size, width, height, mime: '', gone });
		// Whoever takes out a file does not want its name to stay either
		else attached.files.push({ id, key, size, name: gone === 'removed' ? cleanFileName('') : name, mime: mimeHint(name), gone, ...(length_ms && { length_ms, wave: gone ? '' : wave }) });
	}
	const extra = [...rows.values()] as CrewFile[];
	return { images: [...plain, ...attached.images], files: [...extra, ...attached.files], extra: plain.length + extra.length > 0 };
}

/** What a quote says about them */
export const kindsOf = (list: readonly Enclosure[]) => ({ has_images: list.some((e) => !e.name), has_files: list.some((e) => !!e.name), has_voice: list.some(isRecording) });
