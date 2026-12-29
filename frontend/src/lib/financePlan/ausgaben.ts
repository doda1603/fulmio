/**
 * Finance plan: "Wohin das Geld geht" in the overview. The expenses of the next twelve months per category, with a
 * later year next to it on request. Before, the sum over the whole period was shown here: with 60 years, the cost of
 * living in retirement came out on top, and what costs the most today could not be seen.
 *
 * Everything as a monthly average and always in today's money, regardless of the switch: otherwise the later year
 * would already be higher in every row because of inflation.
 */
import { t } from '@lingui/core/macro';
import { eur, pct, sum } from './format';
import { inHeutigemGeld } from './heutigesGeld';
import { anzeigeName } from './namen';
import type { Sim, SimRow } from './simulate';
import { abHeute } from './zeitraum';

/** Later year: retirement or in that many years */
export interface AusgabenJahr {
	v: string;
	/** on the button */
	label: string;
	/** the same as everywhere now, and how much it is then: whole sentences */
	gleichSatz: string;
	dannSatz: (betrag: string, d: number) => string;
	von: number;
}

export interface AusgabenZeile {
	name: string;
	jetzt: number;
	dann: number;
}

export interface AusgabenBlick {
	von: number;
	/** Months, at most twelve */
	n: number;
	gesamt: number;
	/** `gleich`: every area is as much as now, then there is nothing to put side by side */
	dann: { jahr: AusgabenJahr; gesamt: number; gleich: boolean } | null;
	zeilen: AusgabenZeile[];
	/** largest amount, for the bars */
	max: number;
	optionen: AusgabenJahr[];
}

/** additional categories are grouped together under "Weitere" */
export const MAX_ZEILEN = 10;
const WEITERE = t`Weitere`;
const JAHRE = [5, 10, 20, 30];

/**
 * Selectable comparison years: round intervals and the first year in which everyone is retired, as far as the plan
 * reaches. If the plan has its own amount for retirement, it replaces all areas there: then there is nothing left to
 * compare, and only years before that count.
 */
export function ausgabenJahre(sim: Sim, heute: number): AusgabenJahr[] {
	const ab = abHeute(sim, heute), letzter = sim.start + sim.n - 1;
	const rp = sim.rp, pauschal = rp && rp.ausgaben !== null ? rp.beginn : Infinity;
	const alle = rp?.pers.length ? Math.max(...rp.pers.map((p) => p.ab)) : null;
	const out: AusgabenJahr[] = JAHRE.map((j) => ({
		v: String(j),
		label: t`in ${j} Jahren`,
		gleichSatz: t`Auch in ${j} Jahren ist es laut Plan in jedem Bereich so viel.`,
		dannSatz: (betrag, d) =>
			Math.abs(d) < 1 ? t`In ${j} Jahren sind es ${betrag}, zusammen also gleich viel.` : d > 0 ? t`In ${j} Jahren sind es ${betrag}, ${eur(d)} mehr.` : t`In ${j} Jahren sind es ${betrag}, ${eur(-d)} weniger.`,
		von: ab + j * 12,
	}));
	if (alle !== null && alle >= ab + 12)
		out.push({
			v: 'rente',
			label: t`im Ruhestand`,
			gleichSatz: t`Auch im ersten Jahr im Ruhestand ist es laut Plan in jedem Bereich so viel.`,
			dannSatz: (betrag, d) =>
				Math.abs(d) < 1
					? t`Im ersten Jahr im Ruhestand sind es ${betrag}, zusammen also gleich viel.`
					: d > 0
						? t`Im ersten Jahr im Ruhestand sind es ${betrag}, ${eur(d)} mehr.`
						: t`Im ersten Jahr im Ruhestand sind es ${betrag}, ${eur(-d)} weniger.`,
			von: alle,
		});
	return out.filter((o) => o.von + 11 <= letzter && o.von + 11 < pauschal);
}

function schnitt(rows: SimRow[]): Map<string, number> {
	const m = new Map<string, number>();
	for (const r of rows) for (const [k, v] of Object.entries(r.cats)) if (v > 0) m.set(k, (m.get(k) ?? 0) + v / rows.length);
	return m;
}

/** `wahl`: selected comparison year; without a choice retirement, otherwise the latest one up to ten years */
export function ausgabenBlick(sim: Sim, heute: number, wahl: string | null): AusgabenBlick {
	const { rows } = inHeutigemGeld(sim), ab = abHeute(sim, heute);
	const jahr = (von: number) => rows.slice(0, sim.n).filter((r) => r.mi >= von && r.mi < von + 12);
	const optionen = ausgabenJahre(sim, heute);
	const ziel = optionen.find((o) => o.v === wahl) ?? optionen.find((o) => o.v === 'rente') ?? optionen.filter((o) => +o.v <= 10).pop() ?? null;
	const jetztRows = jahr(ab), jetzt = schnitt(jetztRows), dann = ziel ? schnitt(jahr(ziel.von)) : new Map<string, number>();
	let zeilen: AusgabenZeile[] = [...new Set([...jetzt.keys(), ...dann.keys()])].map((name) => ({ name, jetzt: jetzt.get(name) ?? 0, dann: dann.get(name) ?? 0 }));
	const groesse = (z: AusgabenZeile) => Math.max(z.jetzt, z.dann);
	if (zeilen.length > MAX_ZEILEN) {
		// A user's own category "Weitere" is merged into the collective row: the name is the key of the row
		const sortiert = [...zeilen].sort((a, b) => +(a.name === WEITERE) - +(b.name === WEITERE) || groesse(b) - groesse(a)), rest = sortiert.slice(MAX_ZEILEN - 1);
		zeilen = sortiert.slice(0, MAX_ZEILEN - 1);
		zeilen.push({ name: WEITERE, jetzt: sum(rest, (z) => z.jetzt), dann: sum(rest, (z) => z.dann) });
	}
	// What costs the most today is at the top; "Weitere" always at the end
	zeilen.sort((a, b) => +(a.name === WEITERE) - +(b.name === WEITERE) || b.jetzt - a.jetzt || b.dann - a.dann);
	return {
		von: ab,
		n: jetztRows.length,
		gesamt: sum(jetzt.values(), (v) => v),
		dann: ziel ? { jahr: ziel, gesamt: sum(dann.values(), (v) => v), gleich: zeilen.every((z) => Math.abs(z.jetzt - z.dann) < 1) } : null,
		zeilen,
		max: Math.max(0, ...zeilen.map(groesse)),
		optionen,
	};
}

/** Sentence above the bars; `anfang`: the plan has not started yet or has ended, then these are its first months */
export function ausgabenSatz(b: AusgabenBlick, anfang = false): string {
	const top = b.zeilen.filter((z) => z.name !== WEITERE && z.jetzt > 0)[0];
	const betrag = eur(b.gesamt), n = b.n === 12 ? t`zwölf` : b.n;
	let s: string;
	if (top) {
		const wofuer = `${anzeigeName(top.name)} (${pct(Math.round((top.jetzt / b.gesamt) * 100))})`;
		if (b.n === 1) s = anfang ? t`Im ersten Monat gehen im Schnitt ${betrag} im Monat raus, am meisten für ${wofuer}.` : t`In diesem Monat gehen im Schnitt ${betrag} im Monat raus, am meisten für ${wofuer}.`;
		else s = anfang ? t`In den ersten ${n} Monaten gehen im Schnitt ${betrag} im Monat raus, am meisten für ${wofuer}.` : t`In den nächsten ${n} Monaten gehen im Schnitt ${betrag} im Monat raus, am meisten für ${wofuer}.`;
	} else if (b.n === 1) s = anfang ? t`Im ersten Monat gehen im Schnitt ${betrag} im Monat raus.` : t`In diesem Monat gehen im Schnitt ${betrag} im Monat raus.`;
	else s = anfang ? t`In den ersten ${n} Monaten gehen im Schnitt ${betrag} im Monat raus.` : t`In den nächsten ${n} Monaten gehen im Schnitt ${betrag} im Monat raus.`;
	if (!b.dann) return s;
	const { jahr, gesamt, gleich } = b.dann;
	return `${s} ${gleich ? jahr.gleichSatz : jahr.dannSatz(eur(gesamt), gesamt - b.gesamt)}`;
}
