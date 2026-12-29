import { t } from '@lingui/core/macro';
import { CrewError, problemOf } from './api';
import { createRecorder, toWav, type Recorder } from './recorder';
import type { AgentEvent } from './runs';
import type { CallSound } from './sound';
import type { VoiceEvent } from './types';

export type TalkPhase = 'off' | 'listening' | 'hearing' | 'sending' | 'thinking';

export interface TalkView {
	/** Agent this device talks to. Only then its microphone is written down. */
	agent: string | null;
	phase: TalkPhase;
	/** Agent that speaks right now, whoever has asked it */
	speaking: { agent: string; run: string } | null;
	problem: string | null;
}

export interface TalkDeps {
	ask: (channel: string, agent: string, wav: Blob) => Promise<{ run: string; speaks: boolean }>;
	clip: (id: string) => Promise<ArrayBuffer>;
	/** Ends what an agent is doing in a channel, for everybody */
	stop: (channel: string, run: string) => Promise<unknown>;
	sound: Pick<CallSound, 'capture' | 'say' | 'hush'>;
}

interface Speech {
	run: string;
	agent: string;
	parts: Promise<ArrayBuffer | null>[];
	last: boolean;
	dropped: boolean;
	wake: () => void;
}

/** Without a word for this long the agent no longer listens */
const IDLE_MS = 25_000;
/** An answer that does not come */
const ANSWER_MS = 75_000;
/** The next sentence of an answer that has begun */
const SENTENCE_MS = 25_000;

const OFF: Pick<TalkView, 'agent' | 'phase'> = { agent: null, phase: 'off' };

/**
 * Talking to an agent. It hears only what this device says after somebody chose it, and only
 * while it does not speak itself. Its answers are played on every device of the conversation.
 */
export function createTalk({ ask, clip, stop, sound }: TalkDeps) {
	let view: TalkView = { ...OFF, speaking: null, problem: null };
	let channel = '';
	let recorder: Recorder | null = null;
	let rate = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	/** Run that answers this device, and whether the answer is spoken */
	let awaited: { run: string; speaks: boolean } | null = null;
	/** Counts talks: a late answer must not wake one that is over */
	let round = 0;
	const queue: Speech[] = [];
	let playing = false;
	const listeners = new Set<() => void>();

	function set(change: Partial<TalkView>) {
		view = { ...view, ...change };
		for (const listener of listeners) listener();
	}

	function after(ms: number, action: () => void) {
		clearTimeout(timer);
		timer = setTimeout(action, ms);
	}

	// ---- Hearing

	function listen(problem: string | null = null) {
		awaited = null;
		recorder?.reset();
		set({ phase: 'listening', problem });
		after(IDLE_MS, () => end());
	}

	function onSamples(samples: Float32Array) {
		// While an agent speaks, the microphone would hear it too
		if (!recorder || view.speaking || (view.phase !== 'listening' && view.phase !== 'hearing')) return;
		const whole = recorder.feed(samples);
		if (whole) {
			void send(whole);
			return;
		}
		const speaking = recorder.speaking();
		if (speaking && view.phase === 'listening') {
			clearTimeout(timer);
			set({ phase: 'hearing', problem: null });
		} else if (!speaking && view.phase === 'hearing') listen();
	}

	async function send(samples: Float32Array) {
		const mine = round;
		const agent = view.agent;
		if (!agent) return;
		clearTimeout(timer);
		set({ phase: 'sending' });
		try {
			const asked = await ask(channel, agent, toWav(samples, rate));
			if (mine !== round) return;
			awaited = asked;
			set({ phase: 'thinking' });
			after(ANSWER_MS, () => listen());
		} catch (error) {
			if (mine !== round) return;
			// Something that was not understood may be said again, everything else has to be solved first
			if (error instanceof CrewError && error.status === 422) listen(error.message);
			else end(problemOf(error));
		}
	}

	function end(problem: string | null = null) {
		round++;
		clearTimeout(timer);
		awaited = null;
		recorder = null;
		sound.capture(null);
		if (view.phase !== 'off' || problem) set({ ...OFF, problem });
	}

	// ---- Speaking

	function drop(speech: Speech) {
		speech.dropped = true;
		speech.wake();
	}

	async function play() {
		if (playing) return;
		playing = true;
		for (let speech = queue[0]; speech; speech = queue[0]) {
			for (let i = 0; !speech.dropped; ) {
				const part = speech.parts[i];
				if (part) {
					i++;
					const data = await part;
					if (!data || speech.dropped) continue;
					if (view.speaking?.run !== speech.run) {
						recorder?.reset();
						set({ speaking: { agent: speech.agent, run: speech.run } });
					}
					await sound.say(data).catch(() => {});
				} else if (speech.last) break;
				else {
					const late = setTimeout(() => drop(speech), SENTENCE_MS);
					await new Promise<void>((done) => (speech.wake = done));
					clearTimeout(late);
				}
			}
			queue.shift();
			if (view.speaking) set({ speaking: null });
			if (awaited?.run === speech.run) listen(view.problem);
			else if (view.phase === 'listening') after(IDLE_MS, () => end());
		}
		playing = false;
	}

	function hush(run: string) {
		for (const speech of queue) if (!run || speech.run === run) drop(speech);
		if (!run || view.speaking?.run === run) sound.hush();
	}

	function onSpeech(event: Extract<VoiceEvent, { a: 'speech' }>) {
		channel = event.channel;
		let speech = queue.find((s) => s.run === event.run);
		if (!speech) {
			speech = { run: event.run, agent: event.agent, parts: [], last: false, dropped: false, wake: () => {} };
			queue.push(speech);
		}
		// Loads ahead while the sentence before is still being said
		if (event.clip) speech.parts.push(clip(event.clip).catch(() => null));
		if (event.last) speech.last = true;
		if (event.problem) set({ problem: event.problem });
		speech.wake();
		void play();
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		async start(inChannel: string, agent: string) {
			end();
			const mine = round;
			channel = inChannel;
			set({ agent, phase: 'listening', problem: null });
			try {
				rate = await sound.capture(onSamples);
			} catch {
				if (mine === round) end(t`Dein Browser gibt den Ton nicht zum Aufnehmen heraus.`);
				return;
			}
			if (mine !== round) {
				if (!view.agent) sound.capture(null);
				return;
			}
			recorder = createRecorder(rate);
			listen();
		},

		end: () => end(),

		/** Interrupts an agent, on all devices. */
		interrupt() {
			const run = view.speaking?.run ?? awaited?.run;
			if (!run) return;
			hush(run);
			if (awaited?.run === run) listen();
			void stop(channel, run).catch(() => {});
		},

		onVoice(event: VoiceEvent) {
			if (event.a === 'speech') onSpeech(event);
			else if (event.a === 'hush') hush(event.run);
		},

		onRun(event: AgentEvent) {
			if (event.run !== awaited?.run) return;
			if (event.state === 'failed') end();
			else if (event.state === 'stopped' || (event.state === 'done' && !awaited.speaks)) listen();
		},

		/** The conversation is over, or its microphone is off. */
		quiet(everything: boolean) {
			if (view.phase !== 'off') end();
			if (everything) hush('');
		}
	};
}

export type Talk = ReturnType<typeof createTalk>;
