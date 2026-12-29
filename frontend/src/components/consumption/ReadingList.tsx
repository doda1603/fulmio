import { plural, t } from '@lingui/core/macro';
import { useState } from 'react';
import type { ConsumptionMeter, ConsumptionReading } from '$lib/consumptionService';
import { dateOnly, daysBetween, displayDate, fmtNum } from '$lib/consumptionFormat';
import { card } from './ui';

interface Props {
	meter: ConsumptionMeter;
	readings: ConsumptionReading[];
	onEdit: (reading: ConsumptionReading) => void;
}

interface Row {
	reading: ConsumptionReading;
	delta: number | null;
	perDay: number | null;
	days: number | null;
	feedDelta: number | null;
	prodDelta: number | null;
}

/** Newest first. Each row compares with the previous reading that carries the same register. */
function toRows(readings: ConsumptionReading[]): Row[] {
	const rows: Row[] = [];
	let prev: ConsumptionReading | null = null;
	let prevFeed: number | null = null;
	let prevProd: number | null = null;
	for (const r of readings) {
		const days = prev ? daysBetween(prev.reading_date, r.reading_date) : null;
		const delta = prev ? r.value - prev.value : null;
		rows.push({
			reading: r,
			delta,
			days,
			perDay: delta != null && days ? delta / days : null,
			feedDelta: r.feed_in_value != null && prevFeed != null ? r.feed_in_value - prevFeed : null,
			prodDelta: r.production_value != null && prevProd != null ? r.production_value - prevProd : null
		});
		prev = r;
		prevFeed = r.feed_in_value ?? prevFeed;
		prevProd = r.production_value ?? prevProd;
	}
	return rows.reverse();
}

export function ReadingList({ meter, readings, onEdit }: Props) {
	const [limit, setLimit] = useState(30);
	const rows = toRows(readings);

	return (
		<div className={`${card} overflow-hidden`}>
			<ul className="divide-y divide-gray-100 dark:divide-gray-800">
				{rows.slice(0, limit).map((row) => (
					<ReadingRow key={row.reading.id} row={row} unit={meter.unit} onEdit={onEdit} />
				))}
			</ul>
			{rows.length > limit && (
				<button
					type="button"
					onClick={() => setLimit(limit + 50)}
					className="w-full border-t border-gray-100 px-4 py-3 text-sm font-medium text-amber-700 hover:bg-gray-50 dark:border-gray-800 dark:text-amber-400 dark:hover:bg-gray-800/50"
				>
					{t`Ältere anzeigen (${rows.length - limit})`}
				</button>
			)}
		</div>
	);
}

function ReadingRow({ row, unit, onEdit }: { row: Row; unit: string; onEdit: (reading: ConsumptionReading) => void }) {
	const { reading: r, delta, days, perDay, feedDelta, prodDelta } = row;
	return (
		<li>
			<button
				type="button"
				onClick={() => onEdit(r)}
				className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-gray-50 focus:outline-none focus-visible:bg-amber-50 dark:hover:bg-gray-800/50 dark:focus-visible:bg-amber-500/10"
			>
				<div className="w-16 shrink-0 pt-0.5">
					<p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{displayDate(r.reading_date, false)}</p>
					<p className="text-[11px] text-gray-400">{dateOnly(r.reading_date).slice(0, 4)}</p>
				</div>
				<div className="min-w-0 flex-1">
					<p className="text-sm tabular-nums text-gray-900 dark:text-gray-100">
						<span className="font-semibold">{fmtNum(r.value)}</span> <span className="text-gray-400">{unit}</span>
					</p>
					{delta != null ? (
						<p className="text-xs text-gray-500 dark:text-gray-400">
							<span className={delta < 0 ? 'font-medium text-red-600 dark:text-red-400' : ''}>
								{delta >= 0 ? '+' : ''}
								{fmtNum(delta)} {unit}
							</span>{' '}
							{days != null && plural(days, { one: 'in # Tag', other: 'in # Tagen' })}
							{perDay != null && delta >= 0 && ` · ${t`Ø ${fmtNum(perDay)}/Tag`}`}
						</p>
					) : (
						<p className="text-xs text-gray-400">{t`Erste Ablesung`}</p>
					)}
					{(r.feed_in_value != null || r.production_value != null) && (
						<p className="mt-1 flex flex-wrap gap-x-3 text-xs text-gray-500 dark:text-gray-400">
							{r.feed_in_value != null && (
								<span>
									☀️ {fmtNum(r.feed_in_value)}{' '}{t`kWh`}{' '}{feedDelta != null && <span className="ml-0.5 text-amber-700 dark:text-amber-400">(+{fmtNum(feedDelta)})</span>}
								</span>
							)}
							{r.production_value != null && (
								<span>
									{t`PV`}{' '}{fmtNum(r.production_value)}{' '}{t`kWh`}{' '}{prodDelta != null && <span className="ml-0.5 text-emerald-700 dark:text-emerald-400">(+{fmtNum(prodDelta)})</span>}
								</span>
							)}
						</p>
					)}
					{r.note && <p className="mt-1 truncate text-xs italic text-gray-400">{r.note}</p>}
				</div>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mt-1 h-4 w-4 shrink-0 text-gray-300 dark:text-gray-600" aria-hidden="true">
					<path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
				</svg>
			</button>
		</li>
	);
}
