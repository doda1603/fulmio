import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * The newest value of a prop or state, for code that goes on after an `await` or in a
 * timer. Such code keeps the values of the render it was made in.
 */
export function useLatest<T>(value: T): RefObject<T> {
	const latest = useRef(value);
	useLayoutEffect(() => {
		latest.current = value;
	});
	return latest;
}
