import { plural, t } from '@lingui/core/macro';
import { eur } from '$lib/financePlan/format';
import type { Grund, Veraenderung } from '$lib/financePlan/veraenderungen';

/* How the tooltip and the list below the capital chart name a change */

export const jeMonat = (v: Veraenderung): boolean => Math.abs(v.proMonat) >= 25;
/** More or less money? Gives the numbers in the chart and in the list their color */
export function richtung(v: Veraenderung): 'plus' | 'minus' | 'gleich' {
	const b = jeMonat(v) ? v.proMonat : v.einmalig;
	return b > 1 ? 'plus' : b < -1 ? 'minus' : 'gleich';
}
export function betragText(g: Grund): string {
	const betrag = Math.abs(g.betrag) < 1 ? t`±0 €` : eur(g.betrag, { sign: true });
	return g.einmalig ? betrag : t`${betrag} / Monat`;
}
export const danachText = (v: Veraenderung): string =>
	Math.abs(v.danach) < 1 ? t`Danach bleibt im Monat nichts übrig.` : v.danach > 0 ? t`Danach bleiben ${eur(v.danach)} im Monat.` : t`Danach fehlen ${eur(-v.danach)} im Monat.`;

/** Head of the tooltip of a year: "Jahr 2027", "Jahr 2026 (5 Monate)" */
export const jahrTitel = (y: number, monate: number): string =>
	monate < 12 ? plural(monate, { one: `Jahr ${y} (# Monat)`, other: `Jahr ${y} (# Monate)` }) : t`Jahr ${y}`;
