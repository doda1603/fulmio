import { describe, expect, it, vi } from 'vitest';
import { createSealedSearch, mergeHits, MOST_HITS } from './sealedSearch';
import type { CrewChannel, CrewHit, SealedLine } from './types';

const room = (id: string, more: Partial<CrewChannel> = {}) => ({ id, kind: 'direct', sealed: true, ...more }) as CrewChannel;
const line = (id: number, text: string) => ({ id, author_id: 'a', author_name: 'Anna', client_id: `m${id}`, created_at: '', sealed: text as unknown }) as SealedLine;

/** Texts by channel, the newest first, handed out in pieces of two */
function setup(texts: Record<string, [number, string][]>) {
	const load = vi.fn(async (channel: string, before = Infinity) => {
		const rest = texts[channel].filter(([id]) => id < before);
		return { lines: rest.slice(0, 2).map(([id, text]) => line(id, text)), more: rest.length > 2 };
	});
	const read = vi.fn(async (_: CrewChannel, { sealed }: SealedLine) => {
		// A name in brackets is that of a file
		const text = sealed as unknown as string;
		const name = /\[(.*)\]/.exec(text)?.[1];
		return text ? { text: text.replace(/\[.*\]/, ''), names: name ? [name] : [], author: 'Anna' } : null;
	});
	const filter = async () => (text: string) => (text.includes('Fiesling') ? 'Fiesling' : '');
	return { load, search: createSealedSearch({ load, read, filter }, [...Object.keys(texts).map((id) => room(id)), room('offen', { sealed: false }), room('kanal', { kind: 'text' })]) };
}
const done = (search: ReturnType<typeof createSealedSearch>) => vi.waitFor(() => expect(search.getView().busy).toBe(false));

describe('Suche in verschlüsselten Unterhaltungen', () => {
	it('findet über mehrere hinweg, die neuesten zuerst, ohne auf Groß, Klein oder Akzente zu achten', async () => {
		const { search } = setup({ ben: [[9, 'Der ÄPFEL-Kuchen'], [7, 'nichts'], [3, 'äpfel'], [1, 'Apfel']], eva: [[8, 'Äpfel holen'], [6, ''], [5, 'Birnen']] });
		search.look('apfel');
		await done(search);
		expect(search.getView().hits.map((h) => [h.id, h.channel_id])).toEqual([[9, 'ben'], [8, 'eva'], [3, 'ben'], [1, 'ben']]);
	});

	it('fragt nur nach verschlüsselten, und nicht mit jedem Buchstaben neu', async () => {
		const { search, load } = setup({ ben: [[3, 'Kuchen'], [2, 'Kaffee'], [1, 'Tee']] });
		search.look('k');
		expect(load).not.toHaveBeenCalled();
		search.look('ku');
		await done(search);
		search.look('kuc');
		await done(search);
		expect(load.mock.calls).toEqual([['ben', undefined], ['ben', 2]]);
		expect(search.getView().hits.map((h) => h.id)).toEqual([3]);
		search.look('');
		expect(search.getView()).toMatchObject({ hits: [], busy: false });
	});

	it('hört auf, sobald genug gefunden ist, und wenn niemand mehr hinsieht', async () => {
		const many = Array.from({ length: 200 }, (_, i): [number, string] => [200 - i, 'Kuchen']);
		const { search, load } = setup({ ben: many });
		search.look('kuchen');
		await done(search);
		expect([load.mock.calls.length, search.getView().hits.length]).toEqual([MOST_HITS / 2, MOST_HITS]);
		const other = setup({ ben: many.map(([id]) => [id, 'Tee']) });
		other.search.look('kuchen');
		await vi.waitFor(() => expect(other.load).toHaveBeenCalled());
		other.search.stop();
		const calls = other.load.mock.calls.length;
		await new Promise((r) => setTimeout(r, 20));
		expect(other.load.mock.calls.length).toBeLessThanOrEqual(calls + 1);
	});

	it('kürzt lange Texte um die Fundstelle und kennt den Filter', async () => {
		const { search } = setup({ ben: [[2, `${'x '.repeat(300)}Kuchen${' y'.repeat(300)}`], [1, 'Kuchen, du Fiesling']] });
		search.look('kuchen');
		await done(search);
		const [long, veiled] = search.getView().hits;
		expect(long.body).toMatch(/^….*Kuchen.*…$/);
		expect(long.body.length).toBeLessThan(210);
		expect([!!long.veiled, veiled.veiled]).toEqual([false, true]);
	});

	it('findet auch die Namen von Dateien', async () => {
		const { search } = setup({ ben: [[3, 'Hier[Plan März.pdf]'], [2, '[Fiesling.txt]'], [1, 'Der Plan']] });
		search.look('plan');
		await done(search);
		expect(search.getView().hits).toMatchObject([{ id: 3, body: 'Hier', file: 'Plan März.pdf' }, { id: 1, body: 'Der Plan', file: undefined }]);
		search.look('fiesling');
		await done(search);
		expect(search.getView().hits).toMatchObject([{ id: 2, body: '', file: 'Fiesling.txt', veiled: true }]);
	});

	it('sagt, wenn nicht alles ging, und macht beim nächsten Mal weiter', async () => {
		const { search, load } = setup({ ben: [[2, 'Kuchen']] });
		load.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		search.look('kuchen');
		await vi.waitFor(() => expect(search.getView().failed).toBe(true));
		search.look('kuche');
		await vi.waitFor(() => expect(search.getView()).toMatchObject({ failed: false, busy: false, hits: [{ id: 2 }] }));
	});

	it('zeigt jede Nachricht einmal, auch wenn der Server ihre Datei gefunden hat', () => {
		const hit = (id: number, more: Partial<CrewHit> = {}): CrewHit => ({ id, channel_id: 'c', author_name: '', body: '', created_at: '', ...more });
		expect(mergeHits([hit(5, { file: 'Plan.pdf' }), hit(1)], [hit(7, { body: 'neu' }), hit(5, { body: 'Hier der Plan' })])).toMatchObject([{ id: 7 }, { id: 5, file: 'Plan.pdf', body: 'Hier der Plan' }, { id: 1 }]);
	});
});
