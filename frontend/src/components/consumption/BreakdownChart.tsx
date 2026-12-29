import { t } from '@lingui/core/macro';
import { Fragment, useId, useState } from 'react';
import { scaleBand } from 'd3';
import type { ConsumptionBucket } from '$lib/consumptionService';
import { displayDate, fmtEuro, fmtNum, fmtPct, periodLabel } from '$lib/consumptionFormat';
import { useWidth } from '$lib/react/useWidth';
import { barUp, labelStep, niceMax, tooltipLeft } from './chart';
import { BarLabel, GridLine, HitArea } from './ChartParts';

interface Props {
	buckets: ConsumptionBucket[];
	unit: string;
	color: string;
	height?: number;
}

const margin = { top: 8, right: 4, bottom: 24, left: 36 };

export function BreakdownChart({ buckets, unit, color, height = 200 }: Props) {
	const uid = useId();
	const [box, width] = useWidth();
	const [active, setActive] = useState<number | null>(null);

	const hasPrevYear = buckets.some((b) => b.previous_year_usage != null);
	const hasPartial = buckets.some((b) => b.measured_until && b.usage != null);
	const innerW = Math.max(0, width - margin.left - margin.right);
	const innerH = height - margin.top - margin.bottom;
	const y = niceMax(Math.max(0, ...buckets.map((b) => Math.max(b.usage ?? 0, b.previous_year_usage ?? 0))));
	const x = scaleBand<number>()
		.domain(buckets.map((_, i) => i))
		.range([0, innerW])
		.paddingInner(0.2)
		.paddingOuter(0.1);
	const barW = Math.min(24, hasPrevYear ? (x.bandwidth() - 2) / 2 : x.bandwidth());
	const step = labelStep(buckets.length, innerW);

	function yPos(v: number): number {
		return innerH - (v / y.max) * innerH;
	}

	function groupLeft(i: number): number {
		const groupW = hasPrevYear ? barW * 2 + 2 : barW;
		return (x(i) ?? 0) + (x.bandwidth() - groupW) / 2;
	}

	const tip = active != null ? buckets[active] : null;

	return (
		<>
			<div className="relative w-full select-none" ref={box} style={{ height }}>
				{width > 0 && buckets.length > 0 && (
					<>
						<svg width={width} height={height} role="img" aria-label={t`Verbrauch pro Zeitraum`}>
							<defs>
								{/* The running period is textured, so it can't be mistaken for the faded previous-year bar */}
								<pattern id={`partial-${uid}`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
									<rect width="6" height="6" fill={color} opacity="0.25" />
									<line x1="0" y1="0" x2="0" y2="6" stroke={color} strokeWidth="3" />
								</pattern>
							</defs>
							<g transform={`translate(${margin.left},${margin.top})`}>
								{y.ticks.map((t) => (
									<GridLine key={t} y={yPos(t)} width={innerW} value={t} />
								))}
								{buckets.map((b, i) => {
									const left = groupLeft(i);
									return (
										<Fragment key={i}>
											{b.previous_year_usage != null && (
												<path d={barUp(left + barW + 2, yPos(b.previous_year_usage), barW, innerH - yPos(b.previous_year_usage))} fill={color} opacity={active === i ? 0.5 : 0.32} />
											)}
											{b.usage != null && (
												<path
													d={barUp(left, yPos(b.usage), barW, innerH - yPos(b.usage))}
													fill={b.measured_until ? `url(#partial-${uid})` : color}
													opacity={active != null && active !== i ? 0.75 : 1}
												/>
											)}
											{i % step === 0 && <BarLabel center={(x(i) ?? 0) + x.bandwidth() / 2} width={innerW} y={innerH + 16} text={periodLabel(b.label)} />}
											<HitArea
												index={i}
												x={x(i)}
												width={x.bandwidth()}
												height={innerH}
												label={`${periodLabel(b.label)}: ${b.usage != null ? `${fmtNum(b.usage)} ${unit}` : t`keine Daten`}`}
												setActive={setActive}
											/>
										</Fragment>
									);
								})}
								<line x1="0" x2={innerW} y1={innerH} y2={innerH} className="stroke-gray-300 dark:stroke-gray-700" strokeWidth="1" />
							</g>
						</svg>
						{tip && active != null && <Tip bucket={tip} unit={unit} color={color} left={tooltipLeft(margin.left + (x(active) ?? 0) + x.bandwidth() / 2, width)} />}
					</>
				)}
			</div>

			{(hasPrevYear || hasPartial) && (
				<div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400">
					<span className="flex items-center gap-1.5">
						<span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />{' '}{t`Zeitraum`}
					</span>
					{hasPrevYear && (
						<span className="flex items-center gap-1.5">
							<span className="h-2.5 w-2.5 rounded-sm opacity-35" style={{ background: color }} />{' '}{t`Vorjahr`}
						</span>
					)}
					{hasPartial && (
						<span className="flex items-center gap-1.5">
							<svg width="10" height="10" aria-hidden="true">
								<rect width="10" height="10" rx="2" fill={`url(#partial-${uid})`} />
							</svg>{' '}
							{t`laufend (bisher)`}
						</span>
					)}
				</div>
			)}
		</>
	);
}

function Tip({ bucket, unit, color, left }: { bucket: ConsumptionBucket; unit: string; color: string; left: number }) {
	const change = bucket.usage != null && bucket.previous_year_usage ? (bucket.usage - bucket.previous_year_usage) / bucket.previous_year_usage : null;
	return (
		<div
			className="pointer-events-none absolute top-0 z-10 w-44 rounded-xl border border-gray-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur dark:border-gray-700 dark:bg-gray-900/95"
			style={{ left }}
		>
			<p className="font-medium text-gray-500 dark:text-gray-400">{periodLabel(bucket.label)}</p>
			{bucket.usage != null ? (
				<>
					<p className="mt-0.5 flex items-center gap-1.5">
						<span className="h-0.5 w-3 rounded" style={{ background: color }} />
						<span className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
							{fmtNum(bucket.usage)} {unit}
						</span>
					</p>
					{bucket.measured_until && <p className="text-gray-500 dark:text-gray-400">{t`bisher, bis ${displayDate(bucket.measured_until, false)}`}</p>}
					{bucket.cost != null && <p className="text-gray-500 dark:text-gray-400">≈ {fmtEuro(bucket.cost)}</p>}
				</>
			) : (
				<p className="mt-0.5 text-gray-500 dark:text-gray-400">{t`Keine Messwerte`}</p>
			)}
			{bucket.previous_year_usage != null && (
				<p className="mt-1 flex items-center gap-1.5 border-t border-gray-100 pt-1 text-gray-600 dark:border-gray-800 dark:text-gray-300">
					<span className="h-0.5 w-3 rounded opacity-40" style={{ background: color }} />
					{t`Vorjahr ${fmtNum(bucket.previous_year_usage)} ${unit}`}
					{change != null && (
						<span className={`ml-auto font-semibold ${change > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
							{change > 0 ? '+' : '−'}
							{fmtPct(Math.abs(change))}
						</span>
					)}
				</p>
			)}
		</div>
	);
}
