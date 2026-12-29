import { useLayoutEffect, useRef, type RefObject } from 'react';

const FLIP = 'flip';

/**
 * When the children of a list change places, each glides from where it was. Call the
 * returned function right before the state that reorders them is set, it measures.
 *
 * Not <ViewTransition>: it freezes the page into pictures while it plays, and the grid is
 * reordered under a finger that is still dragging.
 */
export function useFlip(list: RefObject<HTMLElement | null>, duration: number): () => void {
	const before = useRef<Map<Element, DOMRect> | null>(null);

	useLayoutEffect(() => {
		const from = before.current;
		before.current = null;
		if (!from || !list.current) return;
		const nodes = [...list.current.children];
		// What is new to the list plays its way in undisturbed
		for (const node of nodes) if (from.has(node)) settle(node);
		for (const node of nodes) {
			const start = from.get(node);
			if (start && duration) glide(node, start, node.getBoundingClientRect(), duration);
		}
	});

	return () => {
		before.current = new Map([...(list.current?.children ?? [])].map((node) => [node, node.getBoundingClientRect()]));
	};
}

/**
 * Ends what still runs on an entry. Its last glide, so it can be measured where it stands,
 * and every entrance: an element that moves in the document starts its CSS animations
 * again, and the card would blink.
 */
function settle(node: Element) {
	for (const animation of node.getAnimations({ subtree: true })) {
		if (animation.id === FLIP) animation.cancel();
		else if (animation instanceof CSSAnimation && animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
	}
}

function glide(node: Element, from: DOMRect, to: DOMRect, duration: number) {
	const x = from.left + from.width / 2 - (to.left + to.width / 2);
	const y = from.top + from.height / 2 - (to.top + to.height / 2);
	const [scaleX, scaleY] = [from.width / to.width, from.height / to.height];
	if (!x && !y && scaleX === 1 && scaleY === 1) return;
	node.animate([{ transform: `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})` }, { transform: 'none' }], {
		id: FLIP,
		duration,
		// cubicOut
		easing: 'cubic-bezier(0.33, 1, 0.68, 1)'
	});
}
