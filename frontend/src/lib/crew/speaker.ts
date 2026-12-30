import { Unplayable } from './player';
import { toWav, WAV_RATE } from './recorder';

/** What the browser is needed for to play a voice message. player.ts decides what. */

export interface SpeakerEvents {
	onEnd: () => void;
	onPause: () => void;
	onResume: () => void;
	onTime: (ms: number) => void;
}

export interface Speaker {
	/** Begins with silence in the tap itself, after that this device lets everything else play later on. */
	prime: () => void;
	/** False if the device wants another tap first. Fails with `Unplayable`. */
	play: (blob: Blob, from: number, rate: number) => Promise<boolean>;
	pause: () => void;
	resume: () => void;
	seek: (ms: number) => void;
	rate: (rate: number) => void;
	place: () => number;
	stop: () => void;
}

/** Beyond the end of any recording */
const FAR = 1e7;
const LOOK_MS = 2000;

export function createSpeaker({ onEnd, onPause, onResume, onTime }: SpeakerEvents): Speaker {
	/** Always the same one: phones remember by the element that somebody has allowed it to play */
	let audio: HTMLAudioElement | null = null;
	let silence = '';
	let url = '';
	/** A voice message is in it, and not the silence or nothing */
	let real = false;

	function element(): HTMLAudioElement {
		if (audio) return audio;
		audio = new Audio();
		audio.preload = 'auto';
		audio.addEventListener('ended', () => real && onEnd());
		// At the end it pauses as well
		audio.addEventListener('pause', () => real && !audio!.ended && onPause());
		audio.addEventListener('play', () => real && onResume());
		audio.addEventListener('timeupdate', () => real && onTime(place()));
		return audio;
	}

	const place = () => (real && audio ? audio.currentTime * 1000 : 0);

	function put(address: string) {
		element().src = address;
		if (url) URL.revokeObjectURL(url);
		url = '';
	}

	/** Some recorders leave the length out, and then the browser cannot jump. Going beyond the end makes it look for it. */
	async function measure(node: HTMLAudioElement) {
		const playing = !node.paused;
		real = false;
		node.pause();
		await new Promise<void>((done) => {
			const late = setTimeout(done, LOOK_MS);
			node.addEventListener('seeked', () => (clearTimeout(late), done()), { once: true });
			node.currentTime = FAR;
		});
		return playing;
	}

	async function jump(ms: number) {
		const node = element();
		const mine = url;
		const playing = !Number.isFinite(node.duration) && (await measure(node));
		// Something else has begun meanwhile
		if (url !== mine) return;
		node.currentTime = ms / 1000;
		real = true;
		if (playing) await node.play().catch(() => {});
	}

	return {
		prime() {
			real = false;
			silence ||= URL.createObjectURL(toWav(new Float32Array(WAV_RATE / 20), WAV_RATE));
			put(silence);
			element().play().catch(() => {});
		},

		async play(blob, from, rate) {
			const node = element();
			real = false;
			const address = URL.createObjectURL(blob);
			put(address);
			url = address;
			// A new source begins with the default
			node.defaultPlaybackRate = node.playbackRate = rate;
			// Counts from the moment it is loaded
			if (from > 0) node.currentTime = from / 1000;
			real = true;
			try {
				await node.play();
			} catch (error) {
				if (error instanceof Error && error.name === 'NotSupportedError') throw new Unplayable();
				return false;
			}
			if (from > 0 && !Number.isFinite(node.duration)) await jump(from);
			return true;
		},

		pause: () => audio?.pause(),
		resume: () => void audio?.play().catch(() => onPause()),
		seek(ms) {
			if (real) void jump(ms);
		},
		rate(rate) {
			if (audio) audio.defaultPlaybackRate = audio.playbackRate = rate;
		},
		place,
		stop() {
			real = false;
			audio?.pause();
		}
	};
}
