/**
 * Finance plan: getting started in steps. Whoever has no plan yet answers a few questions (who is planning,
 * accounts, income, expenses by category, goals and retirement), and a finished plan is created from that.
 * The inputs are held as text in `views/einstiegStand.ts` (so while typing they stay as they
 * are), `einstiegAngaben` reads them, `einstiegPlan` builds the plan. Shown in views/Welcome.tsx.
 */
import { t } from '@lingui/core/macro';
import { idxToYm, monthLong, parseNum, uid, ymToIdx } from './format';
import { RENTE_ALTER, RENTE_BIS, defaultGrund, defaultRente, normalize, steuerStandard, validYm, type Depot, type Etappe, type FinanzDaten, type Posten, type Szenario } from './model';
import { simulate } from './simulate';

/* eslint-disable no-restricted-syntax -- `p1Name`, `z2Betrag` … are the keys of the fields */

 
/** Common expenses: key, label, category, hint; `jaehrlich` is paid once a year */
export const AUSGABEN = [
	{ k: 'wohnen', name: t`Miete oder Wohnen`, kategorie: 'Wohnen', hint: t`Warmmiete bzw. Hausgeld, Kreditraten später unter Kredite` },
	{ k: 'energie', name: t`Strom und Heizung`, kategorie: 'Energie', hint: t`soweit nicht in der Warmmiete` },
	{ k: 'lebensmittel', name: t`Lebensmittel und Haushalt`, kategorie: 'Lebensmittel', hint: '' },
	{ k: 'versicherungen', name: t`Versicherungen`, kategorie: 'Versicherungen', hint: t`jährliche Beiträge durch 12 geteilt` },
	{ k: 'mobilitaet', name: t`Auto und Mobilität`, kategorie: 'Mobilität', hint: t`Sprit, Tickets, Werkstatt` },
	{ k: 'abos', name: t`Handy, Internet, Abos`, kategorie: 'Abos & Verträge', hint: '' },
	{ k: 'freizeit', name: t`Freizeit und Sonstiges`, kategorie: 'Freizeit', hint: t`Essen gehen, Hobbys, Kleidung` },
	{ k: 'urlaub', name: t`Urlaub im Jahr`, kategorie: 'Urlaub', hint: t`einmal im Jahr, im Juli`, jaehrlich: true },
] as const;
 
export type AusgabeKey = (typeof AUSGABEN)[number]['k'];

export interface EinstiegPerson {
	name: string;
	/** Birth month, '' = unknown */
	geburt: string;
	netto: number;
	rentenalter: number;
	/** Pension according to the pension statement (net per month, today's money), 0 = unknown */
	rente: number;
}

export interface EinstiegZiel {
	name: string;
	betrag: number;
	monat: string;
	/** is then spent (purchase) instead of just reached (cushion) */
	weg: boolean;
}

export interface EinstiegAngaben {
	zuZweit: boolean;
	personen: [EinstiegPerson, EinstiegPerson];
	spar: number;
	/** Interest on the savings account in % */
	zins: number;
	depot: { start: number; rendite: number; anteil: number } | null;
	/** annual salary increase in % */
	steigerung: number;
	weitere: number;
	ausgaben: Record<AusgabeKey, number>;
	notgroschen: boolean;
	ziele: EinstiegZiel[];
}

/** Emergency fund: three months of the ongoing expenses, rounded to 500 € */
export const notgroschenBetrag = (a: Pick<EinstiegAngaben, 'ausgaben'>): number => Math.round((3 * monatsAusgaben(a)) / 500) * 500;

/** Expenses per month; vacation counts with one twelfth */
export function monatsAusgaben(a: Pick<EinstiegAngaben, 'ausgaben'>): number {
	return AUSGABEN.reduce((s, x) => s + (a.ausgaben[x.k] || 0) / ('jaehrlich' in x ? 12 : 1), 0);
}

/** Income per month: salaries (both if there are two) and other income */
export function monatsEinnahmen(a: Pick<EinstiegAngaben, 'zuZweit' | 'personen' | 'weitere'>): number {
	return a.personen[0].netto + (a.zuZweit ? a.personen[1].netto : 0) + a.weitere;
}

const zahl = (s: string | undefined, d = 0) => parseNum(s ?? '') ?? d;
const ja = (s: string | undefined) => s === '1';

/** Reads the inputs (all text, as typed); empty fields are 0 or the suggestion */
export function einstiegAngaben(roh: Record<string, string>): EinstiegAngaben {
	const person = (i: 1 | 2): EinstiegPerson => ({
		name: (roh[`p${i}Name`] ?? '').trim().slice(0, 40),
		geburt: validYm(roh[`p${i}Geburt`]) ? roh[`p${i}Geburt`] : '',
		netto: Math.max(0, zahl(roh[`p${i}Netto`])),
		rentenalter: Math.min(75, Math.max(55, Math.round(zahl(roh[`p${i}Alter`], RENTE_ALTER)))),
		rente: Math.max(0, zahl(roh[`p${i}Rente`])),
	});
	const ziele: EinstiegZiel[] = [];
	for (const i of [1, 2]) {
		const betrag = zahl(roh[`z${i}Betrag`]);
		const monat = roh[`z${i}Monat`];
		// "wird dann ausgegeben" is preselected: empty means deselected
		if (betrag > 0 && validYm(monat)) ziele.push({ name: (roh[`z${i}Name`] ?? '').trim() || t`Ziel ${i}`, betrag, monat, weg: roh[`z${i}Weg`] !== '' });
	}
	return {
		zuZweit: ja(roh.zuZweit),
		personen: [person(1), person(2)],
		spar: zahl(roh.spar),
		zins: zahl(roh.zins, 2),
		depot: ja(roh.depot) ? { start: Math.max(0, zahl(roh.depotStart)), rendite: zahl(roh.depotRendite, 5), anteil: Math.min(100, Math.max(0, zahl(roh.depotAnteil, 50))) } : null,
		steigerung: zahl(roh.steigerung, 2),
		weitere: Math.max(0, zahl(roh.weitere)),
		ausgaben: Object.fromEntries(AUSGABEN.map((x) => [x.k, Math.max(0, zahl(roh[`a_${x.k}`]))])) as Record<AusgabeKey, number>,
		notgroschen: roh.notgroschen !== '',
		ziele,
	};
}

/** What is missing in a goal, as a sentence (null if it fits or is empty) */
export function zielFehler(roh: Record<string, string>, i: 1 | 2): string | null {
	const betrag = roh[`z${i}Betrag`]?.trim(),
		name = roh[`z${i}Name`]?.trim(),
		monat = roh[`z${i}Monat`];
	if (!betrag && !name) return null;
	if (!(zahl(betrag) > 0)) return t`Ziel ${i}: Bitte einen Betrag eintragen.`;
	if (!validYm(monat)) return t`Ziel ${i}: Bitte den Monat wählen.`;
	return null;
}

/** Builds a plan from the answers; it starts in the current month (`heute`) */
export function einstiegPlan(a: EinstiegAngaben, heute: number, id: () => string = uid): FinanzDaten {
	const start = idxToYm(heute);
	const pers = a.zuZweit ? [0, 1] : [0];
	const namen = pers.map((i) => a.personen[i].name || t`Person ${i + 1}`);
	const mitGeburt = pers.some((i) => a.personen[i].geburt);
	const grund = { ...defaultGrund(), startkapital: a.spar, startmonat: start, rendite: a.zins, inflation: 2, jahre: 30, bisLebensende: mitGeburt };
	const posten: Posten[] = [];
	const p = (x: Partial<Posten> & Pick<Posten, 'art' | 'name' | 'betrag' | 'kategorie'>): Posten => ({ id: id(), rhythmus: 1, start, ende: null, steigerung: 0, wieInflation: false, konto: '', person: '', notiz: '', aktiv: true, ...x });
	pers.forEach((i, n) => {
		const x = a.personen[i];
		 
		if (x.netto > 0) posten.push(p({ art: 'einnahme', name: t`Gehalt ${namen[n]}`, betrag: x.netto, kategorie: 'Gehalt', steigerung: a.steigerung, person: String(i + 1) as Posten['person'] }));
	});
	 
	if (a.weitere > 0) posten.push(p({ art: 'einnahme', name: t`Weitere Einnahmen`, betrag: a.weitere, kategorie: 'Nebeneinkommen' }));
	for (const x of AUSGABEN) {
		const betrag = a.ausgaben[x.k];
		if (!(betrag > 0)) continue;
		// Vacation once a year in July, from the next July on
		const jaehrlich = 'jaehrlich' in x;
		const juli = heute - (heute % 12) + 6 + (heute % 12 > 6 ? 12 : 0);
		posten.push(p({ art: 'ausgabe', name: x.name, betrag, kategorie: x.kategorie, wieInflation: true, rhythmus: jaehrlich ? 12 : 1, start: jaehrlich ? idxToYm(juli) : start }));
	}

	const etappen: Etappe[] = [];
	const notgroschen = a.notgroschen ? notgroschenBetrag(a) : 0;
	let depot: Depot | undefined;
	if (a.depot) {
		depot = { start: a.depot.start, rendite: a.depot.rendite, plaene: [{ id: id(), von: start, bis: null, anteil: a.depot.anteil }] };
		// With an investment account the emergency fund keeps money in savings instead of standing as a goal
		if (notgroschen > 0) depot.notgroschen = notgroschen;
	} else if (notgroschen > 0) etappen.push({ id: id(), name: t`Notgroschen`, betrag: notgroschen, monat: idxToYm(heute + 12), entnahme: false, notiz: '' });
	for (const z of a.ziele) etappen.push({ id: id(), name: z.name, betrag: z.betrag, monat: z.monat, entnahme: z.weg, notiz: '' });

	const rente = defaultRente();
	pers.forEach((i) => {
		rente.alter[i] = a.personen[i].rentenalter;
		rente.netto[i] = a.personen[i].rente;
	});
	// The pension from the pension statement applies at standard retirement age; the plan calculates deductions
	if (pers.some((i) => a.personen[i].rente > 0 && a.personen[i].geburt)) rente.gesetzlich = [0, 1].map((i) => pers.includes(i) && a.personen[i].rente > 0 && !!a.personen[i].geburt);

	// Taxes on interest and gains from the start (tax allowance per person), can be switched off in the basics
	const sz: Szenario = { id: id(), name: t`Basis`, farbe: 0, grund, posten, etappen, monate: {}, rente, ...(depot ? { depot } : {}), steuer: steuerStandard(pers.length) };
	const data: FinanzDaten = {
		 
		app: 'Finanzplan',
		version: 1,
		geaendert: new Date().toISOString(),
		aktivesSzenario: sz.id,
		personen: [namen[0], a.zuZweit ? namen[1] : t`Person 2`],
		szenarien: [sz],
		ist: {},
		ruecklagen: { buchungen: [] },
		...(mitGeburt ? { rente: { personen: [0, 1].map((i) => ({ geburt: pers.includes(i) && a.personen[i].geburt ? a.personen[i].geburt : null, bis: RENTE_BIS })) } } : {}),
	};
	return normalize(data);
}

export interface EinstiegVorschau {
	uebrig: number;
	/** Capital at the end of the plan and after ten years */
	endeMi: number;
	ende: number;
	in10: { mi: number; v: number } | null;
}

/** What the plan makes of the answers: left over per month, capital in ten years and at the end */
export function einstiegVorschau(a: EinstiegAngaben, heute: number): EinstiegVorschau {
	const d = einstiegPlan(a, heute);
	const sim = simulate(d.szenarien[0], d.ist, d.ruecklagen.buchungen, d.rente, { light: true, istDepot: d.istDepot });
	const rows = sim.rows.slice(0, sim.n);
	const r10 = rows[119];
	return { uebrig: monatsEinnahmen(a) - monatsAusgaben(a), endeMi: rows[rows.length - 1].mi, ende: rows[rows.length - 1].saldo, in10: r10 && rows.length > 120 ? { mi: r10.mi, v: r10.saldo } : null };
}

/** „In zehn Jahren (Dezember 2036) etwa 84.000 €, am Ende des Plans (Mai 2071) 312.000 €.“ */
export function vorschauSatz(v: EinstiegVorschau, eur: (x: number) => string): string {
	const monat = monthLong(v.endeMi), ende = eur(v.ende);
	return v.in10 ? t`Kapital in zehn Jahren (${monthLong(v.in10.mi)}) etwa ${eur(v.in10.v)}, am Ende des Plans (${monat}) ${ende}.` : t`Kapital am Ende des Plans (${monat}) ${ende}.`;
}

/** Birth month from the age today (for inputs like "38 Jahre"), in the current month */
export const geburtAusAlter = (alter: number, heute: number): string => idxToYm(heute - alter * 12);
export const alterAus = (geburt: string, heute: number): number | null => (validYm(geburt) ? Math.floor((heute - ymToIdx(geburt)) / 12) : null);
