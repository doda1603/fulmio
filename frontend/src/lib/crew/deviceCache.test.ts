import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crewApi } from './api';
import { deviceCache } from './deviceCache';
import { forgetImages, imageUrl } from './images';
import { forgetRecordings, recordingBlob } from './recordingBlobs';

/** As much of the Cache API as Crew uses */
function fakeCaches() {
	const kept = new Map<string, Response>();
	const bare = (url: string) => url.split('?')[0];
	const cache = {
		match: async (url: string) => kept.get(url)?.clone(),
		put: async (url: string, response: Response) => void kept.set(url, response),
		delete: async (url: string, options?: { ignoreSearch?: boolean }) => [...kept.keys()].filter((k) => (options?.ignoreSearch ? bare(k) === bare(url) : k === url)).map((k) => kept.delete(k)).length > 0
	};
	vi.stubGlobal('caches', { open: async () => cache });
	// The one of Node does not know the blobs of jsdom
	vi.stubGlobal('Response', class { constructor(private body: Blob) {} blob = async () => this.body; clone = () => this; });
	return kept;
}

describe('Kopien auf dem Gerät', () => {
	let kept: ReturnType<typeof fakeCaches>;
	beforeEach(() => {
		kept = fakeCaches();
		localStorage.setItem('auth_token', 't');
		URL.createObjectURL = vi.fn((blob: Blob) => `blob:${blob.size}`);
		URL.revokeObjectURL = vi.fn();
	});
	afterEach(() => {
		localStorage.clear();
		forgetImages();
		forgetRecordings();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('verwechseln Verschlüsseltes nie mit etwas anderem, das der Server genauso nennt', async () => {
		vi.spyOn(crewApi, 'image').mockResolvedValue(new Blob(['vom Server']));
		const file = vi.spyOn(crewApi, 'file').mockRejectedValue(new Error('das echte'));
		await imageUrl('c', { id: 'x', size: 1 });
		await vi.waitFor(() => expect(kept.size).toBe(1));
		await expect(imageUrl('c', { id: 'x', size: 1, key: 'aus dem Text' })).rejects.toThrow('das echte');
		await expect(recordingBlob('c', { id: 'x', key: 'aus dem Text', name: 'a.m4a', mime: '', size: 1, length_ms: 500 })).rejects.toThrow('das echte');
		expect(file).toHaveBeenCalledTimes(2);
		const [one, two] = [new Blob(['eins']), new Blob(['zwei'])];
		await deviceCache.saveImage('c', { id: 'x', key: 'a+/=' }, one);
		await deviceCache.saveImage('c', { id: 'x', key: 'b' }, two);
		expect(await deviceCache.image('c', { id: 'x', key: 'a+/=' })).toBe(one);
		expect(await deviceCache.image('c', { id: 'x', key: 'b' })).toBe(two);
		expect(await deviceCache.image('c', { id: 'x', key: 'c' })).toBeNull();
		await deviceCache.dropImages('c', ['x']);
		expect(kept.size).toBe(0);
	});

	it('entstehen nach dem Abmelden keine mehr, auch nicht aus einem anderen Tab', async () => {
		localStorage.removeItem('auth_token');
		await deviceCache.saveOutbox('ich', ['geheim']);
		await deviceCache.saveImage('c', { id: 'x' }, new Blob(['Bild']));
		expect(kept.size).toBe(0);
	});
});
