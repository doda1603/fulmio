const PRICE = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const WHOLE = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

export const formatPrice = (value: number) => (Number.isFinite(value) ? PRICE.format(value) : '–');
export const formatNumber = (value: number) => (Number.isFinite(value) ? WHOLE.format(value) : '–');
export const formatPercent = (value: number) => (Number.isFinite(value) ? `${value.toFixed(2).replace('.', ',')} %` : '–');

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
