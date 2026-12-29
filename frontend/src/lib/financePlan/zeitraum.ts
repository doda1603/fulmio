/**
 * Finance plan: period and balance in the overview. "12 Monate", "3 Jahre" … begin with the current month, not with
 * the start of the plan: a plan that has been running for two years would otherwise only show the past. "Gesamt" is
 * the whole plan, including what has already happened. Before the start and after the end of the plan, the start applies.
 */
import { plural, t } from '@lingui/core/macro';
import { yearOf } from './format';
import type { Sim, SimRow } from './simulate';

type Plan = Pick<Sim, 'start' | 'n'>;

/** Selectable periods in months */
export const ZEITRAEUME = [12, 36, 60, 120, 240, 360];

export interface Zeitraum {
	/** first and last month (inclusive) */
	von: number;
	bis: number;
	/** months */
	n: number;
	/** row of the first month in the monthly calculation */
	k0: number;
	/** the whole plan */
	ganz: boolean;
}

const letzter = (p: Plan) => p.start + p.n - 1;

/** From which month "from today" counts */
export const abHeute = (p: Plan, heute: number): number => (heute > letzter(p) ? p.start : Math.max(p.start, heute));

/** Selected period; if it no longer fits into the plan, the whole plan applies */
export function zeitraum(p: Plan, wahl: string, heute: number): Zeitraum {
	const ab = abHeute(p, heute), n = ZEITRAEUME.find((x) => String(x) === wahl);
	if (n === undefined || heute > letzter(p) || letzter(p) - ab + 1 <= n) return { von: p.start, bis: letzter(p), n: p.n, k0: 0, ganz: true };
	return { von: ab, bis: ab + n - 1, n, k0: ab - p.start, ganz: false };
}

/** Choices above the chart: only periods after which the plan still continues */
export function zeitraeume(p: Plan, heute: number): { v: string; label: string }[] {
	const rest = heute > letzter(p) ? 0 : letzter(p) - abHeute(p, heute) + 1;
	const opts = ZEITRAEUME.filter((x) => rest > x).map((x) => ({ v: String(x), label: x === 12 ? t`12 Monate` : t`${x / 12} Jahre` }));
	const { n } = p;
	const ganz = n % 12 === 0 ? plural(n / 12, { one: 'Gesamt, # Jahr', other: 'Gesamt, # Jahre' }) : n > 36 ? t`Gesamt, bis ${yearOf(letzter(p))}` : t`Gesamt, ${n} Monate`;
	// eslint-disable-next-line lingui/no-unlocalized-strings -- key
	return [...opts, { v: 'alle', label: ganz }];
}

/** Balance according to the plan at the end of the month before `mi`, the starting balance at the start of the plan */
export function standVor(sim: Sim, mi: number): { saldo: number; spar: number; depot: number; schuld: number; werte: number } {
	const r = sim.rows[Math.min(mi - sim.start, sim.rows.length) - 1];
	if (r) return { saldo: r.saldo, spar: r.spar, depot: r.depot, schuld: r.schuld, werte: r.werte };
	return { saldo: sim.startkapital, spar: sim.startkapital - sim.depotStart, depot: sim.depotStart, schuld: sim.schuldStart, werte: sim.werteStart };
}

export interface Heute {
	/** End of this month: the last completed one, before the start of the plan the month before it, after its end the last one */
	mi: number;
	wert: number;
	/** from an actual balance, otherwise according to the plan */
	ist: boolean;
	/** the plan has not started yet, the starting balance applies */
	vorBeginn: boolean;
}

/** Where the capital stands today: actual balance from the end of last month, otherwise the plan */
export function standHeute(sim: Sim, heute: number): Heute {
	const r = sim.rows[Math.min(heute - 1 - sim.start, sim.n - 1)];
	if (!r) return { mi: sim.start - 1, wert: sim.startkapital, ist: false, vorBeginn: true };
	return { mi: r.mi, wert: r.ist ?? r.saldo, ist: r.ist !== null, vorBeginn: false };
}

/** Average monthly surplus of the next twelve months (at most up to `bis`). A loan payout into the savings account
    is not a surplus; if it pays off old loans, their final payments are not a shortfall either */
export function ueberschussAb(rows: SimRow[], von: number, bis: number): { monate: number; proMonat: number; quote: number | null } {
	const xs = rows.filter((r) => r.mi >= von && r.mi <= bis).slice(0, 12);
	const zu = xs.reduce((s, r) => s + r.zu - r.kreditEin, 0), ue = xs.reduce((s, r) => s + r.regulaer - r.kreditEin + r.umgeschuldet, 0);
	return { monate: xs.length, proMonat: xs.length ? ue / xs.length : 0, quote: zu > 0 ? (ue / zu) * 100 : null };
}

/** Lowest balance from today (end of the previous month) to the end of `bis`; `mi` null means: it never drops below now */
export function tiefsterStand(sim: Sim, von: number, bis: number): { wert: number; mi: number | null } {
	let t = { wert: standVor(sim, von).saldo, mi: null as number | null };
	for (const r of sim.rows) if (r.mi >= von && r.mi <= bis && r.saldo < t.wert) t = { wert: r.saldo, mi: r.mi };
	return t;
}
