import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from './reducedMotion';

const cubicOut = (t: number) => (t - 1) ** 3 + 1;

/** Runs from 0 to a number, and on to the next one whenever it changes. */
export function useTween(target: number, duration = 800): number {
	const still = useReducedMotion();
	const [value, setValue] = useState(0);
	const at = useRef(0);

	useEffect(() => {
		const from = at.current;
		const start = performance.now();
		let frame = requestAnimationFrame(step);

		function step(now: number) {
			const t = Math.min(1, Math.max(0, now - start) / duration);
			at.current = from + (target - from) * cubicOut(t);
			setValue(at.current);
			if (t < 1) frame = requestAnimationFrame(step);
		}

		return () => cancelAnimationFrame(frame);
	}, [target, duration]);

	return still ? target : value;
}
