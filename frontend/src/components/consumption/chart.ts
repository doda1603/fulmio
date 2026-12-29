// Small geometry helpers shared by the Verbrauchstracker charts.
import { locale } from '$lib/i18n/language';
import { scaleLinear } from 'd3';

/** Bar growing up from the baseline at y + h: 4px rounded top, square foot. */
export function barUp(x: number, y: number, w: number, h: number, r = 4): string {
	if (h <= 0 || w <= 0) return '';
	const rr = Math.min(r, w / 2, h);
	return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** Bar hanging down from the baseline at y: square top, 4px rounded foot. */
export function barDown(x: number, y: number, w: number, h: number, r = 4): string {
	if (h <= 0 || w <= 0) return '';
	const rr = Math.min(r, w / 2, h);
	return `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
}

/** Plain rectangle segment (inside a stack, between other segments). */
export function rectPath(x: number, y: number, w: number, h: number): string {
	if (h <= 0 || w <= 0) return '';
	return `M${x},${y}H${x + w}V${y + h}H${x}Z`;
}

export function niceMax(max: number, ticks = 4): { max: number; ticks: number[] } {
	const scale = scaleLinear().domain([0, max > 0 ? max : 1]).nice(ticks);
	return { max: scale.domain()[1], ticks: scale.ticks(ticks) };
}

export function tickLabel(v: number): string {
	const a = Math.abs(v);
	if (a >= 1000) return `${(a / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })}k`;
	return a.toLocaleString(locale, { maximumFractionDigits: 1 });
}

/** Every n-th label so they never collide (≥ minPx per label). */
export function labelStep(count: number, width: number, minPx = 44): number {
	const fit = Math.max(1, Math.floor(width / minPx));
	return Math.max(1, Math.ceil(count / fit));
}

/** Tooltip x position clamped inside the chart. */
export function tooltipLeft(x: number, width: number, tooltipWidth = 176): number {
	return Math.max(0, Math.min(width - tooltipWidth, x - tooltipWidth / 2));
}

/** Keeps an x-axis label inside the plot: edge labels hang inward instead of being clipped. */
export function labelAnchor(center: number, width: number, halfLabel = 24): 'start' | 'middle' | 'end' {
	if (center - halfLabel < 0) return 'start';
	if (center + halfLabel > width) return 'end';
	return 'middle';
}
