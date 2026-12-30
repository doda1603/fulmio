import { BANFF, BANFF_PLACE } from '$lib/weather/world/banff';
import { digitRect, digitText, digitWidth, drawDigits, placeDigits, ridgeScale } from '$lib/weather/world/digits';
import { smoothstep, worldPalette } from '$lib/weather/world/palette';
import { ridgeHalfWidth, WorldRenderer } from '$lib/weather/world/renderer';
import type { WorldMoment } from '$lib/weather/world/state';
import { placeSeed, snowLineHeights } from '$lib/weather/world/terrain';

// The landscape of the weather page with one fixed morning. weather/world/worldPainter.ts follows the
// forecast and the hour strip, neither of which is there before somebody signs in.

/** A clear winter morning in Banff, the sun just above the ridge on the left */
export const MORNING: WorldMoment = {
	temperature: -5,
	cloud: 0.16,
	rain: 0,
	snow: 0,
	fog: 0,
	storm: 0,
	gale: 0,
	rainbow: 0,
	wind: 0.15,
	snowCover: 1,
	snowLine: 900,
	sunElevation: 4,
	sunX: 0.13,
	sunY: 0.3,
	moonX: 0.8,
	moonY: 0,
	warmNight: 0
};
export const PALETTE = worldPalette(MORNING);
export const TEMPERATURE = digitText(MORNING.temperature);

/** px from the top edge of the picture */
export interface Room {
	width: number;
	height: number;
	/** Down to here lies the header */
	headroom: number;
	/** The waterline */
	horizon: number;
}

const INTRO_MS = 1900;
/** Water and clouds move slowly, more pictures would only cost battery */
const FRAME_MS = 32;
/** The lower edge of the picture dissolves, that part hangs below the visible one */
const DISSOLVE = 140;
/** With reduced motion the picture shows this moment of the clouds */
const STILL_TIME = 12;

const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** Draws until `destroy`, but only while it is on show. After that the canvas is used up. */
export class LandscapePainter {
	private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	private readonly digits = document.createElement('canvas');
	private renderer: WorldRenderer | null = null;
	private room: Room | null = null;
	private active = false;
	private raf = 0;
	private born = 0;
	private last = 0;

	constructor(
		private readonly canvas: HTMLCanvasElement,
		private readonly onFail: () => void
	) {
		canvas.addEventListener('webglcontextlost', this.lost);
		canvas.addEventListener('webglcontextrestored', this.boot);
		this.boot();
		// Up to here the number was measured and drawn with the fallback font
		document.fonts?.load("800 100px 'Mona Sans'").then(this.arrange, () => {});
	}

	show(room: Room, active: boolean): void {
		const moved = !this.room || (Object.keys(room) as (keyof Room)[]).some((key) => room[key] !== this.room![key]);
		this.room = room;
		this.active = active;
		if (moved) this.arrange();
		else this.wake();
	}

	destroy(): void {
		cancelAnimationFrame(this.raf);
		this.canvas.removeEventListener('webglcontextlost', this.lost);
		this.canvas.removeEventListener('webglcontextrestored', this.boot);
		this.renderer?.dispose();
		this.renderer = null;
	}

	private readonly boot = (): void => {
		try {
			this.renderer = new WorldRenderer(this.canvas);
		} catch (error) {
			console.warn('Landscape without WebGL:', error);
			this.onFail();
			return;
		}
		this.renderer.setNextTerrain(BANFF);
		this.renderer.commitTerrain();
		this.arrange();
	};

	// iOS takes the graphics memory away from a page in the background
	private readonly lost = (event: Event): void => {
		event.preventDefault();
		this.renderer = null;
	};

	/** Picture and number for the room there is now */
	private readonly arrange = (): void => {
		const { renderer, room } = this;
		if (!renderer || !room || room.width <= 0 || room.horizon <= 0) return;
		renderer.resize({ width: room.width, height: room.height + DISSOLVE, horizon: room.horizon, split: DISSOLVE });
		drawDigits(this.digits, TEMPERATURE, Math.min(720, Math.round(this.place(room).size * room.horizon * renderer.pixelRatio)));
		renderer.setDigits(this.digits);
		this.last = 0;
		this.wake();
	};

	private place(room: Room) {
		const halfW = room.width / 2 / room.horizon;
		const limit = Math.max(0.28, Math.min(0.94, 1 - room.headroom / room.horizon));
		return {
			halfW,
			limit,
			squash: ridgeScale(limit),
			...placeDigits(digitWidth(TEMPERATURE), BANFF, { width: halfW * 2, limit, ridgeHalf: ridgeHalfWidth(halfW), ridgeScale: ridgeScale(limit) })
		};
	}

	private wake(): void {
		if (!this.raf && this.active && this.renderer) this.raf = requestAnimationFrame(this.frame);
	}

	private readonly frame = (now: number): void => {
		this.raf = 0;
		const { renderer, room, calm } = this;
		if (!renderer || !room || !this.active || room.width <= 0 || room.horizon <= 0) return;
		if (!calm) this.raf = requestAnimationFrame(this.frame);
		if (now - this.last < FRAME_MS - 4) return;
		this.last = now;
		this.born ||= now;

		const { halfW, limit, squash, size, base } = this.place(room);
		const intro = calm ? 1 : ease((now - this.born) / INTRO_MS);
		// On a phone held sideways the words stand where the number would be
		const crowded = room.headroom > room.horizon * 0.4;
		const { sunElevation, sunX, sunY, moonX, moonY, snowLine } = MORNING;
		renderer.render({
			...MORNING,
			time: calm ? STILL_TIME : 40 + now / 1000,
			palette: PALETTE,
			sun: { x: (sunX * 2 - 1) * halfW, y: sunY * (limit - 0.05) },
			moon: { x: (moonX * 2 - 1) * halfW, y: moonY, phase: 0, light: 0 },
			day: smoothstep(-6, 5, sunElevation),
			stars: 0,
			rock: BANFF.rock,
			snowLines: snowLineHeights(BANFF, snowLine).map((line) => line * squash),
			flash: 0,
			flashX: 0,
			trees: 0,
			seed: Math.abs(placeSeed(BANFF_PLACE.latitude, BANFF_PLACE.longitude)) % 97,
			grow: intro * squash,
			digits: { ...digitRect(TEMPERATURE, { size, base }), alpha: crowded ? 0 : intro, rise: (1 - intro) * 0.35 },
			terrainMix: 0,
			calm: 1
		});
	};
}
