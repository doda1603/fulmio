import { t } from '@lingui/core/macro';
import { decimalMark, percent } from '$lib/i18n/format';
import { locale } from '$lib/i18n/language';

// Narrow: British English writes US$ otherwise
const PRICE = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2 });
const WHOLE = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });

export const formatPrice = (value: number) => (Number.isFinite(value) ? PRICE.format(value) : '–');
export function formatDollars(value: number): string {
	const amount = Number.isFinite(value) ? WHOLE.format(value) : '–';
	return t`${amount} $`;
}
export const formatPercent = (value: number) => (Number.isFinite(value) ? percent(value.toFixed(2).replace('.', decimalMark)) : '–');

export function changeClass(value: number): string {
	if (value > 0) return 'text-emerald-600 dark:text-emerald-300';
	if (value < 0) return 'text-red-600 dark:text-red-300';
	return 'text-gray-500';
}

export function iconPath(className: string, d: string) {
	return (
		<svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
			<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={d} />
		</svg>
	);
}
