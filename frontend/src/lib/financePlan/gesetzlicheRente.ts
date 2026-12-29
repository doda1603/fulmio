/**
 * Statutory pension: deductions, supplements and missing contribution years for a pension start other
 * than the standard retirement age. Not in the original.
 *
 * What is entered is the pension at standard retirement age according to the pension statement, net and in today's money.
 * The pension statement assumes contributions up to that age. Whoever stops earlier therefore
 * gets less for two reasons:
 * - Deduction: 0.3 % for each month the pension starts earlier (§ 77 SGB VI), back to 63 at most
 *   (old-age pension for the long-term insured). Whoever starts later gets 0.5 % per month on top.
 *   With 45 contribution years there is no deduction from the age for the especially long-term insured on.
 * - Fewer contributions: if the pension already earned is known, the pension grows from it to the amount
 *   at standard retirement age evenly with the months still worked. Without that figure
 *   only the deduction counts.
 * Whoever stops before 63 lives on savings until 63, then the pension starts with the highest deduction.
 *
 * All months are indices as in format.ts (year · 12 + month − 1). The pension starts the month after
 * the birthday, as everywhere in the plan.
 */

/** Earliest start of an old-age pension: 63 years */
export const FRUEHESTENS = 63 * 12;
/** Deduction per month earlier, supplement per month later */
export const ABSCHLAG = 0.003,
	ZUSCHLAG = 0.005;

/**
 * Standard retirement age in months by birth year (§ 235 SGB VI): up to 1946 65 years, then up to 1958
 * one month more per birth year, from 1959 two, from 1964 67 years. The special case "born on January 1"
 * does not count, the plan only knows months.
 */
export function regelalter(jahr: number): number {
	if (jahr <= 1946) return 65 * 12;
	if (jahr <= 1958) return 65 * 12 + (jahr - 1946);
	if (jahr <= 1963) return 66 * 12 + 2 * (jahr - 1958);
	return 67 * 12;
}

/** Without deduction with 45 contribution years (§ 236b SGB VI): up to 1952 63, from 1953 two months more per year, from 1964 65 */
export function alterOhneAbschlag45(jahr: number): number {
	if (jahr <= 1952) return 63 * 12;
	if (jahr <= 1963) return 63 * 12 + 2 * (jahr - 1952);
	return 65 * 12;
}

export interface GesetzlichEingabe {
	/** Birth month */
	geb: number;
	/** first month without work (pension start in the plan) */
	ab: number;
	/** Pension at standard retirement age, net in today's money */
	netto: number;
	/** of which already earned (0: unknown) */
	erreicht: number;
	/** 45 contribution years */
	lang45: boolean;
	/** current month, date of the pension statement */
	heute: number;
}

export interface GesetzlichErgebnis {
	/** first month with a pension */
	renteAb: number;
	/** first month of the standard old-age pension */
	regelAb: number;
	/** Pension at standard retirement age with the contributions up to `ab` */
	basis: number;
	/** Entry factor: 1 − deduction or 1 + supplement */
	faktor: number;
	/** Pension that is paid (net, today's money) */
	rente: number;
	/** Months earlier (positive) or later (negative) than the standard old-age pension */
	monate: number;
	/** no deduction thanks to 45 contribution years */
	frei45: boolean;
}

export function gesetzlicheRente(x: GesetzlichEingabe): GesetzlichErgebnis {
	const jahr = Math.floor(x.geb / 12);
	const regelAb = x.geb + regelalter(jahr) + 1;
	const renteAb = Math.max(x.ab, x.geb + FRUEHESTENS + 1);
	// Contributions: evenly from the pension already earned up to the amount at standard retirement age, and on beyond that
	const erreicht = Math.min(Math.max(0, x.erreicht), x.netto);
	let basis = x.netto;
	if (erreicht > 0 && regelAb > x.heute) basis = erreicht + ((x.netto - erreicht) * Math.max(0, x.ab - x.heute)) / (regelAb - x.heute);
	const monate = regelAb - renteAb;
	const frei45 = monate > 0 && x.lang45 && renteAb >= x.geb + alterOhneAbschlag45(jahr) + 1;
	const faktor = monate > 0 ? (frei45 ? 1 : 1 - ABSCHLAG * monate) : 1 - ZUSCHLAG * monate;
	return { renteAb, regelAb, basis, faktor, rente: basis * faktor, monate, frei45 };
}
