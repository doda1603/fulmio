import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import type { CurrencyPair } from '$lib/currencies';
import { forexService } from '$lib/forexService';
import { errorText } from '$lib/react/errors';

const DEBOUNCE_MS = 300;

interface Answer {
	key: string;
	rate: number | null;
	/** Seconds */
	timestamp?: number;
	error: string | null;
}

export interface Rate {
	rate: number | null;
	timestamp?: number;
	error: string | null;
	loading: boolean;
	refresh: () => void;
}

async function load({ base, quote }: CurrencyPair, fresh: boolean): Promise<Omit<Answer, 'key'>> {
	if (base === quote) return { rate: 1, timestamp: Math.floor(Date.now() / 1000), error: null };
	try {
		const { rate, timestamp } = await forexService.getRateWithMeta(base, quote, fresh);
		return { rate, timestamp, error: null };
	} catch (error) {
		return { rate: null, error: errorText(error, t`Fehler beim Laden`) };
	}
}

/** The rate of a pair, null as long as nobody knows which one. A late answer for the last pair is dropped. */
export function useRate(pair: CurrencyPair | null): Rate {
	const [answer, setAnswer] = useState<Answer | null>(null);
	/** Goes up with every tap on „Aktualisieren“ */
	const [refreshes, setRefreshes] = useState(0);
	const base = pair?.base;
	const quote = pair?.quote;
	const key = `${base}${quote}/${refreshes}`;

	useEffect(() => {
		if (!base || !quote) return;
		let current = true;
		// Several changes in a row ask once, a tap on the button asks right away
		const timer = setTimeout(
			() => {
				void load({ base, quote }, refreshes > 0).then((loaded) => {
					if (current) setAnswer({ key, ...loaded });
				});
			},
			refreshes > 0 ? 0 : DEBOUNCE_MS
		);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [base, quote, refreshes, key]);

	const known = answer?.key === key ? answer : null;
	return {
		rate: known?.rate ?? null,
		timestamp: known?.timestamp,
		error: known?.error ?? null,
		loading: pair !== null && !known,
		refresh: () => setRefreshes((n) => n + 1)
	};
}
