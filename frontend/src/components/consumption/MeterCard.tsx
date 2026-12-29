import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { MouseEvent } from 'react';
import { METER_TYPE_COLORS, METER_TYPE_ICONS, METER_TYPE_LABELS, type MeterOverview } from '$lib/consumptionService';
import { daysSince, fmtEuro, fmtNum, relativeDay, STALE_READING_DAYS } from '$lib/consumptionFormat';
import { PageLink } from '../ui/PageLink';
import { Sparkline } from './Sparkline';
import { card, METER_TYPE_TINT } from './ui';

interface Props {
	overview: MeterOverview;
	href: string;
	/** Click on the card; gets the event so modifier clicks can open a new tab. */
	onOpen: (e: MouseEvent) => void;
	onRead: () => void;
}

const strong = 'font-semibold text-gray-800 dark:text-gray-200';
const overdue = 'font-medium text-amber-700 dark:text-amber-400';

export function MeterCard({ overview, href, onOpen, onRead }: Props) {
	const { meter, prediction, solar } = overview;
	const stale = !meter.latest_date || daysSince(meter.latest_date) > STALE_READING_DAYS;
	const monthlyCost = prediction?.estimated_yearly_cost != null ? prediction.estimated_yearly_cost / 12 : null;

	const fedIn = fmtNum(solar?.year_to_date, 0);
	const year = new Date().getFullYear();
	return (
		<div className="relative">
			<PageLink
				href={href}
				onClick={onOpen}
				className={`${card} group block p-4 transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400`}
			>
				<div className="flex items-start gap-3">
					<span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xl ${METER_TYPE_TINT[meter.meter_type]}`} aria-hidden="true">
						{METER_TYPE_ICONS[meter.meter_type]}
					</span>
					<div className="min-w-0 flex-1">
						<p className="truncate font-semibold text-gray-900 dark:text-gray-100">{meter.name}</p>
						<p className="truncate text-xs text-gray-500 dark:text-gray-400">
							{METER_TYPE_LABELS[meter.meter_type]} ·{' '}
							{meter.latest_date ? <span className={stale ? overdue : ''}>{t`${relativeDay(meter.latest_date)} abgelesen`}</span> : <span className={overdue}>{t`noch nie abgelesen`}</span>}
						</p>
					</div>
					<div className="shrink-0 text-right">
						<p className="text-lg font-bold leading-tight text-gray-900 dark:text-gray-100">{fmtNum(meter.latest_value)}</p>
						<p className="text-xs text-gray-400">{meter.unit}</p>
					</div>
				</div>

				{prediction?.anomaly_detected && (
					<p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">
						<span aria-hidden="true">⚠️</span>{' '}{t`Ungewöhnlich hoher Verbrauch`}
					</p>
				)}

				<div className="mt-3 flex items-end gap-3 border-t border-gray-100 pt-3 pr-12 dark:border-gray-800">
					<div className="min-w-0 flex-1 space-y-0.5 text-xs text-gray-500 dark:text-gray-400">
						{prediction?.daily_rate != null && prediction.daily_rate > 0 ? (
							<p>
								<span className={strong}>{t`Ø ${fmtNum(prediction.daily_rate)}`}</span> {meter.unit}{t`/Tag`}
								{monthlyCost != null && (
									<>
										{' '}
										· <span className={strong}>≈ {fmtEuro(monthlyCost)}</span>{t`/Monat`}
									</>
								)}
							</p>
						) : (
							<p>{t`Nach zwei Ablesungen siehst du hier deinen Schnitt.`}</p>
						)}
						{meter.feed_in_enabled && (
							<p>
								☀️{' '}
								{solar?.year_to_date != null ? (
									<>
										<Trans>
											<span className={strong}>{fedIn} kWh</span> eingespeist {year}
										</Trans>
										{solar.projected_year != null && ` · ${t`Prognose ${fmtNum(solar.projected_year, 0)}`}`}
									</>
								) : (
									t`Einspeisung wird erfasst`
								)}
							</p>
						)}
					</div>
					<Sparkline buckets={overview.trend} color={METER_TYPE_COLORS[meter.meter_type]} unit={meter.unit} />
				</div>
			</PageLink>
			<button
				type="button"
				onClick={onRead}
				aria-label={t`${meter.name} ablesen`}
				title={t`Ablesen`}
				className="absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500 text-white shadow-md shadow-amber-500/25 transition hover:bg-amber-600 active:scale-95"
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4">
					<path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14m7-7H5" />
				</svg>
			</button>
		</div>
	);
}
