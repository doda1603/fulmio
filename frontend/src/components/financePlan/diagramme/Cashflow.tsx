import { t } from '@lingui/core/macro';
import { Fragment, useRef } from 'react';
import { clamp, eur, monthLong, yearOf } from '$lib/financePlan/format';
import type { SimRow } from '$lib/financePlan/simulate';
import { Diagramm, roundedBar, useAblesen, ZeitAchse } from '../diagramm';
import { TippZeile } from '../tipp';
import type { FpUi } from '../ui';
import { hoehen, Jahreszahlen, linienzug, Raster, useGeometrie } from './achsen';
import { jahrTitel } from './KapitalTexte';
import { Ereignisse } from './KapitalTipp';

const M = { t: 12, r: 10, b: 30, l: 66 };

/** A pair of bars: one month, for long periods one year. Withdrawals for goals are not counted */
interface Gruppe {
	y: number;
	zu: number;
	ab: number;
	rows: SimRow[];
}
type Bild = ReturnType<typeof cashflowBild>;

function gruppen(rows: SimRow[], jeJahr: boolean): Gruppe[] {
	const alle: Gruppe[] = [];
	for (const r of rows) {
		const y = yearOf(r.mi), letzte = alle.at(-1);
		if (jeJahr && letzte?.y === y) {
			letzte.zu += r.zu;
			letzte.ab += r.ab - r.entnahme;
			letzte.rows.push(r);
		} else alle.push({ y, zu: r.zu, ab: r.ab - r.entnahme, rows: [r] });
	}
	return alle;
}

function cashflowBild(ui: FpUi, W: number) {
	const { von, n, k0 } = ui.fenster(), jeJahr = n > 72, liste = gruppen(ui.anzeige()!.sim.rows.slice(k0, k0 + n), jeJahr);
	const H = W < 560 ? 230 : 270, iw = W - M.l - M.r, ih = H - M.t - M.b;
	const lo = Math.min(0, ...liste.flatMap((g) => [-g.ab, g.zu - g.ab])), hi = Math.max(0, ...liste.flatMap((g) => [g.zu, g.zu - g.ab]));
	const h = hoehen(lo, hi === lo ? 100 : hi, 4, M.t, ih);
	const platz = iw / liste.length, breite = Math.max(0.8, platz - (platz > 6 ? 2 : platz > 3 ? 1 : 0.5));
	const links = (i: number) => M.l + i * platz + (platz - breite) / 2, mitte = (i: number) => links(i) + breite / 2;
	return { W, H, iw, ih, von, n, jeJahr, liste, h, platz, breite, links, mitte };
}

/** Income upwards, expenses downwards, the surplus as a line */
export function CashflowDiagramm({ ui, label }: { ui: FpUi; label: string }) {
	const box = useRef<HTMLDivElement>(null);
	const bild = useGeometrie(box, 240, cashflowBild, ui);
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: bild?.liste.length ?? 0,
		index: (x) => clamp(Math.floor((x - M.l) / bild!.platz), 0, bild!.liste.length - 1),
		lesen: (i) => ({ inhalt: <Hinweis g={bild!.liste[i]} jeJahr={bild!.jeJahr} />, x: bild!.mitte(i), y: M.t + bild!.ih / 2 }),
	});
	return (
		<Diagramm label={label} {...kasten}>
			{bild && (
				<svg width={bild.W} height={bild.H} viewBox={`0 0 ${bild.W} ${bild.H}`}>
					<Achsen bild={bild} />
					{k !== null && <rect className="band-hover" x={M.l + k * bild.platz} y={M.t} width={bild.platz} height={bild.ih} />}
					<Balken bild={bild} />
					<rect x={M.l} y={M.t} width={bild.iw} height={bild.ih} fill="transparent" {...flaeche} />
				</svg>
			)}
		</Diagramm>
	);
}

function Achsen({ bild: { h, iw, H, jeJahr, liste, mitte, platz, von, n } }: { bild: Bild }) {
	const rechts = M.l + iw;
	return (
		<>
			<Raster hoehen={h} links={M.l} breite={iw} />
			{jeJahr ? (
				<Jahreszahlen jahre={liste} mitte={mitte} platz={platz} links={M.l} rechts={rechts} y={H - 8} />
			) : (
				<ZeitAchse start={von} n={n} x={(b) => M.l + (b - von) * platz + platz / 2} y={H - 8} links={M.l} rechts={rechts} />
			)}
		</>
	);
}

function Balken({ bild: { liste, h, links, mitte, breite } }: { bild: Bild }) {
	const null0 = h.Y(0), rund = Math.min(4, breite / 2);
	return (
		<>
			{liste.map((g, i) => (
				<Fragment key={i}>
					<path className="bar-in" d={roundedBar(links(i), breite, null0, h.Y(g.zu), rund)} />
					<path className="bar-out" d={roundedBar(links(i), breite, null0, h.Y(-g.ab), rund)} />
				</Fragment>
			))}
			<path className="net-line" d={linienzug(liste.map((g, i) => [mitte(i), h.Y(g.zu - g.ab)]))} />
		</>
	);
}

function Hinweis({ g: { y, zu, ab, rows }, jeJahr }: { g: Gruppe; jeJahr: boolean }) {
	return (
		<>
			<h4>{jeJahr ? jahrTitel(y, rows.length) : monthLong(rows[0].mi)}</h4>
			<TippZeile label={t`Einnahmen`} wert={eur(zu)} />
			<TippZeile label={t`Ausgaben`} wert={ab ? '−' + eur(ab) : eur(0)} />
			<TippZeile label={t`Überschuss`} wert={eur(zu - ab, { sign: true })} klasse="main" />
			{!jeJahr && <Ereignisse r={rows[0]} />}
		</>
	);
}
