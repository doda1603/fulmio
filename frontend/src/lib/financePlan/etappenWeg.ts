/**
 * Finance plan: goals as a path from today's balance to the target. Before, a bar showed the forecast's share of the
 * target and stood at 100 % for everything that works out, no matter whether 1,000 € or a million of buffer remain.
 * - `nachDatum`: display order, first what is still to come, then what is past.
 * - `zielBalken`: one bar per goal in the overview. The target is at the same position in every row, so
 *   goals with very different amounts can be compared.
 * - `etappenWeg`: the path up to the target month for the chart in the goals tab.
 * Nothing is recalculated here: forecast, buffer and gap come from `evalEtappen`.
 */
import { plural, t } from '@lingui/core/macro';
import { clamp } from './format';
import type { EtappenErgebnis, Sim } from './simulate';
import { abHeute, standVor } from './zeitraum';

/** Still open (by target month) and past (most recent first). Retirement always counts as open, even while it is running */
export function nachDatum(etappen: EtappenErgebnis[], heute: number): { offen: EtappenErgebnis[]; vorbei: EtappenErgebnis[] } {
	const ist = (e: EtappenErgebnis) => e.auto || e.t >= heute;
	return {
		offen: etappen.filter(ist).sort((a, b) => a.t - b.t || a.ziel - b.ziel),
		vorbei: etappen.filter((e) => !ist(e)).sort((a, b) => b.t - a.t || a.ziel - b.ziel),
	};
}

/** How much longer: "diesen Monat", "in 16 Monaten", from two years on rounded "in rund 5 Jahren" */
export function wannText(mi: number, heute: number): string {
	const n = mi - heute;
	if (n < 0) return t`vorbei`;
	if (n === 0) return t`diesen Monat`;
	if (n < 24) return plural(n, { one: 'in # Monat', other: 'in # Monaten' });
	return n % 12 === 0 ? t`in ${n / 12} Jahren` : t`in rund ${Math.round(n / 12)} Jahren`;
}

/** The target is here, in percent of the bar width; the rest is room for the buffer, up to 2.5 times the target */
export const ZIEL_BEI = 40;

/** da: already there today · dazu: gets added according to plan · puffer: above the target · fehlt: up to the target */
export type BalkenArt = 'da' | 'dazu' | 'puffer' | 'fehlt';
export interface ZielBalken {
	teile: { art: BalkenArt; von: number; bis: number }[];
	/** the forecast lies further to the right than the bar reaches */
	mehr: boolean;
	/** Forecast as a multiple of the target, from 1.3 times on (below that there is no room for it in the bar), otherwise null */
	fach: number | null;
}

/** Bar in percent of the width. If the balance drops until the target month, "da" only counts what is still there then */
export function zielBalken(e: Pick<EtappenErgebnis, 'ziel' | 'wert'>, stand: number): ZielBalken {
	const wert = e.wert ?? 0;
	// Target 0 €: any positive balance meets it
	const x = (v: number) => clamp(e.ziel > 0 ? (v / e.ziel) * ZIEL_BEI : v >= 0 ? ZIEL_BEI : 0, 0, 100);
	const p = x(wert), da = Math.min(x(stand), p, ZIEL_BEI), bis = Math.min(p, ZIEL_BEI);
	const teile: ZielBalken['teile'] = [
		{ art: 'da', von: 0, bis: da },
		{ art: 'dazu', von: da, bis },
		p > ZIEL_BEI ? { art: 'puffer', von: ZIEL_BEI, bis: p } : { art: 'fehlt', von: p, bis: ZIEL_BEI },
	];
	const fach = e.ziel > 0 ? wert / e.ziel : 0;
	return { teile: teile.filter((t) => t.bis - t.von > 0.01), mehr: fach * ZIEL_BEI > 100, fach: fach >= 1.3 ? fach : null };
}

export interface EtappenWeg {
	/** Capital at month boundaries: `b` is the start of this month, so the end of the month before. The last point is
	    the forecast against which the target is measured (for a withdrawal, before the money goes out) */
	punkte: { b: number; v: number }[];
	ziel: number;
	/** first month from whose end on the target stays reached until the end; null if it is there all along or does not
	    work out. If an expense pushes the balance below it again, only the month in which it gets there again counts */
	erreicht: number | null;
}

/** Path from today (end of last month) to the target month; null if that is already past */
export function etappenWeg(sim: Sim, e: EtappenErgebnis, heute: number): EtappenWeg | null {
	const ab = abHeute(sim, heute), k0 = ab - sim.start;
	if (e.vorStart || e.wert === undefined || e.t < ab || e.kT >= sim.rows.length) return null;
	const punkte = [{ b: ab, v: standVor(sim, ab).saldo }];
	for (let k = k0; k < e.kT; k++) punkte.push({ b: sim.start + k + 1, v: sim.rows[k].saldo });
	punkte.push({ b: e.t + 1, v: e.wert });
	const drunter = punkte.findLastIndex((p) => p.v < e.ziel - 0.005);
	const p = drunter < 0 ? undefined : punkte[drunter + 1];
	return { punkte, ziel: e.ziel, erreicht: p ? p.b - 1 : null };
}
