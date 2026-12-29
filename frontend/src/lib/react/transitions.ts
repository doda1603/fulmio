// Elements that come and go. React removes an element the moment its condition turns
// false, `usePresence` keeps it until it has played its way out. A transition that turns
// around halfway goes back from where it is.

import { useLayoutEffect, useRef, useState, type RefCallback } from 'react';

export interface Motion {
	duration: number;
	easing: (t: number) => number;
	/** Styles at t, from 0 (gone) to 1 (there). */
	frame: (t: number) => Keyframe;
}

/** Measures the element when it starts to move. */
export type Transition = (node: HTMLElement) => Motion;

const FRAME_MS = 1000 / 60;

const linear = (t: number) => t;
const cubicOut = (t: number) => (t - 1) ** 3 + 1;

export function fade(duration: number): Transition {
	return (node) => {
		const opacity = Number(getComputedStyle(node).opacity);
		return { duration, easing: linear, frame: (t) => ({ opacity: t * opacity }) };
	};
}

export function fly({ y, duration }: { y: number; duration: number }): Transition {
	return (node) => {
		const style = getComputedStyle(node);
		const opacity = Number(style.opacity);
		const transform = style.transform === 'none' ? '' : `${style.transform} `;
		return {
			duration,
			easing: cubicOut,
			frame: (t) => ({ transform: `${transform}translate(0px, ${(1 - t) * y}px)`, opacity: t * opacity })
		};
	};
}

export function scale({ start, duration }: { start: number; duration: number }): Transition {
	return (node) => {
		const style = getComputedStyle(node);
		const opacity = Number(style.opacity);
		const transform = style.transform === 'none' ? '' : `${style.transform} `;
		return {
			duration,
			easing: cubicOut,
			frame: (t) => ({ transform: `${transform}scale(${1 - (1 - start) * (1 - t)})`, opacity: t * opacity })
		};
	};
}

/** Off at once, then softly to a stop: for what follows a finger or a click right away */
const settling = (t: number) => 1 - (1 - t) ** 4;

/** In from below the edge of the screen. Leaves from where it stands, a finger may have pulled it down already. */
export function rise(duration: number): Transition {
	return (node) => {
		const height = node.offsetHeight;
		const pulled = Math.min(height, Number(/^translateY\(([\d.]+)px\)$/.exec(node.style.transform)?.[1] ?? 0));
		return { duration, easing: settling, frame: (t) => ({ transform: `translateY(${height + (pulled - height) * t}px)` }) };
	};
}

/** Opens its place in a column and comes in from the left into it. `gap` is what the column leaves between two entries. */
export function drawIn(duration: number, gap: number): Transition {
	return (node) => {
		const { offsetHeight: height, offsetWidth: width } = node;
		return {
			duration,
			easing: settling,
			frame: (t) => ({ height: `${t * height}px`, marginBottom: `${(t - 1) * gap}px`, transform: `translateX(${(t - 1) * width}px)`, opacity: t })
		};
	};
}

/** Grows a little out of its `transform-origin`, for what opens at the mouse or in the middle of the screen */
export function pop(duration: number, start = 0.96): Transition {
	return () => ({ duration, easing: settling, frame: (t) => ({ transform: `scale(${1 - (1 - start) * (1 - t)})`, opacity: t }) });
}

const SLIDE_LENGTHS = ['height', 'paddingTop', 'paddingBottom', 'marginTop', 'marginBottom', 'borderTopWidth', 'borderBottomWidth'] as const;

export function slide(duration: number): Transition {
	return (node) => {
		const style = getComputedStyle(node);
		const opacity = Number(style.opacity);
		const lengths = SLIDE_LENGTHS.map((name) => [name, parseFloat(style[name])] as const).filter(([, value]) => !Number.isNaN(value));
		return {
			duration,
			easing: cubicOut,
			frame: (t) => ({
				overflow: 'hidden',
				minHeight: 0,
				opacity: Math.min(t * 20, 1) * opacity,
				...Object.fromEntries(lengths.map(([name, value]) => [name, `${t * value}px`]))
			})
		};
	};
}

interface Run {
	motion: Motion;
	/** Where it stands now, 0 to 1. */
	at: () => number;
	stop: () => void;
}

/** Plays to 1 (there) or 0 (gone), from where a running transition stands right now. */
function play(node: HTMLElement, transition: Transition, before: Run | null, to: 0 | 1, onDone: () => void): Run {
	const motion = before?.motion ?? transition(node);
	const from = before ? before.at() : 1 - to;
	before?.stop();

	const delta = to - from;
	const duration = motion.duration * Math.abs(delta);
	if (!duration) {
		onDone();
		return { motion, at: () => to, stop: () => {} };
	}

	const steps = Math.ceil(duration / FRAME_MS);
	const frames = Array.from({ length: steps + 1 }, (_, i) => motion.frame(from + delta * motion.easing(i / steps)));
	const animation = node.animate(frames, { duration, fill: 'forwards' });
	animation.onfinish = () => {
		// Gone stays gone until React removes it, there needs no styles of ours.
		if (to === 1) animation.cancel();
		onDone();
	};
	return {
		motion,
		at: () => from + delta * motion.easing(Math.min(1, Number(animation.currentTime ?? 0) / duration)),
		stop: () => {
			animation.onfinish = null;
			animation.cancel();
		}
	};
}

/** `in:`, for a layout effect on mount. Returns its cleanup. */
export function playIn(node: HTMLElement, transition: Transition): () => void {
	return play(node, transition, null, 1, () => {}).stop;
}

interface Part {
	node: HTMLElement | null;
	run: Run | null;
	ref: RefCallback<HTMLElement>;
}

function createPart(): Part {
	const part: Part = { node: null, run: null, ref: (node) => void (part.node = node) };
	return part;
}

/** Sends a part in or out, from wherever it stands. */
function move(part: Part, transition: Transition, show: boolean, onDone: () => void): void {
	if (!part.node) return;
	// On its way out it takes no more taps and no focus.
	part.node.inert = !show;
	let done = false;
	const run = play(part.node, transition, part.run, show ? 1 : 0, () => {
		done = true;
		part.run = null;
		onDone();
	});
	if (!done) part.run = run;
}

/**
 * For something that shows only while `show` holds, with one transition per element
 * inside: returns whether to render and a ref for each of them. All leave together, the
 * last one out ends it. What is there on the first render just stands there.
 */
export function usePresence(show: boolean, ...transitions: Transition[]): [mounted: boolean, ...refs: RefCallback<HTMLElement>[]] {
	const [mounted, setMounted] = useState(show);
	if (show && !mounted) setMounted(true);

	const [parts] = useState(() => transitions.map(createPart));
	const shown = useRef(show);

	useLayoutEffect(() => {
		if (shown.current === show) return;
		shown.current = show;
		const moving = { count: parts.length };
		parts.forEach((part, i) =>
			move(part, transitions[i], show, () => {
				moving.count -= 1;
				if (moving.count === 0 && !show) setMounted(false);
			})
		);
	});

	return [mounted, ...parts.map((part) => part.ref)];
}

/**
 * One entry of a list, for `Entries`: plays its way in when it is new to the list and out
 * once it is no longer `open`, then calls `onGone`. Returns the ref for its element.
 */
export function useEntryMotion(open: boolean, isNew: boolean, transition: Transition, onGone: () => void): RefCallback<HTMLElement> {
	const [part] = useState(createPart);
	const shown = useRef(!isNew);

	useLayoutEffect(() => {
		if (shown.current === open) return;
		shown.current = open;
		move(part, transition, open, () => {
			if (!open) onGone();
		});
	});

	return part.ref;
}
