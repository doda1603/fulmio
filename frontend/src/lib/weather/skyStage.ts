/** What the sky of the dashboard and of the sign-in page is made of, for SkyStage.tsx. */
import { SKY_HORIZON_GLOW, type CelestialPosition, type SkyScene } from './skyScene';

function seededRandom(seed: number): number {
	const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
	return x - Math.floor(x);
}

/** Fixed positions so the sky does not jump when the hour changes. */
export const SKY_STARS = Array.from({ length: 64 }, (_, i) => ({
	x: seededRandom(i * 7 + 1) * 100,
	y: seededRandom(i * 13 + 2) * 70,
	size: 1 + seededRandom(i * 17 + 3) * 1.7,
	delay: seededRandom(i * 19 + 4) * 6,
	duration: 2.5 + seededRandom(i * 23 + 5) * 4
}));

export interface SkyCloud {
	x: number;
	y: number;
	w: number;
	scale: number;
	duration: number;
	alpha: number;
}

// Front clouds move faster; the back ones only join with dense cloud cover
export const SKY_CLOUDS_NEAR: readonly SkyCloud[] = [
	{ x: 48, y: 10, w: 46, scale: 1, duration: 46, alpha: 0.5 },
	{ x: -12, y: 30, w: 52, scale: 0.9, duration: 58, alpha: 0.34 },
	{ x: 58, y: 44, w: 40, scale: 0.8, duration: 52, alpha: 0.4 }
];
export const SKY_CLOUDS_FAR: readonly SkyCloud[] = [
	{ x: 8, y: 2, w: 58, scale: 1.15, duration: 70, alpha: 0.42 },
	{ x: 66, y: 22, w: 50, scale: 1.05, duration: 80, alpha: 0.4 },
	{ x: 22, y: 50, w: 56, scale: 1, duration: 64, alpha: 0.34 },
	{ x: -18, y: 12, w: 44, scale: 0.9, duration: 76, alpha: 0.36 }
];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export interface SkyOrb {
	/** Path across the sky, 0 to 1. */
	progress: number;
	altitude: number;
	opacity: number;
}

export interface SkyParts {
	horizon: number;
	nearClouds: number;
	farClouds: number;
	/** `warmth`: low in the sky it turns orange. */
	sun: SkyOrb & { warmth: number };
	moon: SkyOrb;
}

export function skyParts(scene: SkyScene, celestial: CelestialPosition): SkyParts {
	const isSun = celestial.body === 'sun';
	const shown = { progress: celestial.progress, altitude: celestial.altitude };
	// The currently invisible body waits where it will appear next
	const waiting = { progress: celestial.progress > 0.5 ? 0 : 1, altitude: 0, opacity: 0 };
	const sun = isSun ? { ...shown, opacity: scene.sun } : waiting;
	return {
		horizon: SKY_HORIZON_GLOW[scene.key] ?? 0,
		nearClouds: clamp01(scene.clouds * 1.6),
		farClouds: clamp01((scene.clouds - 0.4) * 2),
		sun: { ...sun, warmth: clamp01(1 - sun.altitude / 0.45) },
		moon: isSun ? waiting : { ...shown, opacity: scene.moon }
	};
}
