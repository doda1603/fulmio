import { useSyncExternalStore } from 'react';
import type { Stand } from '$lib/financePlan/stand';

export function useStand<T extends object>(stand: Stand<T>): Readonly<T> {
	return useSyncExternalStore(stand.subscribe, stand.get);
}
