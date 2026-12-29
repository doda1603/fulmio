/**
 * Scrolling that takes as long for a short way as for a long one. The smooth scrolling of the
 * browser sets off for a fixed place: if something is drawn on the way and changes its height,
 * it stops halfway or never arrives.
 */

const DURATION_MS = 320;
/** Longer ways begin this many screens before their end, nobody can read what rushes by. */
export const GLIDE_SCREENS = 1.25;

const TAKES_OVER = ['wheel', 'touchstart', 'pointerdown'] as const;

/** Off at once, then softly to a stop */
export const settling = (t: number): number => 1 - (1 - t) ** 4;

/** Which part of the way that is left belongs to the time between `from` and `to`, both 0 to 1. */
export function shareOf(from: number, to: number): number {
	if (to >= 1) return 1;
	const left = 1 - settling(from);
	return left > 0 ? (settling(to) - settling(from)) / left : 1;
}

/** What to jump over so that the rest is a way somebody can follow. */
export function skipOf(distance: number, screen: number): number {
	const most = screen * GLIDE_SCREENS;
	return Math.abs(distance) > most ? distance - Math.sign(distance) * most : 0;
}

export const prefersStill = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Scrolls `node` until nothing remains. `remaining` is asked anew for every picture, so the target
 * may move meanwhile, null gives up. Whoever scrolls themselves takes over. `onEnd` comes once,
 * arrived or not. Returns how to stop it.
 */
export function glide(node: HTMLElement, remaining: () => number | null, onEnd: () => void = () => {}): () => void {
	let frame = 0;
	let over = false;
	function stop() {
		if (over) return;
		over = true;
		cancelAnimationFrame(frame);
		for (const type of TAKES_OVER) node.removeEventListener(type, stop);
		onEnd();
	}
	const move = (part: number) => {
		const left = remaining();
		if (left === null) return false;
		node.scrollTop += left * part;
		return true;
	};

	const way = remaining();
	if (way === null || Math.abs(way) < 1 || prefersStill()) {
		move(1);
		stop();
		return stop;
	}
	node.scrollTop += skipOf(way, node.clientHeight);

	const begin = performance.now();
	let before = 0;
	function step(now: number) {
		const at = Math.min(1, Math.max(0, now - begin) / DURATION_MS);
		if (!move(shareOf(before, at))) return stop();
		before = at;
		if (at < 1) frame = requestAnimationFrame(step);
		else stop();
	}
	for (const type of TAKES_OVER) node.addEventListener(type, stop, { passive: true });
	frame = requestAnimationFrame(step);
	return stop;
}
