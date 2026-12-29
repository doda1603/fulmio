/**
 * Finance plan: "Worauf es ankommt" (overview). Each assumption is shifted on its own a bit down and up,
 * everything else stays as planned, and what is shown is how much the result moves because of it:
 * capital at the end of the period, buffer in retirement or earliest pension start. The levers are those of
 * "Schnell durchspielen" (probeSzenario), a tap on a bar plays it through there. Nothing is saved.
 */
import { plural, t } from '@lingui/core/macro';
import { capitalize, listOf } from '../i18n/format';
import { eur, monthLong, NF1, pctSatz } from './format';
import type { FinanzDaten, Szenario } from './model';
import { probeLeer, probeSzenario } from './probe';
import { renteFruehestens, renteRechnen, simulate, teuerung, type RenteErgebnis, type RenteFrueh, type Sim, type SimOptions } from './simulate';

export type HebelKey = 'rendite' | 'inflation' | 'ausgaben' | 'einnahmen' | 'rente';
export type EmpfMass = 'kapital' | 'puffer' | 'frueh';
type Daten = Pick<FinanzDaten, 'ist' | 'istDepot' | 'ruecklagen' | 'rente'>;

/** How far each assumption is shifted in both directions (points, percent, years) */
export const SCHRITTE: Record<HebelKey, number> = { rendite: 1, inflation: 1, ausgaben: 10, einnahmen: 10, rente: 2 };
/** `nom`: in an enumeration. `staerkster`: the sentence for the strongest lever, `was` hangs on it, `seiten` says how much */
const TITEL: Record<HebelKey, { name: string; nom: string; plural: boolean; staerkster: (was: string, seiten: string) => string }> = {
	rendite: { name: t`Rendite`, nom: t`die Rendite`, plural: false, staerkster: (was, seiten) => t`Am stärksten hängt ${was} an der Rendite: ${seiten}.` },
	inflation: { name: t`Inflation`, nom: t`die Inflation`, plural: false, staerkster: (was, seiten) => t`Am stärksten hängt ${was} an der Inflation: ${seiten}.` },
	ausgaben: { name: t`Ausgaben`, nom: t`die Ausgaben`, plural: true, staerkster: (was, seiten) => t`Am stärksten hängt ${was} an den Ausgaben: ${seiten}.` },
	einnahmen: { name: t`Einnahmen`, nom: t`die Einnahmen`, plural: true, staerkster: (was, seiten) => t`Am stärksten hängt ${was} an den Einnahmen: ${seiten}.` },
	rente: { name: t`Rentenbeginn`, nom: t`der Rentenbeginn`, plural: false, staerkster: (was, seiten) => t`Am stärksten hängt ${was} an dem Rentenbeginn: ${seiten}.` },
};
const zahl = (x: number) => NF1.format(x).replace(/,0$/, '');

/** A calculated case: one assumption shifted by `v` */
export interface Lauf {
	key: HebelKey;
	v: number;
	/** „1 Punkt weniger“, „10 % mehr“, „2 Jahre später“ */
	text: string;
	sz: Szenario;
	sim: Sim;
	rente: RenteErgebnis | null;
	/** only calculated when the earliest pension start is asked for (undefined: not yet) */
	frueh?: RenteFrueh | null;
}

function text(key: HebelKey, v: number): string {
	const a = Math.abs(v);
	if (key === 'rendite' || key === 'inflation')
		return v < 0 ? plural(a, { one: `${zahl(a)} Punkt weniger`, other: `${zahl(a)} Punkte weniger` }) : plural(a, { one: `${zahl(a)} Punkt mehr`, other: `${zahl(a)} Punkte mehr` });
	if (key === 'rente') return v < 0 ? plural(a, { one: '# Jahr früher', other: '# Jahre früher' }) : plural(a, { one: '# Jahr später', other: '# Jahre später' });
	return v < 0 ? t`${zahl(a)} % weniger` : t`${zahl(a)} % mehr`;
}

/** Calculate all cases: each lever once down and up. Inflation does not go below 0 %, pension start only with retirement */
export function laeufe(sz: Szenario, data: Daten, mitRente: boolean, opts: SimOptions = {}): Lauf[] {
	const out: Lauf[] = [];
	const infl = +sz.grund.inflation || 0;
	for (const key of Object.keys(SCHRITTE) as HebelKey[]) {
		if (key === 'rente' && !mitRente) continue;
		for (const richtung of [-1, 1]) {
			let v = richtung * SCHRITTE[key];
			if (key === 'inflation' && v < 0) v = -Math.min(-v, infl);
			if (!v) continue;
			const psz = probeSzenario(sz, { ...probeLeer(), [key]: v });
			const sim = simulate(psz, data.ist, data.ruecklagen.buchungen, data.rente, { istDepot: data.istDepot, ...opts });
			const R = renteRechnen(sim, true);
			out.push({ key, v, text: text(key, v), sz: psz, sim, rente: R && !R.leer ? (R as RenteErgebnis) : null });
		}
	}
	return out;
}

export interface Basis {
	sim: Sim;
	rente: RenteErgebnis | null;
	frueh: RenteFrueh | null;
}

/** What there is to measure: capital always, buffer and earliest start only with retirement (and a start that works) */
export function masse(b: Basis): EmpfMass[] {
	const out: EmpfMass[] = ['kapital'];
	if (b.rente) out.push('puffer');
	if (b.frueh && !('nie' in b.frueh)) out.push('frueh');
	return out;
}

export interface Seite {
	key: HebelKey;
	v: number;
	text: string;
	/** Difference to the plan: euros, for the earliest start months (plus = later) */
	d: number;
	/** plus means better than the plan */
	besser: number;
	/** „+168.000 €“, „2 Jahre später“, „gleich“ */
	wirkung: string;
}
export interface EmpfZeile {
	key: HebelKey;
	titel: string;
	hinweis: string;
	seiten: Seite[];
	/** Distance between the best and worst case including the plan, for sorting */
	spanne: number;
}
export interface Empfindlichkeit {
	mass: EmpfMass;
	/** Result according to the plan: euros or month of the earliest start, null if there is none */
	plan: number | null;
	zeilen: EmpfZeile[];
	/** largest finite swing, for the scale of the bars */
	max: number;
	satz: string;
}

const dauer = (n: number) => (n < 12 ? plural(n, { one: '# Monat', other: '# Monate' }) : n % 12 ? t`${Math.floor(n / 12)} J. ${n % 12} M.` : plural(n / 12, { one: '# Jahr', other: '# Jahre' }));
const fruehMi = (f: RenteFrueh | null | undefined) => (!f ? null : 'nie' in f ? Infinity : f.mi);

/** How much each assumption shifts the chosen result, strongest lever first; `bis` is the month for the capital.
    `heutig`: amounts in today's money, each case with its own inflation. Only then does it show what more inflation really costs */
export function empfindlichkeit(basis: Basis, alle: Lauf[], mass: EmpfMass, bis: number, data: Daten, heutig = false): Empfindlichkeit {
	const geld = (sim: Sim, v: number | undefined, mi: number): number | null => (v === undefined ? null : heutig ? v / teuerung(sim, mi) : v);
	const wert = (sim: Sim, rente: RenteErgebnis | null, frueh: RenteFrueh | null | undefined): number | null =>
		mass === 'kapital' ? geld(sim, sim.rows[bis - sim.start]?.saldo, bis) : mass === 'puffer' ? geld(sim, rente?.puffer, rente?.vorMi ?? 0) : fruehMi(frueh);
	const w0 = wert(basis.sim, basis.rente, basis.frueh);
	const zeilen: EmpfZeile[] = [];
	if (w0 !== null && isFinite(w0)) {
		for (const key of Object.keys(SCHRITTE) as HebelKey[]) {
			// For the earliest start the planned start is not a lever, it is what is being searched for
			if (mass === 'frueh' && key === 'rente') continue;
			const seiten: Seite[] = [];
			for (const l of alle.filter((x) => x.key === key)) {
				if (mass === 'frueh' && l.frueh === undefined) l.frueh = l.rente ? renteFruehestens(l.sz, l.sim, data) : null;
				const w = wert(l.sim, l.rente, l.frueh);
				if (w === null) continue;
				const d = w - w0;
				const besser = mass === 'frueh' ? -d : d;
				const wirkung = mass === 'frueh'
					? (d === 0 ? t`gleich` : d === Infinity ? t`nicht mehr möglich` : d < 0 ? t`${dauer(-d)} früher` : t`${dauer(d)} später`)
					: Math.abs(d) < 0.5 ? t`gleich` : eur(d, { sign: true });
				seiten.push({ key, v: l.v, text: l.text, d, besser, wirkung });
			}
			if (!seiten.length) continue;
			const bs = seiten.map((s) => s.besser);
			zeilen.push({ key, titel: TITEL[key].name, hinweis: hinweis(key, basis.sim), seiten, spanne: Math.max(0, ...bs) - Math.min(0, ...bs) });
		}
	}
	zeilen.sort((a, b) => b.spanne - a.spanne);
	const max = Math.max(0, ...zeilen.flatMap((z) => z.seiten.map((s) => Math.abs(s.besser)).filter(isFinite)));
	let text = satz(zeilen, mass, bis);
	// If retirement is already possible now, no assumption can make it earlier
	if (mass === 'frueh' && basis.frueh && !('nie' in basis.frueh) && basis.frueh.sofort && !zeilen.some((z) => z.spanne >= 1))
		text = t`Rechnerisch ginge der Ruhestand schon ab ${monthLong(basis.frueh.mi)}. Daran ändert keine dieser Annahmen etwas.`;
	return { mass, plan: w0 !== null && isFinite(w0) ? w0 : null, zeilen, max, satz: text };
}

function hinweis(key: HebelKey, sim: Sim): string {
	const sz = sim.sz;
	if (key === 'rendite') return sz.depot ? (sim.rp ? t`Sparkonto, Depot und Ruhestand` : t`Sparkonto und Depot`) : sim.rp ? t`Kapital und Ruhestand` : t`Kapital`;
	if (key === 'inflation') return t`geplant ${pctSatz(+sz.grund.inflation || 0)}`;
	if (key === 'ausgaben') return t`alle aus der Planung`;
	if (key === 'einnahmen') return t`alle aus der Planung, ohne Rente`;
	return t`für alle`;
}

/** The strongest lever in one sentence, then the next ones, and what hardly counts */
function satz(zeilen: EmpfZeile[], mass: EmpfMass, bis: number): string {
	const genug = (x: EmpfZeile) => x.spanne >= 1;
	const z = zeilen[0];
	if (!z || !genug(z)) return t`Keine dieser Annahmen verschiebt das Ergebnis spürbar.`;
	const was = mass === 'kapital' ? t`das Kapital Ende ${monthLong(bis)}` : mass === 'puffer' ? t`das Geld im Ruhestand` : t`der früheste Rentenbeginn`;
	const seiten = [...z.seiten].sort((a, b) => a.v - b.v).map((s) => {
		const betrag = eur(Math.abs(s.d));
		if (mass === 'frueh') return t`mit ${s.text} ${s.wirkung}`;
		if (Math.abs(s.d) < 0.5) return t`${s.text} ändert nichts`;
		if (mass === 'puffer') return s.besser > 0 ? t`${s.text} bringt ${betrag} Puffer` : t`${s.text} kostet ${betrag} Puffer`;
		return s.besser > 0 ? t`${s.text} bringt ${betrag}` : t`${s.text} kostet ${betrag}`;
	});
	let out = TITEL[z.key].staerkster(was, seiten.join(', '));
	// What stays below 10 % of the strongest lever hardly counts (if that one is infinite, the largest finite one applies)
	const ref = isFinite(z.spanne) ? z.spanne : Math.max(0, ...zeilen.map((x) => x.spanne).filter(isFinite));
	const kaum = zeilen.slice(1).filter((x) => x.spanne < ref * 0.1);
	const weiter = zeilen.slice(1, 3).filter((x) => genug(x) && !kaum.includes(x)).map((x) => TITEL[x.key]);
	if (weiter.length) {
		const danach = listOf(weiter.map((x) => x.nom));
		out += ' ' + (weiter.length > 1 || weiter[0].plural ? t`Danach kommen ${danach}.` : t`Danach kommt ${danach}.`);
	}
	if (kaum.length) {
		const xs = kaum.map((x) => TITEL[x.key]), annahmen = capitalize(listOf(xs.map((x) => x.nom)));
		out += ' ' + (xs.length > 1 || xs[0].plural ? t`${annahmen} spielen kaum eine Rolle.` : t`${annahmen} spielt kaum eine Rolle.`);
	}
	return out;
}
