// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BadEnclosure, cleanFileName, lockFile, pictureIn, typed, unlockFile } from './enclosures';

const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part)));
const png = bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 'IHDR', [0, 0, 4, 0, 0, 0, 3, 0]);
const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 9, 0xff, 0xc2, 0, 11, 8, 3, 0, 4, 0, 3, 0, 0, 0]);
const gif = bytes('GIF89a', [0, 4, 0, 3, 0, 0]);

describe('verschlüsselte Anhänge', () => {
	it('öffnet nur, wer den Schlüssel hat, und nur unverändert', async () => {
		const { blob, key } = await lockFile(new Blob(['Inhalt']));
		expect(await blob.text()).not.toContain('Inhalt');
		expect(blob.size).toBe(6 + 12 + 16);
		expect(new TextDecoder().decode(await unlockFile(blob, key))).toBe('Inhalt');
		const other = await lockFile(new Blob(['Inhalt']));
		expect(other.key).not.toBe(key);
		await expect(unlockFile(blob, other.key)).rejects.toThrow();
		const changed = new Uint8Array(await blob.arrayBuffer());
		changed[14] ^= 1;
		await expect(unlockFile(new Blob([changed]), key)).rejects.toThrow();
	});

	it('erkennt Bilder am Inhalt, samt Größe', () => {
		expect(pictureIn(png)).toEqual({ type: 'image/png', width: 1024, height: 768 });
		expect(pictureIn(jpeg)).toEqual({ type: 'image/jpeg', width: 1024, height: 768 });
		expect(pictureIn(gif)).toEqual({ type: 'image/gif', width: 1024, height: 768 });
		const huge = png.slice();
		huge.set([0, 1, 0, 0], 16);
		for (const no of [huge, bytes('<svg xmlns="http://www.w3.org/2000/svg">'), bytes('RIFF....WEBP'), bytes([0xff, 0xd8, 0xff]), bytes([])]) expect(pictureIn(no)).toBeNull();
	});

	it('gibt keinem Inhalt eine Art, die er nicht hat', () => {
		const other = 'application/octet-stream';
		const typeOf = (content: Uint8Array<ArrayBuffer>, file: { name?: string; length_ms?: number }, playable = other) => typed(content, file, playable).type;
		expect(typeOf(png, {})).toBe('image/png');
		expect(typeOf(bytes('%PDF-1.7'), { name: 'harmlos.txt' })).toBe('application/pdf');
		expect(typeOf(bytes('<html><script>'), { name: 'Rechnung.pdf' })).toBe(other);
		expect(typeOf(bytes('....ftypisom'), { name: 'a.m4a', length_ms: 900 })).toBe('audio/mp4');
		expect(typeOf(bytes([0x1a, 0x45, 0xdf, 0xa3]), { name: 'a.m4a', length_ms: 900 })).toBe('audio/webm');
		expect(typeOf(bytes('egal'), { name: 'a.mp3' }, 'audio/mpeg')).toBe('audio/mpeg');
		expect(() => typeOf(bytes('<svg>'), {})).toThrow(BadEnclosure);
		expect(() => typeOf(bytes('<html>'), { name: 'a.m4a', length_ms: 900 })).toThrow(BadEnclosure);
	});

	it('säubert Namen wie der Server', () => {
		// The server checks itself with the same ones (crew_test.go)
		const names = JSON.parse(readFileSync(resolve(process.cwd(), '../backend/internal/models/testdata/crew_file_names.json'), 'utf8')) as Record<string, string>;
		expect(Object.fromEntries(Object.keys(names).map((name) => [name, cleanFileName(name)]))).toEqual(names);
	});
});
