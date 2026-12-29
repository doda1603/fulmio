import { useState, type RefCallback } from 'react';

/** A ref and the inner size of its element, 0 until it is on the page. For the width alone there is useWidth. */
export function useSize(): [ref: RefCallback<HTMLElement>, size: { width: number; height: number }] {
	const [size, setSize] = useState({ width: 0, height: 0 });

	function ref(node: HTMLElement | null) {
		if (!node) return;
		const measure = () =>
			setSize((last) => (last.width === node.clientWidth && last.height === node.clientHeight ? last : { width: node.clientWidth, height: node.clientHeight }));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}

	return [ref, size];
}
