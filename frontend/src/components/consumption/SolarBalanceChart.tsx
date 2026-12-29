import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Fragment, useId, useState, type ReactNode } from 'react';
import { scaleBand } from 'd3';
import type { SolarBucket } from '$lib/consumptionService';
import { fmtNum, periodLabel } from '$lib/consumptionFormat';
import { useWidth } from '$lib/react/useWidth';
import { barDown, barUp, labelStep, niceMax, rectPath, tooltipLeft } from './chart';
import { BarLabel, GridLine, HitArea } from './ChartParts';

interface Props {
	buckets: SolarBucket[];
	height?: number;
}

const margin = { top: 8, right: 4, bottom: 24, left: 36 };
const GAP = 2;

export function SolarBalanceChart({ buckets, height = 260 }: Props) {
	const uid = useId();
	const [box, width] = useWidth();
	const [active, setActive] = useState<number | null>(null);

	const hasSelf = buckets.some((b) => b.self_consumption != null);
	const hasForecast = buckets.some((b) => b.feed_in_forecast != null);
	const hasImport = buckets.some((b) => b.grid_import != null);

	const innerW = Math.max(0, width - margin.left - margin.right);
	const innerH = height - margin.top - margin.bottom;

	const up = niceMax(Math.max(0, ...buckets.map((b) => (b.self_consumption ?? 0) + (b.feed_in ?? 0) + (b.feed_in_forecast ?? 0))), 3);
	const down = niceMax(Math.max(0, ...buckets.map((b) => b.grid_import ?? 0)), 4);
	// Split the height in proportion to both extents so one kWh has the same length up and down.
	const total = up.max + (hasImport ? down.max : 0);
	const zeroY = total > 0 ? (innerH * up.max) / total : innerH;
	const pxPerKwh = total > 0 ? innerH / total : 0;

	const x = scaleBand<number>()
		.domain(buckets.map((_, i) => i))
		.range([0, innerW])
		.paddingInner(0.25)
		.paddingOuter(0.1);
	const barW = Math.min(24, x.bandwidth());
	const step = labelStep(buckets.length, innerW);

	/** Up-stack from the zero line: self-used, then exported, then the forecast rest — 2px gaps, rounded top only. */
	function stack(b: SolarBucket, left: number): { d: string; fill: string }[] {
		const parts = [
			{ fill: 'var(--solar-self)', v: b.self_consumption ?? 0 },
			{ fill: 'var(--solar-feed)', v: b.feed_in ?? 0 },
			{ fill: `url(#forecast-${uid})`, v: b.feed_in_forecast ?? 0 }
		].filter((p) => p.v * pxPerKwh >= 0.5);
		let base = zeroY;
		return parts.map((p, i) => {
			const gap = i > 0 ? GAP : 0;
			const h = Math.max(1, p.v * pxPerKwh - gap);
			base = base - gap - h;
			return { fill: p.fill, d: i === parts.length - 1 ? barUp(left, base, barW, h) : rectPath(left, base, barW, h) };
		});
	}

	const tip = active != null ? buckets[active] : null;
	const outerImportTick = down.ticks.filter((t) => t > 0).at(-1);

	return (
		<>
			<div className="relative w-full select-none" ref={box} style={{ height }}>
				{width > 0 && buckets.length > 0 && (
					<>
						<svg width={width} height={height} role="img" aria-label={t`Einspeisung und Netzbezug pro Zeitraum`}>
							<defs>
								<pattern id={`forecast-${uid}`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
									<rect width="6" height="6" style={{ fill: 'var(--solar-feed)' }} opacity="0.18" />
									<line x1="0" y1="0" x2="0" y2="6" style={{ stroke: 'var(--solar-feed)' }} strokeWidth="2.5" opacity="0.55" />
								</pattern>
							</defs>
							<g transform={`translate(${margin.left},${margin.top})`}>
								{up.ticks
									.filter((t) => t > 0)
									.map((t) => (
										<GridLine key={t} y={zeroY - t * pxPerKwh} width={innerW} value={t} />
									))}
								{/* Only the outermost import tick: the lower half is short and extra labels crowd the axis */}
								{hasImport && outerImportTick != null && <GridLine y={zeroY + outerImportTick * pxPerKwh} width={innerW} value={outerImportTick} />}

								{buckets.map((b, i) => {
									const left = (x(i) ?? 0) + (x.bandwidth() - barW) / 2;
									return (
										<Fragment key={i}>
											<g opacity={active != null && active !== i ? 0.55 : 1}>
												{stack(b, left).map((part) => (
													<path key={part.fill} d={part.d} style={{ fill: part.fill }} />
												))}
												{b.grid_import != null && b.grid_import * pxPerKwh >= 0.5 && (
													<path d={barDown(left, zeroY + GAP, barW, Math.max(1, b.grid_import * pxPerKwh - GAP))} style={{ fill: 'var(--solar-grid)' }} />
												)}
											</g>
											{i % step === 0 && <BarLabel center={(x(i) ?? 0) + x.bandwidth() / 2} width={innerW} y={innerH + 16} text={periodLabel(b.label)} />}
											<HitArea
												index={i}
												x={x(i)}
												width={x.bandwidth()}
												height={innerH}
												label={`${periodLabel(b.label)}: ${[b.feed_in != null ? t`${fmtNum(b.feed_in, 0)} kWh eingespeist` : t`keine Messwerte`, b.grid_import != null && t`${fmtNum(b.grid_import, 0)} kWh Netzbezug`].filter(Boolean).join(', ')}`}
												setActive={setActive}
											/>
										</Fragment>
									);
								})}
								<line x1="0" x2={innerW} y1={zeroY} y2={zeroY} className="stroke-gray-400 dark:stroke-gray-500" strokeWidth="1" />
							</g>
						</svg>
						{tip && active != null && <Tip bucket={tip} left={tooltipLeft(margin.left + (x(active) ?? 0) + x.bandwidth() / 2, width, 192)} />}
					</>
				)}
			</div>

			<div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400">
				<Legend color="var(--solar-feed)">{t`Eingespeist`}</Legend>
				{hasSelf && <Legend color="var(--solar-self)">{t`Selbst genutzt`}</Legend>}
				{hasImport && <Legend color="var(--solar-grid)">{t`Netzbezug (nach unten)`}</Legend>}
				{hasForecast && (
					<span className="flex items-center gap-1.5">
						<svg width="10" height="10" aria-hidden="true">
							<rect width="10" height="10" rx="2" fill={`url(#forecast-${uid})`} />
						</svg>{' '}
						{t`erwartet`}
					</span>
				)}
			</div>
		</>
	);
}

function Legend({ color, children }: { color: string; children: ReactNode }) {
	return (
		<span className="flex items-center gap-1.5">
			<span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} /> {children}
		</span>
	);
}

function Tip({ bucket, left }: { bucket: SolarBucket; left: number }) {
	const shiftable = fmtNum(bucket.shift_potential, 0);
	return (
		<div
			className="pointer-events-none absolute top-0 z-10 w-48 rounded-xl border border-gray-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur dark:border-gray-700 dark:bg-gray-900/95"
			style={{ left }}
		>
			<p className="mb-1 font-medium text-gray-500 dark:text-gray-400">{periodLabel(bucket.label)}</p>
			{bucket.feed_in == null && bucket.feed_in_forecast == null && <p className="text-gray-500 dark:text-gray-400">{t`Keine Messwerte`}</p>}
			{bucket.feed_in != null && <TipRow color="var(--solar-feed)" value={`${fmtNum(bucket.feed_in, 0)} kWh`} label={t`eingespeist`} />}
			{bucket.feed_in_forecast != null && <TipRow color="var(--solar-feed)" faded value={`≈ ${fmtNum(bucket.feed_in_forecast, 0)} kWh`} label={t`erwartet`} />}
			{bucket.self_consumption != null && <TipRow color="var(--solar-self)" value={`${fmtNum(bucket.self_consumption, 0)} kWh`} label={t`selbst genutzt`} />}
			{bucket.grid_import != null && <TipRow color="var(--solar-grid)" value={`${fmtNum(bucket.grid_import, 0)} kWh`} label={t`Netzbezug`} />}
			{bucket.shift_potential != null && bucket.shift_potential >= 1 && (
				<p className="mt-1 border-t border-gray-100 pt-1 text-gray-600 dark:border-gray-800 dark:text-gray-300">
					<Trans>
						Bis zu <strong className="font-semibold">{shiftable} kWh</strong> verschiebbar
					</Trans>
				</p>
			)}
			{bucket.previous_year_feed_in != null && <p className="text-gray-500 dark:text-gray-400">{t`Vorjahr: ${fmtNum(bucket.previous_year_feed_in, 0)} kWh eingespeist`}</p>}
		</div>
	);
}

function TipRow({ color, faded = false, value, label }: { color: string; faded?: boolean; value: string; label: string }) {
	return (
		<p className="flex items-center gap-1.5">
			<span className={`h-0.5 w-3 rounded ${faded ? 'opacity-50' : ''}`} style={{ background: color }} />
			<span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">{value}</span>
			<span className="text-gray-500 dark:text-gray-400">{label}</span>
		</p>
	);
}
