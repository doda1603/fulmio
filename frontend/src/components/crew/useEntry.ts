import { useEffect, useRef, type MouseEvent } from 'react';
import { revealDelta } from '$lib/ui/keyboardInset';
import { menuAt } from './Menu';
import { useLongPress } from './useLongPress';

/** Room above and below an entry that is brought in sight */
const IN_SIGHT_PX = 36;

/** With a mouse a menu, with a finger a sheet after holding it. For elements that do something else when clicked. */
export function useActions(onOpen: (at?: ReturnType<typeof menuAt>) => void) {
	const { pressed, handlers } = useLongPress(() => onOpen());
	return {
		pressed,
		handlers: {
			...handlers,
			onContextMenu(event: MouseEvent) {
				handlers.onContextMenu(event);
				const at = menuAt(event);
				if (!at) return;
				event.preventDefault();
				onOpen(at);
			}
		}
	};
}

/**
 * For `ref`: brings the entry in sight when it becomes the current one from elsewhere, by a key or a
 * search. Only its own list moves, `scrollIntoView` would also push the panes of a phone aside.
 */
export function useInSight(current: boolean) {
	const node = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const list = current ? node.current!.closest('.cw-scroll, .cw-rail') : null;
		if (!list) return;
		const [item, frame] = [node.current!.getBoundingClientRect(), list.getBoundingClientRect()];
		list.scrollTop += revealDelta(item.top - IN_SIGHT_PX, item.bottom + IN_SIGHT_PX, frame.top, frame.bottom);
	}, [current]);
	return node;
}
