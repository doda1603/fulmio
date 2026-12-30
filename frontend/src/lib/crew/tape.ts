import { recordingName } from './attached';
import type { Microphone } from './microphone';
import { levelsOf, MAX_RECORDING_MS, MIN_RECORDING_MS, waveOf, type Take } from './recording';

/** Records one voice message at a time, without a surface. */

const TICK_MS = 80;
/** Moments kept for the picture that runs along */
const SHOWN = 60;

export interface TapeView {
	/** Channel the voice message is for */
	channel: string | null;
	/** `starting` lasts until the browser has asked for the microphone */
	state: 'idle' | 'starting' | 'on';
	/** Somebody goes on with this one */
	base: Take | null;
	/** How long it is altogether */
	ms: number;
	/** How loud the last moments were, the newest at the end */
	levels: readonly number[];
}

export interface TapeDeps {
	open: (onLost: () => void) => Promise<Microphone>;
	/** Whatever ends a recording, what there is of it is kept and can still be sent. `instead`: it holds that one too, from its beginning. */
	keep: (take: Take, instead?: Take) => void;
	/** Makes one of two, fails if they do not fit together */
	join: (first: Blob, second: Blob) => Promise<Blob>;
	newId?: () => string;
	now?: () => number;
}

const IDLE: TapeView = { channel: null, state: 'idle', base: null, ms: 0, levels: [] };

export function createTape({ open, keep, join, newId = () => crypto.randomUUID(), now = () => performance.now() }: TapeDeps) {
	let view = IDLE;
	const listeners = new Set<() => void>();
	/** Counts recordings, the microphone may only be there once nobody wants it any more */
	let round = 0;
	let microphone: Microphone | null = null;
	let levels: number[] = [];
	let began = 0;
	let timer: ReturnType<typeof setInterval> | undefined;
	let ending: Promise<readonly Take[]> | null = null;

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

	/**
	 * What became of it. With `base` they are one, or two if they do not fit together: with other
	 * headphones, say. Nothing somebody has said is lost.
	 */
	async function made(channel: string, blob: Blob, length: number, base: Take | null): Promise<readonly Take[]> {
		const take = (part: Pick<Take, 'blob' | 'length_ms'>, heard: readonly number[]): Take => ({ id: newId(), channel, name: recordingName(blob.type), ...part, ...waveOf(heard) });
		if (!base) {
			const whole = take({ blob, length_ms: length }, levels);
			keep(whole);
			return [whole];
		}
		try {
			const whole = take({ blob: await join(base.blob, blob), length_ms: length }, levels);
			keep(whole, base);
			return [whole];
		} catch {
			const rest = take({ blob, length_ms: length - base.length_ms }, levels.slice(Math.floor(base.length_ms / TICK_MS)));
			keep(rest);
			return [base, rest];
		}
	}

	/** Ends the recording and gives back what there is now, nothing if it was only a moment. */
	function finish(): Promise<readonly Take[]> {
		if (ending) return ending;
		const { channel, base } = view;
		const before = base ? [base] : [];
		if (!microphone || !channel) {
			if (view.state !== 'idle') reset();
			return Promise.resolve(before);
		}
		clearInterval(timer);
		const length = Math.min(Math.round(now() - began), MAX_RECORDING_MS);
		ending = microphone
			.finish()
			.catch(() => null)
			.then((blob) => (blob?.size && length - (base?.length_ms ?? 0) >= MIN_RECORDING_MS ? made(channel, blob, length, base) : before))
			.then((takes) => {
				ending = null;
				reset();
				return takes;
			});
		return ending;
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		/** Has to run in the tap itself, otherwise a phone does not ask for the microphone. Fails with what the browser says. `base`: goes on with that one. */
		async start(channel: string, base: Take | null = null): Promise<void> {
			if (view.state !== 'idle') return;
			const mine = ++round;
			levels = base ? levelsOf(base, TICK_MS) : [];
			const ms = base?.length_ms ?? 0;
			set({ channel, state: 'starting', base, ms, levels: levels.slice(-SHOWN) });
			try {
				const opened = await open(() => void (mine === round && finish()));
				if (mine !== round) return opened.cancel();
				microphone = opened;
			} catch (error) {
				if (mine !== round) return;
				reset();
				throw error;
			}
			began = now() - ms;
			timer = setInterval(tick, TICK_MS);
			set({ ...view, state: 'on' });
		},

		finish,

		/** Throws away what was said since the start. */
		cancel() {
			if (view.state === 'idle' || ending) return;
			const old = microphone;
			reset();
			old?.cancel();
		}
	};
}

export type Tape = ReturnType<typeof createTape>;
