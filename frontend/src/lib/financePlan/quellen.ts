/**
 * Finance plan: where the money in retirement comes from (Rente tab). For each month in retirement the expenses are
 * spread over their sources, in order: pension, other income (everything that keeps coming, such as rent or a side
 * job), then savings. With an investment account the savings split into savings account and investment account (what
 * the month sells or takes back from the investment account, at most as much as is missing). If the capital is already
 * negative, the withdrawal counts as a gap.
 * Returns on the savings stand alongside: they are not a source of their own but make the savings last longer.
 * Nothing is saved; everything comes from the monthly calculation that also judges the pension.
 */
import { eur, monthLong, NF0, yearOf } from './format';
import type { RenteErgebnis, Sim } from './simulate';

export type QuelleKey = 'rente' | 'einnahmen' | 'spar' | 'depot' | 'luecke';
export const QUELLEN: QuelleKey[] = ['rente', 'einnahmen', 'spar', 'depot', 'luecke'];

export type Betraege = Record<QuelleKey, number>;

/** Name of a source; without an investment account the savings account is all the savings */
export const quelleName = (k: QuelleKey, depot: boolean): string =>
	({ rente: 'Rente', einnahmen: 'Weitere Einnahmen', spar: depot ? 'Aus dem Sparkonto' : 'Aus dem Ersparten', depot: 'Aus dem Depot', luecke: 'Fehlt' })[k];

export interface QuellenJahr extends Betraege {
	y: number;
	/** months in retirement in this year */
	n: number;
	/** total of the year; the sources together add up to exactly the expenses */
	ausgaben: number;
	/** income above the expenses that goes to the account */
	uebrig: number;
	/** interest and gains after taxes */
	ertrag: number;
	/** capital at the end of the last month */
	kapital: number;
	/** last month of the year in retirement */
	last: number;
}

export interface Quellen {
	jahre: QuellenJahr[];
	summe: Betraege & { ausgaben: number; ertrag: number; uebrig: number };
	/** shares of all expenses in retirement, together 1 */
	anteil: Betraege;
	/** first month from which the savings account is empty and everything comes from the investment account; null without an investment account or if never */
	sparLeer: number | null;
	satz: string;
}

const leer = (): Betraege => ({ rente: 0, einnahmen: 0, spar: 0, depot: 0, luecke: 0 });
const prozent = (x: number) => `${NF0.format(Math.round(x * 100))}\u00a0%`;

/** The sources of one month's expenses */
export function monatsQuellen(r: Sim['rows'][number], depot: boolean): Betraege & { ausgaben: number; uebrig: number } {
	const ausgaben = Math.max(0, r.ab - r.entnahme);
	const rente = r.items.reduce((s, i) => s + (i.auto && i.art === 'einnahme' ? i.betrag : 0), 0);
	const ein = Math.max(0, r.zu - r.kreditEin);
	const q = leer();
	q.rente = Math.min(rente, ausgaben);
	q.einnahmen = Math.min(Math.max(0, ein - rente), ausgaben - q.rente);
	const fehlt = ausgaben - q.rente - q.einnahmen;
	if (r.saldo < -0.5) q.luecke = fehlt;
	else if (depot) {
		q.depot = Math.min(fehlt, Math.max(0, r.depotVerkauf + Math.max(0, -r.depotZu)));
		q.spar = fehlt - q.depot;
	} else q.spar = fehlt;
	return { ...q, ausgaben, uebrig: Math.max(0, ein - ausgaben) };
}

/** Sources per year in retirement, plus totals, shares and a sentence */
export function ruhestandQuellen(sim: Sim, R: RenteErgebnis): Quellen {
	const depot = !!sim.sz.depot;
	const jahre: QuellenJahr[] = [];
	const summe = { ...leer(), ausgaben: 0, ertrag: 0, uebrig: 0 };
	let sparLeer: number | null = null;
	for (let k = R.kS; k <= R.kE; k++) {
		const r = sim.rows[k];
		if (!r) break;
		const q = monatsQuellen(r, depot);
		const y = yearOf(r.mi);
		let j = jahre[jahre.length - 1];
		if (!j || j.y !== y) jahre.push((j = { y, n: 0, ...leer(), ausgaben: 0, uebrig: 0, ertrag: 0, kapital: 0, last: r.mi }));
		j.n++;
		for (const key of QUELLEN) (j[key] += q[key]), (summe[key] += q[key]);
		j.ausgaben += q.ausgaben;
		j.uebrig += q.uebrig;
		j.ertrag += r.zins - r.steuer;
		j.kapital = r.saldo;
		j.last = r.mi;
		summe.ausgaben += q.ausgaben;
		summe.uebrig += q.uebrig;
		summe.ertrag += r.zins - r.steuer;
		if (depot && sparLeer === null && r.spar < 1 && r.depot > 1 && r.saldo >= -0.5) sparLeer = r.mi;
	}
	const anteil = leer();
	for (const key of QUELLEN) anteil[key] = summe.ausgaben > 0 ? summe[key] / summe.ausgaben : 0;
	return { jahre, summe, anteil, sparLeer, satz: satz(summe, anteil, depot, sparLeer, R) };
}

/** „a“, „a und b“, „a, b und c“ */
const liste = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} und ${xs[xs.length - 1]}`);

function satz(summe: Quellen['summe'], a: Betraege, depot: boolean, sparLeer: number | null, R: RenteErgebnis): string {
	if (summe.ausgaben < 1) return 'Im Ruhestand stehen keine Ausgaben im Plan.';
	const ersparnis = a.spar + a.depot;
	const teile = [
		...(a.rente >= 0.005 ? [`die Rente ${prozent(a.rente)}`] : []),
		...(a.einnahmen >= 0.005 ? [`weitere Einnahmen ${prozent(a.einnahmen)}`] : []),
		...(ersparnis >= 0.005 ? [`das Ersparte ${prozent(ersparnis)}`] : []),
	];
	let s = teile.length ? `Von allen Ausgaben im Ruhestand ${teile.length > 1 ? 'bezahlen' : 'bezahlt'} ${liste(teile)}.` : '';
	if (ersparnis < 0.005 && a.luecke < 0.005) s += ' Das Ersparte müsst ihr dafür nicht angreifen.';
	if (a.luecke >= 0.005) s += ` Für ${prozent(a.luecke)} reicht das Geld nicht${R.knappMi !== null ? `, ab ${monthLong(R.knappMi)} fehlt es` : ''}.`;
	if (summe.ertrag >= 1 && ersparnis >= 0.005) s += ` In der Zeit bringt das Ersparte noch ${eur(summe.ertrag)} Erträge, so hält es länger.`;
	if (depot && sparLeer !== null) s += ` Ab ${monthLong(sparLeer)} ist das Sparkonto leer, dann kommt alles aus dem Depot.`;
	return s.trim();
}
