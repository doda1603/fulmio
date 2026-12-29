import { useEffect, useState } from 'react';

/**
 * Counts up every `ms` as long as the page is visible, and when somebody returns to it.
 * In the key of `useLoaded` it keeps an answer fresh.
 */
export function useBeat(ms: number): number {
	const [beat, setBeat] = useState(0);

	useEffect(() => {
		const next = () => {
			if (document.visibilityState === 'visible') setBeat((last) => last + 1);
		};
		const timer = setInterval(next, ms);
		document.addEventListener('visibilitychange', next);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', next);
		};
	}, [ms]);

	return beat;
}
