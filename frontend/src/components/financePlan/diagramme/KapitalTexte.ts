import { eur } from '$lib/financePlan/format';
import type { Grund, Veraenderung } from '$lib/financePlan/veraenderungen';

/* How the tooltip and the list below the capital chart name a change */

export const jeMonat = (v: Veraenderung): boolean => Math.abs(v.proMonat) >= 25;
/** More or less money? Gives the numbers in the chart and in the list their color */
export function richtung(v: Veraenderung): 'plus' | 'minus' | 'gleich' {
	const b = jeMonat(v) ? v.proMonat : v.einmalig;
	return b > 1 ? 'plus' : b < -1 ? 'minus' : 'gleich';
}
export const betragText = (g: Grund): string => (Math.abs(g.betrag) < 1 ? '±0 €' : eur(g.betrag, { sign: true })) + (g.einmalig ? '' : ' / Monat');
export const danachText = (v: Veraenderung): string =>
	Math.abs(v.danach) < 1 ? 'Danach bleibt im Monat nichts übrig.' : `Danach ${v.danach > 0 ? 'bleiben' : 'fehlen'} ${eur(Math.abs(v.danach))} im Monat.`;
export const weitere = (n: number): string => (n === 1 ? 'eine weitere' : `${n} weitere`);
