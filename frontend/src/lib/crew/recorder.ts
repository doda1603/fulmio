/** Cuts what somebody says to an agent out of the stream of the microphone. No browser needed here. */

/** What the server takes, see CrewWavLength */
export const WAV_RATE = 16_000;

const START_MS = 110;
/** A pause this long means that somebody has finished */
const END_MS = 1100;
/** Kept from before the first loud moment, otherwise the first letter is missing */
const LEAD_MS = 450;
const LONGEST_MS = 29_000;
/** Shorter is a cough or a door */
const SHORTEST_MS = 280;
const LEAST_LEVEL = 0.008;
const OVER_NOISE = 3;

export interface Recorder {
	/** Takes the next samples. Gives back a whole utterance once somebody has finished it. */
	feed: (samples: Float32Array) => Float32Array | null;
	speaking: () => boolean;
	reset: () => void;
}

export function loudness(samples: Float32Array): number {
	let sum = 0;
	for (const sample of samples) sum += sample * sample;
	return Math.sqrt(sum / (samples.length || 1));
}

export function createRecorder(rate: number): Recorder {
	const ms = (samples: Float32Array) => (samples.length / rate) * 1000;
	let kept: Float32Array[] = [];
	let keptMs = 0;
	/** Loudness of the room, it follows quickly down and slowly up */
	let noise = 0.004;
	let loudMs = 0;
	let quietMs = 0;
	let voiceMs = 0;
	let speaking = false;

	function reset() {
		kept = [];
		keptMs = loudMs = quietMs = voiceMs = 0;
		speaking = false;
	}

	return {
		reset,
		speaking: () => speaking,
		feed(samples) {
			const length = ms(samples);
			const level = loudness(samples);
			const loud = level > Math.max(LEAST_LEVEL, noise * OVER_NOISE);
			if (!loud) noise += (level - noise) * (level < noise ? 0.3 : 0.03);
			kept.push(samples);
			keptMs += length;
			if (!speaking) {
				loudMs = loud ? loudMs + length : 0;
				if (loudMs < START_MS) {
					while (kept.length > 1 && keptMs - ms(kept[0]) >= LEAD_MS) keptMs -= ms(kept.shift()!);
					return null;
				}
				speaking = true;
				voiceMs = loudMs;
				quietMs = 0;
				return null;
			}
			if (loud) {
				voiceMs += length;
				quietMs = 0;
			} else quietMs += length;
			if (quietMs < END_MS && keptMs < LONGEST_MS) return null;
			const whole = voiceMs >= SHORTEST_MS ? join(kept) : null;
			reset();
			return whole;
		}
	};
}

function join(parts: readonly Float32Array[]): Float32Array {
	const whole = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		whole.set(part, at);
		at += part.length;
	}
	return whole;
}

/** 16 bit, one channel, 16 kHz. Averages over the samples that fall together, that is enough for speech. */
export function toWav(samples: Float32Array, rate: number): Blob {
	const step = rate / WAV_RATE;
	const length = Math.floor(samples.length / step);
	const view = new DataView(new ArrayBuffer(44 + length * 2));
	const text = (at: number, value: string) => [...value].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + length * 2, true);
	text(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, WAV_RATE, true);
	view.setUint32(28, WAV_RATE * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, length * 2, true);
	for (let i = 0; i < length; i++) {
		const from = Math.floor(i * step);
		const to = Math.max(from + 1, Math.floor((i + 1) * step));
		let sum = 0;
		for (let j = from; j < to; j++) sum += samples[j] ?? 0;
		const value = Math.max(-1, Math.min(1, sum / (to - from)));
		view.setInt16(44 + i * 2, Math.round(value * 32767), true);
	}
	return new Blob([view.buffer], { type: 'audio/wav' });
}
