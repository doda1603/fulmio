import { t } from '@lingui/core/macro';
import { installPlatform } from '../authForm';
import { valueOf, type Media, type Wish } from './media';

/** Camera and screen of a conversation. What the browser is needed for, call.ts decides. */

export type PictureKind = 'camera' | 'screen';

export type Facing = 'user' | 'environment';

export interface Shot {
	picture: MediaStreamTrack;
	/** What a shared tab plays, if somebody wanted that too */
	sound: MediaStreamTrack | null;
}

export interface Quality {
	maxBitrate: number;
	/** How much smaller the picture goes out than it was taken */
	scaleResolutionDownBy: number;
	maxFramerate: number;
}

/** Everybody sends to everybody: with each person who looks, a picture goes out once more. All of them together stay below this. */
export const CAMERA_TOTAL = 4_000_000;
export const SCREEN_TOTAL = 8_000_000;
/** The same for the voice, and for what a shared tab plays */
const VOICE_TOTAL = 640_000;
const SOUND_TOTAL = 960_000;
/** What a voice needs to be understood, for lines that lose too much */
const THIN_VOICE = 32_000;

/** Lines of a camera with the bits a second it takes at best, and the least with which it is still better than the next smaller one */
const CAMERA_STEPS = [
	{ lines: 1080, most: 3_500_000, least: 2_500_000 },
	{ lines: 720, most: 2_000_000, least: 900_000 },
	{ lines: 480, most: 1_000_000, least: 500_000 },
	{ lines: 360, most: 600_000, least: 0 }
];

const SCREEN_STEPS = [
	{ lines: 2160, most: 8_000_000 },
	{ lines: 1440, most: 8_000_000 },
	{ lines: 1080, most: 5_000_000 },
	{ lines: 720, most: 3_000_000 }
];

export interface Shape {
	width: number;
	height: number;
}

/**
 * How much smaller a picture has to become. By its area, so that a phone held upright and a wide
 * screen count the same. Just above the limit it stays: letters suffer more from being resized.
 */
function shrink({ width, height }: Shape, lines: number): number {
	const factor = Math.sqrt((width * height) / ((lines * lines * 16) / 9));
	return factor > 1.12 ? factor : 1;
}

/** What the line to one person allows a camera */
export interface Line {
	/** Bits a second. With too little a large picture would stutter, so there it goes out smaller. */
	room: number;
	lines: number;
}

/**
 * H.264 says how large a picture may be at most. All browsers agree on level 3.1, that is 720p, and
 * beyond it Safari sends nothing at all any more (iOS 27.2). It takes H.264 when it makes the offer.
 */
export function linesOf(sender: Pick<RTCRtpSender, 'getParameters'> | undefined): number {
	const codec = sender?.getParameters().codecs?.[0];
	if (!codec || !/h264/i.test(codec.mimeType)) return Infinity;
	const level = /profile-level-id=[0-9a-f]{4}([0-9a-f]{2})/i.exec(codec.sdpFmtpLine ?? '')?.[1];
	return level && parseInt(level, 16) >= 40 ? 1080 : 720;
}

/**
 * `wish` is what somebody wants, already held to what is allowed here. On a weak line the bitrate
 * stays open, otherwise the browser would never notice that there is more again.
 */
export function qualityOf(kind: PictureKind, watchers: number, wish: Wish, shape: Shape, line: Line = { room: Infinity, lines: Infinity }): Quality {
	const share = Math.floor((kind === 'camera' ? CAMERA_TOTAL : SCREEN_TOTAL) / Math.max(1, watchers));
	const lines = valueOf(kind, wish[kind]);
	if (kind === 'camera') {
		const step = CAMERA_STEPS.find((s) => s.lines <= Math.min(lines, line.lines) && s.least <= share)!;
		const fits = CAMERA_STEPS.find((s) => s.lines <= step.lines && s.least <= line.room) ?? CAMERA_STEPS.at(-1)!;
		return { maxBitrate: Math.min(step.most, share), scaleResolutionDownBy: shrink(shape, fits.lines), maxFramerate: 30 };
	}
	// Text has to stay readable, so rather fewer pictures than smaller ones. With games it is the other way round.
	const frames = wish.smooth ? (share >= 1_500_000 ? 60 : 30) : share >= 4_000_000 ? 60 : share >= 2_000_000 ? 30 : 15;
	const most = !wish.smooth ? lines : share >= 6_000_000 ? 1440 : share >= 2_500_000 ? 1080 : 720;
	const step = SCREEN_STEPS.find((s) => s.lines <= Math.min(lines, most))!;
	return { maxBitrate: Math.min(step.most, share), scaleResolutionDownBy: shrink(shape, step.lines), maxFramerate: Math.min(frames, valueOf('frames', wish.frames)) };
}

/** `thin`: too much gets lost on the way to somebody, a leaner voice has a better chance. */
export function voiceRate(others: number, wish: Media, thin = false): number {
	const rate = Math.min(valueOf('voice', wish.voice) * 1000, Math.floor(VOICE_TOTAL / Math.max(1, others)));
	return thin ? Math.min(rate, THIN_VOICE) : rate;
}

/** What a shared tab plays goes out in stereo and is often music, so it gets more than a voice: 192, 128 or 64 kbit/s. */
export function soundRate(others: number, wish: Media): number {
	const voice = valueOf('voice', wish.voice);
	return Math.min(voice > 64 ? 192_000 : voice * 2000, Math.floor(SOUND_TOTAL / Math.max(1, others)));
}

/** The size of what is being taken right now. Shared windows change theirs. */
export function shapeOf(track: MediaStreamTrack): Shape {
	const { width, height } = track.getSettings();
	return width && height ? { width, height } : { width: 1920, height: 1080 };
}

/**
 * A screen goes out once per person who watches. With VP8, two of these at full size already slow
 * each other down to 2 to 5 pictures a second, with VP9 three run at 30 (measured in Chrome on an M5).
 * Has to happen before the offer or the answer; who cannot do it takes the next best.
 */
export function preferVp9(way: RTCRtpTransceiver): void {
	if (typeof RTCRtpReceiver === 'undefined' || !way.setCodecPreferences) return;
	const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
	const vp9 = codecs.filter((c) => /vp9/i.test(c.mimeType));
	if (vp9.length === 0) return;
	try {
		way.setCodecPreferences([...vp9, ...codecs.filter((c) => !vp9.includes(c))]);
	} catch {
		// Then it stays with what the browser likes best
	}
}

/**
 * Phones and tablets cannot share their screen from a web page, although they name the function:
 * Android refuses, and an iPhone neither asks nor ever answers (iOS 27.2). iPads call themselves a Mac.
 */
export function canShare(): boolean {
	const { mediaDevices, userAgent, maxTouchPoints } = navigator;
	return typeof mediaDevices?.getDisplayMedia === 'function' && installPlatform(userAgent, maxTouchPoints) === 'desktop';
}

/** A sentence for the page, null if somebody has just changed their mind. */
export function pictureProblem(kind: PictureKind, error: unknown): string | null {
	const name = error instanceof Error ? error.name : '';
	if (kind === 'screen') {
		// Closing the choice of the browser counts as a refusal, and nobody needs to be told that
		if (name === 'NotAllowedError' || name === 'AbortError') return null;
		return t`Der Bildschirm ließ sich nicht teilen.`;
	}
	if (name === 'NotAllowedError' || name === 'SecurityError') return t`Kein Zugriff auf die Kamera. Erlaube sie für diese Seite in den Einstellungen.`;
	if (name === 'NotFoundError' || name === 'OverconstrainedError') return t`Keine Kamera gefunden.`;
	if (name === 'NotReadableError' || name === 'AbortError') return t`Die Kamera ist gerade von einer anderen App belegt.`;
	return t`Die Kamera ließ sich nicht starten.`;
}

const cameraSize = (wish: Media) => (valueOf('camera', wish.camera) > 720 ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1280 }, height: { ideal: 720 } });
const screenFrames = (wish: Media) => ({ frameRate: { ideal: valueOf('frames', wish.frames), max: valueOf('frames', wish.frames) } });
const hintOf = (wish: Wish) => (wish.smooth ? 'motion' : 'detail');

export const devicePictures = {
	async camera(facing: Facing, wish: Wish): Promise<Shot> {
		if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera here');
		const stream = await navigator.mediaDevices.getUserMedia({
			video: { facingMode: facing, ...cameraSize(wish), frameRate: { ideal: 30, max: 30 } }
		});
		return { picture: stream.getVideoTracks()[0], sound: null };
	},

	async screen(wish: Wish): Promise<Shot> {
		const options: DisplayMediaStreamOptions & { systemAudio?: 'include' | 'exclude' } = {
			video: screenFrames(wish),
			// It is not a voice: what cleans up a microphone would spoil it
			audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } },
			// The sound of the whole computer would send everybody their own voice back
			systemAudio: 'exclude'
		};
		const stream = await navigator.mediaDevices.getDisplayMedia(options);
		const picture = stream.getVideoTracks()[0];
		picture.contentHint = hintOf(wish);
		const sound = stream.getAudioTracks()[0] ?? null;
		if (sound) sound.contentHint = 'music';
		return { picture, sound };
	},

	/** Somebody wants something else while it is running. What the device cannot do stays as it was. */
	adjust(kind: PictureKind, { picture }: Shot, wish: Wish) {
		if (kind === 'screen') picture.contentHint = hintOf(wish);
		void picture.applyConstraints(kind === 'screen' ? screenFrames(wish) : { ...cameraSize(wish), frameRate: { ideal: 30, max: 30 } }).catch(() => {});
	}
};

export type Pictures = typeof devicePictures;
