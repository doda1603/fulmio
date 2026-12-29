import { plural, t } from '@lingui/core/macro';
import { useRef } from 'react';
import { clamp, eur } from '$lib/financePlan/format';
import { alterText } from '$lib/financePlan/meilensteine';
import { QUELLEN, quelleName, type QuelleKey, type QuellenJahr } from '$lib/financePlan/quellen';
import { Diagramm, useAblesen, useErstmals } from '../diagramm';
import { TippZeile } from '../tipp';
import type { FpUi } from '../ui';
import { reduziert } from '../zeiger';
import { hoehen, Jahreszahlen, linienzug, Raster, useGeometrie } from './achsen';

const M = { t: 14, r: 12, b: 30, l: 66 };

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;

function geometrie(ui: FpUi, W: number) {
	const jahre = ui.quellen()?.jahre;
	if (!jahre?.length) return null;
	const schmal = W < 640, H = schmal ? 230 : 280, iw = W - M.l - M.r, ih = H - M.t - M.b;
	const platz = iw / jahre.length, mitte = (i: number) => M.l + (i + 0.5) * platz;
	const h = hoehen(0, Math.max(1, ...jahre.map((j) => j.ausgaben / j.n)) * 1.04, schmal ? 4 : 5, M.t, ih);

	// Each source between the sum below it and the sum above it, extended to the edge at the sides
	const xs = [M.l, ...jahre.map((_, i) => mitte(i)), M.l + iw];
	const kante = (summen: number[]) => [summen[0], ...summen, summen[summen.length - 1]].map((v, i): [number, number] => [xs[i], h.Y(v)]);
	const flaechen: { quelle: QuelleKey; d: string }[] = [];
	let unten = jahre.map(() => 0);
	for (const quelle of QUELLEN) {
		const oben = unten.map((v, i) => v + jahre[i][quelle] / jahre[i].n);
		if (oben.some((v, i) => v - unten[i] > 0.5)) flaechen.push({ quelle, d: `${linienzug(kante(oben))}${linienzug(kante(unten).reverse()).replace('M', 'L')}Z` });
		unten = oben;
	}
	return { W, H, iw, ih, jahre, platz, mitte, h, flaechen, ausgaben: linienzug(kante(unten)) };
}

function Hinweis({ ui, j }: { ui: FpUi; j: QuellenJahr }) {
	const depot = !!ui.App.sim!.sz.depot, alter = alterText(ui.App.rente!.rp, j.last, ui.personName);
	return (
		<>
			<h4>{j.n < 12 ? plural(j.n, { one: `${j.y} (# Monat)`, other: `${j.y} (# Monate)` }) : j.y}</h4>
			{alter && (
				<>
					<div className="tt-ev faint">{alter}</div>
					<div className="tt-sep" />
				</>
			)}
			<TippZeile label={t`Ausgaben im Monat`} wert={eur(j.ausgaben / j.n)} klasse="main" />
			{QUELLEN.filter((q) => j[q] >= 0.5).map((q) => (
				<TippZeile
					key={q}
					label={
						<>
							<span className={`sw qu-${q}`} />
							{quelleName(q, depot)}
						</>
					}
					wert={eur(j[q] / j.n)}
				/>
			))}
			<div className="tt-sep" />
			{j.uebrig >= 0.5 && <TippZeile label={t`Übrig, aufs Konto`} wert={eur(j.uebrig / j.n)} />}
			{j.ertrag >= 0.5 && <TippZeile label={t`Erträge des Ersparten`} wert={eur(j.ertrag / j.n)} />}
			<TippZeile label={t`Kapital am Jahresende`} wert={eur(j.kapital)} />
		</>
	);
}

/** On first appearance the areas grow from zero */
function Flaechen({ g }: { g: Geometrie }) {
	const auf = useErstmals('quellen-flaechen') && !reduziert();
	return (
		<g className={`qu-flaechen${auf ? ' sa-cmp-auf' : ''}`} style={auf ? { transformOrigin: `0 ${g.h.Y(0)}px` } : undefined}>
			{g.flaechen.map((f) => (
				<path key={f.quelle} className={`qu-flaeche qu-${f.quelle}`} d={f.d} />
			))}
			<path className="qu-ausgaben" d={g.ausgaben} />
		</g>
	);
}

/** Where the money in retirement comes from. Per year (monthly average) the expenses stacked by their sources, pension
    and income at the bottom, savings above them, what is missing at the top. The upper edge is the expenses */
export function QuellenDiagramm({ ui, label }: { ui: FpUi; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 240, geometrie, ui);
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: g?.jahre.length ?? 0,
		index: (x) => clamp(Math.floor((x - M.l) / g!.platz), 0, g!.jahre.length - 1),
		lesen: (i) => ({ inhalt: <Hinweis ui={ui} j={g!.jahre[i]} />, x: g!.mitte(i), y: M.t + g!.ih / 2 }),
	});
	if (!g) return <Diagramm label={label} ref={box} />;
	const { W, H, iw, ih } = g;
	return (
		<Diagramm label={label} {...kasten}>
			<svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
				<Raster hoehen={g.h} links={M.l} breite={iw} />
				<Jahreszahlen jahre={g.jahre} mitte={g.mitte} platz={g.platz} links={M.l} rechts={M.l + iw} y={H - 8} />
				<Flaechen g={g} />
				{k !== null && <rect className="band-hover" x={M.l + k * g.platz} y={M.t} width={g.platz} height={ih} />}
				<rect x={M.l} y={M.t} width={iw} height={ih} fill="transparent" {...flaeche} />
			</svg>
		</Diagramm>
	);
}
