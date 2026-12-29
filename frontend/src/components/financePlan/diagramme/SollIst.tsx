import { t } from '@lingui/core/macro';
import { useRef } from 'react';
import { axisEur, clamp, eur, monthLong, monthShort } from '$lib/financePlan/format';
import { abweichungen, type SollIstPunkt } from '$lib/financePlan/sollIst';
import { Diagramm, roundedBar, textBreite, useAblesen, ZeitAchse } from '../diagramm';
import { TippZeile } from '../tipp';
import type { FpUi } from '../ui';
import { hoehen, Raster, useGeometrie } from './achsen';

const M = { t: 22, r: 10, b: 30, l: 66 };

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;

function geometrie(ui: FpUi, W: number) {
	const a = abweichungen(ui.App.sollIst);
	if (!a) return null;
	const H = W < 560 ? 190 : 210, iw = W - M.l - M.r, ih = H - M.t - M.b;
	const n = a.plaetze.length, platz = iw / n, breite = Math.min(34, Math.max(2, platz - (platz > 6 ? 2 : 1)));
	const punkte = a.plaetze.flatMap((p, i) => (p ? [{ ...p, i }] : []));
	const diffs = punkte.map((p) => p.diff), lo = Math.min(0, ...diffs), hi = Math.max(0, ...diffs);
	const mitte = (i: number) => M.l + i * platz + platz / 2;
	return { W, H, iw, ih, von: a.von, n, platz, breite, punkte, mitte, h: hoehen(lo, hi - lo < 1 ? 100 : hi, 4, M.t, ih) };
}

/** Actual balance closest to this position */
function naechster(g: Geometrie, x: number): number {
	const stelle = (x - M.l) / g.platz - 0.5, abstand = g.punkte.map((p) => Math.abs(p.i - stelle));
	return abstand.indexOf(Math.min(...abstand));
}

const achsText = (v: number): string => (v === 0 ? t`Plan` : (v > 0 ? '+' : '') + axisEur(v));

function Balken({ g }: { g: Geometrie }) {
	const { h, breite, mitte } = g;
	// Only the latest one carries its amount, the tooltip names the others
	const letzter = g.punkte[g.punkte.length - 1], text = eur(letzter.diff, { sign: true }), halb = textBreite(text) / 2 + 2;
	return (
		<>
			{g.punkte.map((p) => (
				<path key={p.mi} className={p.diff >= 0 ? 'sa-si-plus' : 'sa-si-minus'} d={roundedBar(mitte(p.i) - breite / 2, breite, h.Y(0), h.Y(p.diff), Math.min(4, breite / 2))} />
			))}
			<text
				className="sa-si-wert"
				x={clamp(mitte(letzter.i), M.l + halb, M.l + g.iw - halb).toFixed(1)}
				y={(h.Y(letzter.diff) + (letzter.diff >= 0 ? -7 : 16)).toFixed(1)}
				textAnchor="middle"
			>
				{text}
			</text>
		</>
	);
}

function Hinweis({ p, erster }: { p: SollIstPunkt; erster: boolean }) {
	return (
		<>
			<h4>{t`Ende ${monthLong(p.mi)}`}</h4>
			<TippZeile label={t`Ist-Stand`} wert={eur(p.ist)} />
			<TippZeile label={t`Plan`} wert={eur(p.soll)} />
			<TippZeile label={t`Abstand zum Plan`} wert={eur(p.diff, { sign: true })} klasse="main" />
			{!erster && (
				<>
					<div className="tt-sep" />
					<TippZeile label={t`Seit ${monthShort(p.mi - p.monate)}`} wert={eur(p.diffAbVorher, { sign: true })} />
				</>
			)}
		</>
	);
}

/** Plan and reality. One bar per actual balance above (more than planned) or below the zero line; months without
    an actual balance stay empty */
export function SollIstDiagramm({ ui, label }: { ui: FpUi; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 240, geometrie, ui);
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: g?.punkte.length ?? 0,
		index: (x) => naechster(g!, x),
		lesen(j) {
			const p = g!.punkte[j];
			return { inhalt: <Hinweis p={p} erster={p.mi === ui.App.sollIst!.punkte[0].mi} />, x: g!.mitte(p.i), y: M.t + g!.ih / 2 };
		},
	});
	if (!g) return <Diagramm label={label} ref={box} />;
	const { W, H, iw, ih, von, mitte } = g;
	return (
		<Diagramm label={label} {...kasten}>
			<svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
				<Raster hoehen={g.h} links={M.l} breite={iw} text={achsText} />
				<ZeitAchse start={von} n={g.n} x={(mi) => mitte(mi - von)} y={H - 8} links={M.l} rechts={M.l + iw} />
				{k !== null && <rect className="band-hover" x={M.l + g.punkte[k].i * g.platz} y={M.t} width={g.platz} height={ih} />}
				<Balken g={g} />
				<rect x={M.l} y={M.t} width={iw} height={ih} fill="transparent" {...flaeche} />
			</svg>
		</Diagramm>
	);
}
