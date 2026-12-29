import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Until the first one comes. Going on to the next button it is there at once. */
const WAIT_MS = 380;
/** The squares of the servers only have two letters, their names are what somebody looks for */
const WAIT_BESIDE_MS = 60;
const WARM_MS = 400;
const GAP_PX = 8;

interface Tip {
	text: string;
	/** A second, quieter line */
	note: string;
	x: number;
	y: number;
	side: 'above' | 'below' | 'beside';
}

function tipOf(target: HTMLElement): Tip {
	const box = target.getBoundingClientRect();
	const text = target.dataset.tip!;
	const note = target.dataset.tipNote ?? '';
	if (target.dataset.tipSide === 'beside') return { text, note, side: 'beside', x: box.right + GAP_PX, y: box.top + box.height / 2 };
	const above = box.top > 56;
	return { text, note, side: above ? 'above' : 'below', x: box.left + box.width / 2, y: above ? box.top - GAP_PX : box.bottom + GAP_PX };
}

/** What a button does, for the mouse and the keyboard: everything with `data-tip`, and `data-tip-note` for a line below. The name for screen readers is up to aria-label. */
export function Tips() {
	const [tip, setTip] = useState<Tip | null>(null);
	const box = useRef<HTMLDivElement>(null);

	useEffect(() => {
		let on: HTMLElement | null = null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let shown = -Infinity;
		let visible = false;

		function hide() {
			clearTimeout(timer);
			on = null;
			if (!visible) return;
			visible = false;
			shown = performance.now();
			setTip(null);
		}
		function aim(target: EventTarget | null) {
			const next = target instanceof Element ? target.closest<HTMLElement>('.cw-root [data-tip], .cw-look [data-tip]') : null;
			if (next === on) return;
			hide();
			if (!next) return;
			on = next;
			const wait = performance.now() - shown < WARM_MS ? 0 : next.dataset.tipSide === 'beside' ? WAIT_BESIDE_MS : WAIT_MS;
			timer = setTimeout(() => {
				if (!next.isConnected) return;
				visible = true;
				setTip(tipOf(next));
			}, wait);
		}
		const onOver = (event: PointerEvent) => (event.pointerType === 'mouse' ? aim(event.target) : hide());
		const onFocus = (event: FocusEvent) => event.target instanceof Element && event.target.matches(':focus-visible') && aim(event.target);

		document.addEventListener('pointerover', onOver);
		document.addEventListener('focusin', onFocus);
		for (const type of ['pointerdown', 'keydown', 'wheel', 'focusout'] as const) document.addEventListener(type, hide, { passive: true, capture: true });
		return () => {
			clearTimeout(timer);
			document.removeEventListener('pointerover', onOver);
			document.removeEventListener('focusin', onFocus);
			for (const type of ['pointerdown', 'keydown', 'wheel', 'focusout'] as const) document.removeEventListener(type, hide, { capture: true });
		};
	}, []);

	// At the edge of the window it moves in
	useLayoutEffect(() => {
		const node = box.current;
		if (!node) return;
		node.style.setProperty('--in', '0px');
		const { left, right } = node.getBoundingClientRect();
		const over = left < GAP_PX ? GAP_PX - left : Math.min(0, innerWidth - GAP_PX - right);
		node.style.setProperty('--in', `${over}px`);
	}, [tip]);

	if (!tip) return null;
	return (
		<div className="cw-look">
			<div className="cw-tip" ref={box} data-side={tip.side} style={{ left: tip.x, top: tip.y }} aria-hidden="true">
				{tip.text}
				{tip.note && <span className="cw-tip-note">{tip.note}</span>}
			</div>
		</div>
	);
}
