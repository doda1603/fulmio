import { t } from '@lingui/core/macro';
import { clamp, monthShort, nowIdx, yearOf } from '$lib/financePlan/format';
import { fahnen, type Platz } from '$lib/financePlan/faehnchen';
import type { Meilenstein } from '$lib/financePlan/meilensteine';
import type { ProbeErgebnis } from '$lib/financePlan/probe';
import type { EtappenErgebnis, Sim, SimRow } from '$lib/financePlan/simulate';
import { istLeer } from '$lib/financePlan/sitzung';
import { auchIn, auswahl, veraenderungen, type Veraenderung } from '$lib/financePlan/veraenderungen';
import { standVor } from '$lib/financePlan/zeitraum';
import { textBreite } from '../diagramm';
import { szColor, type FpUi } from '../ui';
import { heuteStelle, hoehen, linienzug, type Hoehen } from './achsen';

/*
 * The capital chart as numbers: the monthly calculation and the width become everything that Kapital.tsx draws.
 * The balance at the end of a month lies on the boundary to the next one (`b`, that is mi + 1).
 */

/** Time axis, also for the lifeline below */
export interface Achse {
	W: number;
	/** left margin and width of the drawing area */
	links: number;
	iw: number;
	start: number;
	n: number;
	x: (b: number) => number;
}
export interface Punkt {
	b: number;
	v: number;
}
/** The capital line of a scenario. The shown one is always the first */
export interface Linie {
	sim: Sim;
	farbe: string;
	punkte: Punkt[];
}
/** Flag above the chart: a goal or "heute" (without a goal) */
export interface Flagge {
	etappe: EtappenErgebnis | null;
	mi: number;
	x: number;
	text: string;
	/** null: no room, then only the diamond remains */
	platz: Platz | null;
}
/** Number at a change */
export interface Marke {
	v: Veraenderung;
	x: number;
	y: number;
	/** Height of the number: where it would cover a diamond, it moves above it with a short stem */
	ky: number;
}
/** A month (counted from 0) on a line */
export interface Stelle {
	k: number;
	linie: number;
}

export type KapitalBild = ReturnType<typeof kapitalBild>;

/** Height of a flag and spacing of the rows */
export const FAHNE = 18;
const ZEILE = 22, OBEN = 4;
export const fahneY = (p: Platz): number => OBEN + p.zeile * ZEILE;

const kuerzen = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s);
export const zeileVon = (sim: Sim, mi: number): SimRow | undefined => sim.rows[mi - sim.start];

function verlauf(sim: Sim, start: number, n: number, anfang = sim.startkapital, stand = (r: SimRow) => r.saldo): Punkt[] {
	return [{ b: sim.start, v: anfang }, ...sim.rows.map((r) => ({ b: r.mi + 1, v: stand(r) }))].filter((p) => p.b >= start && p.b <= start + n);
}

/** The shown capital line without width, to compare it with the last drawn one */
export interface Verlauf {
	id: string;
	start: number;
	n: number;
	heutig: boolean;
	werte: number[];
}
export function gezeigterVerlauf(ui: FpUi): Verlauf {
	const { sim, heutig } = ui.anzeige()!, { von: start, n } = ui.fenster();
	return { id: sim.sz.id, start, n, heutig, werte: verlauf(sim, start, n).map((p) => p.v) };
}
/** Has the line of the same scenario changed, with the same period and in the same kind of money? */
export const geaendert = (alt: Verlauf, neu: Verlauf): boolean =>
	alt.id === neu.id && alt.start === neu.start && alt.n === neu.n && alt.heutig === neu.heutig && alt.werte.length === neu.werte.length && neu.werte.some((v, i) => Math.abs(v - alt.werte[i]) >= 1);

/**
 * @param durchgespielt result of "Schnell durchspielen"
 * @param vorher values of the line before the last change, as long as it is still visible
 */
export function kapitalBild(ui: FpUi, W: number, durchgespielt: ProbeErgebnis | null, vorher: number[] | null) {
	const { App } = ui, { sim, heutig, etappen, meilensteine } = ui.anzeige()!, { von: start, n, k0 } = ui.fenster();
	const vergleich = App.compare && App.data!.szenarien.length > 1, eng = W < 640;
	const links = 66, iw = W - links - (vergleich ? 120 : 20), ih = eng ? 200 : 280;
	const achse: Achse = { W, links, iw, start, n, x: (b) => links + ((b - start) / n) * iw };
	const { x } = achse;
	const rows = sim.rows.slice(k0, k0 + n), imBild = (mi: number) => mi >= start && mi < start + n;

	const ziele = etappen.filter((e) => imBild(e.t));
	const flaggen = flaggenVon(ui, ziele, achse, eng);
	const oben = OBEN + ZEILE * Math.max(1, ...flaggen.map((f) => (f.platz ? f.platz.zeile + 1 : 0))) + 10, unten = oben + ih;

	const linie = (s: Sim): Linie => ({ sim: s, farbe: szColor(s.sz), punkte: verlauf(s, start, n) });
	const andere = vergleich ? App.data!.szenarien.filter((s) => s.id !== sim.sz.id && !ui.linieAus(s.id)).map((s) => linie(ui.zeigSim(App.sims[s.id]))) : [];
	const linien = [linie(sim), ...andere], haupt = linien[0];
	const ist = sim.rows.flatMap((r) => (r.ist !== null && r.mi + 1 >= start && r.mi < start + n ? [{ b: r.mi + 1, v: r.ist }] : []));
	const netto = App.schulden ? nettoVon(sim, start, rows) : [];
	const band = vergleich ? null : bandVon(ui, sim, start, n, k0);
	// Not with the range, otherwise the two areas would blur into each other
	const depot = !vergleich && !band && sim.sz.depot ? verlauf(sim, start, n, sim.depotStart, (r) => r.depot) : [];
	const probe = !vergleich && durchgespielt ? ui.zeigSim(durchgespielt.sim) : null, probePunkte = probe ? verlauf(probe, start, n) : [];

	const h = massstab([...[...linien.map((l) => l.punkte), netto, probePunkte, ist].flat().map((p) => p.v), ...ziele.map((e) => e.ziel), ...(vorher ?? [])], band, eng ? 4 : 5, oben, ih);
	const { Y, y0 } = h;
	const pfad = (punkte: Punkt[]) => (punkte.length > 1 ? linienzug(punkte.map((p) => [x(p.b), Y(p.v)])) : '');
	const flaeche = (punkte: Punkt[]) => (punkte.length > 1 ? `${pfad(punkte)}L${x(punkte[punkte.length - 1].b)},${y0}L${x(punkte[0].b)},${y0}Z` : '');
	const mitWerten = (werte: number[]) => haupt.punkte.map((p, i) => ({ b: p.b, v: werte[i] }));

	// Diamond at the target amount, the name is on the flag
	const rauten = flaggen.flatMap((f) => (f.etappe ? [{ x: f.x, y: Y(f.etappe.ziel), ok: !!f.etappe.ok, mi: f.mi }] : []));
	const marken = vergleich ? [] : markenVon(sim, haupt, achse, h, eng, rauten);
	const istPunkte = ist.map((p) => ({ x: x(p.b), y: Y(p.v), mi: p.b - 1, v: p.v }));
	const belegt = [...marken.map((m) => kasten(m.x, m.ky, 11)), ...rauten.map((r) => kasten(r.x, r.y, 9)), ...istPunkte.map((p) => kasten(p.x, p.y, 6))];
	const betraege = vergleich || !meilensteine ? [] : meilensteine.liste.filter((m) => m.art === 'betrag' && m.mi !== null && imBild(m.mi));

	return {
		W,
		H: unten + 30,
		oben,
		unten,
		ih,
		eng,
		achse,
		h,
		vergleich,
		heutig,
		rows,
		linien,
		probe,
		flaggen,
		rauten,
		marken,
		istPunkte,
		/** Changes within the period, including those without a number */
		veraenderungen: veraenderungen(sim).filter((v) => imBild(v.mi)).length,
		punkte: vergleich ? punkteVon(linien, achse, h, eng) : [],
		namen: vergleich ? namenVon(linien, achse, Y, unten) : [],
		ringe: ringeVon(betraege, sim, achse, h, oben, unten, belegt),
		pfade: {
			andere: andere.map((l) => pfad(l.punkte)),
			vorher: vorher && pfad(mitWerten(vorher)),
			depot: pfad(depot),
			depotFlaeche: flaeche(depot),
			band: band && band.oben.length > 1 ? `${pfad([...band.oben, ...band.unten.toReversed()])}Z` : '',
			netto: pfad(netto),
			probe: pfad(probePunkte),
		},
		/** The main line with these values: while gliding they lie between before and now */
		hauptPfad: (werte: number[]) => pfad(mitWerten(werte)),
		hauptFlaeche: (werte: number[]) => flaeche(mitWerten(werte)),
		/** Difference at the end of the line; in the comparison the names are there */
		gleitEnde: vergleich || !vorher ? null : gleitEndeVon(haupt.punkte, vorher, achse, Y, oben),
	};
}

function flaggenVon(ui: FpUi, ziele: EtappenErgebnis[], achse: Achse, eng: boolean): Flagge[] {
	const R = ui.App.rente, ni = nowIdx();
	const name = (e: EtappenErgebnis) => (!e.auto || !R || istLeer(R) ? e.e.name : eng ? t({ message: `Rente ${yearOf(R.beginnMi)}`, context: 'year' }) : t`Rente ab ${monthShort(R.beginnMi)}`);
	const alle: Omit<Flagge, 'platz'>[] = ziele.map((e) => ({ etappe: e, mi: e.t, x: achse.x(e.t + 1), text: kuerzen(name(e), eng ? 16 : 24) })).sort((a, b) => a.x - b.x);
	if (ni >= achse.start && ni < achse.start + achse.n) alle.unshift({ etappe: null, mi: ni, x: achse.x(heuteStelle()), text: t`heute` });
	const verteilt = (liste: typeof alle) => {
		const plaetze = fahnen(liste.map((f) => ({ x: f.x, w: textBreite(f.text) + (f.etappe ? 28 : 16) })), achse.links - 1, achse.W - 2, 4);
		return new Map(liste.map((f, i) => [f, plaetze[i]]));
	};
	// First from left to right; if not all fit that way, "heute" takes priority and a goal loses its flag
	const nebeneinander = verteilt(alle.toSorted((a, b) => a.x - b.x));
	const plaetze = [...nebeneinander.values()].every(Boolean) ? nebeneinander : verteilt(alle);
	return alle.map((f) => ({ ...f, platz: plaetze.get(f) ?? null }));
}

/** Capital plus assets minus debts (without assets: only after deducting the debts) */
function nettoVon(sim: Sim, start: number, rows: SimRow[]): Punkt[] {
	const staende = [{ b: start, r: standVor(sim, start) }, ...rows.map((r) => ({ b: r.mi + 1, r }))];
	return staende.some(({ r }) => r.schuld > 0.5 || r.werte > 0.5) ? staende.map(({ b, r }) => ({ b, v: r.saldo - r.schuld + r.werte })) : [];
}

/**
 * Range: between the 10th and 90th percentile of the paths with a fluctuating investment account. Smoothed over a year
 * for drawing (500 runs otherwise make the edges jitter from month to month), the tooltip states the actual values.
 */
function bandVon(ui: FpUi, sim: Sim, start: number, n: number, k0: number): { oben: Punkt[]; unten: Punkt[] } | null {
	const band = ui.App.bandZeigen ? ui.App.band : null;
	if (!band) return null;
	const ende = Math.min(k0 + n, band.p10.length);
	const glatt = (p: Float64Array, k: number) => {
		if (k < band.ab) return p[k];
		const jahr = p.subarray(Math.max(band.ab, k - 6), Math.min(ende - 1, k + 6) + 1);
		return jahr.reduce((s, v) => s + v, 0) / jahr.length;
	};
	const rand = (p: Float64Array): Punkt[] => [
		...(k0 ? [] : [{ b: start, v: sim.startkapital }]),
		...sim.rows.slice(Math.max(0, k0 - 1), ende).map((r) => ({ b: r.mi + 1, v: ui.geld(glatt(p, r.mi - sim.start), r.mi) })),
	];
	return { oben: rand(band.p90), unten: rand(band.p10) };
}

function massstab(werte: number[], band: ReturnType<typeof bandVon>, linien: number, oben: number, ih: number): Hoehen {
	let lo = Math.min(0, ...werte), hi = Math.max(0, ...werte);
	// The band only counts up to 80 % above and 40 % below the range of the lines, otherwise the line would lie flat
	// on the floor after decades; whatever goes beyond is cut off by the frame
	if (band) {
		const spanne = Math.max(hi - lo, 1000);
		[lo, hi] = [
			Math.min(lo, Math.max(lo - spanne * 0.4, Math.min(...band.unten.map((p) => p.v)))),
			Math.max(hi, Math.min(hi + spanne * 0.8, Math.max(...band.oben.map((p) => p.v)))),
		];
	}
	if (hi === lo) hi = lo + 1000;
	return hoehen(lo, hi + (hi - lo) * 0.04, linien, oben, ih);
}

const aufLinie = (l: Linie, v: Veraenderung, achse: Achse, h: Hoehen) => ({ v, x: achse.x(v.mi + 1), y: h.Y(l.sim.rows[v.k].saldo) });

function markenVon(sim: Sim, haupt: Linie, achse: Achse, h: Hoehen, eng: boolean, rauten: { x: number; y: number }[]): Marke[] {
	const alle = veraenderungen(sim).filter((v) => v.mi >= achse.start && v.mi < achse.start + achse.n);
	return auswahl(alle, (k) => achse.x(sim.start + k + 1), eng ? 17 : 26, eng ? 6 : 9).map((v) => {
		const p = aufLinie(haupt, v, achse, h);
		const verdeckt = rauten.filter((r) => Math.abs(r.x - p.x) < 17 && Math.abs(r.y - p.y) < 17);
		return { ...p, ky: verdeckt.length ? Math.min(p.y, ...verdeckt.map((r) => r.y)) - 23 : p.y };
	});
}

/** In the comparison, points on each line where it differs from the others */
function punkteVon(linien: Linie[], achse: Achse, h: Hoehen, eng: boolean) {
	return linien.flatMap((l, linie) => {
		const eigene = veraenderungen(l.sim).filter((v) => v.mi >= achse.start && v.mi < achse.start + achse.n && linien.some((o) => o !== l && !auchIn(v, veraenderungen(o.sim))));
		return auswahl(eigene, (k) => achse.x(l.sim.start + k + 1), 40, eng ? 2 : 4).map((v) => ({ ...aufLinie(l, v, achse, h), linie }));
	});
}

/** Names at the end of the lines, at least 16 px apart and never below the axis */
function namenVon(linien: Linie[], achse: Achse, Y: (v: number) => number, unten: number) {
	const namen = linien.flatMap(({ sim, farbe, punkte }) => {
		const ende = punkte.at(-1);
		return ende ? [{ id: sim.sz.id, name: kuerzen(sim.sz.name, 14), farbe, x: achse.x(ende.b), y: Y(ende.v) }] : [];
	});
	namen.sort((a, b) => a.y - b.y);
	for (let i = 1; i < namen.length; i++) namen[i].y = Math.max(namen[i].y, namen[i - 1].y + 16);
	for (let i = namen.length - 1, grenze = unten; i >= 0 && namen[i].y > grenze; i--, grenze -= 16) namen[i].y = grenze;
	return namen;
}

interface Kasten {
	x0: number;
	x1: number;
	y0: number;
	y1: number;
}
const kasten = (x: number, y: number, r: number): Kasten => ({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });

/** Milestones: a ring where the capital first reaches a round amount. Those that would be covered or have no room for
    the label are named by the tooltip and the block below */
function ringeVon(betraege: Meilenstein[], sim: Sim, achse: Achse, h: Hoehen, oben: number, unten: number, belegt: Kasten[]) {
	const frei = (q: Kasten) => belegt.every((p) => q.x0 >= p.x1 || q.x1 <= p.x0 || q.y0 >= p.y1 || q.y1 <= p.y0);
	return betraege.flatMap((m) => {
		const x = achse.x(m.mi! + 1), y = h.Y(zeileVon(sim, m.mi!)!.saldo);
		if (!frei(kasten(x, y, 4))) return [];
		const w = textBreite(m.kurz);
		// top left of the line, otherwise bottom right
		const platz = [
			{ x0: x - 9 - w, x1: x - 9, y0: y - 20, y1: y - 6 },
			{ x0: x + 9, x1: x + 9 + w, y0: y + 4, y1: y + 18 },
		].find((q) => q.x0 >= achse.links && q.x1 <= achse.links + achse.iw && q.y0 >= oben - 6 && q.y1 <= unten && frei(q));
		belegt.push(kasten(x, y, 6), ...(platz ? [platz] : []));
		return [{ key: m.key, x, y, erreicht: m.erreicht, text: platz && { x: platz.x0, y: platz.y1 - 3, kurz: m.kurz } }];
	});
}

function gleitEndeVon(punkte: Punkt[], vorher: number[], achse: Achse, Y: (v: number) => number, oben: number) {
	const ende = punkte[punkte.length - 1], d = ende.v - vorher[vorher.length - 1], y = Y(ende.v);
	return Math.abs(d) < 1 ? null : { d, x: achse.x(ende.b) - 4, y: y < oben + 24 ? y + 22 : y - 12 };
}

/* ───────── Reading values ───────── */

const naechste = <T,>(liste: T[], abstand: (x: T) => number): T | undefined => liste.toSorted((a, b) => abstand(a) - abstand(b))[0];

/**
 * What is meant at a position of the chart. Closer than `weit` to a number or a mast, or on a flag, the pointer
 * jumps to its month: over long periods one would otherwise never hit it. In the comparison the line at the pointer counts.
 */
export function treffer({ achse, h, vergleich, linien, rows, flaggen, marken, rauten, punkte }: KapitalBild, x: number, y: number, weit: number): Stelle {
	const { start, n, links, iw } = achse;
	const fahne = flaggen.find(({ platz: p }) => p && y >= fahneY(p) - 2 && y < fahneY(p) + ZEILE - 2 && x >= p.x0 - 2 && x <= p.x1 + 2);
	if (fahne) return { k: fahne.mi - start, linie: 0 };
	const k = clamp(Math.round(((x - links) / iw) * n) - 1, 0, n - 1);
	if (!vergleich) {
		const orte = [...marken.map((m) => ({ x: m.x, mi: m.v.mi })), ...rauten].filter((o) => Math.abs(o.x - x) <= weit);
		return { k: (naechste(orte, (o) => Math.abs(o.x - x))?.mi ?? start + k) - start, linie: 0 };
	}
	const nah = naechste(punkte.filter((p) => Math.abs(p.x - x) <= weit && Math.abs(p.y - y) <= weit + 4), (p) => Math.hypot(p.x - x, p.y - y));
	if (nah) return { k: nah.v.mi - start, linie: nah.linie };
	const abstand = (l: Linie) => {
		const r = zeileVon(l.sim, rows[k].mi);
		return r ? Math.abs(h.Y(r.saldo) - y) : Infinity;
	};
	return { k, linie: linien.indexOf(naechste(linien, abstand)!) };
}

/** Where a key leads from here, null: this key means nothing. `k` −1 means nothing had been shown yet */
export function mitTaste({ achse, vergleich, linien, rows }: KapitalBild, taste: string, von: Stelle): Stelle | null {
	const letzter = achse.n - 1, k = Math.min(von.k, letzter), linie = von.linie < linien.length ? von.linie : 0;
	if (taste === 'ArrowRight') return { k: Math.min(letzter, k + 1), linie };
	if (taste === 'ArrowLeft') return { k: k < 0 ? letzter : Math.max(0, k - 1), linie };
	if (taste === 'Home') return { k: 0, linie };
	if (taste === 'End') return { k: letzter, linie };
	if (!vergleich || (taste !== 'ArrowUp' && taste !== 'ArrowDown')) return null;
	// Switch lines, from top to bottom as in the picture
	const hier = k < 0 ? letzter : k, stand = (l: Linie) => zeileVon(l.sim, rows[hier].mi)?.saldo;
	const reihe = linien.filter((l) => stand(l) !== undefined).sort((a, b) => stand(b)! - stand(a)!);
	const neu = reihe[clamp(reihe.indexOf(linien[linie]) + (taste === 'ArrowDown' ? 1 : -1), 0, reihe.length - 1)];
	return { k: hier, linie: linien.indexOf(neu) };
}

/** Where the dot at the pointer sits */
export function punktAn({ achse, h, linien, rows }: KapitalBild, { k, linie }: Stelle): { x: number; y: number } {
	const r = rows[k];
	return { x: achse.x(r.mi + 1), y: h.Y((zeileVon(linien[linie].sim, r.mi) ?? r).saldo) };
}
