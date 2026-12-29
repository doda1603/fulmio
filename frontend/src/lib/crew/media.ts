import { t } from '@lingui/core/macro';
import type { Readable } from '../store';
import { writable } from '../store';
import type { CrewChannel, CrewServer } from './types';

/**
 * How good voice, camera and shared screen are. The same four numbers say what somebody wants on
 * this device, and what a server or a channel allows at most (models/crew_media.go).
 * 0 is the best there is, also when something better comes later.
 */
export interface Media {
	/** kbit/s */
	voice: number;
	/** Lines of the picture */
	camera: number;
	screen: number;
	/** Pictures a second of a shared screen */
	frames: number;
}

export interface Wish extends Media {
	/** A shared screen for games and films: rather smaller than jerky */
	smooth: boolean;
}

export type MediaPart = keyof Media;

export const BEST: Media = { voice: 0, camera: 0, screen: 0, frames: 0 };
export const BEST_WISH: Wish = { ...BEST, smooth: false };

/** What somebody can choose from, the server knows the same */
export const STEPS: Record<MediaPart, readonly number[]> = {
	voice: [0, 64, 32],
	camera: [0, 720, 480, 360],
	screen: [0, 1440, 1080, 720],
	frames: [0, 30, 15]
};

export const PARTS: readonly MediaPart[] = ['voice', 'camera', 'screen', 'frames'];

/** What 0 stands for today. A screen goes out as it is, up to 4K. */
const TOP: Media = { voice: 128, camera: 1080, screen: 2160, frames: 60 };

export const valueOf = (part: MediaPart, step: number) => step || TOP[part];

/** The lower one counts, part by part. */
export function tighter(...all: readonly (Media | undefined)[]): Media {
	const least = (part: MediaPart) => {
		const set = all.map((media) => media?.[part] ?? 0).filter((step) => step > 0);
		return set.length > 0 ? Math.min(...set) : 0;
	};
	return { voice: least('voice'), camera: least('camera'), screen: least('screen'), frames: least('frames') };
}

/** Whether a step asks for more than is allowed */
export const isAbove = (step: number, limit: number) => limit > 0 && (step === 0 || step > limit);

/** Between two people nobody sets a limit. */
export function limitsIn(servers: readonly CrewServer[], channel: Pick<CrewChannel, 'server_id' | 'media'> | undefined): Media {
	return tighter(servers.find((s) => s.id === channel?.server_id)?.media, channel?.media);
}

export function stepLabel(part: MediaPart, step: number): string {
	if (part === 'voice') return `${valueOf(part, step)} kbit/s`;
	if (part === 'frames') return t`${valueOf(part, step)} Bilder`;
	return part === 'screen' && step === 0 ? t`Original` : `${valueOf(part, step)}p`;
}

/** What a server or a channel allows, in a line below the button that leads there */
export function limitsText(media: Media | undefined): string {
	if (!media || PARTS.every((part) => !media[part])) return t`Keine Obergrenze`;
	const parts = [
		media.voice > 0 && t`Stimme ${stepLabel('voice', media.voice)}`,
		media.camera > 0 && t`Kamera ${stepLabel('camera', media.camera)}`,
		media.screen > 0 && media.frames > 0 && t`Bildschirm ${stepLabel('screen', media.screen)} mit ${valueOf('frames', media.frames)} Bildern`,
		media.screen > 0 && !media.frames && t`Bildschirm ${stepLabel('screen', media.screen)}`,
		media.frames > 0 && !media.screen && t`Bildschirm mit ${valueOf('frames', media.frames)} Bildern`
	];
	return t`Höchstens ${parts.filter(Boolean).join(', ')}`;
}

// ---- What somebody has chosen, on this device: a phone on the road has another line than the computer at home

const keyOf = (userId: string) => `crew_media:${userId}`;

export function readWish(userId: string): Wish {
	try {
		const stored = JSON.parse(localStorage.getItem(keyOf(userId)) ?? '{}') as Partial<Wish>;
		const step = (part: MediaPart) => (STEPS[part].includes(stored[part] as number) ? (stored[part] as number) : 0);
		return { voice: step('voice'), camera: step('camera'), screen: step('screen'), frames: step('frames'), smooth: stored.smooth === true };
	} catch {
		return BEST_WISH;
	}
}

export interface WishStore extends Readable<Wish> {
	change: (part: Partial<Wish>) => void;
}

export function createWish(userId: string): WishStore {
	const store = writable(readWish(userId));
	return {
		subscribe: store.subscribe,
		change: (part) =>
			store.update((last) => {
				const next = { ...last, ...part };
				try {
					localStorage.setItem(keyOf(userId), JSON.stringify(next));
				} catch {
					// Then it only lasts as long as the page
				}
				return next;
			})
	};
}
