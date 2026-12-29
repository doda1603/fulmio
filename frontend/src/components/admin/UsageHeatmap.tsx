import { t } from '@lingui/core/macro';
import { heatOpacity, maxUsageCell, usageName, type UsageRow } from '$lib/adminInsights';
import { locale } from '$lib/i18n/language';
import { card, cardTitle, muted } from './ui';

export function UsageHeatmap({ rows, modules }: { rows: UsageRow[]; modules: string[] }) {
	const max = maxUsageCell(rows);
	return (
		<section className={card} aria-labelledby="admin-usage-users">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pt-4">
				<h2 id="admin-usage-users" className={cardTitle}>
					{t`Nutzung pro Benutzer`}
				</h2>
				{/* Scale of the single hue: more calls, stronger fill */}
				<p className={`${muted} m-0 flex items-center gap-1.5`}>
					{t`wenig`}
					<span className="h-2 w-16 rounded-sm" style={{ background: 'linear-gradient(90deg, rgb(99 102 241 / 0.1), rgb(99 102 241 / 0.7))' }} aria-hidden="true" />
					{t`viel`}
				</p>
			</div>
			<div className="mt-2 overflow-x-auto pb-2">
				<table className="w-full min-w-max border-collapse text-sm">
					<thead>
						<tr>
							<th className="sticky left-0 z-10 bg-white px-4 py-2 text-left text-xs font-medium text-gray-600 dark:bg-[#0c1118] dark:text-gray-400" scope="col">
								{t`Benutzer`}
							</th>
							{modules.map((module) => (
								<th key={module} className="px-1 py-2 text-center text-[0.6875rem] font-medium text-gray-600 dark:text-gray-400" scope="col">
									<span className="block min-w-11 whitespace-nowrap px-1">{usageName(module)}</span>
								</th>
							))}
							<th className="px-3 py-2 text-right text-xs font-medium text-gray-600 dark:text-gray-400" scope="col">
								{t`Gesamt`}
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.userId}>
								<th className="sticky left-0 z-10 max-w-32 truncate bg-white px-4 py-1 text-left text-sm font-medium text-gray-900 dark:bg-[#0c1118] dark:text-gray-100" scope="row">
									{row.username}
								</th>
								{modules.map((module) => (
									<td key={module} className="p-0.5 text-center text-xs tabular-nums">
										<Cell calls={row.modules[module] ?? 0} max={max} title={`${row.username}, ${usageName(module)}`} />
									</td>
								))}
								<td className="px-3 py-1 text-right font-semibold tabular-nums text-gray-900 dark:text-white">{row.total.toLocaleString(locale)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

function Cell({ calls, max, title }: { calls: number; max: number; title: string }) {
	if (calls <= 0) return <span className="block py-1 text-gray-400 dark:text-gray-600">–</span>;
	return (
		<span className="block rounded-md py-1 font-semibold text-gray-900 dark:text-white" style={{ backgroundColor: `rgb(99 102 241 / ${heatOpacity(calls, max)})` }} title={`${title}: ${calls}`}>
			{calls.toLocaleString(locale)}
		</span>
	);
}
