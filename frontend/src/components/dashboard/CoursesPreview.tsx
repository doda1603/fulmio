import { percent } from '$lib/i18n/format';
import { t } from '@lingui/core/macro';
import { fetchSelections } from '$lib/coursesService';
import { locale } from '$lib/i18n/language';
import { useLoaded } from '$lib/react/useLoaded';
import { EmptyHint } from './EmptyHint';
import { caption, pill, placeholder } from './ui';
import { WidgetCard } from './WidgetCard';

const SHOWN_COINS = 3;

function formatPrice(price: number): string {
	if (price >= 1000) return `$${(price / 1000).toFixed(1)}k`;
	return `$${price.toFixed(price >= 1 ? 2 : 4)}`;
}

function formatChange(change: number): string {
	const value = Math.abs(change).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	return `${change >= 0 ? '+' : '−'}${percent(value)}`;
}

export function CoursesPreview() {
	const { data, pending } = useLoaded('coins', fetchSelections);
	const coins = (data ?? []).flatMap(({ coin_symbol, course }) => (course ? [{ symbol: coin_symbol, price: course.price_usd, change: course.percent_change_24h }] : [])).slice(0, SHOWN_COINS);

	return (
		<WidgetCard href="/courses" title={t`Cryptokurse`} module="courses" accent="cyan">
			{pending ? (
				<div className="space-y-2">
					{Array.from({ length: SHOWN_COINS }, (_, i) => (
						<div key={i} className={`${placeholder} h-5 w-full`} />
					))}
				</div>
			) : coins.length > 0 ? (
				<>
					<ul className="m-0 list-none space-y-1.5 p-0">
						{coins.map(({ symbol, price, change }) => (
							<li key={symbol} className="flex items-center justify-between gap-2 text-sm">
								<span className="min-w-0 truncate font-semibold text-gray-900 dark:text-gray-100">{symbol}</span>
								<span className="flex shrink-0 items-center gap-2 tabular-nums">
									<span className="hidden text-gray-600 dark:text-gray-300 @[13rem]:inline">{formatPrice(price)}</span>
									<span
										className={`${pill} ${
											change >= 0
												? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200'
												: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200'
										}`}
									>
										{formatChange(change)}
									</span>
								</span>
							</li>
						))}
					</ul>
					<p className={`${caption} m-0 mt-auto pt-2`}>{t`24 h Änderung`}</p>
				</>
			) : (
				<EmptyHint text={t`Keine Coins ausgewählt`} action={t`Coins wählen`} accent="cyan" />
			)}
		</WidgetCard>
	);
}
