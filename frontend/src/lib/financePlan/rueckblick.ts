/**
 * Finance plan: year in review. What a calendar year has brought, from the scenario shown:
 * - Plan versus reality: capital at the start and end (actual balance where one is entered), the
 *   deviation from the plan across the year's actual balances (as "Plan und Wirklichkeit" in the overview),
 *   the best and the weakest stretch between two actual balances.
 * - Money flow according to the plan: income, expenses, surplus, savings ratio, interest, taxes, investment account,
 *   loans, the largest expense categories, compared with the previous year as an average per month.
 * - Pots and notes: what was saved up and spent, the largest expenses, the notes of the months.
 * - Outlook: goals of the year and the next, what changes in the next year.
 * Nothing is saved. The display is in components/financePlan/views/Rueckblick.tsx.
 */
import { MONATE, eur, monthLong, sum, yearOf } from './format';
import { buchMonat, SPAR, type FinanzDaten } from './model';
import { rlJahr, type Ruecklagen } from './ruecklagen';
import { simulate, type EtappenErgebnis, type Sim, type SimOptions, type SimRow } from './simulate';
import { sollIst } from './sollIst';
import { veraenderungen } from './veraenderungen';

export interface RbStand {
	mi: number;
	/** plan without actual balances */
	plan: number;
	/** entered actual balance, at the start of the plan the starting capital; null without */
	ist: number | null;
	/** the year begins with the plan, the balance is the starting capital */
	planbeginn: boolean;
}

export interface RbGeld {
	monate: number;
	/** without loan payouts to the savings account */
	einnahmen: number;
	/** without goals; final payments that a payout in the same month covers cancel out */
	ausgaben: number;
	/** income minus expenses */
	ueberschuss: number;
	/** surplus as a percentage of income, null without income */
	quote: number | null;
	zieletappen: number;
	zinsen: number;
	steuern: number;
	/** into the investment account minus sales */
	insDepot: number;
	schuldAnfang: number;
	schuldEnde: number;
}

/** Stretch between two actual balances: how much the account was above (+) or below (−) the plan */
export interface RbAbschnitt {
	vorMi: number;
	mi: number;
	diff: number;
}

export interface RbEtappe {
	name: string;
	mi: number;
	ok: boolean;
	/** buffer if on track, otherwise the gap (both ≥ 0) */
	betrag: number;
	ruhestand: boolean;
}

export interface Rueckblick {
	y: number;
	/** first and last month of the year that lie within the plan */
	von: number;
	bis: number;
	/** the year is not over yet */
	laufend: boolean;
	/** month that counted as "now": goals before it are reached or missed, after it on track or not */
	heute: number;
	/** first month of the plan */
	planStart: number;
	anfang: RbStand;
	ende: RbStand;
	/** deviation from the plan, summed over the year's actual balances; null without */
	abweichung: { summe: number; vonMi: number; bisMi: number; anzahl: number } | null;
	bester: RbAbschnitt | null;
	schwaechster: RbAbschnitt | null;
	geld: RbGeld;
	vorjahr: RbGeld | null;
	/** largest expense categories; `aenderung` is the change of the monthly average against the previous year in % */
	kategorien: { name: string; betrag: number; aenderung: number | null }[];
	/** per pot: carried over from the previous year, saved up and spent in the year, balance at year end */
	toepfe: { id: string; name: string; anfang: number; angespart: number; ausgegeben: number; ende: number }[];
	ausgaben: { text: string; topf: string; betrag: number; datum: string }[];
	notizen: { mi: number; text: string }[];
	etappen: RbEtappe[];
	naechste: RbEtappe[];
	aenderungen: { mi: number; text: string; betrag: number; einmalig: boolean }[];
}

/** Years that have a review: from the start of the plan to the current year; null before the plan */
export function rueckblickJahre(sim: Sim, heute: number): { von: number; bis: number } | null {
	const ende = sim.rows[sim.n - 1]?.mi ?? sim.start;
	if (sim.start > heute) return null;
	return { von: yearOf(sim.start), bis: Math.min(yearOf(heute), yearOf(ende)) };
}

/** The year a review shows first: in December the current one, otherwise the previous one (not before the plan) */
export function rueckblickStandardJahr(sim: Sim, heute: number): number | null {
	const j = rueckblickJahre(sim, heute);
	if (!j) return null;
	const y = heute % 12 === 11 ? yearOf(heute) : yearOf(heute) - 1;
	return Math.min(Math.max(y, j.von), j.bis);
}

function geldIm(rows: SimRow[]): RbGeld {
	const einnahmen = sum(rows, (r) => r.zu - r.kreditEin);
	const ausgaben = sum(rows, (r) => r.ab - r.entnahme - r.umgeschuldet);
	const ueberschuss = einnahmen - ausgaben;
	return {
		monate: rows.length,
		einnahmen,
		ausgaben,
		ueberschuss,
		quote: einnahmen > 0.5 ? (ueberschuss / einnahmen) * 100 : null,
		zieletappen: sum(rows, (r) => r.entnahme),
		zinsen: sum(rows, (r) => r.zins),
		steuern: sum(rows, (r) => r.steuer),
		insDepot: sum(rows, (r) => r.depotZu - r.depotVerkauf),
		schuldAnfang: 0,
		schuldEnde: rows.length ? rows[rows.length - 1].schuld : 0,
	};
}

function etappe(e: EtappenErgebnis): RbEtappe {
	return { name: e.e.name, mi: e.t, ok: !!e.ok, betrag: Math.max(0, e.ok ? (e.puffer ?? 0) : (e.luecke ?? -(e.puffer ?? 0))), ruhestand: e.auto };
}

export function rueckblick(
	sim: Sim,
	data: FinanzDaten,
	R: Ruecklagen | null,
	etappen: EtappenErgebnis[],
	y: number,
	heute: number,
	opts: SimOptions = {},
): Rueckblick | null {
	const alle = sim.rows.slice(0, sim.n);
	const rows = alle.filter((r) => yearOf(r.mi) === y);
	if (!rows.length) return null;
	const von = rows[0].mi,
		bis = rows[rows.length - 1].mi;
	const sz = sim.sz;
	// Plan without actual balances: the yardstick, as in "Plan und Wirklichkeit"
	const plan = simulate({ ...sz, grund: { ...sz.grund, istAnpassen: false } }, {}, data.ruecklagen.buchungen, data.rente, { ...opts, istDepot: {}, light: true });
	const planAm = (mi: number) => (mi < plan.start ? plan.startkapital : plan.rows[mi - plan.start].saldo);
	const row = (mi: number) => (mi >= sim.start && mi - sim.start < alle.length ? alle[mi - sim.start] : null);

	const planbeginn = von === sim.start;
	const anfang: RbStand = { mi: von - 1, plan: planAm(von - 1), ist: planbeginn ? sim.startkapital : (row(von - 1)?.ist ?? null), planbeginn };
	const mitIst = rows.filter((r) => r.ist !== null);
	const letzte = mitIst.length ? mitIst[mitIst.length - 1] : null;
	const ende: RbStand = { mi: letzte ? letzte.mi : bis, plan: planAm(letzte ? letzte.mi : bis), ist: letzte ? letzte.ist : null, planbeginn: false };

	// Deviation across the year's actual balances: each stretch since the actual balance before it
	let abweichung: Rueckblick['abweichung'] = null;
	let bester: RbAbschnitt | null = null,
		schwaechster: RbAbschnitt | null = null;
	if (mitIst.length) {
		const si = sollIst(sz, data.ist, data.ruecklagen.buchungen, data.rente, { ...opts, istDepot: data.istDepot });
		const punkte = si.punkte.filter((p) => p.mi >= von && p.mi <= bis);
		if (punkte.length) {
			const abschnitte = punkte.map((p) => ({ vorMi: p.mi - p.monate, mi: p.mi, diff: p.diffAbVorher }));
			abweichung = { summe: sum(abschnitte, (a) => a.diff), vonMi: abschnitte[0].vorMi, bisMi: abschnitte[abschnitte.length - 1].mi, anzahl: abschnitte.length };
			// Best and weakest stretch only among those that begin in the year
			const imJahr = abschnitte.filter((a) => a.vorMi >= von - 1);
			if (imJahr.length > 1) {
				bester = imJahr.reduce((a, b) => (b.diff > a.diff ? b : a));
				schwaechster = imJahr.reduce((a, b) => (b.diff < a.diff ? b : a));
				if (bester.diff < 0.5) bester = null;
				if (schwaechster.diff > -0.5) schwaechster = null;
			}
		}
	}

	const geld = geldIm(rows);
	geld.schuldAnfang = planbeginn ? sim.schuldStart : (row(von - 1)?.schuld ?? 0);
	const vorRows = alle.filter((r) => yearOf(r.mi) === y - 1);
	const vorjahr = vorRows.length ? geldIm(vorRows) : null;
	if (vorjahr) vorjahr.schuldAnfang = vorRows[0].mi === sim.start ? sim.schuldStart : (row(vorRows[0].mi - 1)?.schuld ?? 0);

	// Categories: total in the year, comparison as an average per month (the first year often has fewer months)
	const katSumme = (rs: SimRow[]) => {
		const t: Record<string, number> = {};
		for (const r of rs) for (const [k, v] of Object.entries(r.cats)) if (k !== 'Zieletappen') t[k] = (t[k] || 0) + v;
		return t;
	};
	const jetzt = katSumme(rows),
		vor = katSumme(vorRows);
	const kategorien = Object.entries(jetzt)
		.filter(([, v]) => v >= 0.5)
		.sort((a, b) => b[1] - a[1])
		.slice(0, 6)
		.map(([name, betrag]) => {
			const a = vor[name] ? vor[name] / vorRows.length : 0;
			return { name, betrag, aenderung: a >= 0.5 ? (betrag / rows.length / a - 1) * 100 : null };
		});

	// Pots: what was saved up and spent in the year; the largest expenses
	const toepfe: Rueckblick['toepfe'] = [];
	const ausgaben: Rueckblick['ausgaben'] = [];
	if (R) {
		const J = rlJahr(R, y);
		for (const t of J.toepfe) {
			if (!t.aktiv || (!t.t.plan && t.aus < 0.5)) continue;
			toepfe.push({ id: t.t.id, name: t.t.name, anfang: t.uebertrag, angespart: t.rate + t.ein, ausgegeben: t.aus, ende: t.ende });
		}
		const name = (id: string) => R.toepfe.get(id)?.name ?? '';
		R.buchungen
			.filter((b) => b.von && b.von !== SPAR && !b.nach && yearOf(buchMonat(b)) === y)
			.sort((a, b) => b.betrag - a.betrag)
			.slice(0, 5)
			.forEach((b) => ausgaben.push({ text: b.text, topf: name(b.von), betrag: b.betrag, datum: b.datum }));
	}

	const notizen = rows.filter((r) => r.notiz).map((r) => ({ mi: r.mi, text: r.notiz }));

	const imJahr = (e: EtappenErgebnis, j: number) => !e.ausserhalb && yearOf(e.t) === j;
	const nachDatum = (a: RbEtappe, b: RbEtappe) => a.mi - b.mi;

	// What changes in the next year: the weightiest changes, by date
	const aenderungen = veraenderungen(sim)
		.filter((v) => yearOf(v.mi) === y + 1)
		.sort((a, b) => b.gewicht - a.gewicht)
		.slice(0, 6)
		.sort((a, b) => a.mi - b.mi)
		.map((v) => {
			const regel = Math.abs(v.proMonat) >= 1;
			const text = v.gruende.length > 2 ? `${v.gruende[0].text}, ${v.gruende[1].text} und mehr` : v.gruende.map((g) => g.text).join(', ');
			return { mi: v.mi, text, betrag: regel ? v.proMonat : v.einmalig, einmalig: !regel };
		});

	return {
		y,
		von,
		bis,
		laufend: bis >= heute,
		heute,
		planStart: sim.start,
		anfang,
		ende,
		abweichung,
		bester,
		schwaechster,
		geld,
		vorjahr,
		kategorien,
		toepfe,
		ausgaben,
		notizen,
		etappen: etappen.filter((e) => imJahr(e, y)).map(etappe).sort(nachDatum),
		naechste: etappen.filter((e) => imJahr(e, y + 1)).map(etappe).sort(nachDatum),
		aenderungen,
	};
}

const lage = (d: number) => (Math.abs(d) < 0.5 ? 'genau wie geplant' : `${eur(Math.abs(d))} ${d > 0 ? 'mehr' : 'weniger'} als geplant`);

/** The sentence at the top of the review: how the capital developed in the year and how that fits the plan */
export function rueckblickSatz(rb: Rueckblick): string {
	const a = rb.anfang.ist ?? rb.anfang.plan;
	const wann = rb.anfang.planbeginn ? ` (Planbeginn im ${MONATE[rb.von % 12]})` : '';
	if (rb.ende.ist === null) {
		const e = rb.ende.plan;
		const verb = e >= a ? (rb.laufend ? 'wächst' : 'wuchs') : rb.laufend ? 'sinkt' : 'sank';
		return `Laut Plan ${verb} das Kapital ${rb.y} von ${eur(a)}${wann} auf ${eur(e)}. Für ${rb.y} ist kein Ist-Stand eingetragen, die Zahlen kommen allein aus dem Plan.`;
	}
	const e = rb.ende.ist;
	const bis = rb.ende.mi === rb.bis && !rb.laufend ? '' : ` bis Ende ${MONATE[rb.ende.mi % 12]}`;
	// Without an actual balance at the start of the year no "von … auf …": plan and reality would be side by side
	let satz =
		rb.anfang.ist !== null
			? `${rb.y} ist euer Kapital${bis} von ${eur(a)}${wann} auf ${eur(e)} ${e >= a ? 'gewachsen' : 'gesunken'}.`
			: `Ende ${monthLong(rb.ende.mi)} lag euer Kapital bei ${eur(e)}.`;
	// In the first plan year the distance to the plan is exactly the distance since the plan began (like the tile)
	if (rb.anfang.planbeginn) satz += ` Das sind ${lage(e - rb.ende.plan)}.`;
	else if (rb.abweichung) {
		const vonMi = rb.abweichung.vonMi;
		const ab = vonMi === rb.von - 1 ? '' : vonMi === rb.planStart - 1 ? `, gerechnet ab Planbeginn im ${monthLong(rb.planStart)}` : `, gerechnet ab dem Ist-Stand Ende ${monthLong(vonMi)}`;
		satz += ` Im Jahr kamen ${lage(rb.abweichung.summe)} dazu${ab}.`;
	}
	return satz;
}

/** "seit Ende Dezember 2025 bis Ende November 2026" for the deviation */
export function abschnittText(a: { vorMi: number; mi: number }): string {
	if (a.mi - a.vorMi === 1) return `im ${monthLong(a.mi)}`;
	return `von ${MONATE[(a.vorMi + 1) % 12]}${yearOf(a.vorMi + 1) !== yearOf(a.mi) ? ' ' + yearOf(a.vorMi + 1) : ''} bis ${monthLong(a.mi)}`;
}

/** Change against the previous year as an average per month in %, null without a previous year or without a value there */
export function zumVorjahr(jetzt: number, monate: number, vor: number | undefined, vorMonate: number | undefined): number | null {
	if (vor === undefined || !vorMonate || Math.abs(vor) < 0.5) return null;
	return ((jetzt / monate) / (vor / vorMonate) - 1) * 100 * Math.sign(vor);
}
