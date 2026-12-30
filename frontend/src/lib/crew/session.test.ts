import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrewError, type CrewApi } from './api';
import type { DeviceCache } from './deviceCache';
import type { LiveOptions } from './live';
import { createCrewSession, type Outgoing } from './session';
import { message } from './testData';
import type { CrewChannel, CrewEvent, CrewFile, CrewMessage, CrewRoster } from './types';

const channel = (id: string, part: Partial<CrewChannel> = {}): CrewChannel => ({
	id, server_id: 's1', server_name: 'Familie', kind: 'text', name: id, topic: '', is_public: false, history_hidden: false, owner_id: 'anna', owner_name: 'Anna', manages: false, member_count: 2,
	rev: 3, last_message_id: 3, last_message_at: null, last_read_id: 3, notify: 'all', unread: 0, mentions: 0, ...part
});

const flush = () => new Promise((done) => setTimeout(done, 0));

function setup() {
	let channels = [channel('c1'), channel('c2'), channel('offen', { is_public: true })];
	let next = 100;
	const blocked: string[] = [];
	const api = {
		liveUrl: () => 'ws://test',
		state: vi.fn(async () => ({ me: { id: 'ich', username: 'ich', superadmin: false }, servers: [{ id: 's1', name: 'Familie', role: 'member' as const, notify: 'all' as const, member_count: 2 }], invitations: [], requests: [], sent_requests: [], blocked: blocked.map((id) => ({ user_id: id, username: id })), channels, images: true, agents: [], models: [] })),
		page: vi.fn(async (id: string) => ({ messages: [1, 2, 3].map((n) => message(n, { channel_id: id })), rev: 3, more_before: false, more_after: false })),
		changes: vi.fn(async (_id: string, since: number) => ({ messages: [] as CrewMessage[], rev: since, reset: false })),
		roster: vi.fn(async (): Promise<CrewRoster> => ({ members: [], agents: [], active: [], notes: { memories: 0, skills: 0, proposals: 0 } })),
		send: vi.fn(async (id: string, draft: { client_id: string; body: string; images?: string[]; files?: string[] }) =>
			message(++next, { channel_id: id, client_id: draft.client_id, body: draft.body, author_id: 'ich', rev: 4 })
		),
		uploadFile: vi.fn(async (_id: string, _blob: Blob, name: string, _progress: (part: number) => void, _signal: AbortSignal): Promise<CrewFile> => ({ id: `id-${name}`, name, mime: '', size: 1 })),
		react: vi.fn(async (): Promise<CrewMessage> => Promise.reject(new CrewError(404, 'Weg'))),
		markRead: vi.fn(async () => ({}))
	};
	let stored: Outgoing[] | null = null;
	const cache = {
		state: async () => null, saveState: vi.fn(async () => {}), log: async () => null, saveLog: vi.fn(async () => {}),
		outbox: async () => stored, saveOutbox: async (_user: string, data: unknown) => void (stored = data as Outgoing[]), drop: vi.fn(async () => {}), dropImages: vi.fn(async () => {})
	};
	let options!: LiveOptions;
	const said: Record<string, unknown>[] = [];
	const make = () =>
		createCrewSession({
			api: api as unknown as CrewApi, cache: cache as unknown as DeviceCache, userId: 'ich', token: () => 'token', onDenied: () => {},
			connect: (given) => {
				options = given;
				return { say: (frame) => said.push(frame as Record<string, unknown>) > 0, stop: () => {} };
			}
		});
	const session = make();
	return { session, make, api, cache, blocked, said, emit: (event: CrewEvent) => options.onEvent(event), setChannels: (list: CrewChannel[]) => (channels = list) };
}

const bodies = (session: ReturnType<typeof createCrewSession>) => session.getView().log?.blocks.flatMap((b) => b.messages.map((m) => m.body));

describe('Crew-Sitzung', () => {
	let s: ReturnType<typeof setup>;
	beforeEach(async () => {
		s = setup();
		await s.session.start();
	});

	describe('Dateien', () => {
		const file = (name: string, size = 100) => ({ name, size, blob: new Blob(['x']) });
		/** Holds every upload until told otherwise */
		function slowUploads() {
			const waiting: { name: string; progress: (part: number) => void; done: () => void; signal: AbortSignal }[] = [];
			s.api.uploadFile.mockImplementation(
				(_id, _blob, name, progress, signal) =>
					new Promise((resolve, reject) => {
						waiting.push({ name, progress, signal, done: () => resolve({ id: `id-${name}`, name, mime: '', size: 1 }) });
						signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
					})
			);
			return waiting;
		}
		beforeEach(() => s.session.open('c1'));

		it('hält spätere Nachrichten nicht auf, die Reihenfolge der Dateien bleibt', async () => {
			const waiting = slowUploads();
			s.session.send('Film', undefined, [], [file('film.mp4')]);
			s.session.send('Plan', undefined, [], [file('plan.pdf')]);
			s.session.send('Kommt gleich!', undefined, []);
			await flush();
			expect(s.api.send.mock.calls.map(([, d]) => d.body)).toEqual(['Kommt gleich!']);
			expect(waiting.map((w) => w.name)).toEqual(['film.mp4']);
			waiting[0].done();
			await flush();
			waiting[1].done();
			await flush();
			expect(s.api.send.mock.calls.map(([, d]) => d.body)).toEqual(['Kommt gleich!', 'Film', 'Plan']);
			expect(s.api.send.mock.calls[1][1]).toMatchObject({ files: ['id-film.mp4'], images: [] });
			expect(s.session.getView().pending).toEqual([]);
		});

		it('zeigt den Fortschritt über alle Dateien einer Nachricht', async () => {
			const waiting = slowUploads();
			s.session.send('', undefined, [], [file('a', 300), file('b', 100)]);
			await flush();
			waiting[0].progress(0.5);
			expect(s.session.getView().pending[0].progress).toBeCloseTo(0.375);
			waiting[0].done();
			await flush();
			waiting[1].progress(1);
			expect(s.session.getView().pending[0].progress).toBe(1);
		});

		it('bricht auf Wunsch ab und schickt dann nichts, die nächste geht weiter', async () => {
			const waiting = slowUploads();
			s.session.send('weg', undefined, [], [file('a')]);
			s.session.send('bleibt', undefined, [], [file('b')]);
			await flush();
			s.session.discard(s.session.getView().pending[0].client_id);
			await flush();
			expect(waiting[0].signal.aborted).toBe(true);
			expect(waiting.map((w) => w.name)).toEqual(['a', 'b']);
			waiting[1].done();
			await flush();
			expect(s.api.send.mock.calls.map(([, d]) => d.body)).toEqual(['bleibt']);
		});

		it('lädt nach einem Abbruch der Leitung nur, was noch fehlt', async () => {
			vi.useFakeTimers();
			s.api.uploadFile.mockResolvedValueOnce({ id: 'id-a', name: 'a', mime: '', size: 1 }).mockRejectedValueOnce(new TypeError('Failed to fetch'));
			s.session.send('', undefined, [], [file('a'), file('b')]);
			await vi.advanceTimersByTimeAsync(10);
			expect(s.session.getView().pending[0].state).toBe('waiting');
			await vi.advanceTimersByTimeAsync(7000);
			vi.useRealTimers();
			expect(s.api.uploadFile.mock.calls.map(([, , name]) => name)).toEqual(['a', 'b', 'b']);
			expect(s.api.send.mock.calls[0][1]).toMatchObject({ files: ['id-a', 'id-b'] });
		});

		it('nennt den Grund, wenn der Server eine Datei ablehnt', async () => {
			s.api.uploadFile.mockRejectedValueOnce(new CrewError(409, 'Dein Platz für Anhänge ist voll'));
			s.session.send('', undefined, [], [file('a')]);
			await flush();
			expect(s.session.getView().pending[0]).toMatchObject({ state: 'failed', problem: 'Dein Platz für Anhänge ist voll' });
			expect(s.api.send).not.toHaveBeenCalled();
		});
	});

	it('holt die Liste neu, wenn jemand zum ersten Mal schreibt', async () => {
		const before = s.api.state.mock.calls.length;
		s.setChannels([channel('c1'), channel('neu', { kind: 'direct', name: 'ben', peer_id: 'ben', unread: 1 })]);
		s.emit({ t: 'message', channel: 'neu', rev: 1, message: message(9, { channel_id: 'neu', author_id: 'ben' }) });
		await new Promise((done) => setTimeout(done, 200));
		expect(s.api.state.mock.calls.length).toBe(before + 1);
		expect(s.session.getView().channels.find((c) => c.id === 'neu')?.unread).toBe(1);
	});

	it('bringt eine geschlossene Unterhaltung mit der nächsten Nachricht zurück', async () => {
		s.setChannels([channel('zu', { kind: 'direct', closed: true })]);
		s.emit({ t: 'sync' });
		await new Promise((done) => setTimeout(done, 200));
		s.emit({ t: 'message', channel: 'zu', rev: 4, message: message(4, { channel_id: 'zu', author_id: 'ben' }) });
		expect(s.session.getView().channels[0]).toMatchObject({ closed: false, unread: 1 });
	});

	it('zählt Ungelesenes und Erwähnungen, aber nicht die eigenen Nachrichten', () => {
		s.emit({ t: 'message', channel: 'c2', rev: 4, message: message(4, { channel_id: 'c2', body: 'Hallo @ich' }) });
		s.emit({ t: 'message', channel: 'c2', rev: 5, message: message(5, { channel_id: 'c2', author_id: 'ich' }) });
		s.emit({ t: 'message', channel: 'c2', rev: 5, message: message(4, { channel_id: 'c2', rev: 5 }) });
		expect(s.session.getView().channels[1]).toMatchObject({ unread: 1, mentions: 1, last_message_id: 5 });
	});

	it('zieht die Linie „Neu“ nach dem Stand des Servers und lässt sie nach dem Lesen stehen', async () => {
		await s.session.open('c1');
		expect(s.session.getView().unreadAfter).toBeNull();
		s.api.changes.mockResolvedValueOnce({ messages: [message(4), message(5)], rev: 5, reset: false });
		s.setChannels([channel('c1', { last_read_id: 3, unread: 2, last_message_id: 5 })]);
		s.emit({ t: 'ready' });
		await flush();
		expect(s.session.getView().unreadAfter).toBe(3);
		s.session.markRead();
		expect(s.api.markRead).toHaveBeenCalledWith('c1', 5);
		// The server does not know about it yet
		await s.session.retryStart();
		expect(s.session.getView()).toMatchObject({ unreadAfter: 3, channels: [{ unread: 0, last_read_id: 5 }] });
	});

	it('springt erst, wenn der Kanal geladen ist, sonst ersetzt dessen Antwort die gesuchte Stelle', async () => {
		let arrive!: () => void;
		s.api.page.mockImplementationOnce(async (id) => {
			await new Promise<void>((done) => (arrive = done));
			return { messages: [message(3, { channel_id: id })], rev: 3, more_before: true, more_after: false };
		});
		s.api.page.mockImplementationOnce(async (id) => ({ messages: [message(1, { channel_id: id, body: 'gesucht' })], rev: 3, more_before: false, more_after: true }));
		void s.session.open('c1');
		const jumped = s.session.open('c1').then(() => s.session.jumpTo(1));
		await flush();
		arrive();
		expect(await jumped).toBe(true);
		await flush();
		expect(bodies(s.session)).toEqual(['gesucht']);
	});

	it('markiert Kanäle als gelesen, ohne sie zu öffnen', async () => {
		s.setChannels([channel('c1', { last_message_id: 9, unread: 4, mentions: 1 }), channel('c2'), channel('offen', { last_message_id: 7, unread: 2 })]);
		await s.session.retryStart();
		s.session.readAll(['c1', 'c2', 'gibt es nicht']);
		expect(s.api.markRead.mock.calls).toEqual([['c1', 9]]);
		expect(s.session.getView().channels.map((c) => [c.id, c.unread, c.mentions, c.last_read_id])).toEqual([['c1', 0, 0, 9], ['c2', 0, 0, 3], ['offen', 2, 0, 3]]);
	});

	describe('viele ungelesene Nachrichten', () => {
		const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));
		/** 1000 messages, the server returns 50 from the end or 50 each around a position, as in reality */
		const pages = async (_id: string, at: { around?: number; before?: number } = {}) => {
			const from = at.around ? Math.max(1, at.around - 49) : at.before ? Math.max(1, at.before - 50) : 951;
			const to = at.around ? Math.min(1000, at.around + 50) : at.before ? at.before - 1 : 1000;
			return { messages: range(from, to), rev: 1000, more_before: from > 1, more_after: to < 1000 };
		};
		const full = (part: Partial<CrewChannel> = {}) => channel('voll', { rev: 1000, last_message_id: 1000, last_read_id: 100, unread: 900, mentions: 4, ...part });
		const loaded = () => s.session.getView().log!.blocks.flatMap((b) => b.messages.map((m) => m.id));
		const here = () => s.session.getView().channels.find((c) => c.id === 'voll')!;
		beforeEach(async () => {
			s.api.page.mockImplementation(pages);
			s.setChannels([channel('c1'), full()]);
			await s.session.retryStart();
			await s.session.open('voll');
		});

		it('gilt als gelesen, merkt sich aber die Stelle und führt dorthin zurück', async () => {
			s.session.markRead();
			expect(here()).toMatchObject({ unread: 0, mentions: 0, last_read_id: 1000 });
			expect(s.session.getView().marks).toEqual({ voll: { after: 100, count: 900 } });
			expect(await s.session.toUnread()).toBe(true);
			expect(s.api.page).toHaveBeenLastCalledWith('voll', { around: 100 });
			expect([loaded()[0], loaded().at(-1)]).toEqual([51, 150]);
			expect(s.session.getView()).toMatchObject({ unreadAfter: 100, jump: { id: 101, line: true }, marks: {} });
		});

		it('merkt sich die Stelle auch, wenn jemand den Kanal verlässt und zurückkommt', async () => {
			s.session.markRead();
			await s.session.open('c1');
			expect(s.session.getView().unreadAfter).toBeNull();
			await s.session.open('voll');
			expect(s.session.getView()).toMatchObject({ unreadAfter: 100, marks: { voll: { after: 100, count: 900 } } });
			// New ones add to the count, the position stays the first one
			s.emit({ t: 'message', channel: 'voll', rev: 1001, message: message(1001, { channel_id: 'voll' }) });
			s.session.markRead();
			expect(s.session.getView()).toMatchObject({ unreadAfter: 100, marks: { voll: { after: 100, count: 901 } } });
		});

		it('vergisst sie beim Ausblenden, beim Schreiben und wenn jemand selbst hinscrollt', async () => {
			s.session.markRead();
			s.session.skipUnread();
			expect(s.session.getView()).toMatchObject({ unreadAfter: null, marks: {} });

			s.setChannels([full()]);
			for (const leave of [() => s.session.send('Hallo', undefined, []), () => s.session.loadOlder()]) {
				const other = setup();
				other.api.page.mockImplementation(pages);
				// Only 60 unread: the next older page contains the position
				other.setChannels([full({ last_read_id: 940, unread: 60 })]);
				s = other;
				await other.session.start();
				await other.session.open('voll');
				other.session.markRead();
				expect(other.session.getView().marks).toEqual({ voll: { after: 940, count: 60 } });
				await leave();
				expect(other.session.getView().marks).toEqual({});
			}
			// While scrolling, the "Neu" line stays
			expect(s.session.getView().unreadAfter).toBe(940);
		});

		it('ohne Verbindung bleibt alles, wie es ist', async () => {
			s.session.markRead();
			s.api.page.mockRejectedValueOnce(new TypeError('Failed to fetch'));
			expect(await s.session.toUnread()).toBe(false);
			expect(s.session.getView()).toMatchObject({ marks: { voll: { after: 100, count: 900 } }, jump: null });
			expect(loaded()[0]).toBe(951);
		});

		it('wer noch nie gelesen hat, landet bei der ersten Nachricht und nicht am Ende', async () => {
			s.setChannels([full({ last_read_id: 0, unread: 1000 })]);
			await s.session.retryStart();
			s.session.markRead();
			await s.session.toUnread();
			expect(s.api.page).toHaveBeenLastCalledWith('voll', { around: 1 });
			expect(s.session.getView().jump).toMatchObject({ id: 1, line: true });
		});

		it('nach einer langen Pause gilt nichts als gelesen, bevor der Server sagt, was neu ist', async () => {
			s.session.markRead();
			s.session.skipUnread();
			s.api.markRead.mockClear();
			// 300 are added overnight. The messages arrive before the state of the channels.
			let answer!: () => void;
			const state = await s.api.state();
			s.api.state.mockImplementationOnce(() => new Promise((done) => (answer = () => done({ ...state, channels: [channel('c1'), full({ last_message_id: 1300, last_read_id: 1000, unread: 300 })] }))));
			s.api.changes.mockResolvedValueOnce({ messages: [], rev: 1300, reset: true });
			s.api.page.mockImplementation(async (_id: string, at: { around?: number } = {}) =>
				at.around ? { messages: range(951, 1050), rev: 1300, more_before: true, more_after: true } : { messages: range(1251, 1300), rev: 1300, more_before: true, more_after: false }
			);
			s.emit({ t: 'ready' });
			await flush();
			expect(loaded().at(-1)).toBe(1300);
			s.session.markRead();
			expect(s.api.markRead).not.toHaveBeenCalled();
			answer();
			await flush();
			// Now the session catches up and knows the position
			expect(s.api.markRead).toHaveBeenCalledWith('voll', 1300);
			expect(s.session.getView()).toMatchObject({ unreadAfter: 1000, marks: { voll: { after: 1000, count: 300 } } });
			expect(here().unread).toBe(0);
		});

		it('scheitert die Frage nach dem Stand, zählt das Gesehene trotzdem', async () => {
			s.session.markRead();
			s.api.markRead.mockClear();
			s.emit({ t: 'message', channel: 'voll', rev: 1001, message: message(1001, { channel_id: 'voll' }) });
			s.api.state.mockRejectedValueOnce(new TypeError('Failed to fetch'));
			const asked = s.session.retryStart();
			s.session.markRead();
			expect(s.api.markRead).not.toHaveBeenCalled();
			await asked;
			expect(s.api.markRead).toHaveBeenCalledWith('voll', 1001);
		});
	});

	it('fragt bei einer Lücke nach, was gefehlt hat', async () => {
		await s.session.open('c1');
		s.api.changes.mockResolvedValueOnce({ messages: [message(4), message(5)], rev: 5, reset: false });
		s.emit({ t: 'message', channel: 'c1', rev: 5, message: message(5) });
		await flush();
		expect(s.api.changes).toHaveBeenCalledWith('c1', 3);
		expect(bodies(s.session)).toEqual([1, 2, 3, 4, 5].map((n) => `Nachricht ${n}`));
	});

	it('nimmt gelöschte Bilder auch vom Gerät', async () => {
		const image = { id: 'foto', mime: 'image/jpeg', width: 4, height: 3, size: 9 };
		await s.session.open('c1');
		s.emit({ t: 'message', channel: 'c1', rev: 4, message: message(4, { rev: 4, images: [image] }) });
		expect(s.cache.dropImages).not.toHaveBeenCalled();
		s.emit({ t: 'message', channel: 'c1', rev: 5, message: message(4, { rev: 5, images: [{ ...image, gone: 'removed' }] }) });
		expect(s.cache.dropImages).toHaveBeenCalledWith('c1', ['foto']);

		// Expired while the device was off: it learns of it when it catches up
		s.emit({ t: 'message', channel: 'c1', rev: 6, message: message(6, { rev: 6, images: [{ ...image, id: 'alt' }] }) });
		s.api.changes.mockResolvedValueOnce({ messages: [message(6, { rev: 7, images: [{ ...image, id: 'alt', gone: 'expired' }] })], rev: 7, reset: false });
		s.emit({ t: 'sync', channel: 'c1' });
		await flush();
		expect(s.cache.dropImages).toHaveBeenLastCalledWith('c1', ['alt']);
	});

	it('lädt neu, wenn der frühere Verlauf freigegeben wird', async () => {
		await s.session.open('c1');
		const before = s.api.page.mock.calls.length;
		s.emit({ t: 'message', channel: 'c1', rev: 4, message: message(4, { author_kind: 'system', body: 'history' }) });
		await flush();
		expect(s.api.page.mock.calls.length).toBe(before + 1);
	});

	it('zeigt Gesendetes sofort und in der Reihenfolge des Tippens', async () => {
		await s.session.open('c1');
		s.session.send('eins', undefined, []);
		s.session.send('zwei', undefined, []);
		expect(s.session.getView().pending.map((p) => p.body)).toEqual(['eins', 'zwei']);
		await flush();
		await flush();
		expect(s.api.send.mock.calls.map(([, draft]) => draft.body)).toEqual(['eins', 'zwei']);
		expect(s.session.getView().pending).toEqual([]);
	});

	it('behält Ungesendetes ohne Verbindung, auch über einen Neustart, mit derselben Kennung', async () => {
		await s.session.open('c1');
		s.api.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		s.session.send('unterwegs', undefined, []);
		await flush();
		const [waiting] = s.session.getView().pending;
		expect(waiting).toMatchObject({ body: 'unterwegs', state: 'waiting' });
		s.session.stop();

		const again = s.make();
		await again.start();
		await flush();
		expect(s.api.send).toHaveBeenLastCalledWith('c1', expect.objectContaining({ client_id: waiting.client_id, body: 'unterwegs' }));
		again.stop();
	});

	it('fragt nach, statt ewig zu wiederholen, wenn der Server ablehnt', async () => {
		await s.session.open('c1');
		s.api.send.mockRejectedValueOnce(new CrewError(400, 'Die Nachricht ist zu lang'));
		s.session.send('lang', undefined, []);
		s.session.send('kurz', undefined, []);
		await flush();
		await flush();
		expect(s.session.getView().pending).toMatchObject([{ body: 'lang', state: 'failed', problem: 'Die Nachricht ist zu lang' }]);
		s.session.discard(s.session.getView().pending[0].client_id);
		expect(s.session.getView().pending).toEqual([]);
	});

	it('nimmt eine Reaktion zurück, die der Server nicht annimmt', async () => {
		await s.session.open('c1');
		const target = s.session.getView().log!.blocks[0].messages[0];
		const done = s.session.react(target, 'heart');
		expect(s.session.getView().log!.blocks[0].messages[0].reactions).toEqual([{ key: 'heart', user_id: 'ich' }]);
		await expect(done).rejects.toThrow('Weg');
		expect(s.session.getView().log!.blocks[0].messages[0].reactions).toEqual([]);
	});

	it('zeigt Agenten bei der Arbeit, auch wenn man mittendrin dazukommt, und zählt ihre Nachrichten', async () => {
		const run = { run: 'r1', agent: 'a1', label: 'Assistent', avatar: '' };
		s.api.roster.mockResolvedValueOnce({ members: [], agents: [], active: [{ ...run, state: 'writing', text: 'Es war ' }], notes: { memories: 0, skills: 0, proposals: 0 } });
		await s.session.open('c1');
		await flush();
		s.emit({ t: 'agent', channel: 'c1', ...run, state: 'writing', at: 7, text: 'einmal' });
		s.emit({ t: 'agent', channel: 'c2', ...run, run: 'r2', state: 'waiting' });
		expect(s.session.getView().runs).toMatchObject([{ run: 'r1', text: 'Es war einmal' }]);
		s.emit({ t: 'message', channel: 'c2', rev: 4, message: message(4, { channel_id: 'c2', author_id: 'a1', author_kind: 'agent', body: 'Fertig, @ich' }) });
		expect(s.session.getView().channels[1]).toMatchObject({ unread: 1, mentions: 1 });
	});

	it('vergisst einen Kanal ganz, den das Konto nicht mehr lesen darf', async () => {
		await s.session.open('c1');
		s.emit({ t: 'gone', channel: 'c1' });
		expect(s.session.getView()).toMatchObject({ openId: null, log: null });
		expect(s.session.getView().channels.map((c) => c.id)).toEqual(['c2', 'offen']);
		expect(s.cache.drop).toHaveBeenCalledWith('c1');

		// Missed because the device was asleep: then the channel is missing from the list
		await s.session.open('c2');
		s.setChannels([channel('offen', { is_public: true })]);
		await s.session.retryStart();
		expect(s.cache.drop).toHaveBeenCalledWith('c2');
	});

	it('zählt nichts von Leuten, die man blockiert hat', async () => {
		s.blocked.push('ben');
		await s.session.retryStart();
		s.emit({ t: 'message', channel: 'c1', rev: 4, message: message(4, { channel_id: 'c1', author_id: 'ben', body: '@ich hallo', rev: 4 }) });
		expect(s.session.getView().channels[0]).toMatchObject({ unread: 0, mentions: 0, last_message_id: 4 });
		s.emit({ t: 'message', channel: 'c1', rev: 5, message: message(5, { channel_id: 'c1', author_id: 'anna', body: '@ich hallo', rev: 5 }) });
		expect(s.session.getView().channels[0]).toMatchObject({ unread: 1, mentions: 1 });
	});

	describe('wer gerade tippt', () => {
		const writes = (channel: string, user: string, on = true): CrewEvent => ({ t: 'typing', channel, user, name: user, on });
		const names = () => Object.fromEntries(Object.entries(s.session.getView().typing).map(([id, people]) => [id, people.map((p) => p.name)]));

		it('sagt dem Server, welcher Kanal offen ist, auch nach einer neuen Verbindung', async () => {
			await s.session.open('c1');
			await s.session.open('c2');
			s.emit({ t: 'ready' });
			s.session.close();
			expect(s.said).toEqual(['c1', 'c2', 'c2', ''].map((channel) => ({ t: 'look', channel })));
		});

		it('meldet das eigene Tippen und nimmt es beim Verlassen zurück, nicht beim Senden', async () => {
			s.session.wrote('kein Kanal offen');
			await s.session.open('c1');
			s.session.wrote('Ha');
			await s.session.open('c2');
			vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
			s.session.wrote('Hallo');
			s.session.send('Hallo', undefined, []);
			s.session.wrote('');
			vi.restoreAllMocks();
			expect(s.said.filter((f) => f.t === 'typing')).toEqual([
				{ t: 'typing', channel: 'c1', on: true },
				{ t: 'typing', channel: 'c1', on: false },
				{ t: 'typing', channel: 'c2', on: true }
			]);
		});

		it('nimmt jemanden heraus, sobald die Nachricht da ist, nicht bei einer Reaktion auf eine alte', () => {
			s.emit(writes('c1', 'anna'));
			s.emit(writes('c1', 'ben'));
			s.emit({ t: 'message', channel: 'c1', rev: 4, message: message(2, { channel_id: 'c1', author_id: 'anna', rev: 4 }) });
			expect(names()).toEqual({ c1: ['anna', 'ben'] });
			s.emit({ t: 'message', channel: 'c1', rev: 5, message: message(4, { channel_id: 'c1', author_id: 'anna', rev: 5 }) });
			expect(names()).toEqual({ c1: ['ben'] });
			s.emit(writes('c1', 'ben', false));
			expect(names()).toEqual({});
		});

		it('vergisst alle, wenn die Verbindung neu beginnt', () => {
			s.emit(writes('c1', 'ben'));
			s.emit({ t: 'ready' });
			expect(names()).toEqual({});
		});

		it('schweigt und zeigt nichts, wenn es ausgeschaltet ist', async () => {
			s.emit(writes('c1', 'ben'));
			const state = await s.api.state();
			s.api.state.mockResolvedValue({ ...state, typing: false } as typeof state);
			await s.session.retryStart();
			await s.session.open('c1');
			s.session.wrote('Hallo');
			s.emit(writes('c1', 'ben'));
			expect(names()).toEqual({});
			expect(s.said.some((f) => f.t === 'typing')).toBe(false);
		});
	});

	it('lädt die Mitglieder neu, wenn auf dem Server jemand kommt oder geht', async () => {
		await s.session.open('c1');
		await flush();
		const before = s.api.roster.mock.calls.length;
		s.emit({ t: 'sync', server: 's2' });
		expect(s.api.roster).toHaveBeenCalledTimes(before);
		s.emit({ t: 'sync', server: 's1' });
		expect(s.api.roster).toHaveBeenCalledTimes(before + 1);
	});

	it('zeigt eine späte Antwort nicht im falschen Kanal', async () => {
		let answer!: () => void;
		s.api.page.mockImplementationOnce(async (id: string) => {
			await new Promise<void>((done) => (answer = done));
			return { messages: [message(1, { channel_id: id, body: 'aus c1' })], rev: 1, more_before: false, more_after: false };
		});
		const slow = s.session.open('c1');
		await flush();
		await s.session.open('c2');
		answer();
		await slow;
		expect(s.session.getView().openId).toBe('c2');
		expect(bodies(s.session)).toEqual(['Nachricht 1', 'Nachricht 2', 'Nachricht 3']);
	});
});
