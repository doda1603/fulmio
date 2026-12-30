import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrewError, type CrewApi, type Draft } from './api';
import type { DeviceCache } from './deviceCache';
import type { LiveOptions } from './live';
import { createCrewSession, type CrewDeps, type Outgoing } from './session';
import type { Recording, Take } from './recording';
import type { Letter } from './sealing';
import { message } from './testData';
import type { CrewChannel, CrewEvent, CrewFile, CrewLine, CrewMessage, CrewRoster } from './types';

const channel = (id: string, part: Partial<CrewChannel> = {}): CrewChannel => ({
	id, server_id: 's1', server_name: 'Familie', kind: 'text', name: id, topic: '', is_public: false, history_hidden: false, owner_id: 'anna', owner_name: 'Anna', manages: false, member_count: 2,
	rev: 3, last_message_id: 3, last_message_at: null, last_read_id: 3, notify: 'all', unread: 0, mentions: 0, ...part
});

const flush = () => new Promise((done) => setTimeout(done, 0));

function setup(sealer?: unknown) {
	let channels = [channel('c1'), channel('c2'), channel('offen', { is_public: true })];
	let next = 100;
	let up = 0;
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
		uploadFile: vi.fn(async (_id: string, _blob: Blob, name: string, _progress: (part: number) => void, _signal: AbortSignal, _recording?: Recording): Promise<CrewFile> => ({ id: `id-${name}`, name, mime: '', size: 1 })),
		upload: vi.fn(async () => ({ id: 'bild', mime: '', width: 1, height: 1, size: 1 })),
		uploadSealed: vi.fn(async (_id: string, _blob: Blob): Promise<CrewFile> => ({ id: `zu-${++up}`, name: 'Verschlüsselt', mime: '', size: 1, sealed: true })),
		edit: vi.fn(async (id: number, body: string, sealed?: CrewMessage['sealed']) => message(id, { channel_id: 'c1', author_id: 'ich', body, sealed, rev: 9 })),
		react: vi.fn(async (): Promise<CrewMessage> => Promise.reject(new CrewError(404, 'Weg'))),
		markRead: vi.fn(async () => ({})),
		lines: vi.fn(async (): Promise<CrewLine[]> => [])
	};
	let stored: Outgoing[] | null = null;
	/** What of voice messages lies on the device */
	const sounds = new Map<string, Blob>();
	let takes: Omit<Take, 'blob'>[] | null = null;
	let unheard: number[] | null = null;
	const lost = vi.fn();
	const cache = {
		state: async () => null, saveState: vi.fn(async () => {}), log: async () => null, saveLog: vi.fn(async () => {}),
		outbox: async () => stored, saveOutbox: async (_user: string, data: unknown) => void (stored = JSON.parse(JSON.stringify(data))), drop: vi.fn(async () => {}), dropImages: vi.fn(async () => {}),
		saveImage: vi.fn(async (_channel: string, _id: string, _blob: Blob) => {}),
		recording: async (id: string) => sounds.get(id) ?? null, saveRecording: async (id: string, blob: Blob) => void sounds.set(id, blob), dropRecording: async (id: string) => void sounds.delete(id),
		lines: async () => null, saveLines: vi.fn(async () => {}),
		takes: async () => takes, saveTakes: async (_user: string, list: readonly Take[]) => void (takes = JSON.parse(JSON.stringify(list))),
		unheard: async () => unheard, saveUnheard: async (_user: string, list: readonly number[]) => void (unheard = [...list])
	};
	let options!: LiveOptions;
	const said: Record<string, unknown>[] = [];
	const keys = vi.fn();
	const make = () =>
		createCrewSession({
			api: api as unknown as CrewApi, cache: cache as unknown as DeviceCache, userId: 'ich', token: () => 'token', onDenied: () => {}, onLost: lost, onKeys: keys, sealer: sealer as CrewDeps['sealer'],
			connect: (given) => {
				options = given;
				return { say: (frame) => said.push(frame as Record<string, unknown>) > 0, stop: () => {} };
			}
		});
	const session = make();
	return { session, make, api, cache, blocked, said, sounds, lost, keys, emit: (event: CrewEvent) => options.onEvent(event), setChannels: (list: CrewChannel[]) => (channels = list) };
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

	describe('Sprachnachrichten', () => {
		const wave = '08cf'.repeat(16);
		const take = (channel = 'c1', id = 'aufnahme'): Take => ({ id, channel, name: 'Sprachnachricht.m4a', length_ms: 4200, wave, blob: new Blob(['ton']) });
		const file = (id: string, part: Partial<CrewFile> = {}): CrewFile => ({ id, name: 'Sprachnachricht.m4a', mime: '', size: 3, length_ms: 4200, wave, ...part });
		const spoken = (id: number, part: Partial<CrewMessage> = {}) => message(id, { channel_id: 'c1', body: '', rev: id, files: [file(`f${id}`)], ...part });
		const arrives = (m: CrewMessage) => s.emit({ t: 'message', channel: m.channel_id, rev: m.rev, message: m });
		const loaded = (id: number) => s.session.getView().log!.blocks.flatMap((b) => b.messages).find((m) => m.id === id)!;
		beforeEach(() => s.session.open('c1'));

		it('behält eine Aufnahme über einen Neustart, bis sie gesendet ist', async () => {
			s.session.keepTake(take());
			const later = s.make();
			await later.start();
			expect(later.getView().takes.c1).toMatchObject([{ id: 'aufnahme', length_ms: 4200, wave }]);
			expect(await later.getView().takes.c1[0].blob.text()).toBe('ton');
			later.sendTake(take(), undefined);
			expect(later.getView().takes).toEqual({});
			await flush();
			expect(s.api.uploadFile.mock.calls[0]).toMatchObject(['c1', expect.any(Blob), 'Sprachnachricht.m4a', expect.any(Function), expect.any(AbortSignal), { length_ms: 4200, wave }]);
			expect(s.api.send.mock.calls[0][1]).toMatchObject({ body: '', files: ['id-Sprachnachricht.m4a'] });
			expect([...s.sounds.keys()]).toEqual([]);
			const again = s.make();
			await again.start();
			expect(again.getView().takes).toEqual({});
		});

		it('schickt sie nach einem Neustart, wenn die Verbindung gefehlt hat', async () => {
			s.api.uploadFile.mockRejectedValue(new TypeError('Failed to fetch'));
			s.session.keepTake(take());
			s.session.sendTake(take(), undefined);
			await flush();
			expect(s.session.getView().pending[0].state).toBe('waiting');
			const { client_id } = s.session.getView().pending[0];
			s.session.stop();
			s.api.uploadFile.mockReset().mockResolvedValue(file('f9'));
			const later = s.make();
			await later.start();
			await flush();
			expect(await s.api.uploadFile.mock.calls[0][1].text()).toBe('ton');
			expect(s.api.send.mock.calls[0]).toMatchObject(['c1', { client_id, files: ['f9'] }]);
			expect(s.sounds.size).toBe(0);
		});

		it('lässt einen Eintrag weg, zu dem der Ton fehlt', async () => {
			s.api.uploadFile.mockRejectedValue(new TypeError('Failed to fetch'));
			s.session.keepTake(take());
			s.session.sendTake(take(), undefined);
			await flush();
			s.session.stop();
			s.sounds.clear();
			const later = s.make();
			await later.start();
			await later.open('c1');
			expect(later.getView().pending).toEqual([]);
		});

		it('legt sie beim Abbrechen zurück, statt sie wegzuwerfen', async () => {
			s.api.uploadFile.mockImplementation((_id, _blob, _name, _progress, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
			s.session.keepTake(take());
			s.session.sendTake(take(), undefined);
			await flush();
			s.session.takeBack(s.session.getView().pending[0].client_id);
			await flush();
			expect(s.session.getView().pending).toEqual([]);
			expect(s.session.getView().takes.c1).toMatchObject([{ id: 'aufnahme', length_ms: 4200 }]);
			expect(s.sounds.has('aufnahme')).toBe(true);
			expect(s.api.send).not.toHaveBeenCalled();
			// The next one lies there already: this one comes before it, as it was spoken
			s.session.sendTake(take(), undefined);
			s.session.keepTake(take('c1', 'nächste'));
			s.session.takeBack(s.session.getView().pending[0].client_id);
			expect(s.session.getView().pending).toEqual([]);
			expect(s.session.getView().takes.c1.map((t) => t.id)).toEqual(['aufnahme', 'nächste']);
		});

		it('hält ihren Platz zwischen dem Geschriebenen, anders als eine Datei', async () => {
			let done = () => {};
			s.api.uploadFile.mockImplementationOnce(() => new Promise((resolve) => (done = () => resolve(file('f9')))));
			s.session.keepTake(take());
			s.session.sendTake(take(), undefined);
			s.session.send('Danach', undefined, []);
			await flush();
			expect(s.api.send).not.toHaveBeenCalled();
			done();
			await flush();
			expect(s.api.send.mock.calls.map(([, d]) => d.body)).toEqual(['', 'Danach']);
		});

		it('behält den Ton des eigenen auf dem Gerät, dann muss es ihn nicht laden', async () => {
			s.api.send.mockImplementationOnce(async (id, draft) => message(9, { channel_id: id, client_id: draft.client_id, author_id: 'ich', body: '', files: [file('vom-server')] }));
			s.session.keepTake(take());
			s.session.sendTake(take(), undefined);
			await flush();
			expect(s.cache.saveImage).toHaveBeenCalledExactlyOnceWith('c1', file('vom-server'), expect.any(Blob));
		});

		it('sendet in den Kanal, für den sie ist, auch wenn ein anderer offen ist', async () => {
			s.session.keepTake(take());
			await s.session.open('c2');
			s.session.sendTake(take(), undefined);
			expect(s.session.getView().pending).toEqual([]);
			await flush();
			expect(s.api.send.mock.calls[0][0]).toBe('c1');
		});

		it('ersetzt nur, was in der neuen steckt, und verwirft samt dem Ton', async () => {
			const [first, longer, other] = [take('c1', 'erste'), take('c1', 'länger'), take('c1', 'andere')];
			s.session.keepTake(first);
			s.session.keepTake(other);
			s.session.keepTake(longer, first);
			expect(s.session.getView().takes.c1.map((t) => t.id)).toEqual(['länger', 'andere']);
			expect([...s.sounds.keys()]).toEqual(['andere', 'länger']);
			// Thrown away again, the one before takes its place
			s.session.keepTake(first, longer);
			expect(s.session.getView().takes.c1.map((t) => t.id)).toEqual(['erste', 'andere']);
			const later = s.make();
			await later.start();
			expect(later.getView().takes.c1.map((t) => t.id)).toEqual(['erste', 'andere']);
			s.session.dropTake(first);
			s.session.dropTake(other);
			expect(s.session.getView().takes).toEqual({});
			expect(s.sounds.size).toBe(0);
			expect(s.lost.mock.calls).toEqual([['c1', ['erste']], ['c1', ['länger']], ['c1', ['erste']], ['c1', ['andere']]]);
		});

		it('vergisst mit einem Kanal auch, was dort nicht gesendet ist', async () => {
			s.api.uploadFile.mockRejectedValue(new TypeError('Failed to fetch'));
			s.session.keepTake(take('c1', 'gesendet'));
			s.session.sendTake(take('c1', 'gesendet'), undefined);
			await flush();
			s.session.keepTake(take('c1', 'liegt'));
			s.emit({ t: 'gone', channel: 'c1' });
			expect(s.session.getView().takes).toEqual({});
			expect(s.sounds.size).toBe(0);
			expect(s.lost).toHaveBeenCalledWith('c1');
		});

		it('weiß, was hier noch niemand gehört hat, auch nach dem Lesen und einem Neustart', async () => {
			arrives(spoken(4));
			arrives(spoken(5, { author_id: 'ich' }));
			expect([s.session.isUnheard(loaded(4)), s.session.isUnheard(loaded(5))]).toEqual([true, false]);
			s.session.markRead();
			expect(s.session.isUnheard(loaded(4))).toBe(true);
			const later = s.make();
			await later.start();
			expect(later.isUnheard(spoken(4))).toBe(true);
			s.session.heard('c1', 4);
			expect(s.session.isUnheard(loaded(4))).toBe(false);
		});

		it('nimmt an, dass gehört ist, was auf einem anderen Gerät gelesen wurde', () => {
			arrives(spoken(4));
			s.emit({ t: 'read', channel: 'c1', read_id: 4 });
			expect(s.session.isUnheard(loaded(4))).toBe(false);
		});

		it('findet die nächste ungehörte, nicht die von Blockierten und keine gelöschte', async () => {
			s.blocked.push('max');
			await s.session.retryStart();
			arrives(spoken(4));
			arrives(message(5, { channel_id: 'c1', rev: 5, body: 'Text' }));
			arrives(spoken(6, { author_id: 'max' }));
			arrives(spoken(7, { files: [file('f7', { gone: 'expired' })] }));
			arrives(spoken(8, { author_id: 'ich' }));
			arrives(spoken(9));
			expect(s.session.nextUnheard('c1', 3)).toMatchObject({ id: 'f4', channel: 'c1', message: 4, length_ms: 4200 });
			expect(s.session.nextUnheard('c1', 4)?.message).toBe(9);
			expect(s.session.nextUnheard('c1', 9)).toBeNull();
			expect(s.session.nextUnheard('c2', 0)).toBeNull();
		});

		it('sagt, wenn eine verschwindet, damit sie nicht weiterläuft', () => {
			arrives(spoken(4));
			arrives(spoken(4, { rev: 5, deleted: true, files: undefined }));
			expect(s.lost).toHaveBeenCalledExactlyOnceWith('c1', ['f4']);
			expect(s.cache.dropImages).toHaveBeenCalledExactlyOnceWith('c1', ['f4']);
		});

		it('meldet das Aufnehmen, bis es vorbei ist', () => {
			s.said.length = 0;
			s.session.speaks('c1');
			s.session.speaks('c1');
			s.session.quiet();
			expect(s.said).toEqual([{ t: 'typing', channel: 'c1', on: true, voice: true }, { t: 'typing', channel: 'c1', on: false }]);
			s.emit({ t: 'typing', channel: 'c1', user: 'ben', name: 'Ben', on: true, voice: true });
			expect(s.session.getView().typing.c1).toEqual([{ id: 'ben', name: 'Ben', voice: true }]);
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

	describe('was der andere gelesen hat', () => {
		const ben = (peer_read_id?: number) => channel('ben', { kind: 'direct', server_id: '', peer_id: 'ben', peer_read_id });
		const readTo = () => s.session.getView().channels.find((c) => c.id === 'ben')?.peer_read_id;
		const state = async (receipts: boolean | undefined, peer?: number) => {
			const answer = { ...(await s.api.state()), channels: [ben(peer)], ...(receipts !== undefined && { receipts }) };
			s.api.state.mockResolvedValueOnce(answer);
			await s.session.retryStart();
		};

		it('kommt mit dem Stand und danach live, zurück geht es nie', async () => {
			await state(true, 2);
			expect(readTo()).toBe(2);
			s.emit({ t: 'seen', channel: 'ben', read_id: 3 });
			expect(readTo()).toBe(3);
			s.emit({ t: 'seen', channel: 'ben', read_id: 1 });
			// This answer was on its way for longer than the event
			await state(true, 2);
			expect(readTo()).toBe(3);
		});

		it('verschwindet, wenn man es ausschaltet, und kommt dann auch nicht mehr live', async () => {
			await state(true, 3);
			await state(false);
			expect(s.session.getView().showsReads).toBe(false);
			expect(readTo()).toBeUndefined();
			s.emit({ t: 'seen', channel: 'ben', read_id: 4 });
			expect(readTo()).toBeUndefined();
		});

		it('ist an, solange ein älterer Server nichts dazu sagt, und ändert am eigenen Ungelesenen nichts', async () => {
			await state(undefined);
			expect(s.session.getView().showsReads).toBe(true);
			s.emit({ t: 'seen', channel: 'ben', read_id: 9 });
			expect(s.session.getView().channels[0]).toMatchObject({ last_read_id: 3, unread: 0, peer_read_id: 9 });
		});
	});

	describe('was zuletzt gesagt wurde', () => {
		const ben = channel('ben', { kind: 'direct', server_id: '', peer_id: 'ben', last_message_at: '2026-12-27T11:00:00Z' });
		const said = () => s.session.getView().lines.ben?.body;
		beforeEach(async () => {
			s.api.lines.mockResolvedValue([{ channel_id: 'ben', rev: 3, last: { id: 3, client_id: 'client-3', author_id: 'ben', author_name: 'Ben', body: 'Vom Server', has_images: false } }]);
			s.setChannels([channel('c1'), ben]);
			await s.session.retryStart();
			await flush();
		});

		it('kommt vom Server und danach von dem, was eintrifft, ohne noch einmal zu fragen', async () => {
			expect(said()).toBe('Vom Server');
			s.emit({ t: 'message', channel: 'ben', rev: 4, message: message(4, { channel_id: 'ben', author_id: 'ben', body: 'Live' }) });
			expect(said()).toBe('Live');
			await s.session.retryStart();
			await flush();
			expect(s.api.lines).toHaveBeenCalledTimes(1);
			// Nothing about channels
			s.emit({ t: 'message', channel: 'c1', rev: 4, message: message(4) });
			expect(Object.keys(s.session.getView().lines)).toEqual(['ben']);
		});

		it('fragt nach, wenn sie gelöscht wurde, und nimmt sonst den offenen Verlauf', async () => {
			s.emit({ t: 'message', channel: 'ben', rev: 4, message: message(3, { channel_id: 'ben', deleted: true }) });
			await flush();
			expect(s.api.lines).toHaveBeenCalledTimes(2);
			s.setChannels([channel('c1'), { ...ben, rev: 4 }]);
			s.api.page.mockResolvedValueOnce({ messages: [1, 2].map((n) => message(n, { channel_id: 'ben' })), rev: 4, more_before: false, more_after: false });
			await s.session.open('ben');
			expect(said()).toBe('Nachricht 2');
			s.emit({ t: 'message', channel: 'ben', rev: 5, message: message(2, { channel_id: 'ben', deleted: true }) });
			expect(said()).toBe('Nachricht 1');
			expect(s.api.lines).toHaveBeenCalledTimes(2);
		});

		it('verschwindet mit der Unterhaltung', () => {
			s.emit({ t: 'gone', channel: 'ben' });
			expect(s.session.getView().lines).toEqual({});
		});
	});

	it('kennt die letzte Zeile auch, wenn der Verlauf vor der Liste der Kanäle da ist', async () => {
		s = setup();
		s.setChannels([channel('paar', { kind: 'direct', name: 'ben', peer_id: 'ben', last_message_at: '2026-12-30T10:00:00Z' })]);
		const answer = await s.api.state();
		let arrives = () => {};
		s.api.state.mockImplementation(() => new Promise((done) => (arrives = () => done(answer))));
		const started = s.session.start();
		await s.session.open('paar');
		expect(s.session.getView().lines).toEqual({});
		arrives();
		await started;
		expect(s.session.getView().lines.paar?.body).toBe('Nachricht 3');
	});

	describe('Gespräche', () => {
		const people = (...ids: string[]) => ids.map((id) => ({ id: `${id}-1`, user_id: id, username: id, muted: false }));
		const since = () => s.session.getView().since;
		beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
		afterEach(() => void vi.useRealTimers());

		it('weiß, seit wann sie laufen, und vergisst es danach', () => {
			s.emit({ t: 'voice', a: 'people', channel: 'c2', people: people('anna') });
			expect(since()).toEqual({});
			s.emit({ t: 'voice', a: 'people', channel: 'c2', people: people('anna', 'ben'), age_ms: 0 });
			s.emit({ t: 'voice', a: 'people', channel: 'c1', people: people('eva'), age_ms: 60_000 });
			expect(since()).toEqual({ c2: 1_000_000, c1: 940_000 });
			// Somebody mutes: the same conversation, the event took a moment
			vi.setSystemTime(1_005_000);
			s.emit({ t: 'voice', a: 'people', channel: 'c2', people: people('anna', 'ben'), age_ms: 4900 });
			expect(since().c2).toBe(1_000_000);
			s.emit({ t: 'voice', a: 'people', channel: 'c2', people: [] });
			expect(since()).toEqual({ c1: 940_000 });
		});

		it('fragt nach einer Unterbrechung den Server, wie lange sie schon dauern', async () => {
			s.api.state.mockImplementation(async () => ({ ...(await setup().api.state()), voice: { c2: people('anna') }, voice_ages: { c2: 30_000 } }));
			s.emit({ t: 'ready' });
			await vi.advanceTimersByTimeAsync(0);
			expect(since()).toEqual({ c2: 970_000 });
		});

		it('zählt einen verpassten Anruf wie eine Nachricht, alles andere vom System nicht', () => {
			const ended = { started_at: '', ended_at: '', seconds: 20, answered: false, people: [], count: 1 };
			s.emit({ t: 'message', channel: 'c2', rev: 4, message: message(4, { channel_id: 'c2', author_kind: 'system', body: 'call', call: { ...ended, answered: true } }) });
			expect(s.session.getView().channels[1].unread).toBe(0);
			s.emit({ t: 'message', channel: 'c2', rev: 5, message: message(5, { channel_id: 'c2', author_kind: 'system', body: 'call:missed', call: ended }) });
			expect(s.session.getView().channels[1].unread).toBe(1);
			// The own call that nobody has answered
			s.emit({ t: 'message', channel: 'c2', rev: 6, message: message(6, { channel_id: 'c2', author_id: 'ich', author_kind: 'system', body: 'call:missed', call: ended }) });
			expect(s.session.getView().channels[1].unread).toBe(1);
		});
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

	it('sagt weiter, ob es verschlüsseln darf und dass sich Schlüssel geändert haben', async () => {
		expect(s.session.getView().encryption).toBe(false);
		s.api.state.mockResolvedValue({ ...(await s.api.state()), encryption: true } as Awaited<ReturnType<typeof s.api.state>>);
		await s.session.retryStart();
		expect(s.session.getView().encryption).toBe(true);
		const before = s.keys.mock.calls.length;
		s.emit({ t: 'keys', user: 'ben' });
		expect(s.keys).toHaveBeenCalledTimes(before + 1);
	});

	describe('verschlüsselt', () => {
		const envelope = (ct: string) => ({ v: 1 as const, by: 1, to: 1, iv: '', ct, proof: '' });
		/** Opening takes as long as the test wants it to */
		let gates: (() => void)[];
		let locked: boolean;
		const sealer = {
			concerns: (_: unknown, messages: readonly CrewMessage[]) => messages.some((m) => m.sealed),
			open: vi.fn(async (_: unknown, messages: readonly CrewMessage[]) => {
				await new Promise<void>((resolve) => gates.push(resolve));
				return messages.map((m) => (m.sealed ? (locked ? { ...m, body: '', lock: 'device' as const } : { ...m, body: `offen: ${m.sealed.ct}`, lock: undefined }) : m));
			}),
			outdated: async (_: unknown, messages: readonly CrewMessage[]) => messages.filter((m) => m.lock),
			closes: vi.fn(async () => true),
			seal: vi.fn(async (_room: unknown, _name: string, { text, answers, files }: Letter) => envelope([text, answers, files && 'Anhänge'].filter(Boolean).join(' auf '))),
			mark: vi.fn(async (_room: unknown, _message: CrewMessage, key: string) => `mark-${key}`)
		};
		const sealed = (id: number, ct: string, more: Partial<CrewMessage> = {}) => message(id, { body: 'App neu laden', sealed: envelope(ct), ...more });
		const release = async () => {
			for (let i = 0; i < 12; i++) {
				gates.splice(0).forEach((open) => open());
				await flush();
			}
		};
		beforeEach(async () => {
			gates = [];
			locked = false;
			vi.clearAllMocks();
			s = setup(sealer);
			await s.session.start();
			const opening = s.session.open('c1');
			await release();
			await opening;
		});

		it('behält die Reihenfolge, auch wenn das Entschlüsseln dauert', async () => {
			const from = s.session.getView().log!.rev;
			s.emit({ t: 'message', channel: 'c1', rev: from + 1, message: sealed(101, 'eins', { rev: from + 1 }) });
			// Nothing to decrypt, but it still waits for the one before it
			s.emit({ t: 'message', channel: 'c1', rev: from + 2, message: message(102, { rev: from + 2, body: 'zwei' }) });
			await flush();
			expect(bodies(s.session)).not.toContain('zwei');
			await release();
			expect(bodies(s.session)?.slice(-2)).toEqual(['offen: eins', 'zwei']);
			expect(s.session.getView().log!.rev).toBe(from + 2);
		});

		it('schickt nur den Umschlag, mit der Frage, auf die es antwortet', async () => {
			s.session.send('Ja', { id: 1, client_id: 'frage', author_name: 'Ben', body: 'Kommst du?', has_images: false }, []);
			await release();
			const [, draft] = s.api.send.mock.calls.at(-1) as unknown as [string, Draft];
			expect(draft).toMatchObject({ body: '', sealed: { ct: 'Ja auf frage' } });
			expect(s.session.getView().pending).toEqual([]);
		});

		it('sucht neuere Schlüssel und versucht es einmal noch, wenn der Server sie schon kennt', async () => {
			s.api.send.mockRejectedValueOnce(new CrewError(412, 'neue Schlüssel'));
			s.session.send('Hallo', undefined, []);
			await release();
			expect([s.api.send.mock.calls.length, s.session.getView().pending.length]).toEqual([2, 0]);
			expect(s.keys).toHaveBeenCalled();
			s.api.send.mockRejectedValue(new CrewError(412, 'neue Schlüssel'));
			s.session.send('Hallo', undefined, []);
			await release();
			expect([s.api.send.mock.calls.length, s.session.getView().pending[0].state]).toEqual([4, 'failed']);
		});

		it('verschlüsselt Bilder und Dateien, bevor sie hinaufgehen, jede mit eigenem Schlüssel', async () => {
			const picture = { url: 'blob:1', width: 4, height: 3, blob: new Blob(['Bild']) };
			const file = { name: 'Plan.pdf', size: 6, blob: new Blob(['Inhalt']) };
			s.api.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
			s.session.send('Schau', undefined, [picture], [file]);
			await vi.waitFor(async () => {
				await release();
				expect(s.session.getView().pending[0]?.state).toBe('waiting');
			});
			expect([s.api.upload.mock.calls.length, s.api.uploadFile.mock.calls.length, s.api.uploadSealed.mock.calls.length]).toEqual([0, 0, 2]);
			for (const [, blob] of s.api.uploadSealed.mock.calls) expect(await blob.text()).not.toMatch(/Bild|Inhalt/);
			const letter = JSON.parse(sealer.seal.mock.calls.at(-1)![2].files!) as { id: string; key: string; name?: string; width?: number }[];
			expect(letter).toMatchObject([{ id: 'zu-1', width: 4, size: 4 }, { id: 'zu-2', name: 'Plan.pdf', size: 6 }]);
			expect(letter[0].key).not.toBe(letter[1].key);
			// They are up already, trying again only sends the message
			s.session.retry(s.session.getView().pending[0].client_id);
			await release();
			expect(s.api.uploadSealed).toHaveBeenCalledTimes(2);
			expect(s.api.send.mock.calls.at(-1)![1]).toMatchObject({ body: '', images: [], files: ['zu-1', 'zu-2'], sealed: { ct: 'Schau auf Anhänge' } });
		});

		it('lädt neu hoch, wenn die beiden inzwischen Schlüssel haben', async () => {
			sealer.closes.mockResolvedValueOnce(false);
			s.api.send.mockRejectedValueOnce(new CrewError(409, 'verschlüsselt'));
			const file = { name: 'Plan.pdf', size: 6, blob: new Blob(['Inhalt']) };
			s.session.send('Schau', undefined, [], [file]);
			await vi.waitFor(async () => {
				await release();
				expect(s.session.getView().pending[0]?.state).toBe('failed');
			});
			expect([s.api.uploadFile.mock.calls.length, s.api.uploadSealed.mock.calls.length]).toEqual([1, 0]);
			s.session.retry(s.session.getView().pending[0].client_id);
			await vi.waitFor(async () => {
				await release();
				expect(s.session.getView().pending).toEqual([]);
			});
			expect(s.api.uploadSealed).toHaveBeenCalledTimes(1);
			expect(s.api.send.mock.calls.at(-1)![1]).toMatchObject({ files: ['zu-1'] });
		});

		it('schickt nichts, was nicht verschlüsselt werden kann', async () => {
			sealer.seal.mockRejectedValueOnce(new CrewError(409, 'Ben hat neue Schlüssel.'));
			s.session.send('geheim', undefined, []);
			await release();
			expect(s.api.send).not.toHaveBeenCalled();
			expect(s.session.getView().pending[0]).toMatchObject({ state: 'failed', problem: 'Ben hat neue Schlüssel.', body: 'geheim' });
		});

		it('liest nach, was verschlossen war, sobald die Schlüssel da sind', async () => {
			locked = true;
			const rev = s.session.getView().log!.rev + 1;
			s.emit({ t: 'message', channel: 'c1', rev, message: sealed(101, 'eins', { rev }) });
			await release();
			expect(s.session.getView().log!.blocks.at(-1)!.messages.at(-1)).toMatchObject({ body: '', lock: 'device' });
			locked = false;
			s.session.reopen();
			await release();
			expect(bodies(s.session)?.at(-1)).toBe('offen: eins');
			const before = sealer.open.mock.calls.length;
			s.session.reopen();
			await release();
			expect(sealer.open.mock.calls.length).toBe(before);
		});

		it('gibt auch Änderungen und Reaktionen verschlossen heraus', async () => {
			const rev = s.session.getView().log!.rev + 1;
			s.emit({ t: 'message', channel: 'c1', rev, message: sealed(101, 'eins', { rev, author_id: 'ich' }) });
			await release();
			const mine = s.session.getView().log!.blocks.at(-1)!.messages.at(-1)!;
			const edit = s.session.edit(mine, 'zwei');
			await release();
			await edit;
			expect(s.api.edit).toHaveBeenCalledWith(101, 'zwei', expect.objectContaining({ ct: 'zwei' }));
			s.api.react.mockResolvedValueOnce(mine);
			const react = s.session.react(mine, 'heart');
			await release();
			await react;
			expect(s.api.react).toHaveBeenCalledWith(101, 'mark-heart', true);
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
