import { percent } from '$lib/i18n/format';
import { t } from '@lingui/core/macro';
import { useWidth } from '$lib/react/useWidth';
import type { HourlyMiniTimelinePoint } from '$lib/weather/hourlyMiniTimeline';
import { formatPrecipAmount, spokenPrecip } from '$lib/weather/precipKind';
import { formatWeekdayShort, getHourInTimezone } from '$lib/weather/utils';
import { WeatherIcon } from '../weather/WeatherIcon';
import { areaPath, smoothPath, type Point } from './chart';
import css from './HourlyCurve.module.css';

interface Props {
	points: HourlyMiniTimelinePoint[];
	timeZone: string;
}

const MIN_CELL = 58;
const MIN_HOURS = 5;
const CURVE_TOP = 24;
const RAIN_LABEL_FROM = 20;

function labelOf(point: HourlyMiniTimelinePoint, timeZone: string): string {
	if (point.isNow) return t`Jetzt`;
	const hour = getHourInTimezone(point.time, timeZone);
	return hour === 0 ? formatWeekdayShort(point.time, timeZone) : t`${hour} Uhr`;
}

function curveOf(points: HourlyMiniTimelinePoint[], width: number, height: number): Point[] {
	const cell = width / points.length;
	const temps = points.map((point) => point.temperature);
	const min = Math.min(...temps);
	const range = Math.max(Math.max(...temps) - min, 3);
	return points.map((point, i) => ({
		x: cell * (i + 0.5),
		y: CURVE_TOP + (1 - (point.temperature - min) / range) * (height - CURVE_TOP - 6)
	}));
}

/** The next hours as a temperature curve. As many as fit side by side, instead of scrolling sideways. */
export function HourlyCurve({ points, timeZone }: Props) {
	const [ref, width] = useWidth();
	const shown = points.slice(0, Math.max(MIN_HOURS, Math.floor(width / MIN_CELL)));
	return (
		<div ref={ref} className="w-full">
			{width > 0 && shown.length >= 2 && <Curve points={shown} timeZone={timeZone} width={width} />}
		</div>
	);
}

function Curve({ points, timeZone, width }: Props & { width: number }) {
	const height = width < 560 ? 62 : 84;
	const curve = curveOf(points, width, height);
	const line = smoothPath(curve);
	const columns = { gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` };
	const hasRain = points.some((point) => point.precipitationProbability >= RAIN_LABEL_FROM);
	const hasAmount = points.some((point) => formatPrecipAmount(point.precipitation) !== null);

	return (
		<>
			<ul className="sr-only">
				{points.map((point) => (
					<li key={point.index}>
						{`${t`${labelOf(point, timeZone)}: ${Math.round(point.temperature)} Grad`}${spokenPrecip(point.precipitationProbability, point.precipitation, RAIN_LABEL_FROM)}`}
					</li>
				))}
			</ul>

			<div aria-hidden="true">
				<div className="grid" style={columns}>
					{points.map((point) => (
						<div key={point.index} className="flex flex-col items-center gap-1">
							<span className={`text-xs tabular-nums ${point.isNow ? 'font-bold text-white' : 'font-medium text-white/85'}`}>{labelOf(point, timeZone)}</span>
							<WeatherIcon icon={point.icon} surface="sky" className="h-8 w-8" />
						</div>
					))}
				</div>

				<div className="relative" style={{ height }}>
					<svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${width} ${height}`}>
						<defs>
							<linearGradient id="dash-hourly-fill" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stopColor="#fff" stopOpacity="0.28" />
								<stop offset="100%" stopColor="#fff" stopOpacity="0" />
							</linearGradient>
						</defs>
						<path d={areaPath(line, curve, height)} fill="url(#dash-hourly-fill)" />
						<path d={line} fill="none" stroke="#fff" strokeOpacity="0.92" strokeWidth="2" strokeLinecap="round" />
						<circle cx={curve[0].x} cy={curve[0].y} r="4" fill="#fff" />
						<circle cx={curve[0].x} cy={curve[0].y} r="8" fill="#fff" fillOpacity="0.25" className={css.nowPulse} />
					</svg>
					{points.map((point, i) => (
						<span key={point.index} className="absolute -translate-x-1/2 text-sm font-semibold tabular-nums text-white" style={{ left: curve[i].x, top: curve[i].y - 24 }}>
							{Math.round(point.temperature)}°
						</span>
					))}
				</div>

				{hasRain && (
					<div className="grid" style={columns}>
						{points.map((point) => {
							const rain = Math.round(point.precipitationProbability);
							return (
								<span key={point.index} className="h-4 text-center text-[0.6875rem] font-semibold tabular-nums text-sky-100">
									{rain >= RAIN_LABEL_FROM ? percent(rain) : ''}
								</span>
							);
						})}
					</div>
				)}
				{hasAmount && (
					<div className="grid" style={columns}>
						{points.map((point) => (
							<span key={point.index} className="h-4 whitespace-nowrap text-center text-[0.6875rem] font-medium tabular-nums text-sky-200">
								{formatPrecipAmount(point.precipitation) ?? ''}
							</span>
						))}
					</div>
				)}
			</div>
		</>
	);
}
