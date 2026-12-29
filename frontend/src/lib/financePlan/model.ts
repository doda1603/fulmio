/**
 * Finance plan: data model. A plan has up to eight scenarios with basic settings, items (income
 * and expenses), goals, monthly corrections and retirement; shared by all scenarios are the
 * actual balances, the bookings in the reserves account, and birth month and life expectancy per person.
 * `normalize` brings any version (import, older releases, server) into exactly this form.
 */
import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';
import { clamp, idxToYm, nowIdx, uid, yearOf, ymToIdx } from './format';

export type Art = 'einnahme' | 'ausgabe';
export type PersonNr = '' | '1' | '2';

export interface Grund {
	startkapital: number;
	startmonat: string;
	jahre: number;
	bisLebensende: boolean;
	pauschal: number;
	pauschalSteigerung: number;
	rendite: number;
	inflation: number;
	istAnpassen: boolean;
}

export interface Posten {
	id: string;
	art: Art;
	name: string;
	betrag: number;
	/** months between two payments, 0 = one-time */
	rhythmus: number;
	start: string;
	ende: string | null;
	steigerung: number;
	wieInflation: boolean;
	kategorie: string;
	konto: string;
	person: PersonNr;
	notiz: string;
	aktiv: boolean;
}

export interface Etappe {
	id: string;
	name: string;
	betrag: number;
	monat: string;
	entnahme: boolean;
	notiz: string;
	/** Retirement as the first, automatic goal */
	auto?: boolean;
}

/** Retirement per scenario. ausgaben: null = as in the planning, rendite: null = as in the basic settings */
export interface RenteSz {
	alter: number[];
	netto: number[];
	ausgaben: number | null;
	rendite: number | null;
	reserve: number;
	/** per person: statutory pension. netto is then the pension at the standard retirement age, the plan
	    calculates deductions and supplements (gesetzlicheRente.ts). Optional like the two below, missing as long as
	    nothing is set */
	gesetzlich?: boolean[];
	/** per person: of it already earned (net, today's money), 0 = unknown */
	erreicht?: number[];
	/** per person: 45 contribution years, no deduction from the age for the especially long-term insured */
	lang45?: boolean[];
}

export interface MonatsEintrag {
	korrektur: number;
	notiz: string;
	/** fixed amount into the investment account in this month instead of the share (0 = nothing, minus = from the investment account to the savings account) */
	depot?: number;
}

/** Period in which a share of the savings rate goes into the investment account */
export interface DepotPlan {
	id: string;
	von: string;
	/** last month, null = open-ended */
	bis: string | null;
	/** share of the savings rate in % */
	anteil: number;
}

/**
 * Investment account next to the savings account (instant-access). Every month a share of the savings rate (what
 * goes to the savings account according to "Überweisungen") goes into the investment account, depending on the
 * period. If the savings account is not enough, the rest comes from the investment account. Calculated in simulate.ts.
 */
export interface Depot {
	/** balance at the start of the plan */
	start: number;
	/** expected return per year in % (before taxes, inflation not deducted) */
	rendite: number;
	plaene: DepotPlan[];
	/** Emergency fund in today's money: this much stays on the savings account, only what is above it goes into the
	    investment account according to the share. Optional, missing without an amount (simulate.ts) */
	notgroschen?: number;
	/** "Sparkonto nicht antasten": if money is missing, the investment account is sold first, the savings account only
	    drops once the investment account is empty. Optional, missing without the checkbox */
	halten?: boolean;
	/** Volatility of the investment account per year in % for the range. Missing: SCHWANKUNG_STANDARD, 0: no range */
	schwankung?: number;
}

/** Volatility of an investment account without its own value: roughly a world equity ETF */
export const SCHWANKUNG_STANDARD = 15;

/**
 * Taxes on interest and investment gains. Interest on the savings account is taxed once the year's tax allowance
 * is used up, gains in the investment account only on sale. Calculated in simulate.ts.
 */
export interface Steuer {
	/** tax rate in %: 25 % flat withholding tax plus solidarity surcharge, a little more with church tax */
	satz: number;
	/** saver's tax allowance per year, for everyone together */
	frei: number;
	/** tax-free part of the investment gains in % (partial exemption, equity funds 30) */
	teilfrei: number;
}

/**
 * Loan (annuity loan) per scenario. At the end of month `start` you owe `betrag`
 * (for a running loan: the remaining debt on that day), from the month after that `rate` is paid
 * every month until it is paid off. Calculated in kredit.ts.
 */
export interface Kredit {
	id: string;
	name: string;
	betrag: number;
	/** nominal interest rate per year in % */
	zins: number;
	/** monthly installment of interest and repayment */
	rate: number;
	start: string;
	/** the payout goes to the savings account (otherwise it goes straight into a purchase) */
	aufsKonto: boolean;
	/** extra repayment per year, each time in the month of the payout, from savings */
	sonder: number;
	/** final payment (balloon payment) from savings and the month it is due; both are missing if there is none */
	schluss?: number;
	schlussMonat?: string;
	/** end of the fixed-interest period (month). After it the follow-up rate applies, without one the plan carries on with the previous one */
	zinsbindung: string | null;
	/** Follow-up financing: nominal rate after the fixed-interest period and optionally a new installment (missing:
	    installment stays).
	    Both are missing without a follow-up rate, the installment is also missing if it stays (kredit.ts) */
	anschlussZins?: number;
	anschlussRate?: number;
	/** which account the installment comes from (Überweisungen tab) */
	konto: string;
	notiz: string;
	aktiv: boolean;
}

/**
 * Asset per scenario (property, car, jewelry). Counts from the end of `monat` with `wert` and changes by
 * `steigerung` % every year, it does not change the money flow. Optionally a sale: in month `verkauf` the
 * value minus `kosten` % goes to the savings account, after that it no longer counts. Calculated in werte.ts.
 */
export interface Vermoegenswert {
	id: string;
	name: string;
	/** value at the end of `monat`: purchase price or current value */
	wert: number;
	monat: string;
	/** change in value per year in %, say +2 for a property, −15 for a car */
	steigerung: number;
	/** month of sale (after `monat`) and selling costs in %; both are missing without a sale */
	verkauf?: string;
	kosten?: number;
	notiz: string;
	aktiv: boolean;
}

export interface Szenario {
	id: string;
	name: string;
	farbe: number;
	grund: Grund;
	posten: Posten[];
	etappen: Etappe[];
	monate: Record<string, MonatsEintrag>;
	rente: RenteSz;
	/** loans; missing in plans that never had one (so they stay as in the original) */
	kredite?: Kredit[];
	/** assets such as a property (optional like kredite, missing without an entry) */
	werte?: Vermoegenswert[];
	/** investment account next to the savings account; missing as long as there is none */
	depot?: Depot;
	/** taxes on interest and investment gains; missing as long as the plan does not calculate them */
	steuer?: Steuer;
}

export type BuchungsArt = 'ausgabe' | 'einzahlung' | 'umbuchung';

/** Booking in the reserves account. von/nach: pot ID (= item ID), 'spar' (savings account) or '' (outside) */
export interface Buchung {
	id: string;
	art: BuchungsArt | '';
	datum: string;
	betrag: number;
	von: string;
	nach: string;
	text: string;
}

/**
 * A person's private expense from their personal money (Überweisungen tab, what there "bleibt
 * bei" them). Applies to all scenarios and is not part of the plan's calculation: the personal money is
 * already an expense there. Only shows how much of it remains free to spend (`privatGeld` in konten.ts).
 */
export interface PrivatAusgabe {
	id: string;
	person: '1' | '2';
	name: string;
	betrag: number;
	/** months between two payments (PRIVAT_RHYTHMEN), counts proportionally in every month */
	rhythmus: number;
}

/** Retirement, applies to all scenarios */
export interface RentePerson {
	geburt: string | null;
	bis: number;
}

export interface FinanzDaten {
	app: 'Finanzplan';
	version: 1;
	geaendert: string;
	aktivesSzenario: string;
	personen?: string[];
	szenarien: Szenario[];
	/** actual balance at month end: savings account (without an investment account: all the capital) */
	ist: Record<string, number>;
	/** actual balance of the investment account at month end; missing as long as none is entered */
	istDepot?: Record<string, number>;
	ruecklagen: { buchungen: Buchung[] };
	rente?: { personen: RentePerson[] };
	/** private expenses from the personal money; missing as long as nobody has entered one */
	privat?: PrivatAusgabe[];
}

/** Every scenario has its own line color, the colors `--s1` to `--s8` are in finanzplan.css */
export const MAX_SZENARIEN = 8;
/** first line color that no scenario has yet */
export const freieFarbe = (belegt: Set<number>): number => {
	for (let f = 0; f < MAX_SZENARIEN; f++) if (!belegt.has(f)) return f;
	return 0;
};
export const RHYTHMEN = [
	{ v: 1, label: t`monatlich`, adj: t`monatlich` },
	{ v: 2, label: t`alle 2 Monate`, adj: t`alle 2 Monate` },
	{ v: 3, label: t`vierteljährlich`, adj: t`vierteljährlich` },
	{ v: 6, label: t`halbjährlich`, adj: t`halbjährlich` },
	{ v: 12, label: t`jährlich`, adj: t`jährlich` },
	{ v: 0, label: t`einmalig`, adj: t`einmalig` },
];
export const rhythmusLabel = (r: number | string): string => (RHYTHMEN.find((x) => x.v === +r) || RHYTHMEN[0]).label;
/** Intervals of private expenses: they count proportionally per month, so there are no one-time ones */
export const PRIVAT_RHYTHMEN = [1, 3, 6, 12];
/* Accounts and categories are stored like this in every language, `anzeigeName` (namen.ts) shows them translated. */
/* eslint-disable lingui/no-unlocalized-strings */
export const KONTEN_STANDARD = ['Fixkostenkonto', 'Haushaltskonto', 'Rücklagenkonto', 'Sparkonto', 'Eigenes Konto'];
/** gets the rest; expenses with this account are paid from savings */
export const SPARKONTO = 'Sparkonto';
/** a person's expenses that stay with them (personal money) */
export const EIGENES_KONTO = 'Eigenes Konto';
/* Reserves account: every item with this account is a "pot". Its savings rate counts as an expense in the planning.
   What is actually paid from, paid into or moved between the pots is in data.ruecklagen.buchungen
   (applies to all scenarios, because it is real money). */
export const RUECKLAGENKONTO = 'Rücklagenkonto';
export const SPAR = 'spar';
export const istTopf = (p: Posten | null | undefined): boolean => !!p && p.art === 'ausgabe' && p.konto === RUECKLAGENKONTO;
export const buchungArt = (b: Pick<Buchung, 'von' | 'nach'>): BuchungsArt => (!b.nach ? 'ausgabe' : !b.von ? 'einzahlung' : 'umbuchung');
export const KATEGORIEN_STANDARD = ['Gehalt', 'Nebeneinkommen', 'Kapitalerträge', 'Wohnen', 'Energie', 'Lebensmittel', 'Mobilität', 'Versicherungen', 'Abos & Verträge', 'Gesundheit', 'Hund', 'Freizeit', 'Urlaub', 'Anschaffungen', 'Steuern', 'Sonstiges'];
/* eslint-enable lingui/no-unlocalized-strings */

/** longest selectable planning period in years */
export const JAHRE_MAX = 80;
export const RENTE_ALTER = 67,
	RENTE_BIS = 90;

export function defaultGrund(): Grund {
	return { startkapital: 0, startmonat: idxToYm(nowIdx()), jahre: 5, bisLebensende: false, pauschal: 0, pauschalSteigerung: 0, rendite: 0, inflation: 0, istAnpassen: false };
}
export function defaultRente(): RenteSz {
	return { alter: [RENTE_ALTER, RENTE_ALTER], netto: [0, 0], ausgaben: null, rendite: null, reserve: 0 };
}

export const num = (v: unknown, d = 0): number => {
	const n = Number(v);
	return isFinite(n) ? n : d;
};
export const validYm = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s) && +s.slice(5) >= 1 && +s.slice(5) <= 12;
export const validDatum = (s: unknown): s is string =>
	typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && validYm(s.slice(0, 7)) && +s.slice(8) >= 1 && +s.slice(8) <= 31;
export const heuteDatum = (): string => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const buchMonat = (b: Pick<Buchung, 'datum'>): number => ymToIdx(b.datum.slice(0, 7));
/** 2027-07-12 → "12. Juli 2027" (without the year: "12. Juli") */
export const datumLang = (s: string, mitJahr = true): string => {
	const [y, m, d] = s.split('-').map(Number);
	return new Date(y, m - 1, d).toLocaleDateString(locale, { day: 'numeric', month: 'long', ...(mitJahr && { year: 'numeric' }) });
};

type Loose = any;

export function normRente(r: Loose): RenteSz {
	r = r || {};
	const opt = (v: unknown): number | null => (v === null || v === undefined || v === '' || !isFinite(+(v as number)) ? null : +(v as number));
	const out: RenteSz = {
		alter: [0, 1].map((i) => clamp(Math.round(num(r.alter?.[i] ?? RENTE_ALTER, RENTE_ALTER)), 40, 85)),
		netto: [0, 1].map((i) => Math.max(0, num(r.netto?.[i]))),
		ausgaben: opt(r.ausgaben) === null ? null : Math.max(0, opt(r.ausgaben) as number),
		rendite: opt(r.rendite),
		reserve: Math.max(0, num(r.reserve)),
	};
	return renteOptionen(out, r);
}

/** Statutory pension per person (optional): only what is set. Nothing set means: field is missing */
export function renteOptionen(out: RenteSz, r: Loose): RenteSz {
	const gesetzlich = [0, 1].map((i) => r.gesetzlich?.[i] === true);
	const erreicht = [0, 1].map((i) => Math.max(0, num(r.erreicht?.[i])));
	const lang45 = [0, 1].map((i) => r.lang45?.[i] === true);
	if (gesetzlich.some(Boolean)) out.gesetzlich = gesetzlich;
	else delete out.gesetzlich;
	if (erreicht.some((x) => x > 0)) out.erreicht = erreicht;
	else delete out.erreicht;
	if (lang45.some(Boolean)) out.lang45 = lang45;
	else delete out.lang45;
	return out;
}
export function newScenario(name: string, grund?: Partial<Grund> | null, farbe = 0): Szenario {
	return { id: uid(), name, farbe, grund: { ...defaultGrund(), ...(grund || {}) }, posten: [], etappen: [], monate: {}, rente: defaultRente() };
}
export function newData(grund?: Partial<Grund> | null): FinanzDaten {
	const sz = newScenario(t`Basis`, grund, 0);
	return { app: 'Finanzplan', version: 1, geaendert: new Date().toISOString(), aktivesSzenario: sz.id, szenarien: [sz], ist: {}, ruecklagen: { buchungen: [] } };
}

export function normKredit(k: Loose, startmonat: string): Kredit {
	const start = validYm(k.start) ? k.start : validYm(startmonat) ? startmonat : idxToYm(nowIdx());
	const schluss = Math.abs(num(k.schluss));
	// Follow-up financing only with a fixed-interest period and an entered interest rate; a new installment only if there is one
	const zinsbindung = validYm(k.zinsbindung) ? k.zinsbindung : null;
	const az = k.anschlussZins === null || k.anschlussZins === undefined || k.anschlussZins === '' ? null : num(k.anschlussZins, NaN);
	const anschluss = zinsbindung && az !== null && isFinite(az) ? { anschlussZins: Math.max(0, az), ...(num(k.anschlussRate) > 0 ? { anschlussRate: Math.abs(num(k.anschlussRate)) } : {}) } : {};
	return {
		id: k.id || uid(),
		name: String(k.name || t`Kredit`),
		betrag: Math.abs(num(k.betrag)),
		zins: Math.max(0, num(k.zins)),
		rate: Math.abs(num(k.rate)),
		start,
		aufsKonto: !!k.aufsKonto,
		sonder: Math.abs(num(k.sonder)),
		...(schluss > 0 && validYm(k.schlussMonat) && ymToIdx(k.schlussMonat) > ymToIdx(start) ? { schluss, schlussMonat: k.schlussMonat } : {}),
		zinsbindung,
		...anschluss,
		konto: String(k.konto || ''),
		notiz: String(k.notiz || ''),
		aktiv: k.aktiv !== false,
	};
}

/** Asset: sale only with a valid month after the value date, costs only with a sale */
export function normWert(w: Loose, startmonat: string): Vermoegenswert {
	const monat = validYm(w.monat) ? w.monat : validYm(startmonat) ? startmonat : idxToYm(nowIdx());
	const verkauf = validYm(w.verkauf) && ymToIdx(w.verkauf) > ymToIdx(monat) ? w.verkauf : null;
	return {
		id: w.id || uid(),
		name: String(w.name || t`Vermögenswert`),
		wert: Math.max(0, num(w.wert)),
		monat,
		steigerung: clamp(num(w.steigerung), -50, 50),
		...(verkauf ? { verkauf, kosten: clamp(num(w.kosten), 0, 50) } : {}),
		notiz: String(w.notiz || ''),
		aktiv: w.aktiv !== false,
	};
}

export function normDepot(x: Loose, startmonat: string): Depot {
	const plaene: DepotPlan[] = (Array.isArray(x.plaene) ? x.plaene : []).filter(Boolean).map((p: Loose): DepotPlan => {
		const von = validYm(p.von) ? p.von : validYm(startmonat) ? startmonat : idxToYm(nowIdx());
		const bis = validYm(p.bis) && ymToIdx(p.bis) >= ymToIdx(von) ? p.bis : null;
		return { id: p.id || uid(), von, bis, anteil: clamp(num(p.anteil), 0, 100) };
	});
	const notgroschen = Math.max(0, num(x.notgroschen));
	const schwankung = x.schwankung === null || x.schwankung === undefined || x.schwankung === '' ? null : num(x.schwankung, NaN);
	return {
		start: Math.max(0, num(x.start)),
		rendite: num(x.rendite),
		plaene,
		...(notgroschen > 0 ? { notgroschen } : {}),
		...(x.halten === true ? { halten: true } : {}),
		...(schwankung !== null && isFinite(schwankung) ? { schwankung: clamp(schwankung, 0, 60) } : {}),
	};
}

/** Flat withholding tax with solidarity surcharge, 1,000 € saver's allowance per person, partial exemption for equity funds */
export const steuerStandard = (personen: number): Steuer => ({ satz: 26.375, frei: 1000 * Math.max(1, personen), teilfrei: 30 });
export const normSteuer = (x: Loose): Steuer => ({ satz: clamp(num(x.satz), 0, 60), frei: Math.max(0, num(x.frei)), teilfrei: clamp(num(x.teilfrei), 0, 100) });

export const normPrivat = (x: Loose): PrivatAusgabe => ({
	id: x.id || uid(),
	person: String(x.person) === '2' ? '2' : '1',
	name: String(x.name || t`Ohne Namen`),
	betrag: Math.abs(num(x.betrag)),
	rhythmus: PRIVAT_RHYTHMEN.includes(+x.rhythmus) ? +x.rhythmus : 1,
});

const istWerte = (o: Loose): Record<string, number> => {
	const out: Record<string, number> = {};
	for (const [k, v] of Object.entries((o || {}) as Record<string, Loose>)) if (validYm(k) && v !== null && v !== '' && isFinite(+v)) out[k] = +v;
	return out;
};

/** Bring data from a file/import into a clean, complete form */
export function normalize(d: Loose): FinanzDaten {
	if (!d || !Array.isArray(d.szenarien) || !d.szenarien.length) throw new Error(t`Die Datei enthält keine Finanzplan-Daten.`);
	// Key order as before (ruecklagen and rente are added further down), so that an exported
	// daten.js looks the same
	const out = { app: 'Finanzplan', version: 1, geaendert: d.geaendert || new Date().toISOString(), aktivesSzenario: d.aktivesSzenario, szenarien: [], ist: {} } as unknown as FinanzDaten;
	if (Array.isArray(d.personen)) out.personen = [0, 1].map((i) => String(d.personen[i] || t`Person ${i + 1}`).slice(0, 40));
	const used = new Set<number>();
	d.szenarien.slice(0, MAX_SZENARIEN).forEach((s: Loose, i: number) => {
		const g = { ...defaultGrund(), ...(s.grund || {}) };
		const farbe: number = Number.isInteger(s.farbe) && s.farbe >= 0 && s.farbe < MAX_SZENARIEN && !used.has(s.farbe) ? s.farbe : freieFarbe(used);
		used.add(farbe);
		out.szenarien.push({
			id: s.id || uid(),
			name: String(s.name || t`Szenario ${i + 1}`),
			farbe,
			grund: {
				startkapital: num(g.startkapital),
				startmonat: validYm(g.startmonat) ? g.startmonat : idxToYm(nowIdx()),
				jahre: clamp(Math.round(num(g.jahre, 5)), 1, JAHRE_MAX),
				bisLebensende: !!g.bisLebensende,
				pauschal: num(g.pauschal),
				pauschalSteigerung: num(g.pauschalSteigerung),
				rendite: num(g.rendite),
				inflation: num(g.inflation),
				istAnpassen: !!g.istAnpassen,
			},
			posten: (s.posten || []).filter(Boolean).map((p: Loose): Posten => {
				// Account: its own field. Older versions had it as "Konto: X." at the start of the note.
				let konto = String(p.konto || '').trim(),
					notiz = String(p.notiz || '');
				const mk = notiz.match(/^Konto:\s*([^.\n]+)\.\s*/);
				if (mk) {
					if (!konto) konto = mk[1].trim();
					notiz = notiz.slice(mk[0].length);
				}
				return {
					id: p.id || uid(),
					art: p.art === 'einnahme' ? 'einnahme' : 'ausgabe',
					name: String(p.name || t`Ohne Namen`),
					betrag: Math.abs(num(p.betrag)),
					rhythmus: [0, 1, 2, 3, 6, 12].includes(+p.rhythmus) ? +p.rhythmus : 1,
					start: validYm(p.start) ? p.start : g.startmonat,
					ende: validYm(p.ende) ? p.ende : null,
					steigerung: num(p.steigerung),
					wieInflation: !!p.wieInflation,
					kategorie: String(p.kategorie || ''),
					konto,
					person: ['1', '2'].includes(String(p.person)) ? (String(p.person) as PersonNr) : '',
					notiz,
					aktiv: p.aktiv !== false,
				};
			}),
			etappen: (s.etappen || []).filter(Boolean).map((e: Loose): Etappe => ({
				id: e.id || uid(),
				name: String(e.name || t`Etappe`),
				betrag: Math.abs(num(e.betrag)),
				monat: validYm(e.monat) ? e.monat : g.startmonat,
				entnahme: !!e.entnahme,
				notiz: String(e.notiz || ''),
			})),
			rente: normRente(s.rente),
			monate: Object.fromEntries(
				Object.entries((s.monate || {}) as Record<string, Loose>)
					.filter(([k]) => validYm(k))
					.map(([k, v]) => {
						const e: MonatsEintrag = { korrektur: num(v && v.korrektur), notiz: String((v && v.notiz) || '') };
						if (v && v.depot !== null && v.depot !== undefined && v.depot !== '' && isFinite(+v.depot)) e.depot = +v.depot;
						return [k, e];
					}),
			),
			...(Array.isArray(s.kredite) ? { kredite: s.kredite.filter(Boolean).map((k: Loose) => normKredit(k, g.startmonat)) } : {}),
			...(Array.isArray(s.werte) ? { werte: s.werte.filter(Boolean).map((w: Loose) => normWert(w, g.startmonat)) } : {}),
			...(s.depot && typeof s.depot === 'object' ? { depot: normDepot(s.depot, g.startmonat) } : {}),
			...(s.steuer && typeof s.steuer === 'object' ? { steuer: normSteuer(s.steuer) } : {}),
		});
	});
	out.ist = istWerte(d.ist);
	if (d.istDepot && typeof d.istDepot === 'object') out.istDepot = istWerte(d.istDepot);
	// Reserves account: expenses, deposits and transfers between pots
	const rl: Loose[] = d.ruecklagen && Array.isArray(d.ruecklagen.buchungen) ? d.ruecklagen.buchungen : [];
	out.ruecklagen = {
		buchungen: rl
			.filter(Boolean)
			.map((b) => {
				const x: Buchung = {
					id: b.id || uid(),
					art: '',
					datum: validDatum(b.datum) ? b.datum : heuteDatum(),
					betrag: Math.round(Math.abs(num(b.betrag)) * 100) / 100,
					von: String(b.von || ''),
					nach: String(b.nach || ''),
					text: String(b.text || ''),
				};
				x.art = buchungArt(x);
				return x;
			})
			.filter((b) => b.betrag > 0 && b.von !== b.nach && (b.von || b.nach) && !(b.von === SPAR && !b.nach) && !(b.nach === SPAR && !b.von)),
	};
	// Retirement: birth month and life expectancy per person
	if (d.rente && Array.isArray(d.rente.personen)) {
		out.rente = {
			personen: [0, 1].map((i) => {
				const p = d.rente.personen[i] || {};
				return { geburt: validYm(p.geburt) ? p.geburt : null, bis: clamp(Math.round(num(p.bis ?? RENTE_BIS, RENTE_BIS)), 50, 115) };
			}),
		};
	}
	if (Array.isArray(d.privat)) out.privat = d.privat.filter((x: Loose) => x && typeof x === 'object').map(normPrivat);
	if (!out.szenarien.some((s) => s.id === out.aktivesSzenario)) out.aktivesSzenario = out.szenarien[0].id;
	return out;
}

/** A plan for trying things out, starting next month. The items are deliberately not normalized, as before. */
export function beispielDaten(): FinanzDaten {
	const s = nowIdx() + 1; // next month
	const m = (o: number) => idxToYm(s + o);
	const y0 = yearOf(s);
	const jm = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
	const d = newData({ startkapital: 12000, startmonat: m(0), jahre: 5, rendite: 2, inflation: 2 });
	const sz = d.szenarien[0];
	const P = (art: Art, name: string, betrag: number, rhythmus: number, start: string, extra: Record<string, unknown> = {}) =>
		sz.posten.push({ id: uid(), art, name, betrag, rhythmus, start, ende: null, steigerung: 0, kategorie: '', notiz: '', aktiv: true, ...extra } as unknown as Posten);
	P('einnahme', t`Gehalt (netto)`, 3900, 1, m(0), { steigerung: 2, kategorie: 'Gehalt' });
	P('einnahme', t`Nebenprojekt`, 400, 1, m(3), { ende: m(23), kategorie: 'Nebeneinkommen', notiz: t`Läuft voraussichtlich zwei Jahre.` });
	P('einnahme', t`Weihnachtsgeld`, 1800, 12, jm(y0, 11), { kategorie: 'Gehalt' });
	P('ausgabe', t`Miete`, 1150, 1, m(0), { steigerung: 2, kategorie: 'Wohnen' });
	P('ausgabe', t`Strom und Heizung`, 210, 1, m(0), { steigerung: 3, kategorie: 'Energie' });
	P('ausgabe', t`Lebensmittel`, 650, 1, m(0), { steigerung: 2, kategorie: 'Lebensmittel' });
	P('ausgabe', t`Auto (Rate und Laden)`, 520, 1, m(0), { ende: m(41), kategorie: 'Mobilität' });
	P('ausgabe', t`Versicherungen`, 160, 1, m(0), { kategorie: 'Versicherungen' });
	P('ausgabe', t`Handy und Internet`, 85, 1, m(0), { kategorie: 'Abos & Verträge' });
	P('ausgabe', t`Hund (Futter, Tierarzt)`, 140, 1, m(0), { kategorie: 'Hund' });
	P('ausgabe', t`Freizeit und Ausgehen`, 300, 1, m(0), { kategorie: 'Freizeit' });
	P('ausgabe', t`Kfz-Versicherung`, 690, 12, jm(y0 + (s % 12 === 0 ? 0 : 1), 1), { kategorie: 'Mobilität' });
	P('ausgabe', t`Sommerurlaub`, 2800, 12, jm(y0 + (s % 12 > 6 ? 1 : 0), 7), { steigerung: 3, kategorie: 'Urlaub' });
	P('ausgabe', t`E-Bike`, 3200, 0, m(3), { kategorie: 'Anschaffungen' });
	P('einnahme', t`Steuererstattung`, 1100, 0, m(7), { kategorie: 'Steuern' });
	P('ausgabe', t`Neue Küche`, 6500, 0, m(14), { kategorie: 'Anschaffungen' });
	sz.etappen.push({ id: uid(), name: t`Notgroschen`, betrag: 15000, monat: m(8), entnahme: false, notiz: t`Drei Monatsausgaben als Reserve.` });
	sz.etappen.push({ id: uid(), name: t`Anzahlung neues Auto`, betrag: 20000, monat: m(29), entnahme: true, notiz: '' });
	sz.etappen.push({ id: uid(), name: t`Eigenkapital Immobilie`, betrag: 60000, monat: m(59), entnahme: false, notiz: '' });
	return d;
}

/** The active scenario (the first one if it is missing) */
export const aktivesSzenario = (d: FinanzDaten): Szenario => d.szenarien.find((s) => s.id === d.aktivesSzenario) || d.szenarien[0];
