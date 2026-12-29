import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useState } from 'react';
import { errorText } from './errors';

export interface Loaded<T> {
	/** The last answer. Stays while a new one is on its way and when that fails. */
	data: T | null;
	pending: boolean;
	error: string | null;
}

/**
 * Loads when the component appears and whenever `key` changes: it names all the request
 * depends on. An answer that arrives after the next request has started is dropped: a
 * slow one for the last range must not replace the one for the range on screen.
 */
export function useLoaded<T>(key: string, load: () => Promise<T>, fallback?: string): Loaded<T> {
	const [answer, setAnswer] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null });

	const request = useEffectEvent(async () => load());
	const explain = useEffectEvent((thrown: unknown) => errorText(thrown, fallback ?? t`Fehler beim Laden`));

	useEffect(() => {
		let current = true;
		request().then(
			(data) => {
				if (current) setAnswer({ key, data, error: null });
			},
			(thrown: unknown) => {
				const error = explain(thrown);
				if (current) setAnswer((last) => ({ key, data: last.data, error }));
			}
		);
		return () => {
			current = false;
		};
	}, [key]);

	const pending = answer.key !== key;
	return { data: answer.data, pending, error: pending ? null : answer.error };
}
