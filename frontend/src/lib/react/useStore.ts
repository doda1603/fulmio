import { useSyncExternalStore } from 'react';
import { get, type Readable } from '../store';

/** The value of a store (lib/store.ts), follows every change. */
export function useStore<T>(store: Readable<T>): T {
	return useSyncExternalStore(
		(onChange) => store.subscribe(onChange),
		() => get(store)
	);
}
