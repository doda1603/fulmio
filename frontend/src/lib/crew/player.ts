import { t } from '@lingui/core/macro';
import { problemOf } from './api';
import type { Speaker, SpeakerEvents } from './speaker';
import { isRecording, type Take } from './recording';
import type { CrewFile, CrewMessage } from './types';

/**
 * Plays voice messages, one at a time and without a surface. The list takes messages away that
 * are far from the screen, the sound has to go on.
 */

export interface Track {
	/** Of the file, or of a recording that is not sent yet */
	id: string;
	channel: string;
	/** Its message, 0 before it is sent */
	message: number;
	author: string;
	length_ms: number;
	file?: CrewFile;
	/** Before it is sent it is only here */
	blob?: Blob;
}

export const recordingIn = (message: CrewMessage) => message.files?.find((file) => isRecording(file) && !file.gone);

/** The voice message in a message, null without one. */
export function trackOf(message: CrewMessage): Track | null {
	const file = recordingIn(message);
	return file ? { id: file.id, channel: message.channel_id, message: message.id, author: message.author_name, length_ms: file.length_ms!, file } : null;
}

/** One that is not sent yet */
export const draftTrack = ({ id, channel, length_ms, blob }: Pick<Take, 'id' | 'channel' | 'length_ms' | 'blob'>): Track => ({ id, channel, message: 0, author: '', length_ms, blob });

export interface PlayerView {
	track: Track | null;
	state: 'loading' | 'playing' | 'paused';
	/** Comes a few times a second, for the picture there is place() */
	ms: number;
	rate: number;
	/** Whether the message is on screen. Where it is not, a bar above the messages stands in for it. */
	seen: boolean;
	problem: { id: string; text: string } | null;
}

export const RATES = [1, 1.5, 2] as const;

export interface PlayerDeps {
	load: (track: Track) => Promise<Blob>;
	/** What goes on by itself after it */
	next: (track: Track) => Track | null;
	/** Somebody listens to it */
	heard: (track: Track) => void;
	speaker: (events: SpeakerEvents) => Speaker;
	/** How fast, remembered on this device */
	rate: { read: () => number; write: (rate: number) => void };
}

const UNPLAYABLE = t`Dieses Gerät kann die Aufnahme nicht abspielen. Sichern geht trotzdem.`;

export function createPlayer({ load, next, heard, speaker: make, rate }: PlayerDeps) {
	const known = rate.read();
	let view: PlayerView = { track: null, state: 'paused', ms: 0, rate: RATES.find((r) => r === known) ?? 1, seen: true, problem: null };
	const listeners = new Set<() => void>();
	/** Counts what was started, a slow download must not play over what came after it */
	let round = 0;
	const speaker = make({
		onEnd() {
			const { track } = view;
			const following = track && next(track);
			if (following) void begin(following, 0, false);
			else stop();
		},
		// The system does that too: a call, another app, unplugged headphones, the buttons on them
		onPause: () => view.state === 'playing' && set({ state: 'paused' }),
		onResume: () => view.track && view.state === 'paused' && set({ state: 'playing' }),
		onTime: (ms) => view.state !== 'loading' && set({ ms })
	});

	function set(change: Partial<PlayerView>) {
		view = { ...view, ...change };
		for (const listener of listeners) listener();
	}

	function stop() {
		round++;
		speaker.stop();
		if (view.track) set({ track: null, state: 'paused', ms: 0 });
	}

	/** `tapped`: somebody has asked for this one, it did not follow by itself */
	async function begin(track: Track, from: number, tapped: boolean): Promise<void> {
		const mine = ++round;
		speaker.stop();
		set({ track, state: 'loading', ms: from, seen: tapped, problem: null });
		// A phone only lets a sound begin in the tap itself, by the time it is loaded that is long over
		if (tapped) speaker.prime();
		try {
			const blob = track.blob ?? (await load(track));
			if (mine !== round) return;
			const playing = await speaker.play(blob, from, view.rate);
			if (mine !== round) return;
			set({ state: playing ? 'playing' : 'paused' });
			// After a drag an iPhone wants a tap first, until then nobody has heard anything
			if (playing) heard(track);
		} catch (error) {
			if (mine !== round) return;
			stop();
			set({ problem: { id: track.id, text: error instanceof Unplayable ? UNPLAYABLE : problemOf(error) } });
			return;
		}
		// So that there is no gap between two of them
		const following = next(track);
		if (following) load(following).catch(() => {});
	}

	function pause() {
		if (view.state === 'loading') return stop();
		if (view.state !== 'playing') return;
		set({ state: 'paused' });
		speaker.pause();
	}

	return {
		getView: () => view,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},

		/** Has to run in the tap itself. */
		toggle(track: Track) {
			if (view.track?.id !== track.id) return void begin(track, 0, true);
			if (view.state !== 'paused') return pause();
			set({ state: 'playing' });
			speaker.resume();
			heard(track);
		},

		/** Goes to a place in it, also in one that does not play yet. */
		seek(track: Track, ms: number) {
			const to = Math.max(0, Math.min(ms, track.length_ms - 100));
			if (view.track?.id !== track.id) return void begin(track, to, true);
			if (view.state === 'loading') return;
			speaker.seek(to);
			set({ ms: to });
		},

		/** The next speed, from the fastest back to the first */
		faster() {
			const next = RATES[(RATES.findIndex((r) => r === view.rate) + 1) % RATES.length];
			rate.write(next);
			speaker.rate(next);
			set({ rate: next });
		},

		/** Where it stands right now, asked for with every picture */
		place: () => (view.state === 'loading' ? view.ms : speaker.place()),

		pause,
		stop,

		see(id: string, seen: boolean) {
			if (view.track?.id === id && view.seen !== seen) set({ seen });
		}
	};
}

/** The file is there, but not for this browser */
export class Unplayable extends Error {}

export type Player = ReturnType<typeof createPlayer>;
