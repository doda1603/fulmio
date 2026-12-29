import { plural, t } from '@lingui/core/macro';
import { Fragment, useRef } from 'react';
import { clamp, eur, monthShort } from '$lib/financePlan/format';
import { alterAm, lebenslinie, type LebensZeile, type Phase } from '$lib/financePlan/lebenslinie';
import { useAblesen } from '../diagramm';
import { TippZeile } from '../tipp';
import type { FpUi } from '../ui';
import type { Achse } from './KapitalBild';

/* Phases per person, loans and assets as bands on the time axis of the capital chart ($lib/financePlan/lebenslinie),
   with their age below the persons */

const BAND = 16, LUFT = 4;

interface Band {
	p: Phase;
	/** Birth month of the person */
	geb: number | undefined;
	x0: number;
	x1: number;
	y: number;
}
interface Zeile {
	name: string;
	y: number;
	baender: Band[];
	alter: { a: number; x: number; y: number }[];
}
export type Leben = ReturnType<typeof useLebenslinie>;

function lebensBild(personen: LebensZeile[], { W, links, iw, start, n, x }: Achse) {
	const ende = start + n, imBild = (b: number) => x(clamp(b, start, ende)), zeilen: Zeile[] = [];
	let y = 4;
	for (const { name, geb, phasen, spuren } of personen) {
		const sichtbar = phasen.filter((p) => p.bis + 1 > start && p.von < ende);
		if (!sichtbar.length) continue;
		const oben = y + 16, unten = oben + spuren * (BAND + LUFT) - LUFT;
		const zeile: Zeile = {
			name,
			y,
			baender: sichtbar.map((p) => ({ p, geb, x0: imBild(p.von), x1: imBild(p.bis + 1), y: oben + p.spur * (BAND + LUFT) })).filter((b) => b.x1 - b.x0 >= 0.5),
			alter: [],
		};
		if (geb !== undefined) {
			// every five years, every ten when space is tight
			const schritt = (60 / n) * iw >= 34 ? 5 : 10;
			for (let a = Math.ceil(alterAm(geb, start) / schritt) * schritt; geb + a * 12 <= ende; a += schritt) if (geb + a * 12 >= start) zeile.alter.push({ a, x: x(geb + a * 12), y: unten });
		}
		zeilen.push(zeile);
		y = unten + (geb === undefined ? 0 : 14) + 10;
	}
	const alle = personen.map((z) => `${z.name}: ${z.phasen.map((p) => t`${p.name} ${monthShort(p.von)} bis ${monthShort(p.bis)}`).join(', ')}`).join('; ');
	return { W, H: y, links, zeilen, baender: zeilen.flatMap((z) => z.baender), label: t`Lebenslinie: ${alle}` };
}

/** Distance from a position to a band, 0 inside it. A finger that slips off while swiping means the next phase */
const abstand = (b: Band, x: number, y: number): number => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y - y, 0, y - b.y - BAND));

/** The capital chart above also needs the phase shown, it highlights its period */
export function useLebenslinie(ui: FpUi, achse: Achse | null) {
	const box = useRef<HTMLDivElement>(null);
	const personen = lebenslinie(ui.App.sim!, ui.personName), bild = achse && lebensBild(personen, achse);
	const { k, kasten, flaeche } = useAblesen({
		kasten: box,
		n: bild?.baender.length ?? 0,
		index: (x, y) => bild!.baender.reduce((best, b, i, alle) => (abstand(b, x, y) < abstand(alle[best], x, y) ? i : best), 0),
		lesen(i) {
			const band = bild!.baender[i];
			return { inhalt: <Hinweis ui={ui} band={band} />, x: band.x0, y: band.y };
		},
	});
	return { bild, phase: (k !== null && bild?.baender[k]) || null, box: kasten.ref, flaeche };
}

export function Lebenslinie({ leben: { bild, phase, box, flaeche } }: { leben: Leben }) {
	if (!bild?.baender.length) return null;
	return (
		<div className={phase ? 'sa-leben sa-leben-fokus' : 'sa-leben'} id="lebenChart" role="img" aria-label={bild.label} ref={box}>
			<svg width={bild.W} height={bild.H} viewBox={`0 0 ${bild.W} ${bild.H}`}>
				{bild.zeilen.map((z) => (
					<Fragment key={z.y}>
						<text className="sa-leben-name" x={bild.links} y={z.y + 11}>
							{z.name}
						</text>
						{z.baender.map((b, i) => (
							<Phasenband key={i} b={b} an={b === phase} flaeche={flaeche} />
						))}
						{z.alter.map((x) => (
							<Alter key={x.a} {...x} />
						))}
					</Fragment>
				))}
			</svg>
		</div>
	);
}

function Phasenband({ b: { p, x0, x1, y }, an, flaeche }: { b: Band; an: boolean; flaeche: Leben['flaeche'] }) {
	const text = p.name.length > 26 ? p.name.slice(0, 25) + '…' : p.name;
	return (
		<>
			<rect className={`sa-leben-phase sa-ph-${p.art}${an ? ' an' : ''}`} x={x0.toFixed(1)} y={y} width={Math.max(1, x1 - x0 - 1).toFixed(1)} height={BAND} rx="4" {...flaeche} />
			{x1 - x0 > text.length * 6.3 + 14 && (
				<text className={`sa-leben-lbl sa-ph-${p.art}`} x={(x0 + 7).toFixed(1)} y={y + 11.5}>
					{text}
				</text>
			)}
		</>
	);
}

function Alter({ a, x, y }: { a: number; x: number; y: number }) {
	return (
		<>
			<line className="sa-leben-tick" x1={x.toFixed(1)} x2={x.toFixed(1)} y1={y + 1} y2={y + 4} />
			<text className="sa-leben-alter" x={x.toFixed(1)} y={y + 13} textAnchor="middle">
				{a}
			</text>
		</>
	);
}

function dauer({ von, bis }: Phase): string {
	const monate = bis - von + 1, jahre = Math.floor(monate / 12);
	if (monate % 12 === 0) return plural(jahre, { one: '# Jahr', other: '# Jahre' });
	return jahre ? t`${jahre} J. ${monate % 12} M.` : t`${monate} M.`;
}

function Hinweis({ ui, band: { p, geb } }: { ui: FpUi; band: Band }) {
	return (
		<>
			<h4>{p.name}</h4>
			<TippZeile label={t`Zeitraum`} wert={`${monthShort(p.von)} – ${monthShort(p.bis)}`} />
			<TippZeile label={t`Dauer`} wert={dauer(p)} />
			{geb !== undefined && <TippZeile label={t`Alter`} wert={t`${alterAm(geb, p.von)} bis ${alterAm(geb, p.bis)}`} />}
			{!!p.betrag && (p.art === 'arbeit' || p.art === 'einnahme') && <TippZeile label={ui.heutigAn() ? t`Im Monat, in heutigem Geld` : t`Im Monat`} wert={eur(ui.geld(p.betrag, p.von))} klasse="main" />}
			{p.detail && (
				<>
					<div className="tt-sep" />
					<div className="tt-ev">{p.detail}</div>
				</>
			)}
		</>
	);
}
