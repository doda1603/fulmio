/**
 * Finance plan, Überweisungen tab: what has to go to which account in a month and who transfers
 * how much. Calculated the same way as in the standalone app.
 */
import { t } from '@lingui/core/macro';
import { sum } from './format';
import { EIGENES_KONTO, SPARKONTO, type Posten, type PrivatAusgabe, type Szenario } from './model';
import type { Sim, SimItem, SimRow } from './simulate';

/** What transfers need to know about an item */
export type KontoPosten = Pick<Posten, 'id' | 'konto' | 'person'>;

/** Items of a scenario including loans: the installment comes from the loan's account, extra repayment and final payment from savings */
export function kontoPosten(sz: Szenario): KontoPosten[] {
	const kredite = (sz.kredite ?? []).flatMap((k): KontoPosten[] => [
		{ id: k.id, konto: k.konto, person: '' },
		{ id: k.id + ':sonder', konto: SPARKONTO, person: '' },
		{ id: k.id + ':schluss', konto: SPARKONTO, person: '' },
	]);
	return [...sz.posten, ...kredite];
}

/** Payment from the savings account (expense or withdrawal for a goal) */
export type KontoZahlung = Pick<SimItem, 'name' | 'betrag' | 'r'>;

export interface KontenVerteilung {
	r: SimRow;
	/** expenses per account ('' = no account) */
	konten: Map<string, { sum: number; items: SimItem[] }>;
	vomSpar: KontoZahlung[];
	verteilt: number;
	/** rest of the income that goes to the savings account */
	aufsSpar: number;
	vomSparSum: number;
}

/** Splits up a month: expenses per account, the rest to the savings account, payments from the savings account */
export function kontenVerteilung(sim: Sim, posten: KontoPosten[], mi: number): KontenVerteilung | null {
	const r = sim.horizon.find((x) => x.mi === mi);
	if (!r) return null;
	const byId = Object.fromEntries(posten.map((p) => [p.id, p]));
	const konten = new Map<string, { sum: number; items: SimItem[] }>();
	const vomSpar: KontoZahlung[] = [];
	for (const it of r.items) {
		if (it.art !== 'ausgabe') continue;
		const k = (byId[it.id] && byId[it.id].konto) || '';
		if (k === SPARKONTO) {
			vomSpar.push(it);
			continue;
		}
		if (!konten.has(k)) konten.set(k, { sum: 0, items: [] });
		const g = konten.get(k)!;
		g.sum += it.betrag;
		g.items.push(it);
	}
	for (const e of r.etappen) if (e.entnahme) vomSpar.push({ name: t`Zieletappe: ${e.name}`, betrag: +e.betrag || 0, r: 0 });
	const verteilt = sum([...konten.values()], (g) => g.sum);
	const aufsSpar = r.ein + r.pausch + r.korr - verteilt;
	return { r, konten, vomSpar, verteilt, aufsSpar, vomSparSum: sum(vomSpar, (i) => i.betrag) };
}

export interface PersonAnteil {
	ein: number;
	/** personal expenses that stay with the person */
	eigene: SimItem[];
	/** what the person transfers to each shared account */
	konten: Map<string, number>;
	anteil: number;
	eigenSum: number;
	aufKonten: number;
	spar: number;
	ueberweist: number;
}

export interface PersonenVerteilung {
	P: Record<1 | 2, PersonAnteil>;
	/** shared expenses */
	J: number;
	/** salaries together */
	E: number;
	/** income with no person (goes straight to the savings account) */
	ein0: number;
}

/** Who transfers how much: shared expenses in proportion to salaries, personal money stays with the person, the rest goes to the savings account */
export function personenVerteilung(sim: Sim, posten: KontoPosten[], mi: number): PersonenVerteilung | null {
	const r = sim.horizon.find((x) => x.mi === mi);
	if (!r) return null;
	const byId: Record<string, KontoPosten | SimItem> = Object.fromEntries(posten.map((p) => [p.id, p]));
	const neu = (): PersonAnteil => ({ ein: 0, eigene: [], konten: new Map(), anteil: 0, eigenSum: 0, aufKonten: 0, spar: 0, ueberweist: 0 });
	const P: Record<1 | 2, PersonAnteil> = { 1: neu(), 2: neu() };
	const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) || 0) + v);
	const gemeinsam = new Map<string, number>();
	let ein0 = r.pausch + r.korr; // Income with no person goes straight to the savings account
	for (const it of r.items) {
		const p = byId[it.id] || it;
		const w = p.person === '1' || p.person === '2' ? (+p.person as 1 | 2) : null;
		if (it.art === 'einnahme') {
			if (w) P[w].ein += it.betrag;
			else ein0 += it.betrag;
			continue;
		}
		const k = ('konto' in p && p.konto) || '';
		if (k === SPARKONTO) continue; // is paid from savings
		if (w) {
			if (!k || k === EIGENES_KONTO) P[w].eigene.push(it);
			else add(P[w].konten, k, it.betrag);
		} else add(gemeinsam, k, it.betrag);
	}
	const E = P[1].ein + P[2].ein;
	if (E <= 0) return null;
	const J = sum([...gemeinsam.values()], (x) => x);
	for (const w of [1, 2] as const) {
		const x = P[w];
		x.anteil = x.ein / E;
		for (const [k, betrag] of gemeinsam) add(x.konten, k, betrag * x.anteil);
		x.eigenSum = sum(x.eigene, (i) => i.betrag);
		x.aufKonten = sum([...x.konten.values()], (b) => b);
		x.spar = x.ein - x.aufKonten - x.eigenSum;
		x.ueberweist = x.aufKonten + x.spar; // everything except the personal money
	}
	return { P, J, E, ein0 };
}

/** Private expense with its share per month */
export interface PrivatZeile extends PrivatAusgabe {
	monatlich: number;
}

export interface PrivatGeld {
	/** personal money in the month: what stays with the person */
	geld: number;
	zeilen: PrivatZeile[];
	/** private expenses per month together */
	fest: number;
	/** what of it remains free to spend, below 0 if the personal money is not enough */
	frei: number;
}

/**
 * What remains free of a person's personal money once their private expenses are paid.
 * Quarterly, half-yearly and yearly ones count proportionally in every month: that is how much
 * the person has to set aside for them each month. The plan itself does not calculate with this.
 */
export function privatGeld(privat: PrivatAusgabe[] | undefined, w: 1 | 2, geld: number): PrivatGeld {
	const zeilen = (privat ?? []).filter((p) => +p.person === w).map((p) => ({ ...p, monatlich: p.betrag / (p.rhythmus || 1) }));
	const fest = sum(zeilen, (z) => z.monatlich);
	return { geld, zeilen, fest, frei: geld - fest };
}
