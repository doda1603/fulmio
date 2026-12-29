import { useEffect, useEffectEvent, useState } from 'react';
import { failureOf } from '$lib/react/errors';
import { showError } from './toast';

/**
 * Data of an admin page that is loaded once and again after each change. If that fails,
 * a toast says so and the last state stays.
 */
export function useList<T>(load: () => Promise<T>, empty: T, failure: string): { data: T; loading: boolean; reload: () => Promise<void> } {
	const [data, setData] = useState(empty);
	const [loading, setLoading] = useState(true);

	function reload(): Promise<void> {
		return failureOf(async () => setData(await load()), failure).then((problem) => {
			if (problem) showError(problem);
			setLoading(false);
		});
	}

	const start = useEffectEvent(reload);
	useEffect(() => {
		start();
	}, []);

	return { data, loading, reload };
}
