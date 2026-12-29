import { t } from '@lingui/core/macro';
import type { RankRow } from '$lib/adminInsights';
import { locale } from '$lib/i18n/language';
import { Segmented, Skeleton } from './parts';
import { card, cardTitle, muted } from './ui';

interface Props<T extends string> {
	id: string;
	title: string;
	/** What the figures add up to, shown once they are there. */
	total: string;
	periods: { value: T; label: string }[];
	period: T;
	/** Spoken name of the choice of a period */
	periodLabel: string;
	onPeriod: (period: T) => void;
	/** null until there is a first answer */
	rows: RankRow[] | null;
	pending: boolean;
	error: string | null;
	/** Spoken name of the ranking */
	label: string;
	empty: string;
	/** Lines to reserve while loading */
	lines: number;
}

/** A ranking over a chosen period. */
export function RankCard<T extends string>({ id, title, total, periods, period, periodLabel, onPeriod, rows, pending, error, label, empty, lines }: Props<T>) {
	return (
		<section className={`${card} p-4`} aria-labelledby={id}>
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<div>
					<h2 id={id} className={cardTitle}>
						{title}
					</h2>
					<p className={`${muted} m-0`}>{pending ? t`Lädt …` : total}</p>
				</div>
				<Segmented label={periodLabel} options={periods} value={period} onChange={onPeriod} />
			</div>

			<div className="mt-4">
				{pending && !rows ? (
					<Skeleton count={lines} className="space-y-2" bar="h-5 rounded" />
				) : error ? (
					<p className="m-0 text-sm text-red-700 dark:text-red-300">{error}</p>
				) : rows?.length ? (
					<div className={`transition-opacity ${pending ? 'opacity-50' : ''}`}>
						<Bars rows={rows} label={label} />
					</div>
				) : (
					<p className={`${muted} m-0`}>{empty}</p>
				)}
			</div>
		</section>
	);
}

/** One series, one colour: the length carries the value, the number sits at the tip. */
function Bars({ rows, label }: { rows: RankRow[]; label: string }) {
	const max = Math.max(1, ...rows.map((r) => r.value));
	return (
		<ul className="m-0 list-none space-y-1.5 p-0" aria-label={label}>
			{rows.map((row) => (
				<li key={row.key} className="grid grid-cols-[minmax(0,6.75rem)_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)]">
					<span className="flex min-w-0 items-center gap-1.5 text-sm text-gray-700 dark:text-gray-300">
						{row.icon && (
							<span className="shrink-0" aria-hidden="true">
								{row.icon}
							</span>
						)}
						<span className="truncate">{row.label}</span>
					</span>
					<span className="flex min-w-0 items-center gap-2">
						<span
							className={`h-3.5 min-w-0.5 rounded-r-[4px] ${row.key === '__rest' ? 'bg-gray-300 dark:bg-gray-600' : 'bg-indigo-500 dark:bg-indigo-400'}`}
							style={{ width: `calc((100% - 3.5rem) * ${row.value / max})`, transition: 'width 0.5s cubic-bezier(0.22, 0.61, 0.36, 1)' }}
						/>
						<span className="text-xs font-semibold tabular-nums text-gray-700 dark:text-gray-300">{row.value.toLocaleString(locale)}</span>
					</span>
				</li>
			))}
		</ul>
	);
}
