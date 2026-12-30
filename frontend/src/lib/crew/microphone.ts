import { t } from '@lingui/core/macro';
import { inApp } from '../native/shell';
import { loudness } from './recorder';
import { recordingFormat } from './recording';

/** What the browser is needed for to record a voice message. tape.ts decides when. */

/** Speech, about half a megabyte in a minute */
const BITS = 64_000;
/** The system mutes the microphone for moments too, for example when headphones are plugged in */
const MUTED_MS = 900;

export const MICROPHONE = { echoCancellation: true, noiseSuppression: true, autoGainControl: true } satisfies MediaTrackConstraints;

export function micProblem(error: unknown): string {
	const name = error instanceof Error ? error.name : '';
	if (name === 'NotAllowedError' || name === 'SecurityError') return t`Kein Zugriff auf das Mikrofon. Erlaube es für diese Seite in den Einstellungen.`;
	if (name === 'NotFoundError' || name === 'OverconstrainedError') return t`Kein Mikrofon gefunden.`;
	if (name === 'NotReadableError' || name === 'AbortError') return t`Das Mikrofon ist gerade von einer anderen App belegt.`;
	return t`Das Mikrofon ließ sich nicht starten.`;
}

const formatHere = () => (typeof MediaRecorder === 'undefined' ? undefined : recordingFormat((type) => MediaRecorder.isTypeSupported(type)));

/** Whether voice messages can be recorded here at all */
export const canRecord = () => !!navigator.mediaDevices?.getUserMedia && !!formatHere();

export interface Microphone {
	/** How loud it is right now, 0 to 1 */
	level: () => number;
	/** Ends it and gives back what was recorded */
	finish: () => Promise<Blob>;
	/** Ends it, nobody wants it */
	cancel: () => void;
}

/**
 * Asks for the microphone and records from it at once. `onLost` comes when the system takes it
 * away, or when a phone puts the page into the background: from there on it would only be silence.
 */
export async function openMicrophone(onLost: () => void): Promise<Microphone> {
	const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...MICROPHONE, channelCount: 1 } });
	const context = new AudioContext();
	const meter = context.createAnalyser();
	let lock: WakeLockSentinel | null = null;
	let over = false;
	let muted: ReturnType<typeof setTimeout> | undefined;

	function hidden() {
		if (document.visibilityState === 'hidden' && (inApp || matchMedia('(hover: none)').matches)) onLost();
	}

	function close() {
		over = true;
		clearTimeout(muted);
		document.removeEventListener('visibilitychange', hidden);
		for (const track of stream.getTracks()) {
			track.onmute = track.onunmute = track.onended = null;
			track.stop();
		}
		void lock?.release().catch(() => {});
		void context.close();
	}

	try {
		void context.resume();
		meter.fftSize = 4096;
		context.createMediaStreamSource(stream).connect(meter);
		const samples = new Float32Array(meter.fftSize);
		const recorder = new MediaRecorder(stream, { mimeType: formatHere(), audioBitsPerSecond: BITS });
		const parts: Blob[] = [];
		recorder.ondataavailable = ({ data }) => void parts.push(data);
		const stopped = new Promise<void>((done) => (recorder.onstop = () => done()));
		recorder.onerror = onLost;
		for (const track of stream.getAudioTracks()) {
			track.onended = onLost;
			track.onmute = () => (muted = setTimeout(onLost, MUTED_MS));
			track.onunmute = () => clearTimeout(muted);
		}
		document.addEventListener('visibilitychange', hidden);
		// A phone that locks itself takes the microphone away
		navigator.wakeLock?.request('screen').then(
			(held) => (over ? void held.release() : (lock = held)),
			() => {}
		);
		await new Promise<void>((begun) => {
			recorder.onstart = () => begun();
			recorder.start();
		});
		return {
			level() {
				meter.getFloatTimeDomainData(samples);
				return loudness(samples);
			},
			async finish() {
				if (recorder.state !== 'inactive') recorder.stop();
				await stopped;
				close();
				return new Blob(parts, { type: recorder.mimeType });
			},
			cancel() {
				recorder.ondataavailable = null;
				if (recorder.state !== 'inactive') recorder.stop();
				close();
			}
		};
	} catch (error) {
		close();
		throw error;
	}
}
