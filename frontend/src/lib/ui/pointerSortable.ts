/**
 * Reordering for a list via pointer events, so it works with touch as well as mouse
 * (HTML5 drag and drop does not fire on mobile browsers).
 *
 * Markup: the node's direct children carry `data-sort-item="<id>"`, each has a
 * `data-sort-handle` element (ideally a button, which also gets ArrowUp/ArrowDown support).
 */
export interface SortableOptions {
	onReorder: (fromIndex: number, toIndex: number) => void;
	onDragStateChange?: (dragging: boolean) => void;
	disabled?: boolean;
}

const EDGE_SCROLL_ZONE = 80;
const EDGE_SCROLL_SPEED = 12;

/** For an effect with the list from a ref: `useEffect(() => pointerSortable(list.current!, …).destroy, [])`. */
export function pointerSortable(node: HTMLElement, options: SortableOptions) {
	let drag: {
		pointerId: number;
		handle: HTMLElement;
		items: HTMLElement[];
		from: number;
		to: number;
		startPageY: number;
		lastClientY: number;
		tops: number[];
		heights: number[];
		shift: number;
		frame: number;
	} | null = null;

	const itemsOf = () => Array.from(node.querySelectorAll<HTMLElement>(':scope > [data-sort-item]'));

	function layout() {
		if (!drag) return;
		const { items, from, tops, heights, shift } = drag;
		const pageY = drag.lastClientY + window.scrollY;
		const dy = pageY - drag.startPageY;
		const center = tops[from] + heights[from] / 2 + dy;
		let to = from;
		items.forEach((item, i) => {
			if (i === from) return;
			const mid = tops[i] + heights[i] / 2;
			let offset = 0;
			if (i < from && center < mid) {
				offset = shift;
				to = Math.min(to, i);
			} else if (i > from && center > mid) {
				offset = -shift;
				to = Math.max(to, i);
			}
			item.style.transform = offset ? `translateY(${offset}px)` : '';
		});
		items[from].style.transform = `translateY(${dy}px)`;
		drag.to = to;
	}

	function tick() {
		if (!drag) return;
		const y = drag.lastClientY;
		if (y < EDGE_SCROLL_ZONE) window.scrollBy(0, -EDGE_SCROLL_SPEED);
		else if (y > window.innerHeight - EDGE_SCROLL_ZONE) window.scrollBy(0, EDGE_SCROLL_SPEED);
		layout();
		drag.frame = requestAnimationFrame(tick);
	}

	function onPointerDown(event: PointerEvent) {
		if (options.disabled || drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
		const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-sort-handle]');
		const item = handle?.closest<HTMLElement>('[data-sort-item]');
		if (!handle || !item || item.parentElement !== node) return;
		const items = itemsOf();
		const from = items.indexOf(item);
		if (from === -1 || items.length < 2) return;

		event.preventDefault();
		handle.setPointerCapture(event.pointerId);
		const rects = items.map((el) => el.getBoundingClientRect());
		const gap = from < items.length - 1 ? rects[from + 1].top - rects[from].bottom : from > 0 ? rects[from].top - rects[from - 1].bottom : 0;
		drag = {
			pointerId: event.pointerId,
			handle,
			items,
			from,
			to: from,
			startPageY: event.clientY + window.scrollY,
			lastClientY: event.clientY,
			tops: rects.map((r) => r.top + window.scrollY),
			heights: rects.map((r) => r.height),
			shift: rects[from].height + Math.max(0, gap),
			frame: 0
		};
		items.forEach((el, i) => {
			el.style.transition = i === from ? 'none' : 'transform 150ms ease';
			el.style.willChange = 'transform';
		});
		item.dataset.dragging = 'true';
		options.onDragStateChange?.(true);
		drag.frame = requestAnimationFrame(tick);
	}

	function onPointerMove(event: PointerEvent) {
		if (!drag || event.pointerId !== drag.pointerId) return;
		event.preventDefault();
		drag.lastClientY = event.clientY;
	}

	function finish(event: PointerEvent, commit: boolean) {
		if (!drag || event.pointerId !== drag.pointerId) return;
		const { items, from, to, frame, handle } = drag;
		cancelAnimationFrame(frame);
		drag = null;
		try {
			handle.releasePointerCapture(event.pointerId);
		} catch {}
		// Reset without animation: the DOM gets reordered in the same frame, so nothing jumps.
		items.forEach((el) => {
			el.style.transition = 'none';
			el.style.transform = '';
			el.style.willChange = '';
			delete el.dataset.dragging;
		});
		requestAnimationFrame(() => items.forEach((el) => (el.style.transition = '')));
		options.onDragStateChange?.(false);
		if (commit && from !== to) options.onReorder(from, to);
	}

	const onPointerUp = (event: PointerEvent) => finish(event, true);
	const onPointerCancel = (event: PointerEvent) => finish(event, false);

	function onKeyDown(event: KeyboardEvent) {
		if (options.disabled || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
		const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-sort-handle]');
		const item = handle?.closest<HTMLElement>('[data-sort-item]');
		if (!handle || !item || item.parentElement !== node) return;
		const items = itemsOf();
		const from = items.indexOf(item);
		const to = from + (event.key === 'ArrowUp' ? -1 : 1);
		if (to < 0 || to >= items.length) return;
		event.preventDefault();
		const id = item.dataset.sortItem;
		options.onReorder(from, to);
		// Keep focus on the moved item's handle after the list re-renders.
		requestAnimationFrame(() => {
			node.querySelector<HTMLElement>(`[data-sort-item="${CSS.escape(id ?? '')}"] [data-sort-handle]`)?.focus();
		});
	}

	node.addEventListener('pointerdown', onPointerDown);
	node.addEventListener('pointermove', onPointerMove);
	node.addEventListener('pointerup', onPointerUp);
	node.addEventListener('pointercancel', onPointerCancel);
	node.addEventListener('keydown', onKeyDown);

	return {
		destroy() {
			if (drag) cancelAnimationFrame(drag.frame);
			node.removeEventListener('pointerdown', onPointerDown);
			node.removeEventListener('pointermove', onPointerMove);
			node.removeEventListener('pointerup', onPointerUp);
			node.removeEventListener('pointercancel', onPointerCancel);
			node.removeEventListener('keydown', onKeyDown);
		}
	};
}

/** Moves one entry of an array, returning a new array. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
	const next = [...list];
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved);
	return next;
}
