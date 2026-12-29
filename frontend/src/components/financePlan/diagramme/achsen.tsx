import { t } from '@lingui/core/macro';
import { Fragment, type RefObject } from 'react';
import { axisEur, niceTicks, nowIdx } from '$lib/financePlan/format';
import { useBreite } from '../diagramm';

/* Scales and axes that several charts in this folder draw the same way */

/**
 * What follows from data and width, computed only when one of them changes, not while reading values.
 * null until the box is on the page, or when there is nothing to draw.
 */
export function useGeometrie<E, G>(kasten: RefObject<HTMLElement | null>, mindestens: number, rechne: (eingabe: E, W: number) => G | null, eingabe: E): G | null {
	const W = useBreite(kasten, mindestens);
	return W ? rechne(eingabe, W) : null;
}

export interface Hoehen {
	ticks: number[];
	/** Height of an amount in the chart */
	Y: (v: number) => number;
	/** Height of the zero line, at most at the edge */
	y0: number;
}

/** Round amounts from `lo` to `hi`, about `anzahl` lines, in an area starting at `oben` with height `ih` */
export function hoehen(lo: number, hi: number, anzahl: number, oben: number, ih: number): Hoehen {
	const netz = niceTicks(lo, hi, anzahl);
	const Y = (v: number) => oben + ih - ((v - netz.lo) / (netz.hi - netz.lo)) * ih;
	return { ticks: netz.ticks, Y, y0: Y(Math.max(netz.lo, Math.min(0, netz.hi))) };
}

/** Path through the points, rounded to tenths */
export const linienzug = (punkte: readonly (readonly [number, number])[]): string => punkte.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');

/** Horizontal lines with their amount to the left */
export function Raster({ hoehen: { ticks, Y }, links, breite, text = axisEur }: { hoehen: Hoehen; links: number; breite: number; text?: (v: number) => string }) {
	return ticks.map((v) => (
		<Fragment key={v}>
			<line className={v === 0 ? 'zero-line' : 'grid-line'} x1={links} x2={links + breite} y1={Y(v)} y2={Y(v)} />
			<text className="axis-label" x={links - 10} y={Y(v) + 4} textAnchor="end">
				{text(v)}
			</text>
		</Fragment>
	));
}

/** Year numbers below bars or areas per year, only as many as fit side by side. `mitte`: center of a slot */
export function Jahreszahlen({ jahre, mitte, platz, links, rechts, y }: { jahre: readonly { y: number }[]; mitte: (i: number) => number; platz: number; links: number; rechts: number; y: number }) {
	const schritt = [1, 2, 5, 10, 20, 25, 50].find((s) => s * platz >= 44) ?? 100;
	return jahre.map((j, i) => {
		const x = mitte(i);
		if (j.y % schritt || x < links + 14 || x > rechts - 14) return null;
		return (
			<text key={j.y} className="axis-label year" x={x} y={y} textAnchor="middle">
				{j.y}
			</text>
		);
	});
}

/** Today on a time axis by months, accurate to the day */
export function heuteStelle(): number {
	const d = new Date();
	return nowIdx() + (d.getDate() - 1) / new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

export function HeuteLinie({ x, oben, unten, textY }: { x: number; oben: number; unten: number; textY: number }) {
	return (
		<>
			<line className="today-line" x1={x} x2={x} y1={oben} y2={unten} />
			<text className="today-label" x={x + 5} y={textY}>
				{t`heute`}
			</text>
		</>
	);
}
