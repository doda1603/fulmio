import { t } from '@lingui/core/macro';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { clamp, eur, monthLong } from '$lib/financePlan/format';
import type { ProbeErgebnis } from '$lib/financePlan/probe';
import type { FpApp } from '$lib/financePlan/sitzung';
import { Diagramm, useAblesen, useBreite, useErstmals, ZeitAchse } from '../diagramm';
import type { FpUi } from '../ui';
import { useStand } from '../useStand';
import { eigene } from '../views/stile';
import { mitFinger, reduziert } from '../zeiger';
import { Raster } from './achsen';
import { FAHNE, fahneY, geaendert, gezeigterVerlauf, kapitalBild, mitTaste, punktAn, treffer, type Flagge, type KapitalBild, type Marke, type Stelle, type Verlauf } from './KapitalBild';
import { richtung } from './KapitalTexte';
import { KapitalTipp } from './KapitalTipp';

export type Kapital = ReturnType<typeof useKapital>;

/**
 * The capital chart in the overview. What it is currently showing is also followed by the large number above it
 * (`stand`, it counts along after a change) and by the list below it (`stelle`), so it lives here and not in the drawing.
 */
export function useKapital(ui: FpUi) {
	const box = useRef<HTMLDivElement>(null);
	/** The arrow keys continue where something was last shown */
	const zuletzt = useRef<Stelle>({ k: -1, linie: 0 });
	const { bild, vorher } = useBild(ui, box), anteil = useAnteil(vorher);

	// useAblesen counts straight through: first all months of the shown line, then those of the next
	const n = bild?.achse.n ?? 1, zuNr = (s: Stelle) => s.linie * n + s.k, zuStelle = (nr: number): Stelle => ({ k: nr % n, linie: Math.floor(nr / n) });
	const { k: nr, zeige, weg, kasten, flaeche } = useAblesen({
		kasten: box,
		n: bild ? n * bild.linien.length : 0,
		index: (x, y) => zuNr(treffer(bild!, x, y, mitFinger() ? 16 : 9)),
		lesen(neu) {
			const stelle = (zuletzt.current = zuStelle(neu));
			return { inhalt: <KapitalTipp ui={ui} bild={bild!} {...stelle} />, ...punktAn(bild!, stelle) };
		},
	});
	const gezeigt = nr === null ? null : zuStelle(nr);

	function tasten(ev: KeyboardEvent) {
		const ziel = bild && mitTaste(bild, ev.key, zuletzt.current);
		if (!ziel) {
			if (ev.key === 'Escape') weg();
			return;
		}
		ev.preventDefault();
		zeige(zuNr(ziel));
	}

	const abbrechen = useRef(() => {});
	useEffect(() => () => abbrechen.current(), []);
	/** From the list below: first bring the chart into view, then show the position */
	function springe(stelle: Stelle) {
		const el = box.current!, { top, bottom } = el.getBoundingClientRect(), zeigen = () => zeige(zuNr(stelle));
		abbrechen.current();
		if (top >= 60 && bottom <= window.innerHeight) return zeigen();
		el.scrollIntoView({ block: 'center', behavior: reduziert() ? 'auto' : 'smooth' });
		abbrechen.current = nachDemScrollen(zeigen);
	}

	const { werte: ziel } = gezeigterVerlauf(ui);
	const werte = vorher ? ziel.map((v, i) => vorher.werte[i] + (v - vorher.werte[i]) * anteil) : ziel;
	return {
		bild,
		/** Values of the capital line while it glides between before and now */
		werte,
		stand: werte[werte.length - 1],
		/** counts up with every change after which the line glides */
		aenderung: vorher?.nr ?? 0,
		stelle: bild && gezeigt && bild.rows[gezeigt.k] && bild.linien[gezeigt.linie] ? gezeigt : null,
		zeige: (stelle: Stelle) => zeige(zuNr(stelle)),
		springe,
		weg,
		kasten: { ...kasten, onKeyDown: tasten },
		flaeche,
	};
}

/** Scrolling hides the tooltip, so it only appears once the page is still. Returns the function to cancel */
function nachDemScrollen(dann: () => void): () => void {
	const warten = () => setTimeout(fertig, 150);
	let timer = warten();
	function weiter() {
		clearTimeout(timer);
		timer = warten();
	}
	function aufhoeren() {
		clearTimeout(timer);
		window.removeEventListener('scroll', weiter);
	}
	function fertig() {
		aufhoeren();
		dann();
	}
	window.addEventListener('scroll', weiter, { passive: true });
	return aufhoeren;
}

function useBild(ui: FpUi, box: RefObject<HTMLElement | null>): { bild: KapitalBild | null; vorher: Vorher | null } {
	const breite = useBreite(box, 240);
	const { ergebnis, offen } = useStand(ui.probe), durchgespielt = offen ? ergebnis : null;
	const vorher = useVorher(ui, breite, durchgespielt);
	return { vorher, bild: breite ? kapitalBild(ui, breite, durchgespielt, vorher?.werte ?? null) : null };
}

/* ───────── Gliding ─────────
   When the line changes, it glides from the old course to the new one. The old one stays briefly as a dashed line (and
   counts toward the scale), at the end the difference is shown until the chart is redrawn for another reason. */

interface Vorher {
	nr: number;
	werte: number[];
}

/** Last drawn course per scenario. It survives switching tabs: whoever changes something in the planning tab and
    comes back sees the line glide */
const gezeichnet = new WeakMap<object, Map<string, Verlauf>>();

function useVorher(ui: FpUi, breite: number, durchgespielt: ProbeErgebnis | null): Vorher | null {
	const [stand, setStand] = useState<{ fuer: [FpApp | null, number, ProbeErgebnis | null]; vorher: Vorher | null }>({ fuer: [null, 0, null], vorher: null });
	const { App, tun } = ui, jetzt = gezeigterVerlauf(ui), fuer: typeof stand.fuer = [App, breite, durchgespielt];
	if (breite && fuer.some((x, i) => x !== stand.fuer[i])) {
		const alt = gezeichnet.get(tun)?.get(jetzt.id);
		setStand({ fuer, vorher: alt && geaendert(alt, jetzt) && !reduziert() ? { nr: (stand.vorher?.nr ?? 0) + 1, werte: alt.werte } : null });
	}
	useEffect(() => {
		if (breite) gezeichnet.set(tun, (gezeichnet.get(tun) ?? new Map<string, Verlauf>()).set(jetzt.id, jetzt));
	}, [tun, breite, jetzt]);
	return stand.vorher;
}

/** Runs from 0 to 1 in 0.75 seconds as soon as there is something to glide */
function useAnteil(vorher: Vorher | null): number {
	const [lauf, setLauf] = useState<{ vorher: Vorher | null; anteil: number }>({ vorher: null, anteil: 1 });
	useEffect(() => {
		if (!vorher) return;
		const t0 = performance.now();
		const schritt = (jetzt: number) => {
			const x = clamp((jetzt - t0) / 750, 0, 1);
			setLauf({ vorher, anteil: 1 - Math.pow(1 - x, 3) });
			if (x < 1) raf = requestAnimationFrame(schritt);
		};
		let raf = requestAnimationFrame(schritt);
		return () => cancelAnimationFrame(raf);
	}, [vorher]);
	if (!vorher) return 1;
	return lauf.vorher === vorher ? lauf.anteil : 0;
}

/* ───────── Drawing ───────── */

/** `phase`: period of the lifeline that is highlighted */
export function KapitalDiagramm({ label, kapital, phase }: { label: string; kapital: Kapital; phase: { x0: number; x1: number } | null }) {
	const { bild, stelle, werte, aenderung, kasten, flaeche } = kapital;
	return (
		<Diagramm id="capChart" label={label} {...kasten}>
			{bild && (
				<svg width={bild.W} height={bild.H} viewBox={`0 0 ${bild.W} ${bild.H}`}>
					<Hintergrund bild={bild} />
					<g clipPath="url(#capClip)">
						{!bild.vergleich && <path d={bild.hauptFlaeche(werte)} fill="url(#capFill)" />}
						{bild.pfade.vorher && <path key={aenderung} className="sa-vorher-linie" d={bild.pfade.vorher} />}
						<Flaechen bild={bild} />
						<AndereLinien bild={bild} an={stelle?.linie} />
						<Hauptlinie farbe={bild.linien[0].farbe} d={bild.hauptPfad(werte)} leise={!!stelle?.linie} />
						{bild.pfade.probe && <path className="sa-probe-line" d={bild.pfade.probe} />}
					</g>
					<Linienpunkte bild={bild} an={stelle?.linie} />
					<Beschriftung bild={bild} aenderung={aenderung} />
					{phase && <rect className="sa-phase-band" x={phase.x0.toFixed(1)} y={bild.oben - 6} width={Math.max(1, phase.x1 - phase.x0).toFixed(1)} height={bild.ih + 6} />}
					{stelle && <Zeiger bild={bild} {...stelle} />}
					<rect x={bild.achse.links} y="0" width={bild.W - bild.achse.links} height={bild.unten} fill="transparent" {...flaeche} />
				</svg>
			)}
		</Diagramm>
	);
}

/** Axes and the masts of the flags, down to the time axis; without room for the flag only down to the diamond */
function Hintergrund({ bild: { achse, h, oben, unten, ih, H, linien, flaggen } }: { bild: KapitalBild }) {
	const { links, iw } = achse, stopColor = linien[0].farbe;
	return (
		<>
			<defs>
				<linearGradient id="capFill" x1="0" x2="0" y1="0" y2="1">
					<stop offset="0" style={{ stopColor, stopOpacity: 0.3 }} />
					<stop offset="1" style={{ stopColor, stopOpacity: 0 }} />
				</linearGradient>
				<clipPath id="capClip">
					<rect x={links} y={oben - 10} width={iw + 2} height={ih + 10} />
				</clipPath>
			</defs>
			<Raster hoehen={h} links={links} breite={iw} />
			<ZeitAchse start={achse.start} n={achse.n} x={achse.x} y={H - 8} links={links} rechts={links + iw} />
			{flaggen.map((f, i) => (
				<line key={i} className={f.etappe ? 'ms-stem' : 'today-line'} x1={f.x} x2={f.x} y1={f.platz ? fahneY(f.platz) + FAHNE : f.etappe ? h.Y(f.etappe.ziel) : oben - 6} y2={unten} />
			))}
		</>
	);
}

/** Investment account, range and total wealth, behind the lines of the scenarios */
function Flaechen({ bild: { pfade, linien } }: { bild: KapitalBild }) {
	return (
		<>
			{pfade.depot && (
				<>
					<path className="sa-depot-area" d={pfade.depotFlaeche} />
					<path className="sa-depot-line" d={pfade.depot} />
				</>
			)}
			{pfade.band && <path className="sa-band-area" style={{ fill: linien[0].farbe }} d={pfade.band} />}
			{pfade.netto && <path className="sa-netto-line" d={pfade.netto} />}
		</>
	);
}

/** In the comparison the other lines recede while the tooltip explains one */
const leiseKlasse = (klasse: string, leise: boolean) => (leise ? `${klasse} sa-leise` : klasse);

function AndereLinien({ bild: { linien, pfade }, an }: { bild: KapitalBild; an: number | undefined }) {
	return pfade.andere.map((d, i) => d && <path key={linien[i + 1].sim.sz.id} className={leiseKlasse('cmp-line', an !== undefined && an !== i + 1)} style={{ stroke: linien[i + 1].farbe }} d={d} />);
}

/** Draws itself once from left to right on first opening (`pathLength` 1: the CSS animation needs no length measured) */
function Hauptlinie({ farbe, d, leise }: { farbe: string; d: string; leise: boolean }) {
	const neu = useErstmals('kapital'), [fertig, setFertig] = useState(reduziert), zeichnen = neu && !fertig;
	return (
		<path
			className={leiseKlasse(zeichnen ? 'cap-line draw' : 'cap-line', leise)}
			style={zeichnen ? { stroke: farbe, strokeDasharray: 1, ...eigene({ '--len': 1 }) } : { stroke: farbe }}
			pathLength={zeichnen ? 1 : undefined}
			onAnimationEnd={() => setFertig(true)}
			d={d}
		/>
	);
}

function Linienpunkte({ bild: { punkte, linien }, an }: { bild: KapitalBild; an: number | undefined }) {
	return punkte.map((p) => <circle key={`${p.linie}-${p.v.mi}`} className={leiseKlasse('sa-pt', an !== undefined && an !== p.linie)} cx={p.x} cy={p.y} r="4" style={{ fill: linien[p.linie].farbe }} />);
}

/** Everything on and above the lines */
function Beschriftung({ bild, aenderung }: { bild: KapitalBild; aenderung: number }) {
	const { gleitEnde } = bild;
	return (
		<>
			{bild.namen.map((l) => (
				<Fragment key={l.id}>
					<circle cx={l.x} cy={l.y} r="3.5" style={{ fill: l.farbe }} />
					<text className="end-label" x={l.x + 9} y={l.y + 4}>
						{l.name}
					</text>
				</Fragment>
			))}
			{bild.istPunkte.map((p) => (
				<circle key={p.mi} className="ist-dot" cx={p.x} cy={p.y} r="4.5">
					<title>{t`Ist-Stand ${monthLong(p.mi)}: ${eur(p.v)}`}</title>
				</circle>
			))}
			{bild.rauten.map((r, i) => (
				<rect key={i} className={`ms-diamond ${r.ok ? 'ok' : 'gap'}`} x={r.x - 5.5} y={r.y - 5.5} width="11" height="11" transform={`rotate(45 ${r.x} ${r.y})`} rx="1.5" />
			))}
			{gleitEnde && (
				<text key={aenderung} className={`sa-gleit-d ${gleitEnde.d > 0 ? 'plus' : 'minus'}`} x={gleitEnde.x} y={gleitEnde.y} textAnchor="end">
					{eur(gleitEnde.d, { sign: true })}
				</text>
			)}
			{bild.ringe.map((m) => (
				<Ring key={m.key} m={m} />
			))}
			{bild.marken.map((m, i) => (
				<Nummer key={m.v.mi} m={m} nr={i + 1} r={bild.eng ? 8 : 9} />
			))}
			{bild.flaggen.map((f, i) => (
				<Faehnchen key={i} f={f} />
			))}
		</>
	);
}

function Ring({ m }: { m: KapitalBild['ringe'][number] }) {
	return (
		<>
			<circle className={`sa-ms-marke${m.erreicht ? ' erreicht' : ''}`} cx={m.x} cy={m.y} r="5" />
			{m.text && (
				<text className="sa-ms-lbl" x={m.text.x} y={m.text.y}>
					{m.text.kurz}
				</text>
			)}
		</>
	);
}

function Nummer({ m, nr, r }: { m: Marke; nr: number; r: number }) {
	return (
		<>
			{m.ky < m.y && <line className="sa-mk-stiel" x1={m.x} x2={m.x} y1={m.ky} y2={m.y} />}
			<g className={`sa-mk ${richtung(m.v)}`}>
				<circle cx={m.x} cy={m.ky} r={r} />
				<text x={m.x} y={m.ky + 3.8} textAnchor="middle">
					{nr}
				</text>
			</g>
		</>
	);
}

/** ✓ on track, ! something is still missing; at the mast the flag is square-cornered */
function Faehnchen({ f: { etappe, text, platz } }: { f: Flagge }) {
	if (!platz) return null;
	const { x0, x1 } = platz, y = fahneY(platz), b = y + FAHNE, q = 5;
	const form = platz.links
		? `M${x1},${y}H${x0 + q}Q${x0},${y} ${x0},${y + q}V${b - q}Q${x0},${b} ${x0 + q},${b}H${x1}Z`
		: `M${x0},${y}H${x1 - q}Q${x1},${y} ${x1},${y + q}V${b - q}Q${x1},${b} ${x1 - q},${b}H${x0}Z`;
	return (
		<g className={`sa-fahne ${etappe ? (etappe.ok ? 'ok' : 'gap') : 'heute'}`}>
			<path d={form} />
			<text x={x0 + 8} y={y + 13}>
				{etappe ? (
					<>
						<tspan className="sa-fahne-z">{etappe.ok ? '✓' : '!'}</tspan>
						<tspan x={x0 + 21}>{text}</tspan>
					</>
				) : (
					text
				)}
			</text>
		</g>
	);
}

function Zeiger({ bild, k, linie }: { bild: KapitalBild } & Stelle) {
	const { x, y } = punktAn(bild, { k, linie });
	return (
		<g>
			<line className="cross" x1={x} x2={x} y1={bild.oben - 6} y2={bild.unten} />
			<circle className="hover-dot" cx={x} cy={y} r="5.5" style={{ fill: bild.linien[linie].farbe }} />
		</g>
	);
}
