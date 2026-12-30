/** Voice messages: what makes a file one, and how it looks. The same limits as on the server (models/crew_recording.go). */
export const MAX_RECORDING_MS = 10 * 60_000;
/** Shorter was a tap too many */
export const MIN_RECORDING_MS = 600;

/** Bars of the wave, each a hexadecimal digit */
const BARS = 64;
const HIGHEST = 15;
/** Below this the loudest moment is no voice but the noise of the room, it must not fill the picture */
const LEAST_PEAK = 0.02;
/** A voice close to a phone */
const USUAL_PEAK = 0.1;

/** The device writes both into the message: the length is missing in many files, and only it has heard them. */
export interface Recording {
	length_ms: number;
	/** Empty once the file is gone */
	wave: string;
}

/** Recorded here and not sent yet. Its sound lies on this device under `id`. */
export interface Take extends Recording {
	id: string;
	channel: string;
	name: string;
	blob: Blob;
	/** How loud its highest bar was. Only needed to go on with it, missing in what an older app has stored. */
	peak?: number;
}

export const isRecording = <T extends Partial<Recording>>(file: T): file is T & Recording => !!file.length_ms;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Length as on a player, "0:42". The push message counts the same way. */
export const lengthLabel = (ms: number) => clock(Math.max(1, Math.round(ms / 1000)));

/** Where it stands: a second only counts once it is over. */
export const placeLabel = (ms: number) => clock(Math.max(0, Math.floor(ms / 1000)));

/** The wave of a recording from the loudness of its moments, each 0 to 1. */
export function waveOf(levels: readonly number[]): { wave: string; peak: number } {
	if (levels.length === 0) return { wave: '0'.repeat(BARS), peak: LEAST_PEAK };
	const bars = Array.from({ length: BARS }, (_, i) => {
		const from = Math.floor((i * levels.length) / BARS);
		const part = levels.slice(from, Math.max(from + 1, Math.floor(((i + 1) * levels.length) / BARS)));
		return Math.sqrt(part.reduce((sum, level) => sum + level * level, 0) / part.length);
	});
	const peak = Math.max(LEAST_PEAK, ...bars);
	return { wave: bars.map((bar) => barOf(bar / peak).toString(16)).join(''), peak };
}

/** The other way round, for somebody who goes on with a recording: its moments as they roughly were. */
export function levelsOf({ wave, peak = USUAL_PEAK, length_ms }: Pick<Take, 'wave' | 'peak' | 'length_ms'>, tick: number): number[] {
	const count = Math.floor(length_ms / tick);
	const bars = barsOf(wave).map((bar) => bar ** (1 / CURVE) * peak);
	return Array.from({ length: count }, (_, i) => bars[Math.floor((i * bars.length) / count)] ?? 0);
}

/** An ear hears twice the level as only a little louder, so quiet words stay visible next to loud ones. */
const CURVE = 0.7;
const barOf = (part: number) => Math.round(Math.min(1, part) ** CURVE * HIGHEST);

/** While it is being recorded nobody knows yet how loud it will get. */
export const liveBar = (level: number) => barOf(level / 0.16) / HIGHEST;

/** Height of every bar, 0 to 1 */
export const barsOf = (wave: string): number[] => [...wave].map((digit) => parseInt(digit, 16) / HIGHEST);

/** Upright strokes, one unit apart, in a picture that is 1 high. A stroke without a length is a dot. */
export const wavePath = (bars: readonly number[]) => bars.map((bar, i) => `M${i + 0.5} ${(0.5 - bar / 2).toFixed(3)}V${(0.5 + bar / 2 + 0.001).toFixed(3)}`).join('');

/**
 * AAC first, every device plays it. An iPhone only knows Opus in WebM from iOS 17.4 on, the app
 * runs from 16.4 on. A bare audio/mp4 comes last: Chrome puts Opus into it.
 */
const FORMATS = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

export const recordingFormat = (supported: (type: string) => boolean) => FORMATS.find(supported);
