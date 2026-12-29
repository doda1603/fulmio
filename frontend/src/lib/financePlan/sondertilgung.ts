/**
 * Extra repayment or invest? (not in the original) Both ways get the same money every month:
 * - With extra repayment, installment and extra repayment go into the loan. Once it is paid off earlier, from then
 *   on everything that still flows into the loan in the other way goes into the investment.
 * - Without extra repayment, the installment goes into the loan and the extra repayment into the investment each year.
 * Compared is the wealth after taxes at the end of the month in which the loan without extra repayment is
 * paid off. By then nothing is left open in either way. The investment is the scenario's investment account,
 * without one the savings account. Taxes: in the investment account on the gain when selling at the end (with
 * partial exemption), on the savings account on the interest as it accrues; the tax allowance does not count, it is
 * usually already used up by the rest of the capital.
 */
import { t } from '@lingui/core/macro';
import { eur, monthLong, pctSatz, ymToIdx } from './format';
import { kreditPlan, type KreditPlan } from './kredit';
import type { Kredit, Szenario } from './model';

type KreditDaten = Parameters<typeof kreditPlan>[0] & Pick<Kredit, 'sonder'>;

export interface Anlage {
	art: 'depot' | 'sparkonto';
	/** Return per year in % */
	rendite: number;
	/** Tax rate and taxable share of the gain (0 to 1); null: without taxes */
	steuer: { satz: number; pflicht: number } | null;
}

export interface SonderVergleich {
	/** Month at whose end the comparison is made: loan paid off without extra repayment */
	bis: number;
	/** paid off with extra repayment */
	endeMit: number;
	/** that much less interest with extra repayment */
	zinsenGespart: number;
	/** Wealth at the end of `bis`, after taxes: with extra repayment or with the investment respectively */
	mitSonder: number;
	mitAnlage: number;
	/** mitSonder − mitAnlage */
	vorsprung: number;
	/** Return per year in % from which the investment is ahead; null outside −10 to 30 % */
	schwelle: number | null;
	anlage: Anlage;
}

const monatsRendite = (pa: number) => Math.pow(1 + pa / 100, 1 / 12) - 1;

/** What the loan gets in a month: installment, extra repayment, final payment */
const gezahlt = (p: KreditPlan, mi: number) => {
	const m = p.monate.get(mi);
	return m ? m.rate + m.sonder + m.schluss : 0;
};

/** Investment month by month with the deposits `ein(mi)`, after taxes at the end */
function anlegen(von: number, bis: number, ein: (mi: number) => number, a: Anlage, rendite = a.rendite): number {
	const st = a.steuer;
	// Savings account: interest is taxed as it accrues, in the investment account only the gain at sale
	const r = monatsRendite(a.art === 'sparkonto' && st ? rendite * (1 - st.satz) : rendite);
	let wert = 0,
		eingezahlt = 0;
	for (let mi = von; mi <= bis; mi++) {
		wert = wert * (1 + r);
		const x = ein(mi);
		wert += x;
		eingezahlt += x;
	}
	if (a.art === 'depot' && st && wert > eingezahlt) wert -= (wert - eingezahlt) * st.pflicht * st.satz;
	return wert;
}

/** Comparison for a loan with extra repayment; null without extra repayment or if it is never paid off without it */
export function sonderVergleich(k: KreditDaten, anlage: Anlage): SonderVergleich | null {
	if (!(k.sonder > 0)) return null;
	const mit = kreditPlan(k),
		ohne = kreditPlan({ ...k, sonder: 0 });
	if (ohne.ende === null || mit.ende === null || mit.ende >= ohne.ende) return null;
	const start = mit.start,
		bis = ohne.ende;
	const sonderMonat = (mi: number) => (mi - start) % 12 === 0;
	// What is spent every month: in the way without extra repayment, loan plus extra repayment into the investment
	const aus = (mi: number) => gezahlt(ohne, mi) + (sonderMonat(mi) ? k.sonder : 0);
	/** Wealth of both ways at the end, at this return */
	const beide = (rendite: number) => {
		const s = anlegen(start + 1, bis, (mi) => Math.max(0, aus(mi) - gezahlt(mit, mi)), anlage, rendite);
		const d = anlegen(start + 1, bis, (mi) => (sonderMonat(mi) ? k.sonder : 0), anlage, rendite);
		return { s, d };
	};
	const { s, d } = beide(anlage.rendite);
	// Threshold: the higher the return, the better the investment, which works earlier and longer
	const vorn = (r: number) => {
		const x = beide(r);
		return x.s - x.d;
	};
	let schwelle: number | null = null;
	let lo = -10,
		hi = 30;
	if (vorn(lo) > 0 && vorn(hi) < 0) {
		while (hi - lo > 0.005) {
			const m = (lo + hi) / 2;
			if (vorn(m) > 0) lo = m;
			else hi = m;
		}
		schwelle = Math.round(((lo + hi) / 2) * 100) / 100;
	}
	return { bis, endeMit: mit.ende, zinsenGespart: ohne.zinsen - mit.zinsen, mitSonder: s, mitAnlage: d, vorsprung: s - d, schwelle, anlage };
}

/** The investment of a scenario: the investment account, otherwise the savings account; taxes if the scenario computes them */
export function anlageAus(sz: Pick<Szenario, 'depot' | 'steuer' | 'grund'>): Anlage {
	const st = sz.steuer ? { satz: sz.steuer.satz / 100, pflicht: sz.depot ? 1 - sz.steuer.teilfrei / 100 : 1 } : null;
	return sz.depot ? { art: 'depot', rendite: +sz.depot.rendite || 0, steuer: st } : { art: 'sparkonto', rendite: +sz.grund.rendite || 0, steuer: st };
}

/** The comparison as a paragraph for the loan panel (text without HTML) */
export function sonderSatz(v: SonderVergleich, k: Pick<Kredit, 'zinsbindung' | 'anschlussZins'>): string {
	const a = v.anlage, depot = a.art === 'depot', bis = monthLong(v.bis);
	const rendite = a.steuer ? t`${pctSatz(a.rendite)}, nach Steuern` : pctSatz(a.rendite), betrag = eur(v.mitAnlage);
	const teile = [
		depot ? t`Sondertilgung oder Depot?` : t`Sondertilgung oder Sparkonto?`,
		t`Mit der Sondertilgung ist der Kredit im ${monthLong(v.endeMit)} getilgt statt im ${bis} und kostet ${eur(v.zinsenGespart)} weniger Zinsen.`,
		t`Im ${bis} habt ihr so ${eur(v.mitSonder)}.`,
		depot ? t`Geht das Geld stattdessen ins Depot (${rendite}), sind es ${betrag}.` : t`Geht das Geld stattdessen aufs Sparkonto (${rendite}), sind es ${betrag}.`,
	];
	const vorn = eur(Math.abs(v.vorsprung));
	if (Math.abs(v.vorsprung) < 1) teile.push(t`Beides kommt aufs Gleiche hinaus.`);
	else teile.push(v.vorsprung > 0 ? t`Die Sondertilgung liegt ${vorn} vorn.` : depot ? t`Das Depot liegt ${vorn} vorn.` : t`Das Sparkonto liegt ${vorn} vorn.`);
	if (v.schwelle !== null) {
		const schwelle = pctSatz(v.schwelle);
		teile.push(
			v.vorsprung < 0
				? t`Das gilt, solange es mehr als ${schwelle} im Jahr bringt. Die Sondertilgung ist dafür sicher.`
				: depot
					? t`Das Depot müsste mehr als ${schwelle} im Jahr bringen.`
					: t`Das Sparkonto müsste mehr als ${schwelle} im Jahr bringen.`,
		);
	}
	if (k.zinsbindung && k.anschlussZins === undefined && ymToIdx(k.zinsbindung) < v.bis) teile.push(t`Nach der Zinsbindung ist mit dem bisherigen Zins gerechnet.`);
	return teile.join(' ');
}

/** Short version for the hint on the loan row */
export function sonderKurz(v: SonderVergleich): string {
	const depot = v.anlage.art === 'depot', vorn = eur(Math.abs(v.vorsprung)), bis = monthLong(v.bis);
	if (Math.abs(v.vorsprung) < 1) return depot ? t`Sondertilgung und Depot kommen aufs Gleiche hinaus` : t`Sondertilgung und Sparkonto kommen aufs Gleiche hinaus`;
	if (v.vorsprung > 0) return depot ? t`Sondertilgung lohnt sich mehr als das Depot: ${vorn} bis ${bis}` : t`Sondertilgung lohnt sich mehr als das Sparkonto: ${vorn} bis ${bis}`;
	if (v.schwelle === null) return depot ? t`Das Depot lohnt sich mehr als die Sondertilgung: ${vorn} bis ${bis}` : t`Das Sparkonto lohnt sich mehr als die Sondertilgung: ${vorn} bis ${bis}`;
	const schwelle = pctSatz(v.schwelle);
	return depot
		? t`Das Depot lohnt sich mehr als die Sondertilgung: ${vorn} bis ${bis}, solange es über ${schwelle} bringt`
		: t`Das Sparkonto lohnt sich mehr als die Sondertilgung: ${vorn} bis ${bis}, solange es über ${schwelle} bringt`;
}
