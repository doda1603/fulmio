/**
 * Assets (not in the original): value per month and sale. An asset counts from the end of its month
 * with the entered amount and changes each month by one twelfth of the annual rate (like the returns,
 * exactly `steigerung` % after one year). In the month of sale, that month's value minus the
 * costs goes into the savings account (simulate.ts books it as income), after that it no longer counts.
 */
import { ymToIdx } from './format';
import type { Vermoegenswert } from './model';

type Wert = Pick<Vermoegenswert, 'wert' | 'monat' | 'steigerung' | 'verkauf' | 'kosten'>;

const faktor = (w: Wert, mi: number) => Math.pow(1 + w.steigerung / 100, (mi - ymToIdx(w.monat)) / 12);

/** Value at the end of month `mi`: 0 before its month and from the sale on */
export function wertAm(w: Wert, mi: number): number {
	const s = ymToIdx(w.monat);
	if (mi < s || (w.verkauf && mi >= ymToIdx(w.verkauf))) return 0;
	return w.wert * faktor(w, mi);
}

export interface Verkauf {
	mi: number;
	/** Value in the month of sale, costs, and what goes into the savings account */
	brutto: number;
	kosten: number;
	erloes: number;
}

/** Sale as the plan books it; null without a sale */
export function verkaufVon(w: Wert): Verkauf | null {
	if (!w.verkauf) return null;
	const mi = ymToIdx(w.verkauf);
	const brutto = w.wert * faktor(w, mi);
	const kosten = (brutto * (w.kosten ?? 0)) / 100;
	return { mi, brutto, kosten, erloes: brutto - kosten };
}
