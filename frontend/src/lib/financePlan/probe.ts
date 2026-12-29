/**
 * "Schnell durchspielen" in the overview (not in the original): change assumptions tentatively without
 * saving the plan. probeSzenario builds a modified copy of the scenario shown, probeRechnen calculates
 * it exactly like the plan (simulate, retirement, earliest start). "Als Szenario anlegen" takes the
 * same copy, so the new scenario looks exactly like the what-if.
 */
import { plural, t } from '@lingui/core/macro';
import { clamp, NF1 } from './format';
import { defaultRente, renteOptionen, type FinanzDaten, type Szenario } from './model';
import { renteFruehestens, renteRechnen, simulate, type RenteErgebnis, type RenteFrueh, type RentePlan, type Sim, type SimOptions } from './simulate';

export interface ProbeWerte {
	/** percentage points more or less on every return: savings account, investment account and retirement */
	rendite: number;
	/** percentage points more or less inflation (never below 0 %) */
	inflation: number;
	/** percent more or less on all expenses in the planning and the own amount in retirement, without loan installments */
	ausgaben: number;
	/** percent more or less on all income in the planning (salary, child benefit …), not on the pension */
	einnahmen: number;
	/** years earlier (−) or later (+) into retirement, for everyone */
	rente: number;
	/** per person: 45 contribution years, null: as in the plan */
	lang45: (boolean | null)[];
}

export const probeLeer = (): ProbeWerte => ({ rendite: 0, inflation: 0, ausgaben: 0, einnahmen: 0, rente: 0, lang45: [null, null] });

/** sliders: smallest and largest value and step */
export const PROBE_REGLER = {
	rendite: { min: -3, max: 3, step: 0.5 },
	inflation: { min: -2, max: 4, step: 0.5 },
	ausgaben: { min: -30, max: 30, step: 5 },
	einnahmen: { min: -30, max: 30, step: 5 },
	rente: { min: -5, max: 5, step: 1 },
} as const;

const zwei = (x: number) => Math.round(x * 100) / 100;
const zahl = (x: number) => NF1.format(x).replace(/,0$/, '');
const vz = (x: number) => (x > 0 ? '+' : '−') + zahl(Math.abs(x));

/** Does this person have a statutory pension? Only then does the "45 Beitragsjahre" switch count */
export const mitGesetzlich = (sz: Szenario, i: number): boolean => !!sz.rente?.gesetzlich?.[i];

/** 45 contribution years as used in the what-if (null in the slider means: as in the plan) */
export const lang45Wert = (sz: Szenario, w: ProbeWerte, i: number): boolean => w.lang45[i] ?? !!sz.rente?.lang45?.[i];

/** The scenario shown with the what-if values, as a new copy (IDs stay, as with "Kopie anlegen") */
export function probeSzenario(sz: Szenario, w: ProbeWerte): Szenario {
	const s: Szenario = JSON.parse(JSON.stringify(sz));
	s.rente ??= defaultRente();
	if (w.rendite) {
		s.grund.rendite = zwei((+s.grund.rendite || 0) + w.rendite);
		if (s.depot) s.depot.rendite = zwei((+s.depot.rendite || 0) + w.rendite);
		if (s.rente.rendite !== null) s.rente.rendite = zwei(s.rente.rendite + w.rendite);
	}
	if (w.inflation) s.grund.inflation = zwei(Math.max(0, (+s.grund.inflation || 0) + w.inflation));
	if (w.ausgaben) {
		const f = 1 + w.ausgaben / 100;
		for (const p of s.posten) if (p.art === 'ausgabe') p.betrag = zwei(p.betrag * f);
		if (s.rente.ausgaben !== null) s.rente.ausgaben = zwei(s.rente.ausgaben * f);
	}
	if (w.einnahmen) {
		const f = 1 + w.einnahmen / 100;
		for (const p of s.posten) if (p.art === 'einnahme') p.betrag = zwei(p.betrag * f);
	}
	if (w.rente) s.rente.alter = s.rente.alter.map((a) => clamp(a + w.rente, 40, 85));
	if (w.lang45.some((x) => x !== null)) renteOptionen(s.rente, { ...s.rente, lang45: [0, 1].map((i) => lang45Wert(sz, w, i)) });
	return s;
}

/** What differs from the plan, as short parts: "Rendite −1 Punkt", "Rente 2 Jahre später". Empty: nothing changed */
export function probeTeile(sz: Szenario, w: ProbeWerte, name: (w: number) => string, rp: RentePlan | null = null): string[] {
	const out: string[] = [];
	if (w.rendite) out.push(plural(Math.abs(w.rendite), { one: `Rendite ${vz(w.rendite)} Punkt`, other: `Rendite ${vz(w.rendite)} Punkte` }));
	const infl = +sz.grund.inflation || 0;
	if (w.inflation && Math.max(0, infl + w.inflation) !== infl) out.push(t`Inflation ${zahl(Math.max(0, infl + w.inflation))} %`);
	if (w.ausgaben) out.push(t`Ausgaben ${vz(w.ausgaben)} %`);
	if (w.einnahmen) out.push(t`Einnahmen ${vz(w.einnahmen)} %`);
	if (w.rente && rp) out.push(w.rente > 0 ? plural(w.rente, { one: 'Rente # Jahr später', other: 'Rente # Jahre später' }) : plural(-w.rente, { one: 'Rente # Jahr früher', other: 'Rente # Jahre früher' }));
	for (const i of [0, 1]) {
		const v = w.lang45[i];
		if (v === null || v === !!sz.rente?.lang45?.[i] || !mitGesetzlich(sz, i) || !rp?.byW[String(i + 1)]) continue;
		out.push(v ? t`${name(i + 1)} mit 45 Beitragsjahren` : t`${name(i + 1)} ohne 45 Beitragsjahre`);
	}
	return out;
}

/** Suggested name when the what-if becomes a scenario. At most 40 characters like the name field */
export const NAME_MAX = 40;
export function probeName(sz: Szenario, teile: string[]): string {
	const n = `${sz.name}: ${teile.join(', ')}`;
	return n.length > NAME_MAX ? n.slice(0, NAME_MAX - 1).trimEnd().replace(/[,:]$/, '') + '…' : n;
}

export interface ProbeErgebnis {
	sz: Szenario;
	sim: Sim;
	rente: RenteErgebnis | { rp: RentePlan; leer: true } | null;
	frueh: RenteFrueh | null;
}

/** Calculate the what-if like the plan: monthly run, retirement verdict and earliest start */
export function probeRechnen(sz: Szenario, data: Pick<FinanzDaten, 'ist' | 'istDepot' | 'ruecklagen' | 'rente'>, w: ProbeWerte, opts: SimOptions = {}): ProbeErgebnis {
	const psz = probeSzenario(sz, w);
	const sim = simulate(psz, data.ist, data.ruecklagen.buchungen, data.rente, { istDepot: data.istDepot, ...opts });
	const rente = renteRechnen(sim, true);
	const frueh = rente && !('leer' in rente && rente.leer) ? renteFruehestens(psz, sim, data) : null;
	return { sz: psz, sim, rente, frueh };
}
