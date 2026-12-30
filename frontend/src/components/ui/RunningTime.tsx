import { useEffect, useState } from 'react';
import { runningTime } from '$lib/crew/calls';

/** Counts up by the second from a moment on. */
export function RunningTime({ since, className }: { since: number; className?: string }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout>;
		// Always just after a full second, otherwise it would skip one now and then
		const wait = () => {
			timer = setTimeout(tick, 1000 - (Math.max(0, Date.now() - since) % 1000));
		};
		const tick = () => {
			setNow(Date.now());
			wait();
		};
		wait();
		return () => clearTimeout(timer);
	}, [since]);
	return (
		<span role="timer" className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>
			{runningTime(now - since)}
		</span>
	);
}
