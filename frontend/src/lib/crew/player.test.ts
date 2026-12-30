import { describe, expect, it, vi } from 'vitest';
import { createPlayer, trackOf, Unplayable, type Track } from './player';
import type { SpeakerEvents } from './speaker';
import { message } from './testData';

const track = (id: string, part: Partial<Track> = {}): Track => ({ id, channel: 'haus', message: Number(id.slice(1)), author: 'Ben', length_ms: 10_000, ...part });
const flush = () => new Promise((done) => setTimeout(done, 0));

function setup(queue: Track[] = []) {
	const did: string[] = [];
	let events!: SpeakerEvents;
	let place = 0;
	const load = vi.fn(async (t: Track) => new Blob([t.id]));
	const play = vi.fn(async (blob: Blob, from: number, rate: number) => {
		did.push(`play ${await blob.text()} ${from} ${rate}×`);
		return true;
	});
	const heard = vi.fn();
	const write = vi.fn();
	const player = createPlayer({
		load,
		heard,
		next: (after) => queue[queue.findIndex((t) => t.id === after.id) + 1] ?? null,
		speaker: (given) => {
			events = given;
			return { prime: () => did.push('prime'), play, pause: () => did.push('pause'), resume: () => did.push('resume'), seek: (ms) => did.push(`seek ${ms}`), rate: (r) => did.push(`rate ${r}`), place: () => place, stop: () => did.push('stop') };
		},
		rate: { read: () => 1.5, write }
	});
	return { player, did, load, play, heard, write, events, at: (ms: number) => (place = ms), state: () => [player.getView().track?.id ?? null, player.getView().state] };
}

describe('Abspieler', () => {
	it('beginnt im Tippen selbst, lädt und spielt im gemerkten Tempo', async () => {
		const { player, did, heard, state } = setup();
		player.toggle(track('a1'));
		// Without that a phone refuses to play what is loaded later
		expect(did).toEqual(['stop', 'prime']);
		expect(state()).toEqual(['a1', 'loading']);
		await flush();
		expect(did.at(-1)).toBe('play a1 0 1.5×');
		expect(state()).toEqual(['a1', 'playing']);
		expect(heard).toHaveBeenCalledExactlyOnceWith(track('a1'));
	});

	it('hält an und spielt an derselben Stelle weiter', async () => {
		const { player, did, state } = setup();
		player.toggle(track('a1'));
		await flush();
		player.toggle(track('a1'));
		expect([did.at(-1), ...state()]).toEqual(['pause', 'a1', 'paused']);
		player.toggle(track('a1'));
		expect([did.at(-1), ...state()]).toEqual(['resume', 'a1', 'playing']);
	});

	it('spielt danach die nächste ungehörte und lädt sie schon vorher', async () => {
		const queue = [track('a1'), track('a2')];
		const { player, did, load, heard, events, state } = setup(queue);
		player.toggle(queue[0]);
		await flush();
		expect(load.mock.calls.map(([t]) => t.id)).toEqual(['a1', 'a2']);
		events.onEnd();
		await flush();
		expect(state()).toEqual(['a2', 'playing']);
		expect(did.filter((d) => d === 'prime')).toHaveLength(1);
		// Nobody has said that it is on screen
		expect(player.getView().seen).toBe(false);
		events.onEnd();
		expect(state()).toEqual([null, 'paused']);
		expect(heard.mock.calls.map(([t]) => t.id)).toEqual(['a1', 'a2']);
	});

	it('spielt nicht los, wenn inzwischen etwas anderes dran ist', async () => {
		const { player, load, play, state } = setup();
		let late = (_: Blob) => {};
		load.mockImplementationOnce(() => new Promise((done) => (late = done)));
		player.toggle(track('a1'));
		player.toggle(track('a2'));
		await flush();
		late(new Blob(['a1']));
		await flush();
		expect(play).toHaveBeenCalledTimes(1);
		expect(state()).toEqual(['a2', 'playing']);
	});

	it('bricht ab, wenn jemand beim Laden noch einmal tippt', async () => {
		const { player, play, heard, state } = setup();
		player.toggle(track('a1'));
		player.toggle(track('a1'));
		await flush();
		expect(state()).toEqual([null, 'paused']);
		expect([play.mock.calls.length, heard.mock.calls.length]).toEqual([0, 0]);
	});

	it('springt an eine Stelle, auch wenn noch nichts läuft', async () => {
		const { player, did } = setup();
		player.seek(track('a1'), 4000);
		await flush();
		expect(did.at(-1)).toBe('play a1 4000 1.5×');
		player.seek(track('a1'), 99_000);
		expect(did.at(-1)).toBe('seek 9900');
		player.seek(track('a1'), -5);
		expect(did.at(-1)).toBe('seek 0');
	});

	it('merkt sich das Tempo', async () => {
		const { player, did, write } = setup();
		player.faster();
		player.faster();
		expect(did).toEqual(['rate 2', 'rate 1']);
		expect(write.mock.calls).toEqual([[2], [1]]);
	});

	it('sagt, warum es nicht geht, und zählt es nicht als gehört', async () => {
		const { player, load, play, heard, state } = setup();
		load.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		player.toggle(track('a1'));
		await flush();
		expect(player.getView().problem).toEqual({ id: 'a1', text: 'Keine Verbindung. Bitte später noch einmal.' });
		expect(state()).toEqual([null, 'paused']);
		play.mockRejectedValueOnce(new Unplayable());
		player.toggle(track('a1'));
		expect(player.getView().problem).toBeNull();
		await flush();
		expect(player.getView().problem?.text).toMatch(/kann die Aufnahme nicht abspielen/);
		expect(heard).not.toHaveBeenCalled();
	});

	it('wartet auf einen zweiten Tipp, wenn das Gerät das erste Mal nicht spielen lässt', async () => {
		const { player, play, did, heard, state } = setup();
		play.mockResolvedValueOnce(false);
		player.seek(track('a1'), 3000);
		await flush();
		expect(state()).toEqual(['a1', 'paused']);
		expect(heard).not.toHaveBeenCalled();
		player.toggle(track('a1'));
		expect([did.at(-1), ...state()]).toEqual(['resume', 'a1', 'playing']);
		expect(heard).toHaveBeenCalledOnce();
	});

	it('folgt dem System: angehalten von einem Anruf, weiter über den Kopfhörer', async () => {
		const { player, events, state } = setup();
		player.toggle(track('a1'));
		// What was stopped before it is loaded says so too, that means nothing
		events.onPause();
		expect(state()).toEqual(['a1', 'loading']);
		await flush();
		events.onPause();
		expect(state()).toEqual(['a1', 'paused']);
		events.onResume();
		expect(state()).toEqual(['a1', 'playing']);
	});

	it('spielt eine Aufnahme vor dem Senden, ohne zu laden', async () => {
		const { player, load, did } = setup();
		player.toggle(track('d0', { message: 0, blob: new Blob(['entwurf']) }));
		await flush();
		expect(load).not.toHaveBeenCalled();
		expect(did.at(-1)).toBe('play entwurf 0 1.5×');
	});

	it('findet die Aufnahme in einer Nachricht, solange es sie gibt', () => {
		const file = { id: 'f', name: 'a.m4a', mime: '', size: 9, length_ms: 4000, wave: '' };
		expect(trackOf(message(7, { files: [file] }))).toMatchObject({ id: 'f', message: 7, length_ms: 4000, file });
		expect(trackOf(message(7, { files: [{ ...file, gone: 'expired' }] }))).toBeNull();
		expect(trackOf(message(7, { files: [{ ...file, length_ms: undefined }] }))).toBeNull();
		expect(trackOf(message(7))).toBeNull();
	});
});
