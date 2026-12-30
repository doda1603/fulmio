import { describe, expect, it, vi } from 'vitest';
import { gather } from './gather';
import type { StoredFile } from './types';

const file = (n: number) => ({ id: `f${n}`, name: '' }) as StoredFile;
/** Every tenth is a picture, but only this device can tell */
const open = async (f: StoredFile) => ({ ...f, name: Number(f.id.slice(1)) % 10 === 0 ? '' : 'Datei' });
const server = (count: number) => vi.fn(async (skip: number) => ({ files: Array.from({ length: Math.min(60, count - skip) }, (_, i) => file(skip + i)), more: skip + 60 < count, used: 5 }));

describe('Listen mit Verschlüsseltem', () => {
	it('lädt weiter, bis es etwas zu zeigen gibt', async () => {
		const fetch = server(500);
		const page = await gather(fetch, open, (f) => !f.name, 0);
		expect(fetch.mock.calls.flat()).toEqual([0, 60, 120, 180]);
		expect([page.files.length, page.next, page.more, page.used]).toEqual([24, 240, true, 5]);
		expect(page.files.slice(0, 2).map((f) => f.id)).toEqual(['f0', 'f10']);
	});

	it('hört am Ende auf, auch wenn nichts dabei ist', async () => {
		const fetch = server(130);
		expect(await gather(fetch, open, () => false, 60)).toMatchObject({ files: [], next: 130, more: false });
		const strange = vi.fn(async () => ({ files: [], more: true }));
		await gather(strange, open, () => true, 0);
		expect(strange).toHaveBeenCalledTimes(1);
	});
});
