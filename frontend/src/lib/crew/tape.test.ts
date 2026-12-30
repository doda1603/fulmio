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
	const instead: (string | undefined)[] = [];
	const join = vi.fn(async (first: Blob, second: Blob) => new Blob([first, '+', second], { type: first.type }));
	const tape = createTape({ open, join, keep: (take, before) => (kept.push(take), instead.push(before?.id)), newId: () => `take-${kept.length + 1}` });
	return { tape, kept, instead, join, open, microphones, ask: () => (slow = true), allow: async () => (answer!(), await vi.advanceTimersByTimeAsync(0)) };
}

describe('Aufnahme', () => {
	it('nimmt auf, bis jemand aufhört, und behält es', async () => {
		const { tape, kept, microphones } = setup();
		await tape.start('haus');
		expect(tape.getView()).toMatchObject({ channel: 'haus', state: 'on', ms: 0 });
		await vi.advanceTimersByTimeAsync(4200);
		expect(tape.getView().ms).toBeGreaterThan(4000);
		expect(tape.getView().levels.length).toBeGreaterThan(40);
		const [take] = await tape.finish();
		expect(take).toMatchObject({ id: 'take-1', channel: 'haus', length_ms: 4200, wave: 'f'.repeat(64) });
		expect(kept).toEqual([take]);
		expect(microphones[0].finished).toBe(true);
		expect(tape.getView()).toEqual({ channel: null, state: 'idle', base: null, ms: 0, levels: [] });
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
		expect(await short.tape.finish()).toEqual([]);
		const empty = setup({ blob: new Blob([]) });
		await empty.tape.start('haus');
		await vi.advanceTimersByTimeAsync(3000);
		expect(await empty.tape.finish()).toEqual([]);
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
		const tape = createTape({ open: async () => ({ level: () => 0.05, finish: async () => new Blob(['x']), cancel: () => {} }), join: async (a) => a, keep: (t) => kept.push(t), now: () => time });
		await tape.start('haus');
		time = 5000;
		await vi.advanceTimersByTimeAsync(80);
		expect(tape.getView().levels).toHaveLength(60);
		time = 9000;
		await tape.finish();
		expect(kept[0]).toMatchObject({ length_ms: 9000, wave: 'f'.repeat(64) });
	});

	describe('weitersprechen', () => {
		async function first(s: ReturnType<typeof setup>, ms = 4000): Promise<Take> {
			await s.tape.start('haus');
			await vi.advanceTimersByTimeAsync(ms);
			return (await s.tape.finish())[0];
		}

		it('macht aus beiden eine, die an die Stelle der ersten tritt', async () => {
			const s = setup();
			const base = await first(s);
			await s.tape.start('haus', base);
			expect(s.tape.getView()).toMatchObject({ state: 'on', base, ms: 4000 });
			expect(s.tape.getView().levels.length).toBeGreaterThan(40);
			await vi.advanceTimersByTimeAsync(2000);
			expect(s.tape.getView().ms).toBeGreaterThan(5800);
			const made = await s.tape.finish();
			expect(made).toHaveLength(1);
			expect(made[0]).toMatchObject({ id: 'take-2', channel: 'haus', length_ms: 6000 });
			expect(made[0].wave).toMatch(/^[0-9a-f]{64}$/);
			expect(await made[0].blob.text()).toBe('ton+ton');
			expect(s.instead).toEqual([undefined, 'take-1']);
		});

		it('geht auch ein drittes Mal, zusammen höchstens zehn Minuten', async () => {
			const s = setup();
			let base = await first(s);
			for (const ms of [2000, 11 * 60_000]) {
				await s.tape.start('haus', base);
				await vi.advanceTimersByTimeAsync(ms);
				await s.tape.finish();
				base = s.kept.at(-1)!;
			}
			expect(s.kept.map((t) => t.length_ms)).toEqual([4000, 6000, 600_000]);
			expect(await base.blob.text()).toBe('ton+ton+ton');
		});

		it('behält beide, wenn sie nicht zusammenpassen', async () => {
			const s = setup();
			const base = await first(s);
			s.join.mockRejectedValueOnce(new Error('two different kinds of sound'));
			await s.tape.start('haus', base);
			await vi.advanceTimersByTimeAsync(2000);
			const made = await s.tape.finish();
			expect(made.map((t) => [t.id, t.length_ms])).toEqual([['take-1', 4000], ['take-2', 2000]]);
			expect(s.instead).toEqual([undefined, undefined]);
		});

		it('lässt die erste, wie sie ist, wenn nichts dazukam', async () => {
			const s = setup();
			const base = await first(s);
			await s.tape.start('haus', base);
			await vi.advanceTimersByTimeAsync(300);
			expect(await s.tape.finish()).toEqual([base]);
			await s.tape.start('haus', base);
			await vi.advanceTimersByTimeAsync(5000);
			s.tape.cancel();
			s.open.mockRejectedValueOnce(new DOMException('nein', 'NotAllowedError'));
			await expect(s.tape.start('haus', base)).rejects.toMatchObject({ name: 'NotAllowedError' });
			expect(s.kept).toEqual([base]);
			expect(s.join).not.toHaveBeenCalled();
		});
	});
});
