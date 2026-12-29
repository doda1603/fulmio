import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { Fragment, useId, useState, type PointerEvent } from 'react';
import { area, curveMonotoneX, line, scaleLinear, scaleTime } from 'd3';
import { dateOnly, displayDate, fmtNum } from '$lib/consumptionFormat';
import { useWidth } from '$lib/react/useWidth';
import { tooltipLeft } from './chart';

interface Point {
	date: string;
	value: number;
}

interface Props {
	points: Point[];
	dailyRate?: number | null;
	color: string;
	unit: string;
	height?: number;
}

interface Datum {
	date: Date;
	raw: string;
	value: number;
}

const margin = { top: 12, right: 12, bottom: 24, left: 52 };
const DAY_MS = 86_400_000;

function geometry(points: Point[], dailyRate: number | null | undefined, innerW: number, innerH: number) {
	const data: Datum[] = points.map((p) => ({ date: new Date(dateOnly(p.date) + 'T12:00:00'), raw: p.date, value: p.value }));
	const last = data.at(-1);
	// Dashed 30-day projection from the last reading along the current trend.
	const projected = last && dailyRate != null && dailyRate > 0 ? { date: new Date(last.date.getTime() + 30 * DAY_MS), value: last.value + dailyRate * 30 } : null;
	const all = projected ? [...data, projected] : data;

	const dates = all.map((d) => d.date.getTime());
	let from = Math.min(...dates);
	let to = Math.max(...dates);
	if (from === to) {
		from -= DAY_MS;
		to += DAY_MS;
	}
	const x = scaleTime()
		.domain([new Date(from), new Date(to)])
		.range([0, innerW]);

	const values = all.map((d) => d.value);
	const lo = Math.min(...values);
	const hi = Math.max(...values);
	const pad = (hi - lo) * 0.12 || Math.max(1, lo * 0.05);
	const y = scaleLinear()
		.domain([Math.max(0, lo - pad), hi + pad])
		.range([innerH, 0])
		.nice(4);

	const linePath = line<Datum>()
		.x((d) => x(d.date))
		.y((d) => y(d.value))
		.curve(curveMonotoneX)(data);
	const areaPath = area<Datum>()
		.x((d) => x(d.date))
		.y0(innerH)
		.y1((d) => y(d.value))
		.curve(curveMonotoneX)(data);

	// Markers only where they have room: daily readings would otherwise pile
	// their rings into a smudge. The crosshair still reaches every reading.
	const dots: Datum[] = [];
	let lastX = -Infinity;
	for (const d of data) {
		const px = x(d.date);
		if (px - lastX >= 10) {
			dots.push(d);
			lastX = px;
		}
	}

	const count = Math.max(2, Math.min(6, Math.floor(innerW / 72)));
	const xTicks = Array.from({ length: count }, (_, i) => new Date(from + ((to - from) * i) / (count - 1)));

	return { data, last, projected, x, y, linePath: linePath ?? '', areaPath: areaPath ?? '', dots, xTicks };
}

export function ReadingChart({ points, dailyRate = null, color, unit, height = 200 }: Props) {
	const uid = useId();
	const [box, width] = useWidth();
	const [active, setActive] = useState<number | null>(null);

	const innerW = Math.max(0, width - margin.left - margin.right);
	const innerH = height - margin.top - margin.bottom;
	const { data, last, projected, x, y, linePath, areaPath, dots, xTicks } = geometry(points, dailyRate, innerW, innerH);

	function pointToNearest(e: PointerEvent<SVGRectElement>): void {
		const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
		const distances = data.map((d) => Math.abs(x(d.date) - px));
		setActive(distances.indexOf(Math.min(...distances)));
	}

	const tip = active != null ? data[active] : null;
	const before = active ? data[active - 1] : null;

	return (
		<div className="relative w-full select-none" ref={box} style={{ height }}>
			{width > 0 && last && (
				<>
					<svg width={width} height={height} role="img" aria-label={t`Verlauf des Zählerstands`}>
						<defs>
							<linearGradient id={`reading-area-${uid}`} x1="0" x2="0" y1="0" y2="1">
								<stop offset="0%" stopColor={color} stopOpacity="0.18" />
								<stop offset="100%" stopColor={color} stopOpacity="0.02" />
							</linearGradient>
						</defs>
						<g transform={`translate(${margin.left},${margin.top})`}>
							{y.ticks(4).map((t) => (
								<Fragment key={t}>
									<line x1="0" x2={innerW} y1={y(t)} y2={y(t)} className="stroke-gray-200 dark:stroke-gray-800" strokeWidth="1" />
									<text x="-6" y={y(t)} dy="0.32em" textAnchor="end" className="fill-gray-400 text-[10px] tabular-nums dark:fill-gray-500">
										{t.toLocaleString(locale, { maximumFractionDigits: 0 })}
									</text>
								</Fragment>
							))}
							{xTicks.map((t, i) => (
								<text key={i} x={x(t)} y={innerH + 16} textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'} className="fill-gray-400 text-[10px] dark:fill-gray-500">
									{t.toLocaleString(locale, { day: 'numeric', month: 'short' })}
								</text>
							))}

							<path d={areaPath} fill={`url(#reading-area-${uid})`} />
							<path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
							{projected && (
								<>
									<line x1={x(last.date)} y1={y(last.value)} x2={x(projected.date)} y2={y(projected.value)} stroke={color} strokeWidth="2" strokeDasharray="4 4" opacity="0.55" />
									<circle cx={x(projected.date)} cy={y(projected.value)} r="4" fill="none" stroke={color} strokeWidth="1.5" opacity="0.6">
										<title>{t`In 30 Tagen ≈ ${fmtNum(projected.value, 0)} ${unit}`}</title>
									</circle>
								</>
							)}
							{dots.map((d, i) => (
								<circle key={i} cx={x(d.date)} cy={y(d.value)} r="4" fill={color} className="stroke-white dark:stroke-gray-900" strokeWidth="2" />
							))}
							{tip && (
								<>
									<line x1={x(tip.date)} x2={x(tip.date)} y1="0" y2={innerH} className="stroke-gray-300 dark:stroke-gray-600" strokeWidth="1" />
									<circle cx={x(tip.date)} cy={y(tip.value)} r="5" fill={color} className="stroke-white dark:stroke-gray-900" strokeWidth="2" />
								</>
							)}
							<rect
								x="0"
								y="0"
								width={innerW}
								height={innerH}
								fill="transparent"
								role="presentation"
								onPointerMove={pointToNearest}
								onPointerDown={pointToNearest}
								onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
							/>
						</g>
					</svg>
					{tip && (
						<div
							className="pointer-events-none absolute top-0 z-10 w-44 rounded-xl border border-gray-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur dark:border-gray-700 dark:bg-gray-900/95"
							style={{ left: tooltipLeft(margin.left + x(tip.date), width) }}
						>
							<p className="font-medium text-gray-500 dark:text-gray-400">{displayDate(tip.raw)}</p>
							<p className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
								{fmtNum(tip.value)} {unit}
							</p>
							{before && (
								<p className="text-gray-500 dark:text-gray-400">
									{t`+${fmtNum(tip.value - before.value)} ${unit} in ${Math.round((tip.date.getTime() - before.date.getTime()) / DAY_MS)} T.`}
								</p>
							)}
						</div>
					)}
				</>
			)}
		</div>
	);
}
