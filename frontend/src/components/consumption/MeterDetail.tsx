import { t } from '@lingui/core/macro';
import { useState } from 'react';
import {
	exportMeterCSV,
	getMeterBreakdown,
	getMeterPrediction,
	getMeterStats,
	getReadings,
	METER_TYPE_COLORS,
	METER_TYPE_ICONS,
	METER_TYPE_LABELS,
	resolveRange,
	type BucketGranularity,
	type ConsumptionBucket,
	type ConsumptionMeter,
	type ConsumptionPrediction,
	type ConsumptionReading,
	type ConsumptionStats
} from '$lib/consumptionService';
import { dateOnly, displayDate, fmtEuro, fmtNum, fmtPct, relativeDay } from '$lib/consumptionFormat';
import { failureOf } from '$lib/react/errors';
import { useLoaded } from '$lib/react/useLoaded';
import { ActionMenu } from './ActionMenu';
import { AnomalyBanner } from './AnomalyBanner';
import { BreakdownChart } from './BreakdownChart';
import { PriceHistory } from './PriceHistory';
import { breakdownSpan, GranularitySwitch, lastYear, RangeSelector, type Range } from './RangeSelector';
import { ReadingChart } from './ReadingChart';
import { ReadingList } from './ReadingList';
import { ReadingSheet } from './ReadingSheet';
import { SolarPanel } from './SolarPanel';
import { StatCard, StatValue, YearOverYear } from './StatCard';
import { card, cardHeader, cardTitle, METER_TYPE_GRADIENT, segment, segmented, type MeterTab } from './ui';

interface Props {
	meter: ConsumptionMeter;
	tab: MeterTab;
	backLabel: string;
	onTab: (tab: MeterTab) => void;
	onBack: () => void;
	onEdit: () => void;
	/** A reading was added/changed/deleted — the overview should refresh. */
	onChanged: (message: string) => void;
}

const NO_READINGS: ConsumptionReading[] = [];

export function MeterDetail({ meter, tab, backLabel, onTab, onBack, onEdit, onChanged }: Props) {
	const [version, setVersion] = useState(0);
	const [exportError, setExportError] = useState<string | null>(null);
	const [sheet, setSheet] = useState<{ open: boolean; edit: ConsumptionReading | null }>({ open: false, edit: null });

	const base = useLoaded(`${meter.id}/${version}`, async () => {
		const [readings, prediction] = await Promise.all([getReadings(meter.id), getMeterPrediction(meter.id)]);
		return { readings: readings.readings ?? NO_READINGS, prediction };
	});
	const readings = base.data?.readings ?? NO_READINGS;
	const prediction = base.data?.prediction ?? null;
	const error = exportError ?? base.error;

	// Range and figures of the overview live here and not in it, so they are still
	// there after a look at another tab.
	const [range, setRange] = useState(lastYear);
	const [granularity, setGranularity] = useState<BucketGranularity>('month');
	const { start, end } = resolveRange(range.mode, range.month, range.week);
	const stats = useLoaded(`${meter.id}/${start}/${end}/${version}`, () => getMeterStats(meter.id, start, end));
	const breakdown = useLoaded(`${meter.id}/${granularity}/${version}`, async () => {
		const span = breakdownSpan(granularity);
		return (await getMeterBreakdown(meter.id, span.start, span.end, granularity)).buckets ?? [];
	});

	const tabs: { id: MeterTab; label: string }[] = [
		{ id: 'overview', label: t`Übersicht` },
		{ id: 'readings', label: readings.length ? t`Ablesungen (${readings.length})` : t`Ablesungen` },
		...(meter.feed_in_enabled ? [{ id: 'solar' as const, label: t`☀️ Solar` }] : []),
		{ id: 'prices', label: t`Preise` }
	];

	const openRead = (edit: ConsumptionReading | null = null) => setSheet({ open: true, edit });
	const closeRead = () => setSheet({ open: false, edit: null });

	async function handleExport(): Promise<void> {
		setExportError(await failureOf(() => exportMeterCSV(meter.id), t`Export fehlgeschlagen`));
	}

	return (
		<>
			<div className="space-y-4">
				<Hero meter={meter} prediction={prediction} backLabel={backLabel} onBack={onBack} onEdit={onEdit} onExport={handleExport} onRead={() => openRead()} />

				<div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
					<div className={`${segmented} text-sm`} role="tablist" aria-label={t`Bereiche`}>
						{tabs.map((t) => (
							<button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`${segment(tab === t.id)} whitespace-nowrap px-3.5 py-2`} onClick={() => onTab(t.id)}>
								{t.label}
							</button>
						))}
					</div>
				</div>

				{error && (
					<p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400" role="alert">
						{error}
					</p>
				)}

				{base.pending && !base.data ? (
					<div className="flex justify-center py-12">
						<div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
					</div>
				) : tab === 'solar' && meter.feed_in_enabled ? (
					<SolarPanel meter={meter} version={version} onRead={() => openRead()} onEdit={onEdit} />
				) : tab === 'prices' ? (
					<PriceHistory meterId={meter.id} unit={meter.unit} />
				) : readings.length === 0 ? (
					<div className={`${card} px-6 py-12 text-center`}>
						<div className="text-5xl" aria-hidden="true">
							{METER_TYPE_ICONS[meter.meter_type]}
						</div>
						<h3 className="mt-3 text-lg font-semibold text-gray-900 dark:text-gray-100">{t`Noch keine Ablesungen`}</h3>
						<p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t`Trag den aktuellen Zählerstand ein – ab der zweiten Ablesung siehst du Verbrauch, Kosten und Prognosen.`}</p>
						<button
							type="button"
							onClick={() => openRead()}
							className="mt-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-amber-500/20"
						>
							{t`Erste Ablesung erfassen`}
						</button>
					</div>
				) : tab === 'readings' ? (
					<ReadingList meter={meter} readings={readings} onEdit={openRead} />
				) : (
					<Overview
						meter={meter}
						readings={readings}
						prediction={prediction}
						stats={stats.error ? null : stats.data}
						refreshing={stats.pending}
						range={range}
						onRange={setRange}
						buckets={breakdown.error ? [] : (breakdown.data ?? [])}
						granularity={granularity}
						onGranularity={setGranularity}
					/>
				)}
			</div>

			<ReadingSheet
				open={sheet.open}
				meters={[meter]}
				predictions={{ [meter.id]: prediction }}
				history={readings}
				edit={sheet.edit}
				onClose={closeRead}
				onSaved={(message) => {
					closeRead();
					setVersion((v) => v + 1);
					onChanged(message);
				}}
			/>
		</>
	);
}

interface HeroProps {
	meter: ConsumptionMeter;
	prediction: ConsumptionPrediction | null;
	backLabel: string;
	onBack: () => void;
	onEdit: () => void;
	onExport: () => void;
	onRead: () => void;
}

function Hero({ meter, prediction, backLabel, onBack, onEdit, onExport, onRead }: HeroProps) {
	return (
		<section className={`relative overflow-hidden rounded-3xl bg-gradient-to-br p-5 text-white shadow-xl sm:p-6 ${METER_TYPE_GRADIENT[meter.meter_type]}`}>
			<div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
			<div className="relative flex items-center justify-between gap-2">
				<button type="button" onClick={onBack} className="-ml-2 inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-sm font-medium text-white/85 transition hover:bg-white/15 hover:text-white">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4">
						<path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
					</svg>
					{backLabel}
				</button>
				<ActionMenu
					label={t`Zähler-Menü`}
					buttonClass="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 transition hover:bg-white/15"
					items={[
						{ text: t`✏️ Zähler bearbeiten`, onSelect: onEdit },
						{ text: t`⬇️ Als CSV exportieren`, onSelect: onExport }
					]}
				/>
			</div>

			<p className="relative mt-3 text-sm font-medium text-white/80">
				{METER_TYPE_ICONS[meter.meter_type]} {meter.name}{' '}
				<span className="text-white/60">
					· {METER_TYPE_LABELS[meter.meter_type]}
					{meter.meter_number ? ` · ${t`Nr. ${meter.meter_number}`}` : ''}
				</span>
			</p>
			<div className="relative mt-1 flex items-end gap-2">
				<span className="text-5xl font-bold tracking-tight">{fmtNum(meter.latest_value)}</span>
				<span className="mb-1.5 text-lg font-medium text-white/80">{meter.unit}</span>
			</div>
			<p className="relative mt-0.5 text-xs text-white/70">
				{meter.latest_date ? t`abgelesen ${relativeDay(meter.latest_date)} · ${displayDate(meter.latest_date)}` : t`noch keine Ablesung`}
				{meter.feed_in_enabled && meter.latest_feed_in != null && ` · ${t`☀️ Einspeisung ${fmtNum(meter.latest_feed_in)} kWh`}`}
			</p>

			<div className="relative mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
				<button type="button" onClick={onRead} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-gray-900 shadow-md transition hover:bg-white/90 active:scale-[0.98]">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4">
						<path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14m7-7H5" />
					</svg>
					{t`Ablesen`}
				</button>
				{prediction?.daily_rate != null && prediction.daily_rate > 0 && (
					<>
						<div className="text-sm text-white/90">
							<span className="font-semibold">{t`Ø ${fmtNum(prediction.daily_rate)}`}</span> {meter.unit}{t`/Tag`}
						</div>
						{prediction.estimated_yearly_cost != null && (
							<div className="text-sm text-white/90">
								<span className="font-semibold">≈ {fmtEuro(prediction.estimated_yearly_cost / 12)}</span>{t`/Monat`}
							</div>
						)}
					</>
				)}
			</div>
		</section>
	);
}

interface OverviewProps {
	meter: ConsumptionMeter;
	readings: ConsumptionReading[];
	prediction: ConsumptionPrediction | null;
	stats: ConsumptionStats | null;
	refreshing: boolean;
	range: Range;
	onRange: (range: Range) => void;
	buckets: ConsumptionBucket[];
	granularity: BucketGranularity;
	onGranularity: (granularity: BucketGranularity) => void;
}

function Overview({ meter, readings, prediction, stats, refreshing, range, onRange, buckets, granularity, onGranularity }: OverviewProps) {
	const { start, end } = resolveRange(range.mode, range.month, range.week);
	const color = METER_TYPE_COLORS[meter.meter_type];

	// Readings inside the window plus the one right before it as a baseline —
	// otherwise a month filter often shows a lone dot.
	const within = readings.filter((r) => dateOnly(r.reading_date) >= start && dateOnly(r.reading_date) <= end);
	const before = readings.findLast((r) => dateOnly(r.reading_date) < start);
	const points = (before ? [before, ...within] : within).map((r) => ({ date: r.reading_date, value: r.value }));

	return (
		<>
			<AnomalyBanner prediction={prediction} type={meter.meter_type} />

			<RangeSelector range={range} onChange={onRange} />

			<div className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-4 ${refreshing ? 'opacity-60' : ''}`}>
				<StatCard label={t({ message: 'Verbrauch', context: 'amount' })}>
					<StatValue unit={meter.unit}>{fmtNum(stats?.total_usage)}</StatValue>
				</StatCard>
				<StatCard label={t`Ø pro Tag`}>
					<StatValue unit={meter.unit}>{fmtNum(stats?.daily_average)}</StatValue>
				</StatCard>
				<StatCard label={t`Kosten`}>
					<StatValue>{fmtEuro(stats?.estimated_cost)}</StatValue>
				</StatCard>
				<YearOverYear percent={prediction?.year_over_year_change_pct} known={t`letzte 12 Monate`} unknown={t`ab 2 Jahren Daten`} />
			</div>

			{meter.target_per_year && prediction?.projected_year != null && <YearTarget target={meter.target_per_year} projected={prediction.projected_year} unit={meter.unit} />}

			{buckets.some((b) => b.usage != null) && (
				<section className={`${card} pb-4`}>
					<div className={cardHeader}>
						<h3 className={cardTitle}>{granularity === 'month' ? t`Verbrauch pro Monat` : t`Verbrauch pro Woche`}</h3>
						<GranularitySwitch value={granularity} onChange={onGranularity} />
					</div>
					<div className="px-2 pt-3 sm:px-4">
						<BreakdownChart buckets={buckets} unit={meter.unit} color={color} />
					</div>
				</section>
			)}

			<section className={`${card} pb-3`}>
				<div className={cardHeader}>
					<h3 className={cardTitle}>{t`Zählerstand`}</h3>
					{!!prediction?.daily_rate && <span className="text-[11px] text-gray-400">{t`gestrichelt: Trend 30 Tage`}</span>}
				</div>
				<div className="px-2 pt-2 sm:px-4">
					{points.length > 0 ? (
						<ReadingChart points={points} dailyRate={prediction?.daily_rate} color={color} unit={meter.unit} />
					) : (
						<p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">{t`Keine Ablesungen im gewählten Zeitraum.`}</p>
					)}
				</div>
			</section>

			{prediction?.projected_year != null && <Forecast prediction={prediction} projected={prediction.projected_year} unit={meter.unit} />}
		</>
	);
}

function YearTarget({ target, projected, unit }: { target: number; projected: number; unit: string }) {
	const share = projected / target;
	const over = share > 1;
	return (
		<section className={`${card} p-4 sm:p-5`}>
			<div className="flex items-baseline justify-between gap-3">
				<h3 className={cardTitle}>{t`Jahresziel`}</h3>
				<p className="text-xs text-gray-500 dark:text-gray-400">
					{t`Hochrechnung ${fmtNum(projected, 0)} von ${fmtNum(target, 0)} ${unit}`}
				</p>
			</div>
			<div className="mt-2 h-2.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
				<div className={`h-full rounded-full ${over ? 'bg-red-500' : share > 0.9 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, share * 100)}%` }} />
			</div>
			<p className={`mt-1.5 text-xs font-medium ${over ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
				{over ? t`⚠ ${fmtPct(share - 1)} über dem Ziel` : t`✓ ${fmtPct(1 - share)} unter dem Ziel`}
			</p>
		</section>
	);
}

function Forecast({ prediction, projected, unit }: { prediction: ConsumptionPrediction; projected: number; unit: string }) {
	return (
		<section className={`${card} p-4 sm:p-5`}>
			<h3 className={cardTitle}>{t`Vorhersage`}</h3>
			<dl className="mt-3 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
				<Fact label={t`Hochrechnung Jahr`} value={`${fmtNum(projected, 0)} ${unit}`} />
				{prediction.estimated_yearly_cost != null && <Fact label={t`Kosten pro Jahr`} value={`≈ ${fmtEuro(prediction.estimated_yearly_cost)}`} />}
				{prediction.previous_year_usage != null && <Fact label={t`Vorjahr (12 Monate)`} value={`${fmtNum(prediction.previous_year_usage, 0)} ${unit}`} />}
				<Fact label={t`Verlässlichkeit`} value={fmtPct(prediction.confidence)} />
			</dl>
			<p className="mt-3 text-[11px] text-gray-400 dark:text-gray-500">{t`Trend der letzten 6 Monate – je regelmäßiger du abliest, desto verlässlicher.`}</p>
		</section>
	);
}

function Fact({ label, value }: { label: string; value: string }) {
	return (
		<div>
			<dt className="text-xs text-gray-500 dark:text-gray-400">{label}</dt>
			<dd className="font-semibold text-gray-900 dark:text-gray-100">{value}</dd>
		</div>
	);
}
