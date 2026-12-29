/**
 * Finance plan: loans (annuity loans). At the end of the start month you owe the principal, from the
 * month after that the installment is paid every month: first the interest on the remaining debt (nominal rate / 12),
 * the rest repays the principal. The last installment is only as large as needed. An extra repayment is added every
 * year in the month of the payout, as long as something is still outstanding. Optionally the loan ends with a
 * final payment (balloon payment): in its month everything still outstanding is paid.
 * Follow-up financing: if a follow-up interest rate is entered, it applies from the month after the fixed-interest
 * period ends, along with a new installment on the remaining debt if one is entered. Without it the plan
 * carries on with the previous interest rate and the previous installment.
 */
import { ymToIdx } from './format';
import type { Kredit } from './model';

export interface KreditMonat {
	mi: number;
	zins: number;
	tilgung: number;
	rate: number;
	sonder: number;
	/** final payment, only in the month it is due */
	schluss: number;
	/** remaining debt at the end of the month */
	rest: number;
}

/** The final payment as the plan calculates it */
export interface Schlussrate {
	mi: number;
	betrag: number;
	/** installment still paid in the same month; 0 if the final payment takes its place */
	rate: number;
	/** what would be due this month based on principal, interest and installments, interest included */
	offen: number;
	/** The entered final payment matches that. Otherwise what is actually outstanding counts */
	passt: boolean;
}

/** The follow-up financing as the plan calculates it */
export interface Anschluss {
	/** first month with the new interest rate (the one after the fixed-interest period ends) */
	ab: number;
	/** remaining debt at the end of the fixed-interest period */
	rest: number;
	zins: number;
	rate: number;
	/** the installment does not even cover the interest on the remaining debt (and there is no final payment after it) */
	waechst: boolean;
}

export interface KreditPlan {
	/** month of the payout */
	start: number;
	monate: Map<number, KreditMonat>;
	/** last month with a payment, null if the loan is not paid off by `bis` */
	ende: number | null;
	/** total interest up to `ende` (or `bis`) */
	zinsen: number;
	/** The installment does not even cover the interest: the debt grows */
	waechst: boolean;
	/** null without a final payment, or if the loan is already paid off before it */
	schluss: Schlussrate | null;
	/** null without a follow-up interest rate, or if the loan is paid off by the end of the fixed-interest period */
	anschluss: Anschluss | null;
	/** Remaining debt at the end of a month (0 before the start) */
	restAm(mi: number): number;
}

const CENT = 0.005;

type KreditDaten = Pick<Kredit, 'betrag' | 'zins' | 'rate' | 'start' | 'sonder' | 'schluss' | 'schlussMonat'> &
	Partial<Pick<Kredit, 'zinsbindung' | 'anschlussZins' | 'anschlussRate'>>;

/**
 * Splits up the last payment. Some contracts require the final payment together with the last installment
 * ("48 Raten und eine Schlussrate"), others in its place ("47 Raten und eine Schlussrate"): whichever fits
 * what is still outstanding better applies. Up to a difference of half an installment the amount from the
 * contract counts (rounding, interest days), beyond that what is outstanding: otherwise part of the debt would
 * vanish, or too much would be paid after extra repayments.
 */
function schlussTeilen(mi: number, offen: number, rate: number, vertrag: number): Schlussrate {
	const mitRate = Math.abs(offen - rate - vertrag),
		statt = Math.abs(offen - vertrag);
	if (Math.min(mitRate, statt) <= rate / 2 + CENT) return { mi, betrag: vertrag, rate: mitRate <= statt ? rate : 0, offen, passt: true };
	const r = Math.min(rate, offen);
	return { mi, betrag: offen - r, rate: r, offen, passt: false };
}

/** Payment schedule until the loan is paid off, at most up to month `bis` (default: 100 years) */
export function kreditPlan(k: KreditDaten, bis?: number): KreditPlan {
	const start = ymToIdx(k.start);
	const grenze = bis ?? start + 12 * 100;
	const monate = new Map<number, KreditMonat>();
	let rest = k.betrag,
		zinsen = 0,
		ende: number | null = null,
		schluss: Schlussrate | null = null,
		anschluss: Anschluss | null = null;
	const schlussAm = k.schluss && k.schluss > 0 && k.schlussMonat ? ymToIdx(k.schlussMonat) : null;
	const waechst = k.betrag > CENT && k.rate <= (k.betrag * k.zins) / 1200 + CENT;
	// After the fixed-interest period: follow-up interest rate and, if entered, the new installment
	const zb = k.zinsbindung && k.anschlussZins !== undefined && k.anschlussZins !== null ? ymToIdx(k.zinsbindung) : null;
	for (let mi = start + 1; mi <= grenze && rest > CENT; mi++) {
		const danach = zb !== null && mi > zb;
		const satz = danach ? k.anschlussZins! : k.zins;
		const soll = danach && k.anschlussRate ? k.anschlussRate : k.rate;
		const zins = (rest * satz) / 1200;
		if (danach && !anschluss) anschluss = { ab: mi, rest, zins: satz, rate: soll, waechst: soll <= zins + CENT && !(schlussAm !== null && schlussAm >= mi) };
		if (mi === schlussAm) {
			schluss = schlussTeilen(mi, rest + zins, soll, k.schluss!);
			const gezahlt = schluss.rate + schluss.betrag;
			// Whatever the contract rounds differently counts as interest: the amount paid is always principal plus interest
			const z = gezahlt - rest;
			zinsen += z;
			monate.set(mi, { mi, zins: z, tilgung: schluss.rate - z, rate: schluss.rate, sonder: 0, schluss: schluss.betrag, rest: 0 });
			rest = 0;
			ende = mi;
			break;
		}
		const rate = Math.min(soll, rest + zins);
		const tilgung = rate - zins;
		rest -= tilgung;
		let sonder = 0;
		if (k.sonder > 0 && (mi - start) % 12 === 0 && rest > CENT) {
			sonder = Math.min(k.sonder, rest);
			rest -= sonder;
		}
		if (rest < CENT) rest = 0;
		zinsen += zins;
		monate.set(mi, { mi, zins, tilgung, rate, sonder, schluss: 0, rest });
		if (rest === 0) ende = mi;
	}
	if (k.betrag <= CENT) ende = start;
	return {
		start,
		monate,
		ende,
		zinsen,
		waechst,
		schluss,
		anschluss,
		restAm(mi: number) {
			if (mi < start) return 0;
			if (mi === start) return k.betrag;
			const m = monate.get(mi);
			if (m) return m.rest;
			return ende !== null && mi > ende ? 0 : rest;
		},
	};
}

/** Final payment that would be due in this month together with the last installment; 0 if the loan is paid off by then */
export const schlussBetrag = (k: KreditDaten, monat: string): number => kreditPlan({ ...k, schluss: undefined, schlussMonat: undefined }, ymToIdx(monat)).restAm(ymToIdx(monat));

/** Month in which the amount outstanding after the installments comes closest to `betrag`; null if that never happens */
export function schlussMonatFuer(k: KreditDaten, betrag: number): number | null {
	let best: KreditMonat | null = null;
	for (const m of kreditPlan({ ...k, schluss: undefined, schlussMonat: undefined }).monate.values()) {
		if (!best || Math.abs(m.rest - betrag) < Math.abs(best.rest - betrag)) best = m;
	}
	return best && Math.abs(best.rest - betrag) <= Math.max(k.rate, best.tilgung + best.sonder) ? best.mi : null;
}

/** Initial repayment rate in % per year at this installment */
export const anfangsTilgung = (k: Pick<Kredit, 'betrag' | 'zins' | 'rate'>): number => (k.betrag > 0 ? ((k.rate * 12) / k.betrag) * 100 - k.zins : 0);

/** Installment for an initial repayment rate in % per year */
export const rateFuerTilgung = (betrag: number, zins: number, tilgung: number): number => (betrag * (zins + tilgung)) / 1200;
