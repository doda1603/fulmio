/**
 * Finance plan: reserves account. Every item with the account "Rücklagenkonto" is a pot; its
 * savings rate comes from the planning, expenses, deposits and transfers from the bookings.
 * Taken over from the standalone finance plan app, calculation unchanged.
 */
import { t } from '@lingui/core/macro';
import { clamp, nowIdx, sum, yearOf } from './format';
import { aktivesSzenario, buchMonat, istTopf, SPAR, SPARKONTO, type Buchung, type FinanzDaten, type Posten } from './model';
import { anzeigeName } from './namen';
import type { Sim } from './simulate';

/** Name of a pot, even if it is missing from the active scenario */
export function topfName(id: string, data: FinanzDaten): string {
	if (id === SPAR) return anzeigeName(SPARKONTO);
	if (!id) return t`Außerhalb`;
	const p = aktivesSzenario(data).posten.find((x) => x.id === id) || data.szenarien.flatMap((s) => s.posten).find((x) => x.id === id);
	return p ? p.name : t`Gelöschter Topf`;
}

export interface Topf {
	id: string;
	p: Posten | null;
	/** comes from the scenario's planning (otherwise only known from bookings) */
	plan: boolean;
	name: string;
	rate: Float64Array;
	ein: Float64Array;
	aus: Float64Array;
	umbIn: Float64Array;
	umbOut: Float64Array;
	bal: Float64Array;
}

export interface Ruecklagen {
	first: number;
	last: number;
	N: number;
	toepfe: Map<string, Topf>;
	total: Float64Array;
	rate: Float64Array;
	ein: Float64Array;
	aus: Float64Array;
	/** net to the savings account (+) or from the savings account (−) */
	spar: Float64Array;
	proMonat: Map<number, Buchung[]>;
	buchungen: Buchung[];
}

/** Calculates each pot's balance at the end of every month from savings rates (plan) and bookings */
export function ruecklagenRechnen(sim: Sim, buchungen: Buchung[], data: FinanzDaten): Ruecklagen {
	const toepfe = new Map<string, Topf>();
	const neu = (id: string, p: Posten | null, plan: boolean) => ({ id, p, plan, name: p ? p.name : topfName(id, data) }) as Topf;
	for (const p of sim.sz.posten) if (istTopf(p)) toepfe.set(p.id, neu(p.id, p, true));
	for (const b of buchungen)
		for (const id of [b.von, b.nach]) {
			if (id && id !== SPAR && !toepfe.has(id)) toepfe.set(id, neu(id, sim.sz.posten.find((x) => x.id === id) || null, false));
		}
	let first = sim.start,
		last = sim.rows[sim.rows.length - 1].mi;
	for (const b of buchungen) {
		const m = buchMonat(b);
		if (m < first) first = m;
		if (m > last) last = m;
	}
	first = Math.max(first, sim.start - 12 * 20);
	last = Math.min(last, sim.start + 12 * 100);
	const N = last - first + 1;
	const arr = () => new Float64Array(N);
	for (const t of toepfe.values()) Object.assign(t, { rate: arr(), ein: arr(), aus: arr(), umbIn: arr(), umbOut: arr(), bal: arr() });
	for (const r of sim.rows)
		for (const it of r.items) {
			const t = toepfe.get(it.id);
			if (t && t.plan && r.mi >= first && r.mi <= last) t.rate[r.mi - first] += it.betrag;
		}
	const spar = arr(); // net to the savings account (+) or from the savings account (−)
	const proMonat = new Map<number, Buchung[]>();
	for (const b of buchungen) {
		const k = clamp(buchMonat(b) - first, 0, N - 1);
		const v = toepfe.get(b.von),
			n = toepfe.get(b.nach);
		if (v) (b.nach ? v.umbOut : v.aus)[k] += b.betrag;
		if (n) (b.von ? n.umbIn : n.ein)[k] += b.betrag;
		if (b.nach === SPAR) spar[k] += b.betrag;
		if (b.von === SPAR) spar[k] -= b.betrag;
		if (!proMonat.has(k)) proMonat.set(k, []);
		proMonat.get(k)!.push(b);
	}
	const total = arr(),
		rate = arr(),
		ein = arr(),
		aus = arr();
	for (const t of toepfe.values()) {
		let s = 0;
		for (let k = 0; k < N; k++) {
			s += t.rate[k] + t.ein[k] + t.umbIn[k] - t.aus[k] - t.umbOut[k];
			t.bal[k] = s;
			total[k] += s;
			rate[k] += t.rate[k];
			ein[k] += t.ein[k];
			aus[k] += t.aus[k];
		}
	}
	return { first, last, N, toepfe, total, rate, ein, aus, spar, proMonat, buchungen };
}

export interface TopfJahr {
	t: Topf;
	uebertrag: number;
	rate: number;
	ein: number;
	aus: number;
	umbIn: number;
	umbOut: number;
	budget: number;
	verbraucht: number;
	ende: number;
	jetzt: number;
	rateRest: number;
	letzteRate: number;
	aktiv: boolean;
}

export interface RlJahr {
	y: number;
	a: number;
	e: number;
	toepfe: TopfJahr[];
	ges: { uebertrag: number; rate: number; ein: number; aus: number; ende: number; jetzt: number; rateRest: number; spar: number };
	min: { v: number; mi: number } | null;
	buch: Buchung[];
}

/** Yearly values: carry-over, savings rates, expenses, transfers and remainder per pot and for the whole account */
export function rlJahr(R: Ruecklagen, y: number): RlJahr {
	const a = Math.max(y * 12, R.first) - R.first,
		e = Math.min(y * 12 + 11, R.last) - R.first;
	const sumK = (x: Float64Array, von = a, bis = e) => {
		let s = 0;
		for (let k = Math.max(von, 0); k <= bis; k++) s += x[k];
		return s;
	};
	const at = (x: Float64Array, k: number) => (k < 0 ? 0 : x[Math.min(k, R.N - 1)]);
	const jetztK = clamp(nowIdx() - R.first, a - 1, e);
	const werte = (t: Topf): TopfJahr => {
		const x = { t, uebertrag: at(t.bal, a - 1), rate: sumK(t.rate), ein: sumK(t.ein), aus: sumK(t.aus), umbIn: sumK(t.umbIn), umbOut: sumK(t.umbOut) } as TopfJahr;
		x.budget = x.uebertrag + x.rate + x.ein + x.umbIn;
		x.verbraucht = x.aus + x.umbOut;
		x.ende = x.budget - x.verbraucht;
		x.jetzt = at(t.bal, jetztK);
		x.rateRest = sumK(t.rate, jetztK + 1, e);
		// savings rate in the reference month: now, in January (future years) or December (past years)
		const ref = clamp(nowIdx() - R.first, a, e);
		let lk = -1;
		for (let k = ref; k <= e && lk < 0; k++) if (t.rate[k] > 0) lk = k;
		for (let k = ref; k >= a && lk < 0; k--) if (t.rate[k] > 0) lk = k;
		x.letzteRate = lk >= 0 ? t.rate[lk] : 0;
		x.aktiv = [x.rate, x.ein, x.aus, x.umbIn, x.umbOut, x.uebertrag].some((v) => Math.abs(v) >= 0.005);
		return x;
	};
	const toepfe = [...R.toepfe.values()].map(werte);
	/* eslint-disable lingui/no-unlocalized-strings -- keys */
	const sumT = (f: 'uebertrag' | 'rate' | 'ein' | 'aus' | 'ende' | 'jetzt' | 'rateRest') => sum(toepfe, (x) => x[f]);
	const ges = { uebertrag: sumT('uebertrag'), rate: sumT('rate'), ein: sumT('ein'), aus: sumT('aus'), ende: sumT('ende'), jetzt: sumT('jetzt'), rateRest: sumT('rateRest'), spar: 0 };
	/* eslint-enable lingui/no-unlocalized-strings */
	ges.spar = -sumK(R.spar); // + = taken from the savings account, − = handed back to the savings account
	let min: { v: number; mi: number } | null = null;
	for (let k = Math.max(a, 0); k <= e; k++) if (min === null || R.total[k] < min.v) min = { v: R.total[k], mi: R.first + k };
	const buch = R.buchungen.filter((b) => yearOf(buchMonat(b)) === y);
	return { y, a, e, toepfe, ges, min, buch };
}
