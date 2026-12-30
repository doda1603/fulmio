import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLines, type Lines } from './lines';
import type { ChannelLog } from './log';
import { message } from './testData';
import type { CrewChannel, CrewLine, CrewMessage, CrewReply } from './types';

const reply = (id: number, body = `Nachricht ${id}`): CrewReply => ({ id, client_id: `client-${id}`, author_id: 'ben', author_name: 'Ben', body, has_images: false });
const line = (channel_id: string, rev: number, id = rev): CrewLine => ({ channel_id, rev, last: reply(id) });
const channel = (id: string, rev: number, part: Partial<CrewChannel> = {}) => ({ id, kind: 'direct', rev, last_message_at: '2026-12-30T10:00:00Z', ...part }) as CrewChannel;
const log = (rev: number, messages: CrewMessage[], part: Partial<ChannelLog> = {}): ChannelLog => ({ blocks: [{ key: 1, messages }], rev, moreBefore: false, moreAfter: false, ...part });

describe('Letzte Nachricht je Unterhaltung', () => {
	let answer: CrewLine[];
	let shown: Lines;
	let shows: number;
	const ask = vi.fn(async () => answer);
	let lines: ReturnType<typeof createLines>;
	const bodies = () => Object.fromEntries(Object.entries(shown).map(([id, l]) => [id, l.lock ?? l.body]));
	beforeEach(() => {
		answer = [line('ben', 5), line('eva', 3)];
		shown = {};
		shows = 0;
		ask.mockReset().mockImplementation(async () => answer);
		lines = createLines({ ask, open: async (_, last) => last, show: (next) => (shows++, (shown = next)) });
	});

	it('fragt nur, wenn irgendwo etwas passiert ist, von dem sie nichts weiß', async () => {
		const channels = [channel('ben', 5), channel('eva', 3), channel('haus', 9, { kind: 'text' }), channel('zu', 4, { closed: true }), channel('leer', 0, { last_message_at: null })];
		expect(lines.misses(channels)).toBe(true);
		await lines.load(channels);
		expect(bodies()).toEqual({ ben: 'Nachricht 5', eva: 'Nachricht 3' });
		expect(lines.misses(channels)).toBe(false);
		expect(lines.misses([channel('ben', 6)])).toBe(true);
	});

	it('fragt nicht immer wieder nach einer Unterhaltung, zu der es nichts zu sagen gibt', async () => {
		await lines.load([channel('stumm', 7)]);
		expect(lines.misses([channel('stumm', 7)])).toBe(false);
	});

	it('folgt neuen, bearbeiteten und gelöschten Nachrichten, auch ohne geladenen Verlauf', async () => {
		await lines.load([channel('ben', 5)]);
		expect(lines.heard('ben', 6, message(8, { body: 'Neu' }))).toBe(true);
		expect(bodies().ben).toBe('Neu');
		expect(lines.heard('ben', 7, message(8, { body: 'Geändert' }))).toBe(true);
		expect(bodies().ben).toBe('Geändert');
		// A reaction to an older one
		expect(lines.heard('ben', 8, message(5))).toBe(true);
		expect(bodies().ben).toBe('Geändert');
		expect(lines.heard('ben', 9, message(9, { author_kind: 'system', body: 'keep:30' }))).toBe(true);
		expect(bodies().ben).toBe('Geändert');
		// What stood before it only the server knows
		expect(lines.heard('ben', 10, message(8, { deleted: true, body: '' }))).toBe(false);
	});

	it('nennt auch Gespräche, sie sind keine gewöhnliche Zeile des Systems', async () => {
		const call = { started_at: '', ended_at: '', seconds: 90, answered: true, people: [], count: 2 };
		await lines.load([channel('ben', 5)]);
		lines.heard('ben', 6, message(8, { author_kind: 'system', body: 'call', call }));
		expect(shown.ben).toMatchObject({ body: '', call });
		lines.from('eva', log(4, [message(6), message(7, { author_kind: 'system', body: 'call:missed', call }), message(8, { author_kind: 'system', body: 'keep:30' })]));
		expect(shown.eva).toMatchObject({ id: 7, call });
		lines.heard('ben', 7, message(9, { body: 'Bis dann' }));
		expect(shown.ben.call).toBeUndefined();
	});

	it('merkt, wenn dazwischen etwas fehlt', async () => {
		await lines.load([channel('ben', 5)]);
		expect(lines.heard('ben', 8, message(9))).toBe(false);
		expect(lines.heard('ben', 4, message(4, { body: 'alt' }))).toBe(true);
		expect(bodies().ben).toBe('Nachricht 5');
	});

	it('nimmt den geladenen Verlauf, aber keinen älteren Stand und keinen Ausschnitt von früher', async () => {
		await lines.load([channel('ben', 5)]);
		lines.from('ben', log(4, [message(4, { body: 'Kopie vom Gerät' })]));
		lines.from('ben', log(9, [message(2, { body: 'Von früher' })], { moreAfter: true }));
		expect(bodies().ben).toBe('Nachricht 5');
		const now = [message(5), message(6, { body: 'Zuletzt' }), message(7, { author_kind: 'system', body: 'sealed' })];
		lines.from('ben', log(6, now));
		expect(bodies().ben).toBe('Zuletzt');
		const before = shows;
		lines.from('ben', log(7, now));
		expect(shows).toBe(before);
		lines.from('ben', log(8, []));
		expect(bodies()).not.toHaveProperty('ben');
	});

	it('zeigt nichts, wovor die Unterhaltung selbst warnt', () => {
		for (const doubt of [{ exposed: true }, { late: true }, { unsure: true }, { written: 1 }]) {
			lines.from('ben', log(1, [message(1, doubt)]));
			expect(bodies().ben).toBe('broken');
			lines.forget('ben');
		}
	});

	it('überschreibt nichts, was während der Anfrage ankam', async () => {
		let done!: (found: CrewLine[]) => void;
		ask.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)));
		const loading = lines.load([channel('ben', 5), channel('eva', 3)]);
		lines.from('ben', log(6, [message(6, { body: 'Eben erst' })]));
		done(answer);
		await loading;
		expect(bodies()).toEqual({ ben: 'Eben erst', eva: 'Nachricht 3' });
	});

	it('fragt noch einmal, wenn während der Anfrage wieder etwas fehlt, und übersteht einen Fehler', async () => {
		ask.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await Promise.all([lines.load([channel('ben', 5)]), lines.load([channel('ben', 5)]), lines.load([channel('ben', 5)])]);
		expect(ask).toHaveBeenCalledTimes(2);
		expect(bodies().ben).toBe('Nachricht 5');
	});

	it('beginnt mit der Kopie vom Gerät und vergisst verlorene Unterhaltungen', async () => {
		await lines.load([channel('ben', 5)]);
		const kept = JSON.parse(JSON.stringify(lines.kept()));
		const next = createLines({ ask, open: async (_, last) => last, show: (now) => (shown = now) });
		shown = {};
		next.restore(kept);
		expect(bodies()).toEqual({ ben: 'Nachricht 5', eva: 'Nachricht 3' });
		expect(next.misses([channel('ben', 5)])).toBe(false);
		next.forget('ben');
		expect(bodies()).toEqual({ eva: 'Nachricht 3' });
		expect(next.misses([channel('ben', 5)])).toBe(true);
	});
});
