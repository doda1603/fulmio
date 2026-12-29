import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrewError } from './api';
import { createTalk } from './talk';

const RATE = 48_000;
const piece = (level: number) => new Float32Array(2048).fill(level);
const flush = () => vi.advanceTimersByTimeAsync(0);

function setup() {
	let onSamples: ((samples: Float32Array) => void) | null = null;
	const said: string[] = [];
	let finish: (() => void) | null = null;
	const sound = {
		capture: vi.fn(async (next: typeof onSamples) => {
			onSamples = next;
			return RATE;
		}),
		say: vi.fn((data: ArrayBuffer) => {
			said.push(new TextDecoder().decode(data));
			return new Promise<void>((done) => (finish = done));
		}),
		hush: vi.fn(() => finish?.())
	};
	const ask = vi.fn(async (_channel: string, _agent: string, _wav: Blob) => ({ run: 'r1', speaks: true }));
	const clip = vi.fn(async (id: string) => new TextEncoder().encode(id).buffer as ArrayBuffer);
	const stop = vi.fn(async () => ({}));
	const talk = createTalk({ ask, clip, stop, sound });
	/** One sentence, then silence */
	async function speak() {
		for (let i = 0; i < 40; i++) onSamples?.(piece(0.1));
		for (let i = 0; i < 40; i++) onSamples?.(piece(0.001));
		await flush();
	}
	const speech = (part: object, run = 'r1') => talk.onVoice({ t: 'voice', channel: 'c', a: 'speech', run, agent: 'assi', ...part });
	const end = async () => {
		finish?.();
		await flush();
	};
	return { talk, sound, ask, clip, stop, said, speak, speech, end, hears: () => !!onSamples };
}

describe('Reden mit einem Agenten', () => {
	let s: ReturnType<typeof setup>;
	beforeEach(async () => {
		vi.useFakeTimers();
		s = setup();
		await s.talk.start('c', 'assi');
	});
	afterEach(() => vi.useRealTimers());

	it('schickt einen Satz, spielt die Antwort der Reihe nach und hört danach wieder zu', async () => {
		await s.speak();
		expect(s.ask).toHaveBeenCalledWith('c', 'assi', expect.any(Blob));
		expect(s.talk.getView().phase).toBe('thinking');
		s.speech({ clip: 'eins' });
		s.speech({ clip: 'zwei' });
		s.speech({ last: true });
		await flush();
		expect(s.talk.getView().speaking).toEqual({ agent: 'assi', run: 'r1' });
		expect(s.said).toEqual(['eins']);
		await s.end();
		expect(s.said).toEqual(['eins', 'zwei']);
		expect(s.talk.getView().phase).toBe('thinking');
		await s.end();
		expect(s.talk.getView()).toMatchObject({ phase: 'listening', speaking: null, agent: 'assi' });
		await s.speak();
		expect(s.ask).toHaveBeenCalledTimes(2);
	});

	it('hört nichts, solange ein Agent spricht, auch wenn jemand anders ihn gefragt hat', async () => {
		s.speech({ clip: 'an ben' }, 'fremd');
		await flush();
		await s.speak();
		expect(s.ask).not.toHaveBeenCalled();
		s.speech({ last: true }, 'fremd');
		await s.end();
		await s.speak();
		expect(s.ask).toHaveBeenCalledTimes(1);
	});

	it('lässt sich unterbrechen und sagt es dem Server', async () => {
		await s.speak();
		s.speech({ clip: 'eins' });
		s.speech({ clip: 'zwei' });
		await flush();
		s.talk.interrupt();
		await flush();
		expect(s.said).toEqual(['eins']);
		expect(s.stop).toHaveBeenCalledWith('c', 'r1');
		expect(s.talk.getView()).toMatchObject({ phase: 'listening', speaking: null });
	});

	it('verstummt, wenn ein anderer ihn unterbricht', async () => {
		s.speech({ clip: 'eins' }, 'fremd');
		s.speech({ clip: 'zwei' }, 'fremd');
		await flush();
		s.talk.onVoice({ t: 'voice', channel: 'c', a: 'hush', run: 'fremd' });
		await flush();
		expect(s.said).toEqual(['eins']);
		expect(s.talk.getView().speaking).toBeNull();
	});

	it('fragt nach, wenn nichts zu verstehen war, und hört bei allem anderen auf', async () => {
		s.ask.mockRejectedValueOnce(new CrewError(422, 'Das war nicht zu verstehen.'));
		await s.speak();
		expect(s.talk.getView()).toMatchObject({ phase: 'listening', problem: 'Das war nicht zu verstehen.' });
		s.ask.mockRejectedValueOnce(new CrewError(409, 'Dein Tagesbudget für Agenten ist aufgebraucht.'));
		await s.speak();
		expect(s.talk.getView()).toMatchObject({ phase: 'off', agent: null, problem: 'Dein Tagesbudget für Agenten ist aufgebraucht.' });
		expect(s.hears()).toBe(false);
	});

	it('gibt das Mikrofon nach einer Weile ohne Worte zurück', async () => {
		await vi.advanceTimersByTimeAsync(26_000);
		expect(s.talk.getView().phase).toBe('off');
		expect(s.hears()).toBe(false);
	});

	it('hört auf, wenn das Mikrofon stumm ist, und schweigt nach dem Auflegen', async () => {
		s.speech({ clip: 'eins' });
		await flush();
		s.talk.quiet(false);
		expect(s.talk.getView()).toMatchObject({ phase: 'off', speaking: { run: 'r1' } });
		s.talk.quiet(true);
		await flush();
		expect(s.talk.getView().speaking).toBeNull();
		expect(s.sound.hush).toHaveBeenCalled();
	});

	it('hört weiter zu, wenn ein Agent ohne Stimme fertig ist oder die Stimme ausfällt', async () => {
		s.ask.mockResolvedValueOnce({ run: 'r2', speaks: false });
		await s.speak();
		s.talk.onRun({ t: 'agent', channel: 'c', run: 'r2', agent: 'assi', state: 'done' });
		expect(s.talk.getView().phase).toBe('listening');
		await s.speak();
		s.speech({ last: true, problem: 'Die Stimme ist gerade nicht zu erreichen.' });
		await flush();
		expect(s.talk.getView()).toMatchObject({ phase: 'listening', problem: 'Die Stimme ist gerade nicht zu erreichen.' });
	});

	it('wartet nicht ewig auf einen Satz, der nie kommt', async () => {
		s.speech({ clip: 'eins' }, 'fremd');
		await flush();
		await s.end();
		expect(s.talk.getView().speaking).not.toBeNull();
		await vi.advanceTimersByTimeAsync(26_000);
		expect(s.talk.getView().speaking).toBeNull();
	});
});
