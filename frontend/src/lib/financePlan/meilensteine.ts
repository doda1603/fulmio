/**
 * Finance plan: milestones of a scenario, derived from the monthly calculation, nothing is saved.
 * - Amounts: when the capital first reaches 25,000, 100,000, 500,000 € …, plus the next one the plan does not make
 * - Crossover: from which year on the savings bring in more per year than you add to them (until saving ends)
 * - Free: in which year the returns are first as high as the expenses
 * Everything within the plan's period (horizon), nominal like the capital line. Returns are interest and gains after
 * taxes, saved is the surplus as in the key figures of the overview (without loan payouts).
 */
import { plural, t } from '@lingui/core/macro';
import { eur, monthLong, NF0, yearOf } from './format';
import type { RentePlan, Sim } from './simulate';

export type MeilensteinArt = 'betrag' | 'kreuzung' | 'frei';
type NameVon = (w: number | string) => string;

export interface Meilenstein {
	art: MeilensteinArt;
	key: string;
	titel: string;
	/** short for the chart, something like "100 Tsd." */
	kurz: string;
	/** month at whose end it is reached; null if the plan does not reach it */
	mi: number | null;
	/** already past (the month is complete) */
	erreicht: boolean;
	betrag?: number;
	/** a sentence about it */
	satz: string;
	/** "Anna 52, Ben 49", if retirement knows the birth months */
	alter?: string;
}

export interface ErtragsJahr {
	y: number;
	/** months of the year within the plan */
	n: number;
	gespart: number;
	ertrag: number;
	ausgaben: number;
}

export interface Fortschritt {
	/** balance at the end of the last completed month (actual balance, if entered) and that month */
	jetzt: number;
	mi: number;
	/** previous milestone (or 0) and the next one */
	von: number;
	bis: number;
	anteil: number;
}

export interface Meilensteine {
	liste: Meilenstein[];
	/** the next one still to come (amounts first, by time) */
	naechster: Meilenstein | null;
	/** toward the next amount */
	fortschritt: Fortschritt | null;
	jahre: ErtragsJahr[];
	/** year from which the returns overtake saving */
	kreuzung: number | null;
}

/** Round amounts, of which at most `MAX_BETRAEGE` are shown in the plan (the next one always, otherwise the largest) */
export const STUFEN = [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000];
const MAX_BETRAEGE = 5;

/** „100 Tsd.“, „1 Mio.“, „2,5 Mio.“ */
export function stufeKurz(b: number): string {
	return b >= 1e6 ? t`${NF0.format(b / 1e6)} Mio.` : t`${NF0.format(b / 1e3)} Tsd.`;
}
/** "100.000 €", from one million on "1 Million €" */
export function stufeLang(b: number): string {
	if (b < 1e6) return eur(b);
	const m = b / 1e6;
	return plural(m, { one: `${NF0.format(m)} Million €`, other: `${NF0.format(m)} Millionen €` });
}

/** Ages of the people at the end of month `mi`, as long as they are alive in the plan */
export function alterText(rp: RentePlan | null, mi: number, name: NameVon): string | undefined {
	if (!rp) return undefined;
	const a = rp.pers.filter((x) => mi <= x.ende).map((x) => `${name(x.w)} ${Math.floor((mi - x.geb) / 12)}`);
	return a.length ? a.join(', ') : undefined;
}

/** Returns, savings and expenses per calendar year of the plan */
export function ertragsJahre(sim: Sim): ErtragsJahr[] {
	const out: ErtragsJahr[] = [];
	for (const r of sim.horizon) {
		const y = yearOf(r.mi);
		let j = out[out.length - 1];
		if (!j || j.y !== y) out.push((j = { y, n: 0, gespart: 0, ertrag: 0, ausgaben: 0 }));
		j.n++;
		j.gespart += r.regulaer - r.kreditEin + r.umgeschuldet;
		j.ertrag += r.zins - r.steuer;
		j.ausgaben += r.ab - r.entnahme;
	}
	return out;
}

/**
 * From which year on do the savings bring in more than you save? Counts only in years with saving, and only
 * if it stays that way up to the last of them: a year with little saved (car bought) is not a crossover yet.
 */
export function kreuzungsJahr(jahre: ErtragsJahr[]): number | null {
	const sparen = jahre.filter((j) => j.gespart > 0.5);
	if (!sparen.length) return null;
	let ab: number | null = null;
	for (let i = sparen.length - 1; i >= 0; i--) {
		if (sparen[i].ertrag >= sparen[i].gespart && sparen[i].ertrag > 0.5) ab = sparen[i].y;
		else break;
	}
	return ab;
}

/** „in 3 Jahren und 4 Monaten“, „diesen Monat“ */
export function bisDahin(mi: number, heute: number): string {
	if (mi <= heute) return t`diesen Monat`;
	const j = Math.floor((mi - heute) / 12), m = (mi - heute) % 12;
	if (!j) return plural(m, { one: 'in # Monat', other: 'in # Monaten' });
	if (!m) return plural(j, { one: 'in # Jahr', other: 'in # Jahren' });
	return t`in ${plural(j, { one: '# Jahr', other: '# Jahren' })} und ${plural(m, { one: '# Monat', other: '# Monaten' })}`;
}

/** All milestones of a scenario; `heute` is the current month */
export function meilensteine(sim: Sim, heute: number, name: NameVon = (w) => t`Person ${w}`): Meilensteine {
	const rows = sim.horizon;
	const liste: Meilenstein[] = [];
	const alter = (mi: number) => alterText(sim.rp, mi, name);
	const fertig = (mi: number | null) => mi !== null && mi < heute;

	// Amounts: first reached within the plan, above the starting capital
	const hoechst = rows.reduce((m, r) => (r.saldo > m.v ? { v: r.saldo, mi: r.mi } : m), { v: sim.startkapital, mi: sim.start - 1 });
	// More than five: the last one reached and the next one always stay, then the largest, then older ones reached
	const alle = STUFEN.filter((b) => b > sim.startkapital && b <= hoechst.v).map((b) => ({ b, mi: rows.find((r) => r.saldo >= b)!.mi }));
	const erreicht = alle.filter((x) => fertig(x.mi)), offen = alle.filter((x) => !fertig(x.mi));
	const wahl = [...erreicht.slice(-1), ...offen.slice(0, 1)];
	for (const x of [...offen.slice(1).reverse(), ...erreicht.slice(0, -1).reverse()]) if (wahl.length < MAX_BETRAEGE) wahl.push(x);
	for (const { b, mi } of wahl.sort((x, y) => x.b - y.b)) {
		liste.push({ art: 'betrag', key: `betrag-${b}`, titel: stufeLang(b), kurz: stufeKurz(b), mi, erreicht: fertig(mi), betrag: b, satz: t`Das Kapital erreicht erstmals ${stufeLang(b)}.`, alter: alter(mi) });
	}
	const darueber = STUFEN.find((b) => b > Math.max(sim.startkapital, hoechst.v));
	if (darueber !== undefined && hoechst.v > 0)
		liste.push({ art: 'betrag', key: `betrag-${darueber}`, titel: stufeLang(darueber), kurz: stufeKurz(darueber), mi: null, erreicht: false, betrag: darueber, satz: t`Im Plan nicht erreicht, am höchsten ${eur(hoechst.v)} im ${monthLong(hoechst.mi)}.` });

	// Returns against savings and against expenses
	const jahre = ertragsJahre(sim);
	const kreuzung = kreuzungsJahr(jahre);
	const ersterMonat = (y: number) => Math.max(sim.start, y * 12);
	if (kreuzung !== null) {
		const j = jahre.find((x) => x.y === kreuzung)!, mi = ersterMonat(kreuzung);
		liste.push({ art: 'kreuzung', key: 'kreuzung', titel: t`Erträge überholen das Sparen`, kurz: t`Erträge > Sparen`, mi, erreicht: fertig(mi), satz: t`Ab ${kreuzung} bringt das Ersparte im Jahr mehr ein, als ihr dazu spart: ${eur(j.ertrag)} gegen ${eur(j.gespart)}.`, alter: alter(mi) });
	} else {
		const sparen = jahre.filter((x) => x.gespart > 0.5 && x.n === 12);
		const letztes = sparen[sparen.length - 1];
		if (letztes && letztes.ertrag > 0.5)
			liste.push({ art: 'kreuzung', key: 'kreuzung', titel: t`Erträge überholen das Sparen`, kurz: t`Erträge > Sparen`, mi: null, erreicht: false, satz: t`Im Plan nicht erreicht: ${letztes.y} bringt das Ersparte ${eur(letztes.ertrag)} ein, gespart werden ${eur(letztes.gespart)}.` });
	}
	const frei = jahre.find((x) => x.ausgaben > 0.5 && x.ertrag >= x.ausgaben);
	if (frei) {
		const mi = ersterMonat(frei.y);
		liste.push({ art: 'frei', key: 'frei', titel: t`Erträge so hoch wie die Ausgaben`, kurz: t`Erträge = Ausgaben`, mi, erreicht: fertig(mi), satz: t`${frei.y} bringt das Ersparte erstmals so viel ein, wie ihr im Jahr ausgebt: ${eur(frei.ertrag)} gegen ${eur(frei.ausgaben)}.`, alter: alter(mi) });
	} else {
		const voll = jahre.filter((x) => x.n === 12 && x.ausgaben > 0.5);
		const best = voll.reduce<ErtragsJahr | null>((b, x) => (!b || x.ertrag / x.ausgaben > b.ertrag / b.ausgaben ? x : b), null);
		if (best && best.ertrag > 0.5)
			liste.push({ art: 'frei', key: 'frei', titel: t`Erträge so hoch wie die Ausgaben`, kurz: t`Erträge = Ausgaben`, mi: null, erreicht: false, satz: t`Im Plan nicht erreicht: Am meisten decken die Erträge ${best.y}, ${NF0.format((best.ertrag / best.ausgaben) * 100)} % der Ausgaben.` });
	}

	// In order, what the plan does not reach goes to the end
	liste.sort((a, b) => (a.mi ?? Infinity) - (b.mi ?? Infinity) || (a.betrag ?? 0) - (b.betrag ?? 0));
	const naechster = liste.find((m) => m.mi !== null && !m.erreicht) ?? null;

	// Progress toward the next amount, from the last one reached
	let fortschritt: Fortschritt | null = null;
	const naechsterBetrag = liste.find((m) => m.art === 'betrag' && !m.erreicht && m.mi !== null) ?? null;
	if (naechsterBetrag) {
		const k = heute - 1 - sim.start;
		const r = k >= 0 ? rows[Math.min(k, rows.length - 1)] : null;
		const jetzt = r ? (r.ist ?? r.saldo) : sim.startkapital;
		const vorige = STUFEN.filter((b) => b < naechsterBetrag.betrag! && b <= Math.max(jetzt, sim.startkapital));
		const von = vorige.length ? vorige[vorige.length - 1] : 0;
		const bis = naechsterBetrag.betrag!;
		fortschritt = { jetzt, mi: r ? r.mi : sim.start - 1, von, bis, anteil: Math.min(1, Math.max(0, (jetzt - von) / (bis - von))) };
	}
	return { liste, naechster, fortschritt, jahre, kreuzung };
}
