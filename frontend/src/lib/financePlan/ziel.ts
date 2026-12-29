/**
 * Finance plan: "Vom Ziel aus rechnen" (tab "Rente"). The goal is a retirement `jahre` earlier than planned
 * (0: as planned) where the money lasts until the end of life, checked the same way retirement is otherwise
 * (`renteRechnen`, never below the reserve). For each lever on its own, it searches what is enough:
 * - save more: a fixed amount per month from the current month until before the pension starts (as income in the plan)
 * - spend less: all expenses in the planning and the own amount in retirement, without loan installments (like what-if)
 * - more return: points on savings account, investment account and retirement (likewise)
 * Bisection over the monthly run; retirement in mode `kurz`. Nothing is saved, "Als Szenario anlegen" takes
 * the copy including the lever (`ZielHebel.sz`).
 */
import { plural, t } from '@lingui/core/macro';
import { eur, idxToYm, monthLong, NF1, pctSatz } from './format';
import type { FinanzDaten, Posten, Szenario } from './model';
import { laufendProMonat } from './planung';
import { probeLeer, probeSzenario } from './probe';
import { renteRechnen, simulate, type RenteErgebnis, type Sim, type SimOptions } from './simulate';

type Daten = Pick<FinanzDaten, 'ist' | 'istDepot' | 'ruecklagen' | 'rente'>;
export type ZielHebelKey = 'sparen' | 'ausgaben' | 'rendite';

/** The search goes at most this far; if that is not enough, the lever alone is not enough */
export const ZIEL_GRENZEN: Record<ZielHebelKey, number> = { sparen: 50_000, ausgaben: 90, rendite: 10 };
/** How far back the goal can be chosen */
export const ZIEL_JAHRE_MAX = 10;

export interface ZielHebel {
	key: ZielHebelKey;
	/** € per month, % less spending or points more return; null if it is not enough on its own (or not possible) */
	wert: number | null;
	/** Scenario and monthly calculation with this value (null without a value) */
	sz: Szenario | null;
	sim: Sim | null;
	puffer: number | null;
	/** "im Monat zurücklegen" etc. and a sentence on what that means */
	titel: string;
	satz: string;
}

export interface ZielOption {
	jahre: number;
	/** first month in retirement */
	beginn: number;
	alter: { w: number; alter: number }[];
}

export interface ZielErgebnis {
	jahre: number;
	beginn: number;
	alter: { w: number; alter: number }[];
	/** is it already enough without a lever? Then `puffer` is the buffer, otherwise minus the gap */
	reicht: boolean;
	puffer: number;
	/** without a lever, for the comparison in the mini chart */
	sim: Sim;
	hebel: ZielHebel[];
}

const ohne = (R: ReturnType<typeof renteRechnen>): RenteErgebnis | null => (R && !R.leer ? (R as RenteErgebnis) : null);
const zahl = (x: number) => NF1.format(x);

/** The selectable goals: as planned and up to ten years earlier, as long as retirement would not have begun yet */
export function zielOptionen(sim: Sim, heute: number): ZielOption[] {
	const rp = sim.rp;
	if (!rp || !rp.pers.length) return [];
	const out: ZielOption[] = [];
	for (let j = 0; j >= -ZIEL_JAHRE_MAX; j--) {
		const alter = rp.pers.map((x) => ({ w: x.w, alter: Math.max(40, x.alter + j) }));
		// Below 40 is not possible (like what-if); after that another year changes nothing
		if (j < 0 && alter.every((a, i) => a.alter === Math.max(40, rp.pers[i].alter + j + 1))) break;
		const beginn = Math.min(...rp.pers.map((x, i) => x.ab + (alter[i].alter - x.alter) * 12));
		if (beginn <= heute && j < 0) break;
		out.push({ jahre: j, beginn, alter });
	}
	return out;
}

/** Smallest value in [0, max] for which `geht` is true, accurate to `genau`; null if even `max` is not enough */
export function kleinster(geht: (x: number) => boolean, start: number, max: number, genau: number): number | null {
	let lo = 0,
		hi = Math.min(Math.max(start, genau), max);
	while (!geht(hi)) {
		if (hi >= max) return null;
		lo = hi;
		hi = Math.min(max, hi * 2);
	}
	while (hi - lo > genau) {
		const m = (lo + hi) / 2;
		if (geht(m)) hi = m;
		else lo = m;
	}
	return hi;
}

/** The scenario with a fixed extra amount per month from `ab` until before `beginn` */
export function mitSparen(sz: Szenario, betrag: number, ab: number, beginn: number): Szenario {
	const s: Szenario = JSON.parse(JSON.stringify(sz));
	const p: Posten = {
		id: 'ziel-sparen', art: 'einnahme', name: t`Mehr zurücklegen`, betrag, rhythmus: 1, start: idxToYm(ab), ende: idxToYm(beginn - 1),
		// The category is a stored name, `anzeigeName` shows it translated
		steigerung: 0, wieInflation: false, kategorie: 'Sparen', konto: '', person: '', aktiv: true,
		notiz: t`Aus „Vom Ziel aus rechnen“: so viel mehr im Monat zurücklegen, bis der Ruhestand beginnt.`,
	};
	s.posten = [...s.posten, p];
	return s;
}

/** The returns with `x` points more */
function renditeSatz(sz: Szenario, x: number): string {
	const basis = pctSatz((+sz.grund.rendite || 0) + x), depot = sz.depot ? pctSatz((+sz.depot.rendite || 0) + x) : null;
	const ruhestand = sz.rente?.rendite !== null && sz.rente?.rendite !== undefined ? pctSatz(sz.rente.rendite + x) : null;
	if (depot === null) return ruhestand === null ? t`Kapital ${basis} im Jahr` : t`Kapital ${basis}, im Ruhestand ${ruhestand} im Jahr`;
	return ruhestand === null ? t`Sparkonto ${basis}, Depot ${depot} im Jahr` : t`Sparkonto ${basis}, Depot ${depot}, im Ruhestand ${ruhestand} im Jahr`;
}

/** What it takes for the money to last until the end of life with retirement `jahre` earlier (minus) */
export function zielRechnen(sz: Szenario, data: Daten, jahre: number, heute: number, opts: SimOptions = {}): ZielErgebnis | null {
	const rechne = (s: Szenario) => {
		const sim = simulate(s, data.ist, data.ruecklagen.buchungen, data.rente, { istDepot: data.istDepot, ...opts });
		return { sim, R: ohne(renteRechnen(sim, true)) };
	};
	const basisSz = probeSzenario(sz, { ...probeLeer(), rente: jahre });
	const basis = rechne(basisSz);
	const rp = basis.sim.rp;
	if (!basis.R || !rp) return null;
	const alter = rp.pers.map((x) => ({ w: x.w, alter: x.alter }));
	const beginn = basis.R.beginnMi;
	const erg: ZielErgebnis = { jahre, beginn, alter, reicht: basis.R.ok, puffer: basis.R.puffer, sim: basis.sim, hebel: [] };
	if (basis.R.ok) return erg;

	const ab = Math.max(basis.sim.start, heute);
	const fehlt = -basis.R.puffer;
	const geht = (s: Szenario) => !!rechne(s).R?.ok;
	const hebel = (key: ZielHebelKey, bauen: ((x: number) => Szenario) | null, start: number, stufe: number, texte: (x: number) => { titel: string; satz: string }): ZielHebel => {
		const x0 = bauen ? kleinster((x) => geht(bauen(x)), start, ZIEL_GRENZEN[key], stufe / 4) : null;
		if (x0 === null || !bauen) return { key, wert: null, sz: null, sim: null, puffer: null, ...texte(0) };
		// Rounded up to a step it is still enough (more always helps), so the value can be entered that way; if one step
		// less is also enough, that one applies (the search is only accurate to a quarter step)
		const auf = (x: number) => Math.round(x * 1000) / 1000;
		let wert = Math.min(ZIEL_GRENZEN[key], auf(Math.ceil(x0 / stufe) * stufe));
		while (wert - stufe > 0 && geht(bauen(auf(wert - stufe)))) wert = auf(wert - stufe);
		const s = bauen(wert), r = rechne(s);
		return { key, wert, sz: s, sim: r.sim, puffer: r.R?.puffer ?? null, ...texte(wert) };
	};

	const monate = beginn - ab;
	const infl = +sz.grund.inflation || 0;
	const ausgabenJetzt = laufendProMonat(basisSz.posten.filter((p) => p.art === 'ausgabe'), ab, infl, rp);
	erg.hebel = [
		hebel('sparen', monate > 0 ? (x) => mitSparen(basisSz, x, ab, beginn) : null, fehlt / Math.max(1, monate), 10, (x) => ({
			titel: t`mehr zurücklegen`,
			satz: monate > 0 ? t`im Monat, von ${monthLong(ab)} bis ${monthLong(beginn - 1)}` : t`Der Ruhestand beginnt schon jetzt.`,
		})),
		hebel('ausgaben', (x) => probeSzenario(basisSz, { ...probeLeer(), ausgaben: -x }), 10, 0.5, (x) => ({
			titel: t`weniger ausgeben`,
			satz: ausgabenJetzt > 0 && x ? t`alle Ausgaben der Planung und im Ruhestand, heute etwa ${eur((ausgabenJetzt * x) / 100)} im Monat` : t`alle Ausgaben der Planung und im Ruhestand`,
		})),
		hebel('rendite', (x) => probeSzenario(basisSz, { ...probeLeer(), rendite: x }), 1, 0.1, (x) => ({
			titel: t`mehr Rendite`,
			satz: renditeSatz(sz, x),
		})),
	];
	return erg;
}

/** The sentence above the levers */
export function zielSatz(e: ZielErgebnis, name: (w: number) => string): string {
	const wer = e.alter.map((a) => t`${name(a.w)} mit ${a.alter}`).join(', '), ab = monthLong(e.beginn);
	const wann =
		e.jahre === 0 ? t`Wie geplant in Rente, ab ${ab} (${wer})` : plural(-e.jahre, { one: `# Jahr früher in Rente, ab ${ab} (${wer})`, other: `# Jahre früher in Rente, ab ${ab} (${wer})` });
	if (e.reicht) return `${wann}: ${t`Das reicht schon so, mit ${eur(e.puffer)} Puffer.`}`;
	const welche = e.hebel.filter((h) => h.wert !== null).length;
	const urteil = welche === 0 ? t`Keine dieser Änderungen reicht allein dafür.` : welche === 1 ? t`Diese Änderung reicht dafür:` : t`Jede dieser Änderungen reicht allein dafür:`;
	return `${wann}: ${t`Dafür fehlen zum Rentenbeginn ${eur(-e.puffer)}.`} ${urteil}`;
}

/** Name for the new scenario, at most 40 characters */
export function zielName(e: ZielErgebnis, h: ZielHebel): string {
	const was = h.key === 'sparen' ? t`${zahl(h.wert!)} € mehr sparen` : h.key === 'ausgaben' ? t`${zahl(h.wert!)} % weniger ausgeben` : t`${zahl(h.wert!)} Pkt. mehr Rendite`;
	const n = `${e.jahre ? t`${-e.jahre} J. früher` : t`Rente reicht`}: ${was}`;
	return n.length > 40 ? n.slice(0, 39) + '…' : n;
}

