/**
 * Finance plan: where the money in retirement comes from (Rente tab). For each month in retirement the expenses are
 * spread over their sources, in order: pension, other income (everything that keeps coming, such as rent or a side
 * job), then savings. With an investment account the savings split into savings account and investment account (what
 * the month sells or takes back from the investment account, at most as much as is missing). If the capital is already
 * negative, the withdrawal counts as a gap.
 * Returns on the savings stand alongside: they are not a source of their own but make the savings last longer.
 * Nothing is saved; everything comes from the monthly calculation that also judges the pension.
 */
import { t } from '@lingui/core/macro';
import { listOf } from '../i18n/format';
import { eur, monthLong, pct, yearOf } from './format';
import type { RenteErgebnis, Sim } from './simulate';

export type QuelleKey = 'rente' | 'einnahmen' | 'spar' | 'depot' | 'luecke';
export const QUELLEN: QuelleKey[] = ['rente', 'einnahmen', 'spar', 'depot', 'luecke'];

export type Betraege = Record<QuelleKey, number>;

/** Name of a source; without an investment account the savings account is all the savings */
export const quelleName = (k: QuelleKey, depot: boolean): string =>
	({ rente: t`Rente`, einnahmen: t`Weitere Einnahmen`, spar: depot ? t`Aus dem Sparkonto` : t`Aus dem Ersparten`, depot: t`Aus dem Depot`, luecke: t`Fehlt` })[k];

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
const prozent = (x: number) => pct(Math.round(x * 100));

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

function satz(summe: Quellen['summe'], a: Betraege, depot: boolean, sparLeer: number | null, R: RenteErgebnis): string {
	if (summe.ausgaben < 1) return t`Im Ruhestand stehen keine Ausgaben im Plan.`;
	const ersparnis = a.spar + a.depot;
	const teile = [
		...(a.rente >= 0.005 ? [t`die Rente ${prozent(a.rente)}`] : []),
		...(a.einnahmen >= 0.005 ? [t`weitere Einnahmen ${prozent(a.einnahmen)}`] : []),
		...(ersparnis >= 0.005 ? [t`das Ersparte ${prozent(ersparnis)}`] : []),
	];
	const saetze: string[] = [];
	if (teile.length) saetze.push(teile.length > 1 ? t`Von allen Ausgaben im Ruhestand bezahlen ${listOf(teile)}.` : t`Von allen Ausgaben im Ruhestand bezahlt ${teile[0]}.`);
	if (ersparnis < 0.005 && a.luecke < 0.005) saetze.push(t`Das Ersparte müsst ihr dafür nicht angreifen.`);
	if (a.luecke >= 0.005) saetze.push(R.knappMi !== null ? t`Für ${prozent(a.luecke)} reicht das Geld nicht, ab ${monthLong(R.knappMi)} fehlt es.` : t`Für ${prozent(a.luecke)} reicht das Geld nicht.`);
	if (summe.ertrag >= 1 && ersparnis >= 0.005) saetze.push(t`In der Zeit bringt das Ersparte noch ${eur(summe.ertrag)} Erträge, so hält es länger.`);
	if (depot && sparLeer !== null) saetze.push(t`Ab ${monthLong(sparLeer)} ist das Sparkonto leer, dann kommt alles aus dem Depot.`);
	return saetze.join(' ');
}
