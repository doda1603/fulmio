import { t } from '@lingui/core/macro';
import { currentMonthValue, currentWeekValue, formatDate, type BucketGranularity, type RangeMode, type TimeRange } from '$lib/consumptionService';
import { pickerInput, segment, segmented } from './ui';

/** The chosen time span. Month and week keep their value while another mode is on. */
export interface Range {
	mode: RangeMode;
	month: string;
	week: string;
}

export function lastYear(): Range {
	return { mode: '1y', month: currentMonthValue(), week: currentWeekValue() };
}

const PRESETS: { id: TimeRange; label: string; title: string }[] = [
	{ id: '30d', label: t`30 T`, title: t`Letzte 30 Tage` },
	{ id: '6m', label: t`6 M`, title: t`Letzte 6 Monate` },
	{ id: '1y', label: t`12 M`, title: t`Letzte 12 Monate` },
	{ id: 'all', label: t`Alle`, title: t`Gesamter Zeitraum` }
];

export function RangeSelector({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
	const { mode } = range;
	// The pickers keep their own value (defaultValue): half-typed input reads as empty,
	// and a controlled field would jump back to the old month in the middle of typing.
	return (
		<div className="flex flex-wrap items-center gap-2">
			<div className={segmented} role="group" aria-label={t`Zeitraum`}>
				{PRESETS.map((p) => (
					<button key={p.id} type="button" title={p.title} aria-pressed={mode === p.id} className={segment(mode === p.id)} onClick={() => onChange({ ...range, mode: p.id })}>
						{p.label}
					</button>
				))}
				<button type="button" aria-pressed={mode === 'month'} className={segment(mode === 'month')} onClick={() => onChange({ ...range, mode: 'month' })}>
					{t`Monat`}
				</button>
				<button type="button" aria-pressed={mode === 'week'} className={segment(mode === 'week')} onClick={() => onChange({ ...range, mode: 'week' })}>
					{t`Woche`}
				</button>
			</div>

			{mode === 'month' && (
				<input type="month" aria-label={t`Monat wählen`} defaultValue={range.month} onChange={(e) => e.target.value && onChange({ ...range, month: e.target.value })} className={pickerInput} />
			)}
			{mode === 'week' && (
				<input type="week" aria-label={t`Woche wählen`} defaultValue={range.week} onChange={(e) => e.target.value && onChange({ ...range, week: e.target.value })} className={pickerInput} />
			)}
		</div>
	);
}

/** Bars per month or per week, in the head of a chart. */
export function GranularitySwitch({ value, onChange }: { value: BucketGranularity; onChange: (value: BucketGranularity) => void }) {
	return (
		<div className={segmented} role="group" aria-label={t`Zeitraster`}>
			<button type="button" className={segment(value === 'month')} onClick={() => onChange('month')}>
				{t`Monat`}
			</button>
			<button type="button" className={segment(value === 'week')} onClick={() => onChange('week')}>
				{t`Woche`}
			</button>
		</div>
	);
}

/** Bars go back twelve months or twelve weeks, whatever range the figures show. */
export function breakdownSpan(granularity: BucketGranularity): { start: string; end: string } {
	const now = new Date();
	const start = granularity === 'week' ? new Date(now.getTime() - 12 * 7 * 86_400_000) : new Date(now.getFullYear(), now.getMonth() - 11, 1);
	return { start: formatDate(start), end: formatDate(now) };
}
