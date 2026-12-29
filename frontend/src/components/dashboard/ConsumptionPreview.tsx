import { fmtEuroShort } from '$lib/consumptionFormat';
import type { CardProps } from './cards';
import { CountUp } from './CountUp';
import { EmptyHint } from './EmptyHint';
import { caption, figure, placeholder, unit } from './ui';
import { WidgetCard } from './WidgetCard';

function lastReading(days: number): string {
	if (days === 0) return 'Heute abgelesen';
	if (days === 1) return 'Gestern abgelesen';
	return `Vor ${days} Tagen abgelesen`;
}

function freshness(days: number): string {
	if (days < 14) return 'bg-emerald-500';
	return days < 30 ? 'bg-amber-500' : 'bg-rose-500';
}

export function ConsumptionPreview({ data }: CardProps) {
	return (
		<WidgetCard href="/verbrauch" title="Verbrauch" module="consumption_tracker" accent="amber">
			{data ? <Meters meters={data.consumption} /> : <div className={`${placeholder} h-8 w-24`} />}
		</WidgetCard>
	);
}

function Meters({ meters }: { meters: NonNullable<CardProps['data']>['consumption'] }) {
	if (!meters?.meter_count) return <EmptyHint text="Noch keine Zähler" action="Zähler anlegen" accent="amber" />;
	const { meter_count, location_count, monthly_estimated_cost: cost, days_since_last: days } = meters;
	return (
		<>
			{cost != null ? (
				<p className="m-0 flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
					<span className={`${figure} whitespace-nowrap`}>
						<CountUp value={cost} format={fmtEuroShort} />
					</span>
					<span className={unit}>im Monat</span>
				</p>
			) : (
				<p className="m-0 flex items-baseline gap-1.5">
					<span className={figure}>
						<CountUp value={meter_count} />
					</span>
					<span className={unit}>Zähler</span>
				</p>
			)}
			<div className="mt-auto pt-3">
				{days != null && (
					<p className={`${caption} m-0 flex items-center gap-1.5`}>
						<span className={`h-2 w-2 shrink-0 rounded-full ${freshness(days)}`} aria-hidden="true" />
						{lastReading(days)}
					</p>
				)}
				<p className={`${caption} m-0 mt-0.5 tabular-nums`}>
					{meter_count} Zähler · {location_count} {location_count === 1 ? 'Standort' : 'Standorte'}
				</p>
			</div>
		</>
	);
}
