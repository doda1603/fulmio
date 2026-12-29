import { useState, type RefCallback } from 'react';

/** A ref and the width of its element, 0 until it is on the page. */
export function useWidth(): [ref: RefCallback<HTMLElement>, width: number] {
	const [width, setWidth] = useState(0);

	function ref(node: HTMLElement | null) {
		if (!node) return;
		const measure = () => setWidth(node.clientWidth);
		// At once, so a chart is there in the first frame and not only in the second.
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}

	return [ref, width];
}
