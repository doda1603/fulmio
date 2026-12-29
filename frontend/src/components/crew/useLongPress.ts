import { useEffect, useRef, useState, type MouseEvent, type TouchEvent } from 'react';

const LONG_PRESS_MS = 420;
/** The finger has to rest for a moment, otherwise everything lights up that somebody touches while scrolling */
const SHOW_MS = 110;
const SLOP_PX = 8;

/** Holding something opens its actions, scrolling does not. `handlers` belong on the element. */
export function useLongPress(onHold: () => void) {
	const [pressed, setPressed] = useState(false);
	const hold = useRef<{ timers: ReturnType<typeof setTimeout>[]; x: number; y: number } | null>(null);
	const held = useRef(false);
	function end() {
		hold.current?.timers.forEach(clearTimeout);
		hold.current = null;
		setPressed(false);
	}
	useEffect(() => () => hold.current?.timers.forEach(clearTimeout), []);
	return {
		pressed,
		handlers: {
			onTouchStart(event: TouchEvent) {
				end();
				held.current = false;
				if (event.touches.length !== 1) return;
				const { clientX: x, clientY: y } = event.touches[0];
				const show = setTimeout(() => setPressed(true), SHOW_MS);
				const open = setTimeout(() => {
					end();
					held.current = true;
					navigator.vibrate?.(8);
					onHold();
				}, LONG_PRESS_MS);
				hold.current = { timers: [show, open], x, y };
			},
			onTouchMove(event: TouchEvent) {
				const { current } = hold;
				if (!current) return;
				const { clientX, clientY } = event.touches[0];
				if (Math.hypot(clientX - current.x, clientY - current.y) > SLOP_PX) end();
			},
			onTouchEnd(event: TouchEvent) {
				end();
				// Letting go would count as a tap on what lies there now, and close the sheet again
				if (held.current && event.cancelable) event.preventDefault();
			},
			onTouchCancel: end,
			/** Android reports the long press as a right click too */
			onContextMenu(event: MouseEvent) {
				if ((event.nativeEvent as PointerEvent).pointerType === 'touch') event.preventDefault();
			}
		}
	};
}
