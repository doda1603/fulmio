import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Take } from './recording';
import { createTape } from './tape';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup({ blob = new Blob(['ton'], { type: 'audio/mp4' }) } = {}) {
	const kept: Take[] = [];
	const microphones: { lose: () => void; cancelled: boolean; finished: boolean; level: number }[] = [];
	let answer: (() => void) | null = null;
	let slow = false;
	const open = vi.fn(async (onLost: () => void) => {
		if (slow) await new Promise<void>((done) => (answer = done));
		const state = { lose: onLost, cancelled: false, finished: false, level: 0.05 };
		microphones.push(state);
		return {
			level: () => state.level,
			finish: async () => {
				state.finished = true;
				return blob;
			},
			cancel: () => void (state.cancelled = true)
		};
	});
	const tape = createTape({ open, keep: (take) => kept.push(take), newId: () => `take-${kept.length + 1}` });
	return { tape, kept, open, microphones, ask: () => (slow = true), allow: async () => (answer!(), await vi.advanceTimersByTimeAsync(0)) };
}

describe('Aufnahme', () => {
	it('nimmt auf, bis jemand aufhört, und behält es', async () => {
		const { tape, kept, microphones } = setup();
		await tape.start('haus');
		expect(tape.getView()).toMatchObject({ channel: 'haus', state: 'on', ms: 0 });
		await vi.advanceTimersByTimeAsync(4200);
		expect(tape.getView().ms).toBeGreaterThan(4000);
		expect(tape.getView().levels.length).toBeGreaterThan(40);
		const take = await tape.finish();
		expect(take).toMatchObject({ id: 'take-1', channel: 'haus', length_ms: 4200, wave: 'f'.repeat(64) });
		expect(kept).toEqual([take]);
		expect(microphones[0].finished).toBe(true);
		expect(tape.getView()).toEqual({ channel: null, state: 'idle', ms: 0, levels: [] });
	});

	it('endet nach zehn Minuten von selbst und wirft nichts weg', async () => {
		const { tape, kept } = setup();
		await tape.start('haus');
		await vi.advanceTimersByTimeAsync(11 * 60_000);
		expect(kept.map((t) => t.length_ms)).toEqual([600_000]);
		expect(tape.getView().state).toBe('idle');
	});

	it('behält, was da ist, wenn das System das Mikrofon wegnimmt', async () => {
		const { tape, kept, microphones } = setup();
		await tape.start('haus');
		await vi.advanceTimersByTimeAsync(3000);
		microphones[0].lose();
		microphones[0].lose();
		await vi.advanceTimersByTimeAsync(0);
		expect(kept).toHaveLength(1);
	});

	it('vergisst, was nur ein Moment war oder leer ist', async () => {
		const short = setup();
		await short.tape.start('haus');
		await vi.advanceTimersByTimeAsync(300);
		expect(await short.tape.finish()).toBeNull();
		const empty = setup({ blob: new Blob([]) });
		await empty.tape.start('haus');
		await vi.advanceTimersByTimeAsync(3000);
		expect(await empty.tape.finish()).toBeNull();
		expect([...short.kept, ...empty.kept]).toEqual([]);
		expect(empty.tape.getView().state).toBe('idle');
	});

	it('verwirft auf Wunsch und nimmt danach neu auf', async () => {
		const { tape, kept, microphones } = setup();
		await tape.start('haus');
		await vi.advanceTimersByTimeAsync(3000);
		tape.cancel();
		expect(microphones[0].cancelled).toBe(true);
		await tape.start('garten');
		await vi.advanceTimersByTimeAsync(1000);
		await tape.finish();
		expect(kept.map((t) => t.channel)).toEqual(['garten']);
		// The levels of the one before are not in it
		expect(kept[0].length_ms).toBe(1000);
	});

	it('lässt das Mikrofon wieder los, wenn die Erlaubnis zu spät kommt', async () => {
		const { tape, kept, microphones, ask, allow } = setup();
		ask();
		const started = tape.start('haus');
		expect(tape.getView().state).toBe('starting');
		await tape.finish();
		expect(tape.getView().state).toBe('idle');
		await allow();
		await started;
		expect(microphones[0].cancelled).toBe(true);
		expect(tape.getView().state).toBe('idle');
		expect(kept).toEqual([]);
	});

	it('sagt, warum es nicht geht, und ist wieder bereit', async () => {
		const { tape, open } = setup();
		open.mockRejectedValueOnce(new DOMException('nein', 'NotAllowedError'));
		await expect(tape.start('haus')).rejects.toMatchObject({ name: 'NotAllowedError' });
		await tape.start('haus');
		expect(tape.getView().state).toBe('on');
		// One at a time
		await tape.start('garten');
		expect([open.mock.calls.length, tape.getView().channel]).toEqual([2, 'haus']);
	});

	it('beendet nur einmal, auch wenn zwei es zugleich wollen', async () => {
		const { tape, kept } = setup();
		await tape.start('haus');
		await vi.advanceTimersByTimeAsync(2000);
		const [a, b] = await Promise.all([tape.finish(), tape.finish()]);
		expect(a).toBe(b);
		expect(kept).toHaveLength(1);
	});

	it('füllt den Verlauf auf, wenn die Seite seltener drankommt', async () => {
		let time = 0;
		const kept: Take[] = [];
		const tape = createTape({ open: async () => ({ level: () => 0.05, finish: async () => new Blob(['x']), cancel: () => {} }), keep: (t) => kept.push(t), now: () => time });
		await tape.start('haus');
		time = 5000;
		await vi.advanceTimersByTimeAsync(80);
		expect(tape.getView().levels).toHaveLength(60);
		time = 9000;
		await tape.finish();
		expect(kept[0]).toMatchObject({ length_ms: 9000, wave: 'f'.repeat(64) });
	});
});
