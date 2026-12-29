import { plural, t } from '@lingui/core/macro';
import { useState } from 'react';
import {
	getLocationBreakdown,
	getLocationSeries,
	getLocationSummary,
	METER_TYPE_COLORS,
	METER_TYPE_ICONS,
	METER_TYPE_LABELS,
	METER_TYPE_UNITS,
	resolveRange,
	type BucketGranularity,
	type ConsumptionLocation,
	type MeterType
} from '$lib/consumptionService';
import { fmtEuro, fmtNum } from '$lib/consumptionFormat';
import { useLoaded } from '$lib/react/useLoaded';
import { AnomalyBanner } from './AnomalyBanner';
import { BreakdownChart } from './BreakdownChart';
import { breakdownSpan, GranularitySwitch, lastYear, RangeSelector } from './RangeSelector';
import { ReadingChart } from './ReadingChart';
import { StatCard, StatValue, YearOverYear } from './StatCard';
import { card, cardHeader, cardTitle } from './ui';

interface Props {
	location: ConsumptionLocation;
	meterType: MeterType;
	/** Bumped by the parent after readings changed. */
	version: number;
}

export function LocationTypeDetail({ location, meterType, version }: Props) {
	const [range, setRange] = useState(lastYear);
	const [granularity, setGranularity] = useState<BucketGranularity>('month');

	const { start, end } = resolveRange(range.mode, range.month, range.week);
	const figures = useLoaded(`${location.id}/${meterType}/${start}/${end}/${version}`, async () => {
		const [summary, series] = await Promise.all([getLocationSummary(location.id, start, end), getLocationSeries(location.id, meterType, start, end)]);
		return { stats: summary.by_type[meterType] ?? null, prediction: summary.prediction?.[meterType] ?? null, points: series.points || [] };
	});

	const breakdown = useLoaded(`${location.id}/${meterType}/${granularity}/${version}`, async () => {
		const span = breakdownSpan(granularity);
		return (await getLocationBreakdown(location.id, meterType, span.start, span.end, granularity)).buckets || [];
	});

	const unit = METER_TYPE_UNITS[meterType];
	const color = METER_TYPE_COLORS[meterType];
	const meterCount = (location.meters ?? []).filter((m) => m.meter_type === meterType && !m.archived).length;

	const stats = figures.data?.stats ?? null;
	const prediction = figures.data?.prediction ?? null;
	const points = figures.data?.points ?? [];
	const buckets = breakdown.error ? [] : (breakdown.data ?? []);
	const hasUsage = buckets.some((b) => b.usage != null);

	return (
		<div className="space-y-4">
			<AnomalyBanner prediction={prediction} type={meterType} />

			<RangeSelector range={range} onChange={setRange} />

			{figures.error && (
				<p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400" role="alert">
					{figures.error}
				</p>
			)}

			{figures.pending && !stats ? (
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
					{[0, 1, 2, 3].map((i) => (
						<div key={i} className="h-20 animate-pulse rounded-3xl bg-white/60 dark:bg-gray-800/60" />
					))}
				</div>
			) : (
				<>
					<div className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-4 ${figures.pending ? 'opacity-60' : ''}`}>
						<StatCard label={t({ message: 'Verbrauch', context: 'amount' })}>
							<StatValue unit={unit}>{fmtNum(stats?.total_usage, 0)}</StatValue>
						</StatCard>
						<StatCard label={t`Kosten`}>
							<StatValue>{fmtEuro(stats?.estimated_cost)}</StatValue>
						</StatCard>
						<StatCard label={t`Hochrechnung Jahr`}>
							<StatValue unit={unit}>{fmtNum(prediction?.projected_year, 0)}</StatValue>
							{prediction?.estimated_yearly_cost != null && <p className="text-[11px] text-gray-400">≈ {fmtEuro(prediction.estimated_yearly_cost)}</p>}
						</StatCard>
						<YearOverYear percent={prediction?.year_over_year_change_pct} />
					</div>

					{hasUsage && (
						<section className={`${card} pb-4`}>
							<div className={cardHeader}>
								<h3 className={cardTitle}>
									{METER_TYPE_ICONS[meterType]} {granularity === 'month' ? t`${METER_TYPE_LABELS[meterType]} pro Monat` : t`${METER_TYPE_LABELS[meterType]} pro Woche`}
									{meterCount > 1 ? ` · ${plural(meterCount, { one: '# Zähler', other: '# Zähler' })}` : ''}
								</h3>
								<GranularitySwitch value={granularity} onChange={setGranularity} />
							</div>
							<div className="px-2 pt-3 sm:px-4">
								<BreakdownChart buckets={buckets} unit={unit} color={color} />
							</div>
						</section>
					)}

					{points.length > 1 ? (
						<section className={`${card} pb-3`}>
							<div className={cardHeader}>
								<h3 className={cardTitle}>{meterCount > 1 ? t`Zählerstand (Summe)` : t`Zählerstand`}</h3>
							</div>
							<div className="px-2 pt-2 sm:px-4">
								<ReadingChart points={points} dailyRate={prediction?.daily_rate} color={color} unit={unit} />
							</div>
						</section>
					) : (
						!hasUsage && (
							<div className={`${card} px-6 py-10 text-center text-sm text-gray-500 dark:text-gray-400`}>
								{t`Noch zu wenig Ablesungen für ${METER_TYPE_LABELS[meterType]} im gewählten Zeitraum.`}
							</div>
						)
					)}
				</>
			)}
		</div>
	);
}
