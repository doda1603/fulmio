import { t } from '@lingui/core/macro';
import { useRef } from 'react';
import { clamp, eur, NF0, yearOf } from '$lib/financePlan/format';
import type { ErtragsJahr } from '$lib/financePlan/meilensteine';
import { Diagramm, roundedBar, useAblesen } from '../diagramm';
import { TippZeile } from '../tipp';
import type { FpUi } from '../ui';
import { hoehen, Jahreszahlen, linienzug, Raster, useGeometrie } from './achsen';
import { jahrTitel } from './KapitalTexte';

const M = { t: 28, r: 10, b: 30, l: 66 };

type Geometrie = NonNullable<ReturnType<typeof geometrie>>;

function geometrie(ui: FpUi, W: number) {
	const ms = ui.anzeige()?.meilensteine, F = ui.fenster();
	const jahre = ms ? ms.jahre.filter((j) => j.y >= yearOf(F.von) && j.y <= yearOf(F.bis)) : [];
	if (!ms || !jahre.length) return null;
	const H = W < 560 ? 220 : 250, iw = W - M.l - M.r, ih = H - M.t - M.b;
	const werte = jahre.flatMap((j) => [j.gespart, j.ertrag]), lo = Math.min(0, ...werte), hi = Math.max(0, ...werte);
	const h = hoehen(lo, hi === lo ? 100 : hi, 4, M.t, ih);
	const platz = iw / jahre.length, breite = Math.max(0.8, platz - (platz > 6 ? 2 : platz > 3 ? 1 : 0.5));
	const links = (i: number) => M.l + i * platz + (platz - breite) / 2, mitte = (i: number) => links(i) + breite / 2;
	const kreuzung = ms.kreuzung === null ? -1 : jahre.findIndex((j) => j.y === ms.kreuzung);
	return { W, H, iw, ih, jahre, h, platz, breite, links, mitte, kreuzung };
}

/** From here on the line overtakes the bars. The label moves to the left if there is no room on the right */
function Kreuzung({ g }: { g: Geometrie }) {
	const x = M.l + g.kreuzung * g.platz, text = t`Ab ${g.jahre[g.kreuzung].y}: Erträge > Gespartes`;
	const nachLinks = x + text.length * 6.4 + 6 > M.l + g.iw;
	return (
		<>
			<line className="sa-kreuz-linie" x1={x} x2={x} y1={M.t - 8} y2={M.t + g.ih} />
			<text className="sa-kreuz-lbl" x={nachLinks ? x - 6 : x + 6} y={M.t - 12} textAnchor={nachLinks ? 'end' : 'start'}>
				{text}
			</text>
		</>
	);
}

function Verlauf({ g }: { g: Geometrie }) {
	const { jahre, h, kreuzung } = g;
	return (
		<>
			{jahre.map((j, i) => (
				<path key={j.y} className={`${j.gespart >= 0 ? 'bar-in' : 'bar-out'} sa-ms-bar`} d={roundedBar(g.links(i), g.breite, h.Y(0), h.Y(j.gespart), Math.min(4, g.breite / 2))} />
			))}
			{kreuzung >= 0 && <Kreuzung g={g} />}
			<path className="sa-ertrag-linie" d={linienzug(jahre.map((j, i) => [g.mitte(i), h.Y(j.ertrag)]))} />
			{kreuzung >= 0 && <circle className="sa-kreuz-punkt" cx={g.mitte(kreuzung)} cy={h.Y(jahre[kreuzung].ertrag)} r="5" />}
		</>
	);
}

function Hinweis({ j }: { j: ErtragsJahr }) {
	return (
		<>
			<h4>{jahrTitel(j.y, j.n)}</h4>
			<TippZeile label={j.gespart >= 0 ? t`Gespart` : t`Dem Ersparten entnommen`} wert={eur(Math.abs(j.gespart))} />
			<TippZeile label={t`Erträge nach Steuern`} wert={eur(j.ertrag)} klasse="main" />
			<TippZeile label={t`Ausgaben`} wert={eur(j.ausgaben)} />
			{j.gespart > 0.5 && (
				<>
					<div className="tt-sep" />
					<div className="tt-ev">
						{j.ertrag >= j.gespart ? t`Das Ersparte bringt ${eur(j.ertrag - j.gespart)} mehr ein, als ihr spart.` : t`Die Erträge sind ${NF0.format((j.ertrag / j.gespart) * 100)} % des Gesparten.`}
					</div>
				</>
			)}
		</>
	);
}

/** Saved or earned? Per year, what you save (bars; when negative, what you take from your savings) and what the
    savings earn (line). From the crossover on, the line lies above the bars ($lib/financePlan/meilensteine) */
export function ErtraegeDiagramm({ ui, label }: { ui: FpUi; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const g = useGeometrie(box, 240, geometrie, ui);
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: g?.jahre.length ?? 0,
		index: (x) => clamp(Math.floor((x - M.l) / g!.platz), 0, g!.jahre.length - 1),
		lesen: (i) => ({ inhalt: <Hinweis j={g!.jahre[i]} />, x: g!.mitte(i), y: M.t + g!.ih / 2 }),
	});
	if (!g) return <Diagramm label={label} ref={box} />;
	const { W, H, iw, ih } = g;
	return (
		<Diagramm label={label} {...kasten}>
			<svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
				<Raster hoehen={g.h} links={M.l} breite={iw} />
				<Jahreszahlen jahre={g.jahre} mitte={g.mitte} platz={g.platz} links={M.l} rechts={M.l + iw} y={H - 8} />
				{k !== null && <rect className="band-hover" x={M.l + k * g.platz} y={M.t} width={g.platz} height={ih} />}
				<Verlauf g={g} />
				<rect x={M.l} y={M.t - 20} width={iw} height={ih + 20} fill="transparent" {...flaeche} />
			</svg>
		</Diagramm>
	);
}
