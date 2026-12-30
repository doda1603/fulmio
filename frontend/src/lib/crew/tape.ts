import { recordingName } from './attached';
import type { Microphone } from './microphone';
import { MAX_RECORDING_MS, MIN_RECORDING_MS, waveOf, type Take } from './recording';

/** Records one voice message at a time, without a surface. */

const TICK_MS = 80;
/** Moments kept for the picture that runs along */
const SHOWN = 60;

export interface TapeView {
	/** Channel the voice message is for */
	channel: string | null;
	/** `starting` lasts until the browser has asked for the microphone */
	state: 'idle' | 'starting' | 'on';
	ms: number;
	/** How loud the last moments were, the newest at the end */
	levels: readonly number[];
}

export interface TapeDeps {
	open: (onLost: () => void) => Promise<Microphone>;
	/** Whatever ends a recording, what there is of it is kept and can still be sent */
	keep: (take: Take) => void;
	newId?: () => string;
	now?: () => number;
}

const IDLE: TapeView = { channel: null, state: 'idle', ms: 0, levels: [] };

export function createTape({ open, keep, newId = () => crypto.randomUUID(), now = () => performance.now() }: TapeDeps) {
	let view = IDLE;
	const listeners = new Set<() => void>();
	/** Counts recordings, the microphone may only be there once nobody wants it any more */
	let round = 0;
	let microphone: Microphone | null = null;
	let levels: number[] = [];
	let began = 0;
	let timer: ReturnType<typeof setInterval> | undefined;
	let ending: Promise<Take | null> | null = null;

	function set(next: TapeView) {
		view = next;
		for (const listener of listeners) listener();
	}

	function tick() {
		const ms = Math.min(now() - began, MAX_RECORDING_MS);
		const level = microphone!.level();
		// A page nobody looks at gets fewer ticks, the wave still has to fit the time
		while (levels.length * TICK_MS < ms) levels.push(level);
		if (ms >= MAX_RECORDING_MS) void finish();
		else set({ ...view, ms, levels: levels.slice(-SHOWN) });
	}

	function reset() {
		clearInterval(timer);
		round++;
		microphone = null;
		set(IDLE);
	}

	/** Ends the recording and gives it back, null if there is none or it was only a moment. */
	function finish(): Promise<Take | null> {
		if (ending) return ending;
		const { channel } = view;
		if (!microphone || !channel) {
			if (view.state !== 'idle') reset();
			return Promise.resolve(null);
		}
		clearInterval(timer);
		const length = Math.min(Math.round(now() - began), MAX_RECORDING_MS);
		const wave = waveOf(levels);
		ending = microphone
			.finish()
			.catch(() => null)
			.then((blob) => {
				const take = blob?.size && length >= MIN_RECORDING_MS ? { id: newId(), channel, name: recordingName(blob.type), length_ms: length, wave, blob } : null;
				ending = null;
				if (take) keep(take);
				reset();
				return take;
			});
		return ending;
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		/** Has to run in the tap itself, otherwise a phone does not ask for the microphone. Fails with what the browser says. */
		async start(channel: string): Promise<void> {
			if (view.state !== 'idle') return;
			const mine = ++round;
			levels = [];
			set({ ...IDLE, channel, state: 'starting' });
			try {
				const opened = await open(() => void (mine === round && finish()));
				if (mine !== round) return opened.cancel();
				microphone = opened;
			} catch (error) {
				if (mine !== round) return;
				reset();
				throw error;
			}
			began = now();
			timer = setInterval(tick, TICK_MS);
			set({ ...view, state: 'on' });
		},

		finish,

		/** Throws it away. */
		cancel() {
			if (view.state === 'idle' || ending) return;
			const old = microphone;
			reset();
			old?.cancel();
		}
	};
}

export type Tape = ReturnType<typeof createTape>;
