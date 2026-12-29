/**
 * Finance plan: calculation month by month, goals and retirement. Taken over from the
 * standalone finance plan app, calculation unchanged (reference values in financePlan.test.ts).
 */
import { t } from '@lingui/core/macro';
import { clamp, idxToYm, monthLong, nowIdx, yearOf, ymToIdx } from './format';
import { defaultRente, SCHWANKUNG_STANDARD, SPAR, SPARKONTO, validYm, type Art, type Buchung, type Depot, type Etappe, type FinanzDaten, type Posten, type RentePerson, type RenteSz, type Szenario } from './model';
import { gesetzlicheRente, type GesetzlichErgebnis } from './gesetzlicheRente';
import { kreditPlan } from './kredit';
import { verkaufVon, wertAm } from './werte';

export interface RentePlanPerson {
	w: number;
	geb: number;
	alter: number;
	bis: number;
	/** first retirement month (month after the birthday) */
	ab: number;
	/** last month the money should last for */
	ende: number;
	/** as entered; for a statutory pension the amount at the standard retirement age */
	netto: number;
	/** first month with a pension: ab, for a statutory pension at 63 at the earliest */
	renteAb: number;
	/** pension paid from renteAb (net, today's money): netto, for a statutory pension with deduction or supplement */
	rente: number;
	/** only for a statutory pension: deduction, supplement, missing contributions */
	gesetzlich?: GesetzlichErgebnis;
}

export interface RentePlan {
	pers: RentePlanPerson[];
	byW: Record<string, RentePlanPerson>;
	beginn: number;
	ende: number;
	ausgaben: number | null;
	rendite: number | null;
	reserve: number;
}

export interface SimItem {
	id: string;
	name: string;
	art: Art;
	betrag: number;
	r: number;
	person?: string;
	auto?: boolean;
}

export interface SimRow {
	k: number;
	mi: number;
	mk: string;
	ein: number;
	aus: number;
	pausch: number;
	korr: number;
	umb: number;
	entnahme: number;
	zins: number;
	regulaer: number;
	zu: number;
	ab: number;
	ruhe: boolean;
	ueberschuss: number;
	vor: number;
	saldo: number;
	real: number;
	/** actual balance of the capital (savings and investment account together), null without an entry. If only one of the
	    two is entered, the other comes from the plan from the last actual balance before it */
	ist: number | null;
	/** entered actual balance of the savings account or the investment account */
	istSpar: number | null;
	istDepot: number | null;
	/** balance of savings account and investment account at month end (without an investment account: spar = saldo, depot = 0) */
	spar: number;
	depot: number;
	/** from the savings account into the investment account (minus: from the investment account to the savings account) */
	depotZu: number;
	/** sold from the investment account because the savings account would otherwise be negative (with "Sparkonto nicht antasten": below the previous month's balance) */
	depotVerkauf: number;
	/** share of the savings rate in % that goes into the investment account according to the period, and the month's own amount (null without) */
	depotAnteil: number;
	depotFest: number | null;
	/** what goes to the savings account according to the transfers (income without loan payout, minus expenses that are not paid from the savings account) */
	sparrate: number;
	/** payout of loans to the savings account in this month (included in `ein`, but not a surplus from work or pension) */
	kreditEin: number;
	/** part of this payout that pays final payments in the same month: the two cancel out, the surplus stays the same */
	umgeschuldet: number;
	items: SimItem[];
	cats: Record<string, number>;
	catsIn: Record<string, number>;
	notiz: string;
	etappen: Etappe[];
	/** remaining debt of all loans at month end */
	schuld: number;
	/** value of all assets at month end (0 without); does not count toward capital, only toward total wealth */
	werte: number;
	/** taxes on interest and sold investment shares in this month (0 without taxes in the scenario) */
	steuer: number;
	/** only with taxes: what of the investment account was paid in, and the rest of the tax allowance for this year */
	kauf: number;
	frei: number;
}

export interface Sim {
	start: number;
	n: number;
	rows: SimRow[];
	horizon: SimRow[];
	sz: Szenario;
	/** capital at the start of the plan: savings and investment account */
	startkapital: number;
	/** investment account at the start of the plan (0 without one) */
	depotStart: number;
	rM: number;
	/** monthly return in retirement; with an investment account a blend of savings and investment account at the start of
	    retirement, for information only (with an investment account renteRechnen calculates month by month like simulate) */
	rM2: number;
	/** monthly returns simulate calculates with (for monatsSchritt) */
	saetze: Saetze;
	iM: number;
	/** remaining debt of all loans at the end of the month before the plan starts */
	schuldStart: number;
	/** value of all assets at the end of the month before the plan starts */
	werteStart: number;
	/** month whose money is "today's money" (pension, purchasing power, reserve); the reference is its beginning */
	heute: number;
	rp: RentePlan | null;
	/** only for a calculation in today's money (heutigesGeld.ts): the one with the amounts that actually flow */
	nominal?: Sim;
}

export interface SimOptions {
	/** shifts the start of retirement by months, the same for all or per person */
	shift?: number | ((w: number) => number);
	/** omits the single items (for the search for the earliest start of retirement) */
	light?: boolean;
	/** name of a person (1 or 2) for the automatic pension items */
	personName?: (w: number) => string;
	/** month for "today's money", otherwise the current one. The original app took the start of the plan. */
	heute?: number;
	/** actual balances of the investment account (data.istDepot) */
	istDepot?: Record<string, number> | null;
	/** pension always from the start of retirement and as high as entered, without deduction (for the search for the earliest start of retirement) */
	renteVoll?: boolean;
}

/** Share of the savings rate in % that goes into the investment account in month `mi`: with several periods the one starting later applies */
export function depotAnteil(dp: Depot, mi: number): number {
	let a = 0,
		von = -Infinity;
	for (const p of dp.plaene) {
		const v = ymToIdx(p.von);
		if (mi >= v && mi <= (p.bis ? ymToIdx(p.bis) : Infinity) && v >= von) {
			a = +p.anteil || 0;
			von = v;
		}
	}
	return a;
}

const monatsRendite = (pa: number) => (pa ? Math.pow(1 + pa / 100, 1 / 12) - 1 : 0);

/** What should go into the investment account in a month: an own amount for the month (`fest`), otherwise the share (%) of a positive savings rate */
export function depotWunsch(fest: number | null, anteil: number, sparrate: number): number {
	if (fest !== null) return fest;
	return sparrate > 0 ? (sparrate * anteil) / 100 : 0;
}

/**
 * Emergency fund in month `mi`, in money of that time (entered in today's money). 0 without investment account or amount.
 * Applies only to the share of the savings rate: an own amount under "Monat für Monat" goes into the investment
 * account anyway.
 */
export const notgroschenAm = (sim: Pick<Sim, 'sz' | 'iM' | 'heute'>, mi: number): number =>
	sim.sz.depot?.notgroschen ? sim.sz.depot.notgroschen * teuerung(sim, mi) : 0;

/**
 * Rebalancing at month end, after surplus and interest: only what is on the savings account above the emergency
 * fund (`boden`) goes into the investment account, a minus takes money back from it. If the savings account then
 * falls below `halten`, the investment account is sold: without "Sparkonto nicht antasten" that is 0 (only when
 * negative), with it the previous month's balance. Then nothing goes into the investment account either that would
 * take it below that. The emergency fund alone is not maintained by selling, the savings rate fills it up again.
 */
export function depotUmschichten(bal: number, dep: number, wunsch: number, boden = 0, halten = 0): { bal: number; dep: number; depotZu: number; depotVerkauf: number } {
	let depotZu = 0,
		depotVerkauf = 0;
	if (wunsch > 0) depotZu = Math.min(wunsch, Math.max(0, bal - Math.max(boden, halten)));
	else if (wunsch < 0) depotZu = -Math.min(-wunsch, Math.max(0, dep));
	bal -= depotZu;
	dep += depotZu;
	if (bal < halten && dep > 0) {
		depotVerkauf = Math.min(halten - bal, dep);
		bal += depotVerkauf;
		dep -= depotVerkauf;
	}
	return { bal, dep, depotZu, depotVerkauf };
}

/** Taxes as fractions: tax rate, tax allowance per year in € and the taxable part of the investment gains */
export interface SteuerSaetze {
	satz: number;
	frei: number;
	pflicht: number;
}

/** Monthly returns: savings account (S) and investment account (D), before and in retirement (R) */
export interface Saetze {
	s: number;
	sR: number;
	d: number;
	dR: number;
	/** null: the scenario calculates no taxes */
	steuer: SteuerSaetze | null;
}

/** Balance at month end, plus what happened in this month */
interface Stand {
	bal: number;
	dep: number;
	/** capital before the withdrawals for goals */
	vor: number;
	zins: number;
	depotZu: number;
	depotVerkauf: number;
	/** taxes in this month */
	steuer: number;
	/** paid-in part of the investment account (the rest is gain) and remaining tax allowance of the year, both only maintained with taxes */
	kauf: number;
	frei: number;
}
const stand = (bal: number, dep: number, kauf = dep, frei = 0): Stand => ({ bal, dep, vor: bal + dep, zins: 0, depotZu: 0, depotVerkauf: 0, steuer: 0, kauf, frei });

/** Taxes a return, first against the year's tax allowance. Returns the tax */
function versteuern(s: Stand, st: SteuerSaetze, ertrag: number): number {
	const frei = Math.min(s.frei, ertrag);
	s.frei -= frei;
	const steuer = (ertrag - frei) * st.satz;
	s.steuer += steuer;
	return steuer;
}

/** Taxable part of 1 € from the investment account. Paid-in money and gain leave in the same proportion (average price) */
const gewinnAnteil = (s: Stand, st: SteuerSaetze): number => (s.dep > 0 ? Math.max(0, 1 - s.kauf / s.dep) * st.pflicht : 0);

/** Sells shares for `brutto` and returns what reaches the savings account after taxes */
function verkaufen(s: Stand, st: SteuerSaetze, brutto: number): number {
	const steuer = versteuern(s, st, brutto * gewinnAnteil(s, st));
	s.kauf -= (s.kauf * brutto) / s.dep;
	s.dep -= brutto;
	return brutto - steuer;
}

/** This much has to be sold for `netto` to arrive after taxes (at most the whole investment account) */
function bruttoFuer(s: Stand, st: SteuerSaetze, netto: number): number {
	const q = gewinnAnteil(s, st);
	return Math.min(s.dep, q * netto <= s.frei ? netto : (netto - st.satz * s.frei) / (1 - st.satz * q));
}

/** Like depotUmschichten, except that taxes come off when selling: then more is sold for the same gap */
function umschichtenMitSteuer(s: Stand, st: SteuerSaetze, wunsch: number, boden: number, halten: number): void {
	s.depotZu = s.depotVerkauf = 0;
	if (wunsch > 0) {
		s.depotZu = Math.min(wunsch, Math.max(0, s.bal - Math.max(boden, halten)));
		s.bal -= s.depotZu;
		s.dep += s.depotZu;
		s.kauf += s.depotZu;
	} else if (wunsch < 0 && s.dep > 0) {
		const brutto = Math.min(-wunsch, s.dep);
		s.depotZu = -brutto;
		s.bal += verkaufen(s, st, brutto);
	}
	if (s.bal < halten && s.dep > 0) {
		s.depotVerkauf = bruttoFuer(s, st, halten - s.bal);
		s.bal += verkaufen(s, st, s.depotVerkauf);
		if (Math.abs(s.bal - halten) < 1e-6) s.bal = halten; // rounding remainder
	}
}

/**
 * One month: interest on the previous month's balance, then surplus, withdrawals and, with an investment account, the
 * rebalancing. Shared by simulate and everything that calculates part of the plan again
 * (need in retirement, earliest start of retirement, missing amount per month), so it never deviates.
 * With taxes the allowance applies per calendar year, so it needs the month `mi`.
 * `boden`: emergency fund that stays on the savings account with the share of the savings rate (0 for an own amount
 * in the month).
 * `halten`: "Sparkonto nicht antasten", what is missing comes from the investment account until it is empty.
 */
function monatsSchritt(s: Stand, mi: number, depot: boolean, z: Saetze, ruhe: boolean, regulaer: number, entnahme: number, wunsch: number, boden = 0, halten = false): void {
	const halteAb = halten ? Math.max(0, s.bal) : 0; // previous month's balance
	const zinsS = s.bal > 0 ? s.bal * (ruhe ? z.sR : z.s) : 0;
	const zinsD = s.dep > 0 ? s.dep * (ruhe ? z.dR : z.d) : 0;
	s.zins = zinsS + zinsD;
	const st = z.steuer;
	s.steuer = 0;
	if (st) {
		if (mi % 12 === 0) s.frei = st.frei;
		const netto = zinsS - (zinsS > 0 ? versteuern(s, st, zinsS) : 0);
		s.bal += regulaer + netto - entnahme;
		if (depot) {
			s.dep += zinsD;
			umschichtenMitSteuer(s, st, wunsch, boden, halteAb);
		}
		s.vor = s.bal + s.dep + entnahme; // what would be there without the withdrawal, taxes already paid
		return;
	}
	if (!depot) {
		s.vor = s.bal + regulaer + s.zins;
		s.bal = s.vor - entnahme;
		return;
	}
	s.vor = s.bal + s.dep + regulaer + s.zins;
	const u = depotUmschichten(s.bal + regulaer + zinsS - entnahme, s.dep + zinsD, wunsch, boden, halteAb);
	s.bal = u.bal;
	s.dep = u.dep;
	s.depotZu = u.depotZu;
	s.depotVerkauf = u.depotVerkauf;
}

/** Set the balance to the entered actual balances. Without an investment account in the scenario, its balance counts toward the capital */
function aufIst(s: Stand, depot: boolean, istSpar: number | null, istDepot: number | null): void {
	if (!depot) {
		if (istSpar !== null) s.bal = istDepot === null ? istSpar : istSpar + istDepot;
		return;
	}
	if (istSpar !== null) s.bal = istSpar;
	if (istDepot !== null) {
		s.kauf = s.dep > 0 ? (s.kauf * istDepot) / s.dep : istDepot; // the share of gain stays as the plan knows it
		s.dep = istDepot;
	}
}

interface Weiter {
	/** months whose cash flows apply (default: those of the plan) */
	row?: (k: number) => SimRow;
	/** this much more surplus per month, up to and including month `mehrBis` */
	mehr?: number;
	mehrBis?: number;
	/** this much more surplus in month k (a different pension, say), on top of `mehr` */
	plus?: (k: number) => number;
	/** this withdrawal does not happen */
	ohne?: { k: number; betrag: number };
	/** take over actual balances if the scenario adjusts to them */
	ist?: boolean;
	/** monthly returns for month k (range: fluctuating investment account), otherwise those of the plan */
	saetze?: (k: number) => Saetze;
	/** after every month; false stops */
	je?: (k: number, s: Stand) => boolean | void;
}

/** Carries on calculating from balance `s` at the end of month `von` to the end of `bis` with the plan's cash flows. false if `je` has stopped it */
function weiterRechnen(sim: Sim, s: Stand, von: number, bis: number, w: Weiter = {}): boolean {
	const depot = !!sim.sz.depot,
		halten = !!sim.sz.depot?.halten,
		anpassen = !!w.ist && sim.sz.grund.istAnpassen,
		mehrBis = w.mehrBis ?? -1;
	for (let k = von + 1; k <= bis; k++) {
		const r = w.row ? w.row(k) : sim.rows[k];
		const mehr = (k <= mehrBis ? w.mehr! : 0) + (w.plus ? w.plus(k) : 0);
		const entnahme = w.ohne && w.ohne.k === k ? r.entnahme - w.ohne.betrag : r.entnahme;
		const boden = depot && r.depotFest === null ? notgroschenAm(sim, r.mi) : 0;
		monatsSchritt(s, r.mi, depot, w.saetze ? w.saetze(k) : sim.saetze, r.ruhe, r.regulaer + mehr, entnahme, depot ? depotWunsch(r.depotFest, r.depotAnteil, r.sparrate + mehr) : 0, boden, halten);
		if (anpassen) aufIst(s, depot, r.istSpar, r.istDepot);
		if (w.je && w.je(k, s) === false) return false;
	}
	return true;
}

/** Balance of the plan at the end of month `k` (−1 = at the start of the plan) */
const standAm = (sim: Sim, k: number): Stand => (k < 0 ? stand(+sim.sz.grund.startkapital || 0, sim.depotStart, sim.depotStart, sim.saetze.steuer?.frei) : standAus(sim.rows[k]));
const standAus = (r: SimRow): Stand => stand(r.spar, r.depot, r.kauf, r.frei);

const istWert = (o: Record<string, unknown> | null | undefined, mk: string): number | null => {
	const v = o ? o[mk] : undefined;
	return v !== undefined && v !== null && v !== '' && isFinite(+(v as number)) ? +(v as number) : null;
};

/**
 * This much money at the end of month `mi` is worth as much as 1 € today (inflation in the basic settings).
 * "Today" is the current month, not the start of the plan: pension and expenses in retirement are in
 * today's money, for instance from the pension statement, even if the plan has been running for years.
 */
export const teuerung = (sim: Pick<Sim, 'iM' | 'heute'>, mi: number): number => Math.pow(1 + sim.iM, mi - sim.heute + 1);

/** One person in retirement, their start of retirement shifted by `um` months. `voll`: pension without deduction from the start of retirement */
function rentePerson(r: RenteSz, p: RentePerson, i: number, um: number, heute: number, voll = false): RentePlanPerson {
	const geb = ymToIdx(p.geburt!);
	const ab = geb + r.alter[i] * 12 + 1 + um;
	const netto = r.netto[i] || 0;
	const x: RentePlanPerson = { w: i + 1, geb, alter: r.alter[i], bis: p.bis, ab, ende: geb + p.bis * 12 + 11, netto, renteAb: ab, rente: netto };
	if (!voll && r.gesetzlich?.[i]) {
		const g = gesetzlicheRente({ geb, ab, netto, erreicht: r.erreicht?.[i] || 0, lang45: !!r.lang45?.[i], heute });
		Object.assign(x, { renteAb: g.renteAb, rente: g.rente, gesetzlich: g });
	}
	return x;
}

/** Retirement of a scenario as month indices. null as long as nobody has a birth month.
    `heute` is the date of the pension statement (for the pension already earned), `voll` as in rentePerson */
export function rentePlan(
	sz: Szenario,
	rg: { personen: RentePerson[] } | null | undefined,
	shift: number | ((w: number) => number) = 0,
	o: { heute?: number; voll?: boolean } = {},
): RentePlan | null {
	if (!rg || !Array.isArray(rg.personen)) return null;
	const r = sz.rente || defaultRente();
	const heute = o.heute ?? nowIdx();
	const pers: RentePlanPerson[] = [];
	rg.personen.forEach((p, i) => {
		if (!p || !validYm(p.geburt)) return;
		pers.push(rentePerson(r, p, i, typeof shift === 'function' ? shift(i + 1) : shift, heute, o.voll));
	});
	if (!pers.length) return null;
	return {
		pers,
		byW: Object.fromEntries(pers.map((x) => [String(x.w), x])),
		beginn: Math.min(...pers.map((x) => x.ab)),
		ende: Math.max(...pers.map((x) => x.ende)),
		ausgaben: r.ausgaben,
		rendite: r.rendite,
		reserve: r.reserve || 0,
	};
}

/**
 * Does an item still apply in month `mi`, or has retirement ended it? A person's regular income
 * ends with the start of their retirement (a one-time one, such as the payout of a life insurance,
 * still counts after that), everything of theirs with the end of their life. An own amount for retirement
 * replaces all regular expenses from the start of retirement.
 */
export function giltNoch(p: Pick<Posten, 'art' | 'person' | 'rhythmus'>, mi: number, rp: RentePlan | null): boolean {
	if (!rp) return true;
	const einmalig = +p.rhythmus === 0;
	const x = p.person ? rp.byW[p.person] : undefined;
	if (x && (mi > x.ende || (p.art === 'einnahme' && !einmalig && mi >= x.ab))) return false;
	return einmalig || p.art !== 'ausgabe' || rp.ausgaben === null || mi < rp.beginn;
}

/** An item rises every twelve months: factor for a payment in month `mi` */
export const steigerungsFaktor = (satz: number, start: number, mi: number): number => Math.pow(1 + satz / 100, Math.floor((mi - start) / 12));

const defaultPersonName = (w: number) => t`Person ${w}`;

/* Categories the calculation makes up itself. They are keys and stay German, `anzeigeName` (namen.ts) shows them translated. */
/* eslint-disable lingui/no-unlocalized-strings */
export const KAT_RUHESTAND = 'Lebenshaltung im Ruhestand';
const KAT_OHNE = 'Ohne Kategorie';
/* eslint-enable lingui/no-unlocalized-strings */

/* rg = data.rente (birth months, life expectancy). opts.shift shifts the start of retirement by months,
   opts.light omits the single items (for the search for the earliest start of retirement). */
export function simulate(
	sz: Szenario,
	ist: Record<string, number> | null | undefined,
	buchungen: Buchung[] = [],
	rg: { personen: RentePerson[] } | null | undefined = null,
	opts: SimOptions = {},
): Sim {
	const g = sz.grund;
	const start = ymToIdx(g.startmonat);
	const heute = opts.heute ?? nowIdx();
	const rp = rentePlan(sz, rg, opts.shift || 0, { heute, voll: opts.renteVoll });
	const personName = opts.personName || defaultPersonName;
	const renten = new Map(rp?.pers.map((x) => [x.w, t`Rente ${personName(x.w)}`]));
	let n = Math.max(1, Math.round(g.jahre * 12));
	// With retirement the plan ends with the end of life at the latest, on request exactly there
	if (rp) n = Math.max(1, g.bisLebensende ? rp.ende - start + 1 : Math.min(n, rp.ende - start + 1));
	let last = start + n - 1;
	for (const e of sz.etappen) {
		const ziel = ymToIdx(e.monat);
		if (ziel > last) last = ziel;
	}
	if (rp && rp.ende > last) last = rp.ende;
	last = Math.min(last, start + 12 * 100 - 1);
	n = Math.min(n, last - start + 1);
	const rM = g.rendite ? Math.pow(1 + g.rendite / 100, 1 / 12) - 1 : 0;
	const rM2 = rp && rp.rendite !== null ? (rp.rendite ? Math.pow(1 + rp.rendite / 100, 1 / 12) - 1 : 0) : rM;
	const iM = g.inflation ? Math.pow(1 + g.inflation / 100, 1 / 12) - 1 : 0;
	const teuer = (mi: number) => teuerung({ iM, heute }, mi);
	const light = !!opts.light;
	const posten = sz.posten
		.filter((p) => p.aktiv !== false)
		.map((p) => ({ ...p, s: ymToIdx(p.start), e: p.ende ? ymToIdx(p.ende) : Infinity, r: +p.rhythmus || 0, st: p.wieInflation ? +g.inflation || 0 : +p.steigerung || 0 }));
	const entn: Record<string, Etappe[]> = {};
	for (const e of sz.etappen) if (e.entnahme) (entn[e.monat] = entn[e.monat] || []).push(e);
	const etByMonth: Record<string, Etappe[]> = {};
	for (const e of sz.etappen) (etByMonth[e.monat] = etByMonth[e.monat] || []).push(e);
	// Transfers between savings account and reserves account change the capital (+ = from reserves account to savings account)
	const umbM: Record<string, number> = {};
	for (const b of buchungen) {
		const mk = b.datum.slice(0, 7);
		if (b.nach === SPAR) umbM[mk] = (umbM[mk] || 0) + b.betrag;
		if (b.von === SPAR) umbM[mk] = (umbM[mk] || 0) - b.betrag;
	}
	// Loans: payout in the start month (if it goes to the savings account), then installments and extra repayments
	const kredite = (sz.kredite || []).filter((k) => k.aktiv !== false).map((k) => ({ k, plan: kreditPlan(k, last), sonder: t`Sondertilgung ${k.name}` }));
	// Assets (property, car): value per month, optionally a sale
	const werte = (sz.werte || []).filter((w) => w.aktiv !== false).map((w) => ({ w, verkauf: verkaufVon(w) }));
	// Investment account: share of the savings rate per period (the later-starting one applies), own return, in retirement that of retirement
	const dp = sz.depot || null;
	const rD = dp ? monatsRendite(dp.rendite) : 0;
	const rD2 = dp && rp && rp.rendite !== null ? monatsRendite(rp.rendite) : rD;
	const tax = sz.steuer ? { satz: sz.steuer.satz / 100, frei: sz.steuer.frei, pflicht: 1 - sz.steuer.teilfrei / 100 } : null;
	const saetze: Saetze = { s: rM, sR: dp ? rM : rM2, d: rD, dR: rD2, steuer: tax }; // with an investment account the retirement return applies only there

	const rows: SimRow[] = [];
	const depot0 = dp ? +dp.start || 0 : 0; // the starting balance counts as paid in, the plan does not know its gain
	const st = stand(+g.startkapital || 0, depot0, depot0, tax?.frei);
	// If an actual balance lacks the savings account or the investment account, the plan from the last actual balance
	// applies. If the plan does not adjust, this balance runs alongside: otherwise an entered shortfall would vanish in
	// the next month
	const nebenher = dp && !g.istAnpassen && ist && opts.istDepot ? { ...st } : null;
	for (let mi = start; mi <= last; mi++) {
		const k = mi - start,
			mk = idxToYm(mi);
		const ruhe = !!rp && mi >= rp.beginn;
		const eigeneAusgaben = ruhe && rp!.ausgaben !== null;
		let ein = 0,
			aus = 0,
			ausSpar = 0, // paid from the savings account, does not count against the savings rate
			einKredit = 0; // loan payout, does not count toward the savings rate
		const items: SimItem[] = [],
			cats: Record<string, number> = {},
			catsIn: Record<string, number> = {};
		for (const p of posten) {
			if (mi < p.s) continue;
			if (p.r === 0) {
				if (mi !== p.s) continue;
			} else if (mi > p.e || (mi - p.s) % p.r !== 0) continue;
			if (rp && !giltNoch(p, mi, rp)) continue;
			const f = p.r === 0 ? 1 : steigerungsFaktor(p.st, p.s, mi);
			const amt = (+p.betrag || 0) * f;
			const cat = p.kategorie || KAT_OHNE;
			if (p.art === 'einnahme') {
				ein += amt;
				catsIn[cat] = (catsIn[cat] || 0) + amt;
			} else {
				aus += amt;
				cats[cat] = (cats[cat] || 0) + amt;
				if (p.konto === SPARKONTO) ausSpar += amt;
			}
			if (!light) items.push({ id: p.id, name: p.name, art: p.art, betrag: amt, r: p.r });
		}
		if (rp) {
			const inf = teuer(mi); // today's money (as with purchasing power) → money in this month
			for (const x of rp.pers) {
				if (!(x.rente > 0) || mi < x.renteAb || mi > x.ende) continue;
				const amt = x.rente * inf;
				ein += amt;
				catsIn['Rente'] = (catsIn['Rente'] || 0) + amt;
				if (!light) items.push({ id: 'rente-' + x.w, name: renten.get(x.w)!, art: 'einnahme', betrag: amt, r: 1, person: String(x.w), auto: true });
			}
			if (eigeneAusgaben && mi <= rp.ende && (rp.ausgaben as number) > 0) {
				const amt = (rp.ausgaben as number) * inf;
				aus += amt;
				cats[KAT_RUHESTAND] = (cats[KAT_RUHESTAND] || 0) + amt;
				if (!light) items.push({ id: 'ruhestand', name: t`Lebenshaltung im Ruhestand`, art: 'ausgabe', betrag: amt, r: 1, auto: true });
			}
		}
		let schuld = 0,
			schlussraten = 0;
		for (const { k: kr, plan, sonder } of kredite) {
			if (mi === plan.start && kr.aufsKonto && kr.betrag > 0) {
				ein += kr.betrag;
				einKredit += kr.betrag;
				catsIn['Kredit'] = (catsIn['Kredit'] || 0) + kr.betrag;
				if (!light) items.push({ id: kr.id + ':auszahlung', name: t`Auszahlung ${kr.name}`, art: 'einnahme', betrag: kr.betrag, r: 0 });
			}
			const m = plan.monate.get(mi);
			if (m) {
				const ausErspartem = m.sonder + m.schluss;
				schlussraten += m.schluss;
				aus += m.rate + ausErspartem;
				// Extra repayment and final payment come from savings, the installment only if it comes from the savings account (as in "Überweisungen")
				ausSpar += ausErspartem + (kr.konto === SPARKONTO ? m.rate : 0);
				cats['Kredite'] = (cats['Kredite'] || 0) + m.rate + ausErspartem;
				if (!light) {
					if (m.rate) items.push({ id: kr.id, name: kr.name, art: 'ausgabe', betrag: m.rate, r: 1 });
					if (m.sonder) items.push({ id: kr.id + ':sonder', name: sonder, art: 'ausgabe', betrag: m.sonder, r: 12 });
					if (m.schluss) items.push({ id: kr.id + ':schluss', name: t`Schlussrate ${kr.name}`, art: 'ausgabe', betrag: m.schluss, r: 0 });
				}
			}
			schuld += plan.restAm(mi);
		}
		// Assets: value at month end, in the month of sale the proceeds as one-time income to the savings account
		let werteSumme = 0;
		for (const { w, verkauf } of werte) {
			werteSumme += wertAm(w, mi);
			if (verkauf && verkauf.mi === mi && verkauf.erloes > 0) {
				ein += verkauf.erloes;
				catsIn['Verkauf'] = (catsIn['Verkauf'] || 0) + verkauf.erloes;
				if (!light) items.push({ id: w.id + ':verkauf', name: t`Verkauf ${w.name}`, art: 'einnahme', betrag: verkauf.erloes, r: 0 });
			}
		}
		const pausch = (+g.pauschal || 0) * Math.pow(1 + (+g.pauschalSteigerung || 0) / 100, Math.floor(k / 12));
		const mo = sz.monate[mk] || ({} as { korrektur?: number; notiz?: string; depot?: number });
		const korr = +(mo.korrektur as number) || 0;
		const umb = umbM[mk] || 0;
		let entnahme = 0;
		const msE = entn[mk] || [];
		for (const e of msE) entnahme += +e.betrag || 0;
		if (entnahme) cats['Zieletappen'] = (cats['Zieletappen'] || 0) + entnahme;
		const sparrate = ein - einKredit + pausch + korr - (aus - ausSpar);
		const regulaer = ein - aus + pausch + korr + umb;
		const anteil = dp ? depotAnteil(dp, mi) : 0,
			fest = dp && mo.depot !== undefined && mo.depot !== null && isFinite(+mo.depot) ? +mo.depot : null;
		const wunsch = dp ? depotWunsch(fest, anteil, sparrate) : 0;
		const boden = dp?.notgroschen && fest === null ? dp.notgroschen * teuer(mi) : 0; // like notgroschenAm
		monatsSchritt(st, mi, !!dp, saetze, ruhe, regulaer, entnahme, wunsch, boden, !!dp?.halten);
		const { vor, zins, depotZu, depotVerkauf, steuer } = st;
		const istSpar = istWert(ist as Record<string, unknown> | null | undefined, mk),
			istDepot = istWert(opts.istDepot, mk);
		if (nebenher) monatsSchritt(nebenher, mi, true, saetze, ruhe, regulaer, entnahme, wunsch, boden, !!dp?.halten);
		const bezug = nebenher ?? st;
		const istGesamt = !dp
			? istSpar === null ? null : istDepot === null ? istSpar : istSpar + istDepot
			: istSpar === null && istDepot === null ? null : (istSpar ?? bezug.bal) + (istDepot ?? bezug.dep);
		if (nebenher) aufIst(nebenher, true, istSpar, istDepot);
		if (g.istAnpassen) aufIst(st, !!dp, istSpar, istDepot);
		const saldo = dp ? st.bal + st.dep : st.bal;
		const zu = ein + Math.max(0, pausch) + Math.max(0, korr) + Math.max(0, umb);
		const ab = aus + Math.max(0, -pausch) + Math.max(0, -korr) + Math.max(0, -umb) + entnahme;
		rows.push({
			k,
			mi,
			mk,
			ein,
			aus,
			pausch,
			korr,
			umb,
			entnahme,
			zins,
			regulaer,
			zu,
			ab,
			ruhe,
			ueberschuss: regulaer - entnahme,
			vor,
			saldo,
			real: saldo / teuer(mi),
			ist: istGesamt,
			istSpar,
			istDepot,
			spar: st.bal,
			depot: st.dep,
			depotZu,
			depotVerkauf,
			depotAnteil: anteil,
			depotFest: fest,
			sparrate,
			kreditEin: einKredit,
			umgeschuldet: Math.min(einKredit, schlussraten),
			items,
			cats,
			catsIn,
			notiz: mo.notiz || '',
			etappen: etByMonth[mk] || [],
			schuld,
			werte: werteSumme,
			steuer,
			kauf: st.kauf,
			frei: st.frei,
		});
	}
	const schuldStart = kredite.reduce((sum, { plan }) => sum + plan.restAm(start - 1), 0);
	const werteStart = werte.reduce((sum, { w }) => sum + wertAm(w, start - 1), 0);
	const depotStart = dp ? +dp.start || 0 : 0;
	let rM2eff = rM2;
	if (dp && rp) {
		// For the need in retirement: return blended by the balances before the first retirement month
		const kB = rp.beginn - start - 1;
		const s0 = Math.max(0, kB >= 0 && rows[kB] ? rows[kB].spar : +g.startkapital || 0),
			d0 = Math.max(0, kB >= 0 && rows[kB] ? rows[kB].depot : depotStart);
		rM2eff = s0 + d0 > 0 ? (s0 * rM + d0 * rD2) / (s0 + d0) : rD2;
	}
	return { start, n, rows, horizon: rows.slice(0, n), sz, startkapital: (+g.startkapital || 0) + depotStart, depotStart, rM, rM2: rM2eff, saetze, iM, schuldStart, werteStart, heute, rp };
}

export interface EtappenErgebnis {
	e: Etappe;
	nr: number;
	t: number;
	kT: number;
	ziel: number;
	ausserhalb: boolean;
	auto: boolean;
	vorStart?: boolean;
	wert?: number;
	ok?: boolean;
	progress?: number;
	puffer?: number;
	/** withdrawals of other goals in the same month that come first (already deducted in `wert`) */
	davor?: number;
	/** First month with the amount; if the goal is missed, the first after the target month */
	reach?: number | null;
	reachIdx?: number | null;
	diff?: number | null;
	luecke?: number;
	/** this much more surplus per month from `extraAb` closes the gap; missing if the target month is past */
	extra?: number;
	extraAb?: number;
	extraMonate?: number;
}

/**
 * How much more surplus per month in months `von` to `bis` for `genug` to hold? Without an investment account and
 * with capital above zero this is the formula for equal installments (`formel`). Below zero there is no interest, and
 * with an investment account part of the installment goes there, with its own return, and taxes reduce it: then the
 * plan is calculated once more with the installment and the smallest amount is searched. null if no amount is enough.
 */
function mehrProMonat(sim: Sim, von: number, bis: number, formel: number, fehlt: (s: Stand) => number): number | null {
	const rest = (mehr: number): number => {
		const s = standAm(sim, von - 1);
		weiterRechnen(sim, s, von - 1, bis, { mehr, mehrBis: bis, ist: true });
		return fehlt(s);
	};
	if (!sim.sz.depot && !sim.sz.steuer && Math.abs(rest(formel)) < 0.005) return formel;
	let lo = 0,
		hi = Math.max(1, formel);
	while (rest(hi) > 0) {
		lo = hi;
		hi *= 2;
		if (hi > 1e10) return null;
	}
	// To half a cent. With absurdly large amounts (four-digit inflation) steps that fine no longer exist
	while (hi - lo > Math.max(0.005, hi * 1e-12)) {
		const m = (lo + hi) / 2;
		if (rest(m) > 0) lo = m;
		else hi = m;
	}
	return hi;
}

/** Last month up to `bis` from which the plan carries on with an actual balance, −1 without */
function letzterIst(sim: Sim, bis: number): number {
	return sim.sz.grund.istAnpassen ? sim.rows.findLastIndex((r, k) => k <= bis && r.ist !== null) : -1;
}

/** The next goal in time from month `ab`. In the list retirement is always first, but it usually comes last */
export const naechsteEtappe = (etappen: EtappenErgebnis[], ab: number): EtappenErgebnis | null =>
	etappen.reduce<EtappenErgebnis | null>((n, e) => (e.t >= ab && (!n || e.t < n.t) ? e : n), null);

/** Evaluate goals: forecast in the target month, first time reached, missing amount */
export function evalEtappen(sim: Sim, auto: Etappe | null = null): EtappenErgebnis[] {
	const { sz, rows, start, startkapital } = sim;
	const ni = nowIdx();
	const nowK = clamp(ni - start, 0, Math.max(0, rows.length - 1));
	const sorted = [...sz.etappen].sort((a, b) => ymToIdx(a.monat) - ymToIdx(b.monat) || a.betrag - b.betrag);
	const list = auto ? [auto, ...sorted] : sorted; // retirement is always the first goal
	// Several withdrawals in the same month come out of the capital one after another: the money can only be spent once
	const entnommen = new Map<number, number>();
	return list.map((e, i) => {
		const t = ymToIdx(e.monat),
			kT = t - start,
			ziel = +e.betrag || 0;
		const res: EtappenErgebnis = { e, nr: i + 1, t, kT, ziel, ausserhalb: kT >= sim.n, auto: !!e.auto };
		if (kT < 0) {
			res.vorStart = true;
			res.wert = startkapital;
			res.ok = startkapital >= ziel;
			res.progress = ziel > 0 ? clamp(startkapital / ziel, 0, 1) : 1;
			res.puffer = startkapital - ziel;
			return res;
		}
		const davor = e.entnahme ? (entnommen.get(t) ?? 0) : 0;
		if (e.entnahme) entnommen.set(t, davor + ziel);
		if (davor) res.davor = davor;
		const val = (r: SimRow, k: number) => (e.entnahme ? r.vor - (k === kT ? davor : 0) : r.saldo);
		const wert = val(rows[kT], kT);
		res.wert = wert;
		res.ok = wert >= ziel - 0.5;
		res.puffer = wert - ziel;
		res.progress = ziel > 0 ? clamp(wert / ziel, 0, 1) : 1;
		let reach: number | null = null;
		if (res.ok) {
			if (startkapital >= ziel) reach = -1;
			else
				for (let k = 0; k < rows.length; k++)
					if (val(rows[k], k) >= ziel) {
						reach = k;
						break;
					}
		} else {
			// Missed: when would the money be there? A withdrawal waits until then, so it does not deduct the amount yet
			weiterRechnen(sim, standAm(sim, kT - 1), kT - 1, rows.length - 1, {
				ohne: e.entnahme ? { k: kT, betrag: ziel } : undefined,
				ist: true,
				je: (k, s) => {
					if (k <= kT || s.bal + s.dep < ziel) return true;
					reach = k;
					return false;
				},
			});
		}
		res.reach = reach;
		res.reachIdx = reach === null ? null : start + Math.max(0, reach);
		res.diff = reach === null ? null : Math.max(0, reach) - kT;
		if (!res.ok) {
			res.luecke = ziel - wert;
			// From now, but only after the last actual balance: whatever extra came before that is overwritten by it
			const from = Math.max(Math.min(nowK, kT), letzterIst(sim, kT) + 1);
			const m = kT - from + 1;
			if (m > 0 && t >= ni) {
				const r = sim.rM;
				const formel = r > 0 ? (res.luecke * r) / (Math.pow(1 + r, m) - 1) : res.luecke / m;
				// Retirement with investment account or taxes: how much is needed depends on the split and the tax allowance, so
				// what counts is whether it lasts until the end (and, as with the need, that the pension does not start below zero)
				const fehlt = e.auto && (sz.depot || sz.steuer) && sim.rp
					? (s: Stand) => (s.bal + s.dep >= -0.5 && reichtBis(sim, kT, s) ? 0 : 1)
					: (s: Stand) => ziel - (e.entnahme ? s.vor - davor : sz.depot ? s.bal + s.dep : s.bal);
				const extra = mehrProMonat(sim, from, kT, formel, fehlt);
				if (extra !== null) {
					res.extra = extra;
					res.extraAb = start + from;
					res.extraMonate = m;
				}
			}
		}
		return res;
	});
}

export const RENTE_ETAPPE = 'ruhestand';

export interface RenteJahr {
	y: number;
	n: number;
	ab: number;
	abHeute: number;
	rente: number;
	ue: number;
	zins: number;
	steuer: number;
	end: number;
	last: number;
	knapp: boolean;
}

export interface RenteErgebnis {
	rp: RentePlan;
	leer?: boolean;
	/** first retirement month, last month before it (−1 = before the plan starts), last month */
	kS: number;
	kB: number;
	kE: number;
	/** month at whose end need and forecast are compared: kB, in retirement the latest actual balance */
	kU: number;
	/** month of this actual balance, null before retirement or without an actual balance in it */
	istMi: number | null;
	beginnMi: number;
	/** month at whose end `bedarf` has to be there (start + kU) */
	vorMi: number;
	endeMi: number;
	bedarf: number;
	bedarfHeute: number;
	prognose: number;
	ok: boolean;
	puffer: number;
	knapp: number | null;
	knappMi: number | null;
	endKapital: number;
	endHeute: number;
	need: Float64Array;
	jahre?: RenteJahr[];
	erstes?: { m: number; ab: number; abHeute: number; ein: number; rente: number; ausKapital: number; posten: { name: string; mtl: number; heute: number }[] };
	frueh?: RenteFrueh | null;
}

/** This much should be there at least at the end of month `k`: the untouchable reserve, in money of that time */
const reserveAm = (sim: Sim, k: number): number => (sim.rp ? sim.rp.reserve * teuerung(sim, sim.start + k) : 0);

/** Last month in retirement that counts */
const ruhestandEnde = (sim: Sim): number => Math.min(sim.rp!.ende - sim.start, sim.rows.length - 1);

/** Is the balance `von` at the end of month `k` enough until the end of life? */
function reichtBis(sim: Sim, k: number, von: Stand, w: Weiter = {}): boolean {
	return weiterRechnen(sim, { ...von }, k, ruhestandEnde(sim), { ...w, je: (j, s) => s.bal + s.dep >= reserveAm(sim, j) - 0.5 });
}

/**
 * Minimum need with investment account or taxes. Savings account and investment account have different returns, and
 * what is missing comes out of the savings account first; a fixed blended return was therefore off by up to six
 * figures. Here retirement is recalculated month by month exactly as in simulate (weiterRechnen), and bisection
 * searches for the smallest balance with which the capital never falls below the floor. Savings account and investment
 * account keep the ratio the plan has in this month, as do deposits and gain in the investment account. Taxes
 * likewise only work forward: the allowance applies per year, not proportionally.
 * `kU`: month the verdict hinges on, exact to the cent. `nurUrteil`: calculate only this value.
 */
function bedarfMitDepot(sim: Sim, kB: number, kU: number, kE: number, nurUrteil: boolean): Float64Array {
	const rows = sim.rows;
	/** Smallest total balance at the end of month k (investment account share `a`, of which paid in `e`) with which it is enough; to `genau` € */
	const mindestens = (k: number, a: number, e: number, frei: number, start: number, genau: (x: number) => number): number => {
		const geht = (x: number) => reichtBis(sim, k, stand(x * (1 - a), x * a, x * a * e, frei));
		if (geht(0)) return 0;
		let lo = 0,
			hi = Math.max(1000, start);
		while (!geht(hi)) {
			lo = hi;
			hi *= 2;
			if (hi > 1e13) return hi; // practically never enough
		}
		while (hi - lo > genau(hi)) {
			const m = (lo + hi) / 2;
			if (geht(m)) hi = m;
			else lo = m;
		}
		return hi;
	};
	const bedarf = (k: number, genau: (x: number) => number): number => {
		const { bal, dep, kauf, frei } = standAm(sim, k);
		const s = Math.max(0, bal),
			d = Math.max(0, dep);
		const x = mindestens(k, s + d > 0 ? d / (s + d) : 0, d > 0 ? kauf / d : 1, frei, bal + dep, genau);
		return k > kB ? Math.max(reserveAm(sim, k), x) : x;
	};
	const need = new Float64Array(kE - kB + 1);
	need[kU - kB] = bedarf(kU, () => 0.01);
	if (nurUrteil) return need;
	// "Mindestens nötig" curve for the chart: accurate to 0.2 % is enough
	for (let k = kB; k <= kE; k++) if (k !== kU) need[k - kB] = k === kE ? reserveAm(sim, kE) : bedarf(k, (x) => (k === kB ? 0.01 : Math.max(1, x * 0.002)));
	return need;
}

/** How much capital is needed at the start of retirement so that the money never falls below the reserve until the
    end of life?
    Without an investment account backward from the last month: minimum balance at month end = (minimum balance
    afterwards − surplus) / (1 + return).
    With investment account or taxes forward month by month (bedarfMitDepot).
    If you are already retired and the plan adjusts to actual balances, the verdict applies from the latest one (kU). */
export function renteRechnen(sim: Sim, kurz = false): RenteErgebnis | { rp: RentePlan; leer: true } | null {
	const rp = sim.rp;
	if (!rp) return null;
	const { rows, start } = sim;
	const kE = ruhestandEnde(sim);
	const k0 = rp.beginn - start;
	if (kE < 0 || k0 > kE) return { rp, leer: true };
	const kS = Math.max(0, k0),
		kB = kS - 1; // first retirement month, last month before it (−1 = before the plan starts)
	// The larger of kB and kI. Deliberately not Math.max(kB, kI): V8 14.6 (Node 26.13) compiled that wrongly after many
	// runs and took the smaller one, the need became NaN and the verdict "reicht nicht" (December 2026)
	const kU = Math.max(kS, letzterIst(sim, kE) + 1) - 1;
	const inf = (k: number) => teuerung(sim, start + k); // end of month k ↔ today's money
	const boden = (k: number) => reserveAm(sim, k);
	let need: Float64Array; // need[k − kB]: this much has to be there at least at the end of month k
	if (sim.sz.depot || sim.sz.steuer) need = bedarfMitDepot(sim, kB, kU, kE, kurz);
	else {
		need = new Float64Array(kE - kB + 1);
		let req = boden(kE);
		need[kE - kB] = req;
		for (let k = kE; k > kB; k--) {
			const x = req - rows[k].ueberschuss;
			req = x > 0 ? x / (1 + sim.rM2) : 0;
			if (k - 1 > kB) req = Math.max(req, boden(k - 1));
			need[k - 1 - kB] = req;
		}
	}
	const bedarf = need[kU - kB];
	const prognose = kU >= 0 ? rows[kU].saldo : sim.startkapital;
	let knapp: number | null = null;
	for (let k = Math.max(kS, kU); k <= kE; k++)
		if (rows[k].saldo < boden(k) - 0.5) {
			knapp = k;
			break;
		}
	const res: RenteErgebnis = {
		rp,
		kS,
		kB,
		kE,
		kU,
		istMi: kU > kB ? start + kU : null,
		beginnMi: start + kS,
		vorMi: start + kU,
		endeMi: start + kE,
		bedarf,
		bedarfHeute: bedarf / inf(kU),
		prognose,
		ok: prognose >= bedarf - 0.5,
		puffer: prognose - bedarf,
		knapp,
		knappMi: knapp === null ? null : start + knapp,
		endKapital: rows[kE].saldo,
		endHeute: rows[kE].saldo / inf(kE),
		need,
	};
	if (kurz) return res;
	// Year by year in retirement
	const jahre: RenteJahr[] = [];
	for (let k = kS; k <= kE; k++) {
		const r = rows[k],
			y = yearOf(r.mi);
		let J = jahre[jahre.length - 1];
		if (!J || J.y !== y) {
			J = { y, n: 0, ab: 0, abHeute: 0, rente: 0, ue: 0, zins: 0, steuer: 0, end: 0, last: r.mi, knapp: false };
			jahre.push(J);
		}
		J.n++;
		J.ab += r.ab;
		J.abHeute += r.ab / inf(k);
		J.ue += r.ueberschuss;
		J.zins += r.zins;
		J.steuer += r.steuer;
		J.end = r.saldo;
		J.last = r.mi;
		if (k === knapp) J.knapp = true;
		for (const it of r.items) if (it.auto && it.art === 'einnahme') J.rente += it.betrag;
	}
	res.jahre = jahre;
	// First retirement year: expenses per month by item
	const kZ = Math.min(kE, kS + 11),
		m = kZ - kS + 1;
	const proPosten = new Map<string, { name: string; sum: number; heute: number }>();
	let ab = 0,
		abHeute = 0,
		rente = 0,
		ue = 0,
		posSum = 0,
		zu = 0;
	for (let k = kS; k <= kZ; k++) {
		const r = rows[k];
		ab += r.ab;
		abHeute += r.ab / inf(k);
		ue += r.ueberschuss;
		zu += r.zu;
		for (const it of r.items) {
			if (it.auto && it.art === 'einnahme') rente += it.betrag;
			if (it.art !== 'ausgabe') continue;
			const o = proPosten.get(it.id) || { name: it.name, sum: 0, heute: 0 };
			o.sum += it.betrag;
			o.heute += it.betrag / inf(k);
			posSum += it.betrag;
			proPosten.set(it.id, o);
		}
	}
	const posten = [...proPosten.values()].map((o) => ({ name: o.name, mtl: o.sum / m, heute: o.heute / m })).sort((a, b) => b.mtl - a.mtl);
	const rest = (ab - posSum) / m;
	if (rest >= 1) posten.push({ name: t`Entnahmen und Korrekturen`, mtl: rest, heute: rest * (abHeute / Math.max(ab, 1)) });
	res.erstes = { m, ab: ab / m, abHeute: abHeute / m, ein: zu / m, rente: rente / m, ausKapital: Math.max(0, -ue / m), posten };
	return res;
}

export type RenteFrueh =
	| { nie: true }
	| { d: number; mi: number; sofort: boolean; pers: { w: number; ab: number; monate: number; /** only for a statutory pension: first month with a pension */ renteAb?: number }[] };

/**
 * Earliest start of retirement: shift both starts together until the money is enough.
 * Every month is checked, not bisected: working longer does not always help (if expenses rise
 * faster than the salary, it eats into the capital), and then the search found nothing although it was possible.
 * To keep this fast, simulate only calculates the three cases "nobody, one person, both retired"
 * for all months; for each start the course is put together from them. In these cases the pension is always
 * as high as entered; if a statutory pension depends on the start (deduction, contributions,
 * at 63 at the earliest), the difference per start is added as `plus`.
 */
export function renteFruehestens(sz: Szenario, sim: Sim, data: Pick<FinanzDaten, 'ist' | 'istDepot' | 'ruecklagen' | 'rente'>): RenteFrueh | null {
	const rp = sim.rp!;
	const lo = Math.max(sim.start + 1, nowIdx() + 1) - rp.beginn;
	const hi = rp.ende - rp.beginn;
	if (hi < lo) return null;
	const NIE = 12 * 1000;
	const reihe = [...rp.pers].sort((a, b) => a.ab - b.ab).map((x) => x.w);
	/** Plan in which the first `n` people (by start of retirement) have always been retired and the others never are */
	const lauf = (n: number) =>
		simulate(sz, data.ist, data.ruecklagen.buchungen, data.rente, { shift: (w) => (reihe.indexOf(w) < n ? -NIE : NIE), light: true, heute: sim.heute, istDepot: data.istDepot, renteVoll: true });
	const arbeit = lauf(0),
		alle = lauf(rp.pers.length);
	const zweite = Math.max(...rp.pers.map((x) => x.ab)) - sim.start; // from here on both are retired
	const eine = rp.pers.length > 1 && zweite > rp.beginn - sim.start ? lauf(1) : alle;
	const kE = ruhestandEnde(sim);
	const r = sz.rente || defaultRente();
	const verschoben = (d: number) => rp.pers.map((x) => (x.gesetzlich ? rentePerson(r, data.rente!.personen[x.w - 1], x.w - 1, d, sim.heute) : null));
	/** Statutory pension at start d against the entered one that the three cases pay */
	const plusBei = (d: number): ((k: number) => number) | undefined => {
		const neu = verschoben(d);
		if (!neu.some(Boolean)) return undefined;
		return (k) => {
			const mi = sim.start + k;
			let p = 0;
			rp.pers.forEach((x, i) => {
				const y = neu[i];
				if (!y || mi > x.ende || (reihe.indexOf(x.w) >= 1 && k < zweite + d)) return; // not retired
				p += ((mi >= y.renteAb ? y.rente : 0) - x.netto) * teuerung(sim, mi);
			});
			return p;
		};
	};
	const geht = (d: number): boolean => {
		const kB = rp.beginn + d - sim.start - 1;
		if (kB >= kE) return false;
		const r = arbeit.rows[kB];
		return r.saldo >= -0.5 && reichtBis(sim, kB, standAus(r), { ist: true, row: (k) => (k < zweite + d ? eine : alle).rows[k], plus: plusBei(d) });
	};
	for (let d = lo; d <= hi; d++)
		if (geht(d)) {
			const neu = verschoben(d);
			return { d, mi: rp.beginn + d, sofort: d === lo, pers: rp.pers.map((x, i) => ({ w: x.w, ab: x.ab + d, monate: x.alter * 12 + d, ...(neu[i] ? { renteAb: neu[i]!.renteAb } : {}) })) };
		}
	// Already retired and it is enough: then there is no earlier start to report
	const R = lo > 0 ? renteRechnen(sim, true) : null;
	return R && !R.leer && (R as RenteErgebnis).ok ? null : { nie: true };
}

/** Retirement as a goal: this much capital by the end of the last month before the pension */
export function renteEtappe(R: RenteErgebnis): Etappe {
	return { id: RENTE_ETAPPE, name: t`Rente ab ${monthLong(R.beginnMi)}`, betrag: R.bedarf, monat: idxToYm(R.vorMi), entnahme: false, notiz: '', auto: true };
}

/* ───────── Range: fluctuating investment account ───────── */

export interface Band {
	laeufe: number;
	/** first month (index k) in which the investment account fluctuates: the current one; before it everything is fixed */
	ab: number;
	/** volatility per year in % used in the calculation */
	schwankung: number;
	/** capital at the end of month k: 10th, 50th and 90th percentile of the runs */
	p10: Float64Array;
	p50: Float64Array;
	p90: Float64Array;
	/** Retirement: share of the runs in which the money never falls below the reserve until the end of life, and in the
	    worst one out of ten the first month in which it is missing (null: enough even then); null without retirement */
	rente: { reicht: number; knapp10: number | null } | null;
	/** per goal (nr): share of the runs in which it is reached in the target month */
	etappen: Map<number, number>;
}

/** random numbers with a fixed seed (mulberry32): the same range on every redraw */
function zufall(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
/** standard normal distribution (Box-Muller) */
function normal(u: () => number): () => number {
	let rest: number | null = null;
	return () => {
		if (rest !== null) {
			const r = rest;
			rest = null;
			return r;
		}
		const a = Math.max(u(), 1e-12),
			b = u();
		const m = Math.sqrt(-2 * Math.log(a));
		rest = m * Math.sin(2 * Math.PI * b);
		return m * Math.cos(2 * Math.PI * b);
	};
}
const hash = (s: string) => {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return h >>> 0;
};

/**
 * Range: the plan is recalculated `laeufe` times month by month (weiterRechnen, so with emergency fund,
 * "Sparkonto nicht antasten", taxes and actual balances as in the plan), only the return of the investment account
 * fluctuates from the current month on. The monthly returns are lognormal with the volatility per year, their median
 * is the plan's return: the middle course therefore lies close to the line. The savings account stays fixed. null
 * without investment account, without volatility or if the plan is already over.
 */
export function bandbreite(sim: Sim, etappen: EtappenErgebnis[] = [], R: RenteErgebnis | null = null, laeufe = 500): Band | null {
	const dp = sim.sz.depot;
	const schwankung = dp ? (dp.schwankung ?? SCHWANKUNG_STANDARD) : 0;
	const n = sim.rows.length;
	const ab = Math.max(0, sim.heute - sim.start);
	if (!dp || !(schwankung > 0) || ab >= n) return null;
	const sigma = schwankung / 100 / Math.sqrt(12);
	const z = normal(zufall(hash(sim.sz.id || sim.sz.name)));
	const saetze: Saetze = { ...sim.saetze };
	const werte = new Float64Array(laeufe * n);
	// Retirement: the same limit as the verdict (never below the reserve, from the start of retirement or the latest actual balance)
	const rk = R && !R.leer ? { von: Math.max(R.kS, R.kU), bis: R.kE } : null;
	const knapp = new Float64Array(laeufe);
	let reicht = 0;
	// Goals in the plan, not retirement (it has its own verdict)
	const ziele = etappen.filter((e) => !e.auto && e.kT >= 0 && e.kT < n);
	const erreicht = new Map<number, number>(ziele.map((e) => [e.nr, 0]));
	for (let l = 0; l < laeufe; l++) {
		let erster = Infinity;
		weiterRechnen(sim, standAm(sim, -1), -1, n - 1, {
			ist: true,
			saetze: (k) => {
				const f = k < ab ? 1 : Math.exp(sigma * z());
				saetze.d = (1 + sim.saetze.d) * f - 1;
				saetze.dR = (1 + sim.saetze.dR) * f - 1;
				return saetze;
			},
			je: (k, s) => {
				werte[l * n + k] = s.bal + s.dep;
				if (rk && erster === Infinity && k >= rk.von && k <= rk.bis && s.bal + s.dep < reserveAm(sim, k) - 0.5) erster = k;
				for (const e of ziele) {
					if (e.kT !== k) continue;
					const wert = e.e.entnahme ? s.vor - (e.davor ?? 0) : s.bal + s.dep;
					if (wert >= e.ziel - 0.5) erreicht.set(e.nr, erreicht.get(e.nr)! + 1);
				}
			},
		});
		knapp[l] = erster;
		if (erster === Infinity) reicht++;
	}
	// percentiles per month
	const p10 = new Float64Array(n),
		p50 = new Float64Array(n),
		p90 = new Float64Array(n),
		spalte = new Float64Array(laeufe);
	const q = (p: number) => spalte[Math.round(p * (laeufe - 1))];
	for (let k = 0; k < n; k++) {
		for (let l = 0; l < laeufe; l++) spalte[l] = werte[l * n + k];
		spalte.sort();
		p10[k] = q(0.1);
		p50[k] = q(0.5);
		p90[k] = q(0.9);
	}
	knapp.sort();
	const k10 = knapp[Math.floor(0.1 * laeufe)];
	return {
		laeufe,
		ab,
		schwankung,
		p10,
		p50,
		p90,
		rente: rk ? { reicht: reicht / laeufe, knapp10: k10 === Infinity ? null : sim.start + k10 } : null,
		etappen: new Map([...erreicht].map(([nr, x]) => [nr, x / laeufe])),
	};
}
