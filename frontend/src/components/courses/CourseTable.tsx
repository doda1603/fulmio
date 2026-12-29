import { t } from '@lingui/core/macro';
import type { CoinCourse } from '$lib/coursesService';
import { changeClass, formatDollars, formatPercent, formatPrice, iconPath } from './format';

interface Props {
	courses: CoinCourse[];
	favoriteIds: ReadonlySet<string>;
	loading: boolean;
	busy: boolean;
	onToggle: (course: CoinCourse) => void;
}

const COLUMNS: [title: string, width: string][] = [
	['#', 'w-16'],
	[t`Name`, 'w-48'],
	[t`Preis`, 'w-32'],
	['1h', 'w-24'],
	['24h', 'w-24'],
	['7d', 'w-24'],
	[t`Marktkapitalisierung`, 'w-40'],
	[t`Volumen (24h)`, 'w-40'],
	[t`Aktion`, 'w-40']
];

export function CourseTable({ courses, favoriteIds, loading, busy, onToggle }: Props) {
	return (
		<section className="rounded-3xl border border-white/40 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80 shadow-lg backdrop-blur">
			<header className="flex flex-col gap-2 border-b border-gray-200/70 px-6 py-6 dark:border-gray-800 md:flex-row md:items-center md:justify-between">
				<div>
					<h2 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">{t`Aktuelle Kurse`}</h2>
					<p className="text-sm text-gray-500 dark:text-gray-400">{t`Klicke auf einen Kurs, um ihn zu deinen Favoriten hinzuzufügen oder zu entfernen.`}</p>
				</div>
				<div className="inline-flex items-center gap-2 rounded-full bg-gray-100/80 px-4 py-2 text-xs font-semibold text-gray-500 dark:bg-gray-800/60 dark:text-gray-300">
					<div className="flex items-center gap-1">
						<span className="h-3 w-3 rounded-full bg-emerald-400" />
						{t`Favorit`}
					</div>
					<div className="flex items-center gap-1">
						<span className="h-3 w-3 rounded-full bg-gray-400" />
						{t`Nicht ausgewählt`}
					</div>
				</div>
			</header>

			{courses.length > 0 ? (
				<div className="overflow-x-auto">
					<div className="overflow-y-auto" style={{ maxHeight: 'calc(56px * 11)' }}>
						<table className="w-full min-w-[720px] table-fixed border-collapse">
							<thead className="bg-gray-100/90 sticky top-0 z-10 text-left text-xs uppercase tracking-wide text-gray-500 dark:bg-gray-800/90 dark:text-gray-300">
								<tr>
									{COLUMNS.map(([title, width]) => (
										<th key={title} className={`px-6 py-3 ${width}`}>
											{title}
										</th>
									))}
								</tr>
							</thead>
							<tbody className="divide-y divide-gray-100/80 dark:divide-gray-800">
								{courses.map((course) => (
									<Row key={course.id} course={course} favorite={favoriteIds.has(course.id)} busy={busy} onToggle={onToggle} />
								))}
							</tbody>
						</table>
					</div>
				</div>
			) : loading ? (
				<div className="flex flex-col items-center gap-4 px-6 py-16 text-gray-500">
					<div className="h-12 w-12 animate-spin rounded-full border-4 border-emerald-200 border-t-emerald-500" />
					<p className="text-sm">{t`Lade Kurse…`}</p>
				</div>
			) : (
				<div className="px-6 py-16 text-center text-gray-500 dark:text-gray-400">
					<p className="text-lg font-medium">{t`Keine Kurse gefunden.`}</p>
					<p className="mt-2 text-sm">{t`Passe deine Suche oder Filter an.`}</p>
				</div>
			)}
		</section>
	);
}

function Row({ course, favorite, busy, onToggle }: { course: CoinCourse; favorite: boolean; busy: boolean; onToggle: (course: CoinCourse) => void }) {
	return (
		<tr
			className={`transition ${favorite ? 'bg-emerald-50/60 dark:bg-emerald-500/10' : 'bg-white/80 dark:bg-gray-900/60'} hover:bg-emerald-100/60 dark:hover:bg-emerald-500/20`}
		>
			<td className="px-6 py-4 text-sm font-semibold text-gray-500 dark:text-gray-400">{course.rank}</td>
			<td className="px-6 py-4">
				<div className="flex items-center gap-3">
					<span className={`h-2.5 w-2.5 rounded-full ${favorite ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-600'}`} />
					<div>
						<p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{course.name}</p>
						<p className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{course.symbol}</p>
					</div>
				</div>
			</td>
			<td className="px-6 py-4 text-sm font-mono text-gray-900 dark:text-gray-100">{formatPrice(course.price_usd)}</td>
			{[course.percent_change_1h, course.percent_change_24h, course.percent_change_7d].map((change, i) => (
				<td key={i} className={`px-6 py-4 text-sm font-semibold ${changeClass(change)}`}>
					{formatPercent(change)}
				</td>
			))}
			<td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-200">{formatDollars(course.market_cap_usd)}</td>
			<td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-200">{formatDollars(course.volume24_usd)}</td>
			<td className="px-6 py-4">
				<button
					type="button"
					className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold shadow transition focus:outline-none focus:ring-2 focus:ring-offset-2 ${
						favorite
							? 'bg-white text-emerald-600 shadow-emerald-200 hover:bg-emerald-50 focus:ring-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200'
							: 'bg-emerald-500 text-white shadow-emerald-300 hover:bg-emerald-600 focus:ring-emerald-400'
					}`}
					onClick={() => onToggle(course)}
					disabled={busy}
				>
					{iconPath('h-4 w-4', favorite ? 'M5 13l4 4L19 7' : 'M12 4v16m8-8H4')}
					{favorite ? t`Entfernen` : t`Hinzufügen`}
				</button>
			</td>
		</tr>
	);
}
