import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { clamp } from '$lib/financePlan/format';
import { Stand } from '$lib/financePlan/stand';
import { useStand } from './useStand';
import { mitFinger } from './zeiger';

/** The tooltip at the pointer. There is only one, and the charts set it */
export const tipp = new Stand<{ inhalt: ReactNode; x: number; y: number; von: string }>(() => ({ inhalt: null, x: 0, y: 0, von: '' }));

/** Removes the tooltip if it belongs to this chart */
export function tippWeg(von: string): void {
	if (tipp.state.von === von) tipp.update({ inhalt: null });
}

export function TippBox() {
	const ref = useRef<HTMLDivElement>(null);
	const { inhalt, x: cx, y: cy } = useStand(tipp);

	useLayoutEffect(() => {
		const t = ref.current!;
		if (inhalt === null) return;
		const r = t.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
		let x: number, y: number;
		if (mitFinger()) {
			// centered above the finger so the hand covers nothing; if it does not fit above, below
			x = clamp(cx - r.width / 2, 10, vw - r.width - 10);
			y = cy - r.height - 34;
			if (y < 10) y = Math.min(cy + 40, vh - r.height - 10);
		} else {
			x = cx + 18;
			if (x + r.width > vw - 10) x = cx - r.width - 18;
			y = clamp(cy - r.height / 2, 10, vh - r.height - 10);
		}
		t.style.left = Math.max(10, x) + 'px';
		t.style.top = Math.max(10, y) + 'px';
	}, [inhalt, cx, cy]);

	return (
		<div className="tooltip" id="tooltip" ref={ref} hidden={inhalt === null}>
			{inhalt}
		</div>
	);
}

/** A line in it: the label on the left, the value on the right */
export function TippZeile({ label, wert, klasse = '' }: { label: ReactNode; wert: ReactNode; klasse?: string }) {
	return (
		<div className={`tt-row ${klasse}`}>
			<span>{label}</span>
			<b>{wert}</b>
		</div>
	);
}
