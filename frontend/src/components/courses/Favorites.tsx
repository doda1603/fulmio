import { t } from '@lingui/core/macro';
import type { DetailedCourseSelection } from '$lib/coursesService';
import { changeClass, formatDollars, formatPercent, formatPrice } from './format';

/** From this many on the list scrolls in itself. */
const MAX_VISIBLE = 5;

interface Props {
	selections: DetailedCourseSelection[];
	busy: boolean;
	onRemove: (selection: DetailedCourseSelection) => void;
}

const rank = (selection: DetailedCourseSelection) => selection.course?.rank ?? Number.MAX_SAFE_INTEGER;

export function Favorites({ selections, busy, onRemove }: Props) {
	const scrolls = selections.length > MAX_VISIBLE;
	return (
		<section id="favorites-section" className="rounded-3xl border border-dashed border-gray-300/70 bg-gray-50/80 dark:border-gray-700 dark:bg-gray-800/40">
			<header className="flex items-center justify-between border-b border-dashed border-gray-300/70 px-6 py-4 dark:border-gray-700">
				<h3 className="text-lg font-semibold text-gray-700 dark:text-gray-200">{t`Deine Favoriten`}</h3>
				<p className="text-sm text-gray-500">{t`${selections.length} ausgewählt`}</p>
			</header>
			{selections.length === 0 ? (
				<div className="px-6 py-10 text-center text-gray-400">{t`Noch keine Kurse ausgewählt.`}</div>
			) : (
				<ul
					className={`divide-y divide-dashed divide-gray-300/70 dark:divide-gray-700 ${scrolls ? 'overflow-y-auto pr-2' : ''}`}
					style={{ maxHeight: scrolls ? '18rem' : 'none' }}
				>
					{[...selections]
						.sort((a, b) => rank(a) - rank(b))
						.map((selection) => (
							<li key={selection.coin_id} className="flex flex-col gap-4 px-6 py-5 md:flex-row md:items-center md:justify-between">
								<div>
									<p className="text-base font-semibold text-gray-800 dark:text-gray-100">{selection.coin_name}</p>
									<p className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{selection.coin_symbol}</p>
									{selection.course && (
										<div className="mt-2 flex flex-wrap gap-3 text-xs text-gray-500 dark:text-gray-400">
											<span>{t`Kurs: ${formatPrice(selection.course.price_usd)}`}</span>
											<span className={changeClass(selection.course.percent_change_24h)}>24h: {formatPercent(selection.course.percent_change_24h)}</span>
											<span>{t`Marktkap.: ${formatDollars(selection.course.market_cap_usd)}`}</span>
										</div>
									)}
								</div>
								<button
									type="button"
									className="self-start rounded-xl border border-red-200 px-4 py-2 text-sm font-semibold text-red-600 transition hover:border-red-400 hover:text-red-700 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-300 dark:border-red-500/40 dark:text-red-300 dark:hover:bg-red-500/20"
									onClick={() => onRemove(selection)}
									disabled={busy}
								>
									{t`Entfernen`}
								</button>
							</li>
						))}
				</ul>
			)}
		</section>
	);
}
