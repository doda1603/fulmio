import { t } from '@lingui/core/macro';

export interface Currency {
	code: string;
	label: string;
	flag: string;
}

export const CURRENCIES: readonly Currency[] = [
	{ code: 'EUR', label: t`Euro`, flag: '🇪🇺' },
	{ code: 'USD', label: t`US-Dollar`, flag: '🇺🇸' },
	{ code: 'GBP', label: t`Britisches Pfund`, flag: '🇬🇧' },
	{ code: 'JPY', label: t`Japanischer Yen`, flag: '🇯🇵' },
	{ code: 'CHF', label: t`Schweizer Franken`, flag: '🇨🇭' },
	{ code: 'CAD', label: t`Kanadischer Dollar`, flag: '🇨🇦' },
	{ code: 'AUD', label: t`Australischer Dollar`, flag: '🇦🇺' },
	{ code: 'NZD', label: t`Neuseeland-Dollar`, flag: '🇳🇿' },
	// Scandinavia
	{ code: 'DKK', label: t`Dänische Krone`, flag: '🇩🇰' },
	{ code: 'NOK', label: t`Norwegische Krone`, flag: '🇳🇴' },
	{ code: 'SEK', label: t`Schwedische Krone`, flag: '🇸🇪' },
	{ code: 'ISK', label: t`Isländische Krone`, flag: '🇮🇸' },
	// Eastern Europe
	{ code: 'PLN', label: t`Polnischer Złoty`, flag: '🇵🇱' },
	// Turkey
	{ code: 'TRY', label: t`Türkische Lira`, flag: '🇹🇷' }
];

const find = (code: string) => CURRENCIES.find((currency) => currency.code === code);

export const currencyLabel = (code: string): string => find(code)?.label ?? code;
export const currencyFlag = (code: string): string => find(code)?.flag ?? '💱';

/** By code or name, everything without a search. */
export function searchCurrencies(query: string): Currency[] {
	const wanted = query.toLowerCase();
	return CURRENCIES.filter(({ code, label }) => code.toLowerCase().includes(wanted) || label.toLowerCase().includes(wanted));
}

export interface CurrencyPair {
	base: string;
	quote: string;
}

// eslint-disable-next-line no-restricted-syntax -- key in localStorage
const storageKey = (userId: string | undefined) => `fx:last:${userId || 'anon'}`;

/** The pair this device showed last, null if there is none or it is no longer on offer. */
export function readLastPair(userId: string | undefined): CurrencyPair | null {
	try {
		const { base, quote } = JSON.parse(localStorage.getItem(storageKey(userId)) ?? '{}');
		return find(base) && find(quote) ? { base, quote } : null;
	} catch {
		return null;
	}
}

export function rememberLastPair(userId: string | undefined, { base, quote }: CurrencyPair): void {
	try {
		localStorage.setItem(storageKey(userId), JSON.stringify({ base, quote }));
	} catch {
		// Private mode or full storage, the server has it too
	}
}
