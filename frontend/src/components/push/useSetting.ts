import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { errorText } from '$lib/react/errors';
import { useLoaded } from '$lib/react/useLoaded';

export interface Setting<T> {
	/** Null until it is loaded */
	value: T | null;
	problem: string | null;
	/** Shows the change at once and takes it back if the server refuses it */
	change: (next: T) => void;
}

/** One setting of the account: loaded, changed at once, saved one after the other. */
export function useSetting<T>(key: string, load: () => Promise<T>, save: (value: T) => Promise<unknown>): Setting<T> {
	const { data, error } = useLoaded(key, load, t`Gerade nicht erreichbar.`);
	const [own, setOwn] = useState<{ value: T } | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const value = own ? own.value : data;

	function change(next: T) {
		const mine = { value: next };
		const before = own;
		setOwn(mine);
		setProblem(null);
		queue.current = queue.current
			.then(() => save(next))
			.catch((thrown: unknown) => {
				setOwn((last) => (last === mine ? before : last));
				setProblem(thrown instanceof TypeError ? t`Ohne Verbindung lässt sich das nicht ändern.` : errorText(thrown, t`Das ließ sich nicht speichern.`));
			});
	}

	return { value, problem: problem ?? error, change };
}
