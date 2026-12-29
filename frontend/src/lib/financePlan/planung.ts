/**
 * Finance plan, Planung tab: what the items of a list currently amount to per month.
 */
import { ymToIdx } from './format';
import type { Posten } from './model';
import { giltNoch, steigerungsFaktor, type RentePlan } from './simulate';

/**
 * Sum of the items running in month `mi`, converted to one month and with their annual increase up to
 * then. An item is running if its next payment is at most one interval away: an insurance that comes
 * every July counts all year with a twelfth, a salary starting next year does not count yet and an
 * ended one no longer does. Before, everything counted: 3,000 € until December and 3,500 € from
 * January gave "≈ 6.500 € pro Monat".
 */
export function laufendProMonat(posten: Posten[], mi: number, inflation: number, rp: RentePlan | null = null): number {
	let summe = 0;
	for (const p of posten) {
		const r = +p.rhythmus;
		if (!p.aktiv || !(r > 0)) continue;
		const start = ymToIdx(p.start);
		const naechste = mi <= start ? start : start + Math.ceil((mi - start) / r) * r;
		if (naechste - mi >= r || (p.ende && naechste > ymToIdx(p.ende)) || !giltNoch(p, naechste, rp)) continue;
		summe += (p.betrag * steigerungsFaktor(p.wieInflation ? inflation : p.steigerung, start, naechste)) / r;
	}
	return summe;
}
