import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { getSolarAnalysis, resolveRange, type BucketGranularity, type ConsumptionMeter, type SolarAnalysis, type SolarProjection } from '$lib/consumptionService';
import { displayDate, fmtCent, fmtEuro, fmtNum, fmtPct } from '$lib/consumptionFormat';
import { useLoaded } from '$lib/react/useLoaded';
import { solarInsights, type SolarInsight } from '$lib/solarInsights';
import { GranularitySwitch, lastYear, RangeSelector } from './RangeSelector';
import { SolarBalanceChart } from './SolarBalanceChart';
import { SunForecast } from './SunForecast';
import { card, cardHeader, cardTitle } from './ui';
import styles from './SolarPanel.module.css';

interface Props {
	meter: ConsumptionMeter;
	/** Bumped by the parent after a reading was saved. */
	version: number;
	onRead: () => void;
	onEdit: () => void;
}

const TONE: Record<SolarInsight['tone'], string> = {
	tip: 'bg-amber-50 dark:bg-amber-500/10',
	info: 'bg-gray-50 dark:bg-gray-800/60',
	good: 'bg-emerald-50 dark:bg-emerald-500/10',
	warn: 'bg-red-50 dark:bg-red-500/10'
};

export function SolarPanel({ meter, version, onRead, onEdit }: Props) {
	const [range, setRange] = useState(lastYear);
	const [granularity, setGranularity] = useState<BucketGranularity>('month');

	const { start, end } = resolveRange(range.mode, range.month, range.week);
	const { data: analysis, pending, error } = useLoaded(`${meter.id}/${start}/${end}/${granularity}/${version}`, () => getSolarAnalysis(meter.id, start, end, granularity));

	const loading = pending && !analysis;
	const refreshing = pending && !!analysis;
	const hasFeedIn = meter.latest_feed_in != null;

	return (
		<div className={`${styles['solar-viz']} space-y-4`}>
			{!hasFeedIn && !loading && (
				<div className={`${card} p-6 text-center`}>
					<div className="text-4xl" aria-hidden="true">☀️</div>
					<h3 className="mt-2 font-semibold text-gray-900 dark:text-gray-100">{t`Noch keine Einspeisung erfasst`}</h3>
					<p className="mx-auto mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">
						{t`Trag beim nächsten Ablesen zusätzlich den Einspeise-Stand (Kennzahl 2.8.0 auf dem Zähler) ein. Ab zwei Werten siehst du hier Statistik, Hochrechnung und Tipps.`}
					</p>
					<button type="button" onClick={onRead} className="mt-4 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-amber-500/25 hover:bg-amber-600">
						{t`Jetzt ablesen`}
					</button>
				</div>
			)}

			{(hasFeedIn || loading) && (
				<>
					<div className="flex flex-wrap items-center justify-between gap-3">
						<RangeSelector range={range} onChange={setRange} />
						{refreshing && <span className="text-xs text-gray-400">{t`aktualisiere…`}</span>}
					</div>

					{error && (
						<p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400" role="alert">
							{error}
						</p>
					)}

					{loading && (
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
							{[0, 1, 2, 3].map((i) => (
								<div key={i} className="h-24 animate-pulse rounded-3xl bg-white/60 dark:bg-gray-800/60" />
							))}
						</div>
					)}
					{analysis && (
						<>
							<Figures analysis={analysis} tariff={meter.feed_in_tariff} dimmed={refreshing} />

							<section className={`${card} pb-4 transition-opacity ${refreshing ? 'opacity-60' : ''}`}>
								<div className={cardHeader}>
									<div>
										<h3 className={cardTitle}>{t`Bilanz: Einspeisung und Netzbezug`}</h3>
										<p className="text-xs text-gray-500 dark:text-gray-400">{t`Wo beides hoch ist, verschenkst du Solarstrom.`}</p>
									</div>
									<GranularitySwitch value={granularity} onChange={setGranularity} />
								</div>
								<div className="px-2 pt-3 sm:px-4">
									{analysis.buckets.some((b) => b.feed_in != null || b.feed_in_forecast != null) ? (
										<SolarBalanceChart buckets={analysis.buckets} />
									) : (
										<p className="px-2 py-8 text-center text-sm text-gray-500 dark:text-gray-400">{t`Für diesen Zeitraum gibt es noch keine Einspeise-Ablesungen.`}</p>
									)}
								</div>
							</section>

							<Insights analysis={analysis} meter={meter} onEdit={onEdit} />

							<section className={card}>
								<div className={`${cardHeader} pb-1`}>
									<div>
										<h3 className={cardTitle}>{t`Sonnenfenster der nächsten Tage`}</h3>
										<p className="text-xs text-gray-500 dark:text-gray-400">{t`Wann sich Waschmaschine & Co. mit eigenem Strom lohnen.`}</p>
									</div>
								</div>
								<SunForecast peakKw={meter.pv_peak_kw ?? null} orientation={meter.pv_orientation ?? null} tilt={meter.pv_tilt ?? null} onEdit={onEdit} />
							</section>

							{analysis.projection && analysis.projection.method !== 'none' && <Projection projection={analysis.projection} />}
						</>
					)}
				</>
			)}
		</div>
	);
}

function Figures({ analysis: a, tariff, dimmed }: { analysis: SolarAnalysis; tariff: number | null | undefined; dimmed: boolean }) {
	const change = a.feed_in_total != null && a.previous_year_feed_in ? (a.feed_in_total - a.previous_year_feed_in) / a.previous_year_feed_in : null;
	const perDay = [t`Ø ${fmtNum(a.feed_in_daily_average)} kWh/Tag`, change != null && t`${change >= 0 ? '+' : '−'}${fmtPct(Math.abs(change))} ggü. Vorjahr`].filter(Boolean).join(' · ');
	return (
		<div className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-4 ${dimmed ? 'opacity-60' : ''}`}>
			<Figure
				label={t`Eingespeist`}
				value={a.feed_in_total != null ? `${fmtNum(a.feed_in_total, 0)} kWh` : '–'}
				note={a.feed_in_daily_average != null ? perDay : t`zu wenig Ablesungen im Zeitraum`}
				accent="var(--solar-feed)"
			/>
			<Figure label={t`Vergütung`} value={a.feed_in_revenue != null ? fmtEuro(a.feed_in_revenue) : '–'} note={tariff != null ? t`${fmtCent(tariff)} pro kWh` : t`Vergütung nicht hinterlegt`} />
			{a.self_consumption_rate != null ? (
				<Figure
					label={t`Eigenverbrauch`}
					value={fmtPct(a.self_consumption_rate)}
					note={[t`${fmtNum(a.self_consumption, 0)} von ${fmtNum(a.production_total, 0)} kWh`, a.autarky_rate != null && t`Autarkie ${fmtPct(a.autarky_rate)}`].filter(Boolean).join(' · ')}
					accent="var(--solar-self)"
				/>
			) : (
				<Figure
					label={t`Netzbezug`}
					value={a.grid_import_total != null ? `${fmtNum(a.grid_import_total, 0)} kWh` : '–'}
					note={t`im selben Zeitraum, zum Vergleich`}
					accent="var(--solar-grid)"
				/>
			)}
			<Figure
				label={t`Verschiebbar`}
				value={a.shift_potential != null ? `${fmtNum(a.shift_potential, 0)} kWh` : '–'}
				note={a.shift_potential_value != null ? t`≈ ${fmtEuro(a.shift_potential_value)} mehr wert` : t`eingespeist & wieder gekauft`}
			/>
		</div>
	);
}

/** `accent` is the colour of the figure's series in the chart below. */
function Figure({ label, value, note, accent }: { label: string; value: string; note: string; accent?: string }) {
	return (
		<div className={`${card} p-4`}>
			<p className="flex items-center gap-1.5 text-xs font-medium text-gray-500 dark:text-gray-400">
				{accent && <span className="h-2 w-2 rounded-full" style={{ background: accent }} />}
				{label}
			</p>
			<p className="mt-1 text-xl font-bold text-gray-900 dark:text-gray-100">{value}</p>
			<p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{note}</p>
		</div>
	);
}

function Insights({ analysis, meter, onEdit }: { analysis: SolarAnalysis; meter: ConsumptionMeter; onEdit: () => void }) {
	const insights = solarInsights(analysis, meter);
	if (insights.length === 0) return null;
	return (
		<section className={`${card} p-4 sm:p-5`}>
			<h3 className={cardTitle}>{t`Was du besser machen kannst`}</h3>
			<ul className="mt-3 space-y-2">
				{insights.map((insight) => (
					<li key={insight.id} className={`flex gap-3 rounded-2xl p-3 ${TONE[insight.tone]}`}>
						<span className="text-xl leading-none" aria-hidden="true">
							{insight.icon}
						</span>
						<div className="min-w-0">
							<p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{insight.title}</p>
							<p className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">{insight.text}</p>
							{insight.id === 'tariff' && (
								<button type="button" onClick={onEdit} className="mt-1.5 text-xs font-semibold text-amber-700 hover:underline dark:text-amber-400">
									{t`Vergütung eintragen`}
								</button>
							)}
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}

function Projection({ projection: p }: { projection: SolarProjection }) {
	const year = new Date().getFullYear();
	const outlook = (p.monthly_outlook ?? []).map((b) => ({ ...b, label: b.label.slice(0, 3) }));
	const soFar = p.year_to_date_since && !p.year_to_date_since.endsWith('-01-01') ? t`bisher (ab ${displayDate(p.year_to_date_since, false)})` : t`bisher`;
	return (
		<section className={`${card} pb-4`}>
			<div className="px-4 pt-4 sm:px-5">
				<h3 className={cardTitle}>{t`Hochrechnung ${year}`}</h3>
				<div className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-2">
					<div>
						<p className="text-4xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
							{fmtNum(p.projected_year, 0)} <span className="text-lg font-medium text-gray-400">{t`kWh`}</span>
						</p>
						{p.projected_year_revenue != null && <p className="text-sm text-gray-500 dark:text-gray-400">{t`≈ ${fmtEuro(p.projected_year_revenue)} Einspeisevergütung`}</p>}
					</div>
					<dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
						{p.year_to_date != null && <Term name={soFar} value={`${fmtNum(p.year_to_date, 0)} kWh`} />}
						{p.next_30_days != null && <Term name={t`nächste 30 Tage`} value={`≈ ${fmtNum(p.next_30_days, 0)} kWh`} />}
						{p.previous_year_total != null && <Term name={t`${year - 1} gesamt`} value={`${fmtNum(p.previous_year_total, 0)} kWh`} />}
						{p.annual_estimate != null && <Term name={t`typisches Jahr`} value={`≈ ${fmtNum(p.annual_estimate, 0)} kWh`} />}
					</dl>
				</div>
			</div>
			{outlook.length > 0 && (
				<div className="px-2 pt-3 sm:px-4">
					<SolarBalanceChart buckets={outlook} height={200} />
				</div>
			)}
			<p className="px-4 pt-2 text-[11px] text-gray-400 dark:text-gray-500 sm:px-5">
				{p.method === 'measured'
					? t`Basiert auf deinen Messwerten der letzten ${fmtNum(p.basis_days, 0)} Tage.`
					: t`Saisonbereinigt aus ${fmtNum(p.basis_days, 0)} Tagen Messwerten (typischer PV-Jahresverlauf in Deutschland) – wird mit jedem Monat genauer.`}{' '}
				{t`Verlässlichkeit ${fmtPct(p.confidence)}.`}
			</p>
		</section>
	);
}

function Term({ name, value }: { name: string; value: string }) {
	return (
		<>
			<dt>{name}</dt>
			<dd className="font-semibold text-gray-800 dark:text-gray-200">{value}</dd>
		</>
	);
}
