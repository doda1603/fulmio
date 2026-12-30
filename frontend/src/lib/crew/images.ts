import { t } from '@lingui/core/macro';
import { crewApi } from './api';
import { loadAttachment } from './attachments';
import { deviceCache } from './deviceCache';
import type { CrewImage } from './types';

const MAX_SIDE = 2048;
const JPEG_QUALITY = 0.86;
/** Small PNGs stay as they are: screenshots with text turn blurry as JPEG. */
const KEEP_PNG_BYTES = 600_000;
const MAX_GIF_BYTES = 8 << 20;

export const MAX_IMAGES = 6;

export interface PreparedImage {
	blob: Blob;
	width: number;
	height: number;
}

/** Size that fits into a square, never larger than before. */
export function fitInto(width: number, height: number, max: number): { width: number; height: number } {
	const factor = Math.min(1, max / Math.max(width, height));
	return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

/**
 * Makes a photo small before it goes out. Drawing it again also drops what the camera wrote
 * into the file, such as the place where it was taken.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
	const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
	if (!bitmap) throw new Error(t`Dieses Bild lässt sich nicht öffnen`);
	const { width, height } = bitmap;
	// Drawing would stop the animation
	if (file.type === 'image/gif') {
		bitmap.close();
		if (file.size > MAX_GIF_BYTES) throw new Error(t`Das GIF ist zu groß (höchstens 8 MB)`);
		return { blob: file, width, height };
	}
	const size = fitInto(width, height, MAX_SIDE);
	const canvas = document.createElement('canvas');
	canvas.width = size.width;
	canvas.height = size.height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error(t`Dieses Bild lässt sich nicht öffnen`);
	const png = file.type === 'image/png' && file.size <= KEEP_PNG_BYTES && size.width === width;
	if (!png) {
		// JPEG knows no transparency, it would turn black
		context.fillStyle = '#fff';
		context.fillRect(0, 0, size.width, size.height);
	}
	context.drawImage(bitmap, 0, 0, size.width, size.height);
	bitmap.close();
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, png ? 'image/png' : 'image/jpeg', JPEG_QUALITY));
	if (!blob) throw new Error(t`Dieses Bild lässt sich nicht verkleinern`);
	return { blob, ...size };
}

const AVATAR_SIDE = 160;
const THUMB_SIDE = 280;

/** Square piece from the middle of a picture, small enough for a face in the chat. */
export const prepareAvatar = (file: Blob) => squareOf(file, AVATAR_SIDE);

async function squareOf(file: Blob, size: number): Promise<Blob> {
	const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const context = canvas.getContext('2d');
	if (!bitmap || !context) throw new Error(t`Dieses Bild lässt sich nicht öffnen`);
	const side = Math.min(bitmap.width, bitmap.height);
	context.fillStyle = '#fff';
	context.fillRect(0, 0, size, size);
	context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
	bitmap.close();
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', JPEG_QUALITY));
	if (!blob) throw new Error(t`Dieses Bild lässt sich nicht verkleinern`);
	return blob;
}

/** Pictures that are ready to show, the ones used last at the end. */
const shown = new Map<string, Promise<string>>();
const MAX_SHOWN = 150;

/**
 * Address of an image for `<img>`. The server only hands it out with the token of the account,
 * which an `<img>` cannot send: so it is loaded here, once, and kept on the device. Not so what
 * the superadmin sees because of a report.
 */
export function imageUrl(channel: string, image: Shown, reported = false): Promise<string> {
	return keep(`${reported ? 'reported' : 'member'}:${nameOf(channel, image)}`, () => imageBlob(channel, image, reported));
}

/** What it takes to load one */
type Shown = Pick<CrewImage, 'id' | 'key' | 'size'>;

/** The number alone comes from the server, see deviceCache.ts */
const nameOf = (channel: string, { id, key = '' }: Shown) => `${channel}:${id}:${key}`;

async function imageBlob(channel: string, { id, key, size }: Shown, reported: boolean): Promise<Blob> {
	const kept = reported ? null : await deviceCache.image(channel, { id, key });
	if (kept) return kept;
	const blob = key ? await loadAttachment({ id, key, size, name: '', mime: '' }, reported) : await crewApi.image(id, reported);
	if (!reported) void deviceCache.saveImage(channel, { id, key }, blob);
	return blob;
}

/** Small and square, for a list. Dozens of photos in full size are too much for the memory of a phone. */
export const thumbUrl = (channel: string, image: Shown) => keep(`thumb:${nameOf(channel, image)}`, async () => squareOf(await imageBlob(channel, image, false), THUMB_SIDE));

export function avatarUrl(id: string): Promise<string> {
	return keep(`avatar:${id}`, async () => {
		const kept = await deviceCache.avatar(id);
		if (kept) return kept;
		const blob = await crewApi.avatar(id);
		void deviceCache.saveAvatar(id, blob);
		return blob;
	});
}

function keep(key: string, load: () => Promise<Blob>): Promise<string> {
	const known = shown.get(key);
	if (known) {
		shown.delete(key);
		shown.set(key, known);
		return known;
	}
	const url = load().then((blob) => URL.createObjectURL(blob));
	shown.set(key, url);
	url.catch(() => shown.delete(key));
	for (const [old, address] of shown) {
		if (shown.size <= MAX_SHOWN) break;
		shown.delete(old);
		address.then(URL.revokeObjectURL, () => {});
	}
	return url;
}

export function forgetImages(): void {
	for (const address of shown.values()) address.then(URL.revokeObjectURL, () => {});
	shown.clear();
}
