/**
 * Finance plan: two scenarios compared (overview, switch "Szenarien vergleichen"). Everything comes from the
 * monthly calculations, nothing is saved. A is the shown scenario, B the selected one; gaps and
 * differences always say what B has more or less than A.
 * - `auswerten`: retirement, earliest start and goals of a scenario, as the overview calculates them
 * - `abstand`: the gap at each month end, plus the sections in which one is ahead
 * - `kennzahlen`: rows of the table, for each row which scenario is better off
 * - `bruecke`: the gap at a month end, step by step from its causes (`unterschied`)
 * - `vergleichSatz`: the result in one sentence
 */
import { plural, t } from '@lingui/core/macro';
import { eur, monthLong, monthShort, NF0 } from './format';
import type { FinanzDaten } from './model';
import { evalEtappen, renteEtappe, renteFruehestens, renteRechnen, type EtappenErgebnis, type RenteErgebnis, type RenteFrueh, type Sim } from './simulate';
import { unterschied } from './veraenderungen';
import { wertAm } from './werte';
import { abHeute, tiefsterStand, ueberschussAb } from './zeitraum';

/** What is compared: the capital (savings and investment account) or total wealth (plus assets, minus debts) */
export type Mass = 'kapital' | 'gesamt';
export type Seite = 'a' | 'b';
type NameVon = (w: number | string) => string;

const summe = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

/* ───────── Evaluation per scenario ───────── */
export interface Auswertung {
	sim: Sim;
	/** Retirement, null without details on it or if it only begins after the plan ends (`renteSpaeter`) */
	rente: RenteErgebnis | null;
	renteSpaeter: boolean;
	frueh: RenteFrueh | null;
	/** with retirement as the first, automatic goal */
	etappen: EtappenErgebnis[];
}

/** For the second scenario: the same verdicts as in the overview, retirement only with its need (mode `kurz`) */
export function auswerten(sim: Sim, data: Pick<FinanzDaten, 'ist' | 'istDepot' | 'ruecklagen' | 'rente'>): Auswertung {
	const R = renteRechnen(sim, true);
	const rente = R && !R.leer ? (R as RenteErgebnis) : null;
	return {
		sim,
		rente,
		renteSpaeter: !!R && !!R.leer,
		frueh: rente ? renteFruehestens(sim.sz, sim, data) : null,
		etappen: evalEtappen(sim, rente ? renteEtappe(rente) : null),
	};
}

/* ───────── Balance and gap ───────── */
/** Row at the end of month `mi`; at the end of the month before plan start the starting balance applies, else none outside */
function teile(sim: Sim, mi: number): { saldo: number; schuld: number; werte: number } | null {
	if (mi === sim.start - 1) return { saldo: sim.startkapital, schuld: sim.schuldStart, werte: sim.werteStart };
	return sim.rows[mi - sim.start] ?? null;
}

/** Capital or total wealth at the end of month `mi`, null outside the plan */
export function vermoegen(sim: Sim, mi: number, mass: Mass): number | null {
	const x = teile(sim, mi);
	if (!x) return null;
	return mass === 'gesamt' ? x.saldo - x.schuld + x.werte : x.saldo;
}

/** Do A or B have loans or assets between `von` (else the plan start) and the end of `bis`? Only then is there a total wealth that differs from the capital */
export function mitGesamt(a: Sim, b: Sim, bis: number, von = -Infinity): boolean {
	const da = (t: { schuld: number; werte: number } | null) => !!t && (t.schuld > 0.5 || t.werte > 0.5);
	return [a, b].some((s) => da(teile(s, Math.max(von, s.start) - 1)) || s.rows.some((r) => r.mi >= von && r.mi <= bis && da(r)));
}

/** Last month that both have, at most `bis`; null if they don't overlap */
export function gemeinsamBis(a: Sim, b: Sim, bis: number): number | null {
	const m = Math.min(bis, a.start + a.rows.length - 1, b.start + b.rows.length - 1);
	return m >= Math.max(a.start, b.start) - 1 ? m : null;
}

export interface AbstandPunkt {
	mi: number;
	a: number;
	b: number;
	/** b − a */
	d: number;
}
export interface Abschnitt {
	von: number;
	bis: number;
	/** who has more, null if the balance is equal */
	vorn: Seite | null;
}
export interface Abstand {
	punkte: AbstandPunkt[];
	abschnitte: Abschnitt[];
	/** from the end of this month `vorn` is ahead, before that the other one */
	wechsel: { mi: number; vorn: Seite }[];
}

/** Below one euro counts as level */
const GLEICH = 1;
/** This many months a new lead has to hold at least (except at the end), otherwise it would change twice every year,
    for instance with the same yearly payment in different months */
const HALTEN = 3;

/** Gap from B to A at each month end from `von` to `bis`, as far as both have the month */
export function abstand(a: Sim, b: Sim, von: number, bis: number, mass: Mass): Abstand {
	const punkte: AbstandPunkt[] = [];
	for (let mi = von; mi <= bis; mi++) {
		const x = vermoegen(a, mi, mass),
			y = vermoegen(b, mi, mass);
		if (x !== null && y !== null) punkte.push({ mi, a: x, b: y, d: y - x });
	}
	const seite = (d: number): Seite | null => (d >= GLEICH ? 'b' : d <= -GLEICH ? 'a' : null);
	// First the raw sections, then swallow ones that are too short into the one before
	const roh: (Abschnitt & { n: number })[] = [];
	for (const p of punkte) {
		const s = seite(p.d), l = roh[roh.length - 1];
		if (l && l.vorn === s) (l.bis = p.mi), l.n++;
		else roh.push({ von: p.mi, bis: p.mi, vorn: s, n: 1 });
	}
	const abschnitte: (Abschnitt & { n: number })[] = [];
	roh.forEach((r, i) => {
		const l = abschnitte[abschnitte.length - 1];
		if (l && (l.vorn === r.vorn || (r.n < HALTEN && i < roh.length - 1))) (l.bis = r.bis), (l.n += r.n);
		else abschnitte.push({ ...r });
	});
	const wechsel: Abstand['wechsel'] = [];
	let zuletzt: Seite | null = null;
	for (const x of abschnitte) {
		if (!x.vorn) continue;
		if (zuletzt && x.vorn !== zuletzt) wechsel.push({ mi: x.von, vorn: x.vorn });
		zuletzt = x.vorn;
	}
	return { punkte, abschnitte: abschnitte.map(({ von, bis, vorn }) => ({ von, bis, vorn })), wechsel };
}

/** The result in one sentence: balance at the end and who was ahead when */
export function vergleichSatz(nameA: string, nameB: string, ab: Abstand, mass: Mass): string {
	const p = ab.punkte[ab.punkte.length - 1];
	if (!p) return '';
	const name = (s: Seite) => (s === 'a' ? nameA : nameB), ende = monthLong(p.mi);
	const fuehrend = ab.abschnitte.filter((x) => x.vorn);
	if (!fuehrend.length) return t`„${nameA}“ und „${nameB}“ verlaufen bis ${ende} gleich.`;
	const mehr = eur(Math.abs(p.d)), [vorn, hinten] = p.d > 0 ? [nameB, nameA] : [nameA, nameB];
	const stand =
		Math.abs(p.d) < GLEICH
			? t`Ende ${ende} liegen „${nameA}“ und „${nameB}“ gleichauf.`
			: mass === 'gesamt'
				? t`Ende ${ende} hat „${vorn}“ ${mehr} mehr Gesamtvermögen als „${hinten}“.`
				: t`Ende ${ende} hat „${vorn}“ ${mehr} mehr Kapital als „${hinten}“.`;
	const w = ab.wechsel;
	const erster = fuehrend[0];
	// An equal starting balance doesn't count: ahead from the start means from the first month. If the paths separate later, the sentence says so
	const gleichBis = erster.von > ab.punkte[Math.min(1, ab.punkte.length - 1)].mi ? monthLong(erster.von - 1) : null;
	let fuehrung: string;
	if (w.length === 0) {
		const wer = name(erster.vorn!);
		fuehrung = gleichBis ? t`Bis ${gleichBis} verlaufen beide gleich, danach liegt „${wer}“ vorn.` : t`„${wer}“ liegt die ganze Zeit vorn.`;
	} else if (w.length === 1) {
		const wer = name(w[0].vorn === 'a' ? 'b' : 'a'), dann = name(w[0].vorn), wann = monthLong(w[0].mi);
		fuehrung = gleichBis
			? t`Bis ${gleichBis} verlaufen beide gleich, danach liegt „${wer}“ vorn, ab ${wann} „${dann}“.`
			: t`Bis ${monthLong(w[0].mi - 1)} liegt „${wer}“ vorn, ab ${wann} „${dann}“.`;
	} else {
		const l = w[w.length - 1];
		fuehrung = t`Die Führung wechselt ${w.length} Mal, zuletzt im ${monthLong(l.mi)} zu „${name(l.vorn)}“.`;
	}
	return `${stand} ${fuehrung}`;
}

/* ───────── Key figures ───────── */
export interface Zelle {
	text: string;
	sub?: string;
}
export interface Kennzahl {
	key: string;
	label: string;
	/** explains the row (as title) */
	titel?: string;
	a: Zelle;
	b: Zelle;
	/** what B has differently from A, empty if that cannot be put in numbers */
	diff: string;
	/** which scenario is better off here; null if equal or neither is better (for instance with taxes) */
	vorn: Seite | null;
}

const LEER: Zelle = { text: '–' };

/** „3 Monate“, „2 Jahre“, „1 J. 4 M.“ */
function dauer(n: number): string {
	if (n < 12) return plural(n, { one: '# Monat', other: '# Monate' });
	if (n % 12 === 0) return plural(n / 12, { one: '# Jahr', other: '# Jahre' });
	return t`${Math.floor(n / 12)} J. ${n % 12} M.`;
}
/** Difference in months, relative to B */
const monateDiff = (a: number, b: number) => (a === b ? t`gleich` : b < a ? t`${dauer(a - b)} früher` : t`${dauer(b - a)} später`);
const betragDiff = (d: number) => (Math.abs(d) < 0.5 ? t`gleich` : eur(d, { sign: true }));
/** Who is ahead when more is better */
const hoeher = (a: number, b: number, genau = 0.5): Seite | null => (Math.abs(b - a) < genau ? null : b > a ? 'b' : 'a');

/** Rows of the table, as of the end of `bis` (both must have the month, see `gemeinsamBis`); what is compared (`mass`) is at the top.
    Returns and taxes count from `von` (else from plan start), surplus and lowest balance from `heute`: the past is the same in both */
export function kennzahlen(A: Auswertung, B: Auswertung, bis: number, mass: Mass, { von = -Infinity, heute }: { von?: number; heute: number }): Kennzahl[] {
	const out: Kennzahl[] = [];
	const zahl = (key: string, label: string, f: (s: Sim) => number, richtung: 'hoch' | 'tief' | null, titel?: string) => {
		const x = f(A.sim), y = f(B.sim);
		out.push({ key, label, titel, a: { text: eur(x) }, b: { text: eur(y) }, diff: betragDiff(y - x), vorn: richtung === 'hoch' ? hoeher(x, y) : richtung === 'tief' ? hoeher(y, x) : null });
	};
	const imZeitraum = (s: Sim) => s.rows.filter((r) => r.mi >= von && r.mi <= bis);
	const stand = (s: Sim, mass: Mass) => vermoegen(s, bis, mass) ?? 0;

	const kapital = () => zahl('kapital', t`Kapital`, (s) => stand(s, 'kapital'), 'hoch', t`Sparkonto und Depot zusammen`);
	if (mass === 'kapital') kapital();
	if (mitGesamt(A.sim, B.sim, bis, von)) {
		zahl('gesamt', t`Gesamtvermögen`, (s) => stand(s, 'gesamt'), 'hoch', t`Kapital plus Vermögenswerte minus Restschuld der Kredite`);
		if (mass === 'gesamt') kapital();
		if ([A, B].some((x) => (teile(x.sim, bis)?.schuld ?? 0) > 0.5)) zahl('schuld', t`Restschuld`, (s) => teile(s, bis)?.schuld ?? 0, 'tief', t`Was von den Krediten noch offen ist`);
	}

	// Surplus and lowest balance as in the overview's key figures: from today (zeitraum.ts)
	const ab = (s: Sim) => (heute > bis ? s.start : abHeute(s, heute));
	const vorbei = [A, B].some((x) => ab(x.sim) < heute); // the plan has ended: then its beginning counts
	{
		const x = ueberschussAb(A.sim.rows, ab(A.sim), bis), y = ueberschussAb(B.sim.rows, ab(B.sim), bis);
		const zelle = (u: typeof x): Zelle => ({ text: eur(u.proMonat, { sign: true }), sub: u.quote !== null && isFinite(u.quote) ? t`Sparquote ${NF0.format(u.quote)} %` : undefined });
		out.push({ key: 'ueberschuss', label: t`Überschuss pro Monat`, titel: vorbei ? t`Im Schnitt der ersten zwölf Monate` : t`Im Schnitt der nächsten zwölf Monate`, a: zelle(x), b: zelle(y), diff: betragDiff(y.proMonat - x.proMonat), vorn: hoeher(x.proMonat, y.proMonat) });
	}
	{
		const x = tiefsterStand(A.sim, ab(A.sim), bis), y = tiefsterStand(B.sim, ab(B.sim), bis);
		const zelle = (tief: typeof x, s: Sim): Zelle => ({ text: eur(tief.wert), sub: tief.mi === null ? (vorbei || ab(s) === s.start ? t`zu Beginn` : t`heute`) : tief.wert < 0 ? t`im Minus, ${monthShort(tief.mi)}` : monthShort(tief.mi) });
		out.push({ key: 'tief', label: t`Tiefster Stand`, titel: vorbei ? t`Im ganzen Plan` : t`Ab heute bis zum Ende des Zeitraums`, a: zelle(x, A.sim), b: zelle(y, B.sim), diff: betragDiff(y.wert - x.wert), vorn: hoeher(x.wert, y.wert) });
	}

	const mitSteuer = [A, B].some((x) => summe(imZeitraum(x.sim), (r) => r.steuer) >= 1);
	zahl('ertrag', mitSteuer ? t`Erträge nach Steuern` : t`Zinsen und Erträge`, (s) => summe(imZeitraum(s), (r) => r.zins - r.steuer), 'hoch', t`Zinsen auf dem Sparkonto und Gewinne im Depot, bis zum Ende des Zeitraums`);
	if (mitSteuer) zahl('steuer', t`Steuern`, (s) => summe(imZeitraum(s), (r) => r.steuer), null, t`Auf Zinsen und auf Gewinne beim Verkauf aus dem Depot`);

	// Retirement
	if ([A, B].some((x) => x.rente || x.renteSpaeter)) {
		const urteil = (x: Auswertung): Zelle =>
			x.rente ? (x.rente.ok ? { text: t`reicht`, sub: t`${eur(x.rente.puffer)} Puffer` } : { text: t`reicht nicht`, sub: t`es fehlen ${eur(-x.rente.puffer)}` }) : x.renteSpaeter ? { text: t`nach dem Planende` } : LEER;
		const beide = A.rente && B.rente;
		out.push({ key: 'rente', label: t`Geld im Ruhestand`, titel: t`Reicht das Kapital bis zum Lebensende, ohne unter die Reserve zu fallen?`, a: urteil(A), b: urteil(B), diff: beide ? betragDiff(B.rente!.puffer - A.rente!.puffer) : '', vorn: beide ? hoeher(A.rente!.puffer, B.rente!.puffer) : null });
		const beginn = (x: Auswertung): Zelle => (x.rente ? { text: monthShort(x.rente.beginnMi) } : LEER);
		out.push({ key: 'beginn', label: t`Ruhestand ab`, a: beginn(A), b: beginn(B), diff: beide ? monateDiff(A.rente!.beginnMi, B.rente!.beginnMi) : '', vorn: null });
	}
	if ([A, B].some((x) => x.frueh)) {
		// Earliest start: earlier is better, "nie" the worst
		const mi = (f: RenteFrueh | null) => (!f ? null : 'nie' in f ? Infinity : f.mi);
		const zelle = (f: RenteFrueh | null): Zelle => (!f ? LEER : 'nie' in f ? { text: t`nicht möglich`, sub: t`reicht nie bis zum Lebensende` } : { text: monthShort(f.mi), sub: f.sofort ? t`ab sofort möglich` : undefined });
		const x = mi(A.frueh), y = mi(B.frueh);
		const beide = x !== null && y !== null;
		out.push({
			key: 'frueh', label: t`Frühestens in Rente`, titel: t`Frühester Beginn, mit dem das Geld bis zum Lebensende reicht`,
			a: zelle(A.frueh), b: zelle(B.frueh),
			diff: beide && isFinite(x) && isFinite(y) ? monateDiff(x, y) : '',
			vorn: beide && x !== y ? (y < x ? 'b' : 'a') : null,
		});
	}

	// Goals without retirement, which has its own rows
	const etappen = (x: Auswertung) => x.etappen.filter((e) => !e.auto);
	if ([A, B].some((x) => etappen(x).length)) {
		const zelle = (x: Auswertung): Zelle => {
			const es = etappen(x), ok = es.filter((e) => e.ok).length;
			return es.length ? { text: t`${ok} von ${es.length}`, sub: ok === es.length ? t`alle auf Kurs` : plural(es.length - ok, { one: '# braucht mehr', other: '# brauchen mehr' }) } : LEER;
		};
		const fehlen = (x: Auswertung) => etappen(x).filter((e) => !e.ok).length;
		out.push({ key: 'etappen', label: t`Zieletappen auf Kurs`, a: zelle(A), b: zelle(B), diff: '', vorn: hoeher(fehlen(B), fehlen(A), 1) });
	}
	return out;
}

/* ───────── Bridge from A to B ───────── */
/** Small causes together */
export const UEBRIGES = t`Übriges`;
export interface Schritt {
	name: string;
	/** the items behind it, at most two */
	teile: string[];
	betrag: number;
	/** Gap before and after this step, A is 0 */
	von: number;
	bis: number;
}
export interface Bruecke {
	mi: number;
	a: number;
	b: number;
	diff: number;
	schritte: Schritt[];
	/** this many causes are in "Übriges" */
	weitere: number;
}

/**
 * The gap at the end of month `mi` as a path from A to B: first what B has more, then what it lacks, each with the
 * biggest first, small ones together as "Übriges". For total wealth, assets and remaining debt are added.
 */
export function bruecke(a: Sim, b: Sim, mi: number, mass: Mass, name: NameVon, max = 7): Bruecke | null {
	const x = vermoegen(a, mi, mass),
		y = vermoegen(b, mi, mass);
	if (x === null || y === null) return null;
	const roh: Omit<Schritt, 'von' | 'bis'>[] = unterschied(a, b, mi, name).ursachen.map((u) => ({ name: u.name, teile: u.teile, betrag: u.betrag }));
	if (mass === 'gesamt') {
		const ta = teile(a, mi)!, tb = teile(b, mi)!;
		const dw = tb.werte - ta.werte, ds = tb.schuld - ta.schuld;
		if (Math.abs(dw) >= 1) {
			// Which assets these are: the biggest of the scenario that has more
			const s = dw > 0 ? b : a;
			const namen = (s.sz.werte ?? []).filter((w) => w.aktiv).map((w) => ({ n: w.name, v: wertAm(w, mi) })).filter((w) => w.v > 0.5).sort((p, r) => r.v - p.v).map((w) => w.n);
			roh.push({ name: dw > 0 ? t`Vermögenswerte` : t`weniger Vermögenswerte`, teile: namen.slice(0, 2), betrag: dw });
		}
		if (Math.abs(ds) >= 1) roh.push({ name: ds > 0 ? t`Restschuld der Kredite` : t`weniger Restschuld`, teile: [], betrag: -ds });
	}
	const nachGroesse = [...roh].sort((p, r) => Math.abs(r.betrag) - Math.abs(p.betrag));
	const behalten = nachGroesse.length > max ? nachGroesse.slice(0, max - 1) : nachGroesse;
	const rest = nachGroesse.slice(behalten.length);
	const reihe = [...behalten.filter((s) => s.betrag > 0), ...behalten.filter((s) => s.betrag <= 0)];
	if (rest.length) reihe.push({ name: UEBRIGES, teile: [], betrag: summe(rest, (s) => s.betrag) });
	let stand = 0;
	const schritte = reihe.map((s) => {
		const von = stand;
		stand += s.betrag;
		return { ...s, von, bis: stand };
	});
	return { mi, a: x, b: y, diff: y - x, schritte, weitere: rest.length };
}
