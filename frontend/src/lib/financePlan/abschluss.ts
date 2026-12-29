/**
 * Finance plan: month-end closing. At the end of the month, enter the real account balances (actual balances),
 * book what was paid from the reserve pots as an expense, and add a note on the month. Afterwards it
 * shows how the month went compared to the plan. This is the calculation without an interface, the dialog is in
 * `components/financePlan/panels/Abschluss.tsx`, the push reminder in the backend (`push_finance.go`).
 */
import { selectOrdinal, t } from '@lingui/core/macro';
import { MONATE, eur, idxToYm, monthLong, ymToIdx } from './format';
import type { Buchung, FinanzDaten, Szenario } from './model';
import type { Ruecklagen } from './ruecklagen';
import { simulate, type SimOptions } from './simulate';
import { sollIst } from './sollIst';

/** From this day on the current month can already be closed: salary and debits are mostly through */
export const VORZIEHEN_AB_TAG = 25;

export interface AbschlussMonat {
	mi: number;
	mk: string;
	/** the savings balance (without investment account: the capital) for this month is in; the investment account is optional */
	erledigt: boolean;
	/** the current month, shortly before its end */
	vorgezogen: boolean;
}

/** Is the investment account entered alongside the savings account? Like the column "Ist Depot" in "Monat für Monat" */
export const mitDepot = (data: FinanzDaten, sz: Szenario): boolean => !!sz.depot || Object.keys(data.istDepot ?? {}).length > 0;

const erledigt = (data: FinanzDaten, mk: string): boolean => mk in data.ist;

/**
 * The month a closing concerns now: the most recently ended one as long as it is open. From
 * VORZIEHEN_AB_TAG of the current month also the current one, if the previous one is done (or lies
 * before the plan). Otherwise the most recently ended one as done; null as long as the plan has not started.
 */
export function abschlussMonat(data: FinanzDaten, sz: Szenario, heute: number, tag: number): AbschlussMonat | null {
	const start = ymToIdx(sz.grund.startmonat);
	const monat = (mi: number, vorgezogen: boolean): AbschlussMonat => {
		const mk = idxToYm(mi);
		return { mi, mk, erledigt: erledigt(data, mk), vorgezogen };
	};
	const vor = heute - 1;
	if (vor >= start && !erledigt(data, idxToYm(vor))) return monat(vor, false);
	if (tag >= VORZIEHEN_AB_TAG && heute >= start && !erledigt(data, idxToYm(heute))) return monat(heute, true);
	return vor >= start ? monat(vor, false) : null;
}

/** Without the actual balances of this month; an empty istDepot is dropped */
function ohneMonat(data: FinanzDaten, mk: string) {
	const ist = { ...data.ist };
	delete ist[mk];
	const istDepot = { ...(data.istDepot ?? {}) };
	delete istDepot[mk];
	return { ist, istDepot };
}

export interface Erwartet {
	/** what the plan expects for the end of the month, starting from the last actual balance before it */
	spar: number;
	depot: number;
	gesamt: number;
}

/** What the plan expects at the end of this month, calculated from the last actual balance before it */
export function erwartet(sz: Szenario, data: FinanzDaten, mk: string, opts: SimOptions = {}): Erwartet | null {
	const { ist, istDepot } = ohneMonat(data, mk);
	const sim = simulate({ ...sz, grund: { ...sz.grund, istAnpassen: true } }, ist, data.ruecklagen.buchungen, data.rente, { ...opts, istDepot, light: true });
	const r = sim.rows[ymToIdx(mk) - sim.start];
	if (!r) return null;
	return { spar: r.spar, depot: r.depot, gesamt: r.saldo };
}

export interface AbschlussVergleich {
	mi: number;
	ist: number;
	/** Plan without actual balances and the deviation since the start of the plan */
	soll: number;
	diff: number;
	/** Plan from the previous actual balance on and the deviation since then */
	sollAbVorher: number;
	diffAbVorher: number;
	/** Month of the previous actual balance, null without one */
	vorMi: number | null;
	/** Month in which the plan starts */
	start: number;
}

/**
 * Compares the entered balances with the plan, like "Plan und Wirklichkeit" in the overview
 * (`sollIst`). An empty value (null) means: not entered, the plan applies for it. Without both, null.
 */
export function abschlussVergleich(sz: Szenario, data: FinanzDaten, mk: string, spar: number | null, depot: number | null, opts: SimOptions = {}): AbschlussVergleich | null {
	if (spar === null && depot === null) return null;
	const { ist, istDepot } = ohneMonat(data, mk);
	if (spar !== null) ist[mk] = spar;
	if (depot !== null) istDepot[mk] = depot;
	const si = sollIst(sz, ist, data.ruecklagen.buchungen, data.rente, { ...opts, istDepot });
	const mi = ymToIdx(mk);
	const i = si.punkte.findIndex((p) => p.mi === mi);
	if (i < 0) return null;
	const p = si.punkte[i];
	return { mi, ist: p.ist, soll: p.soll, diff: p.diff, sollAbVorher: p.sollAbVorher, diffAbVorher: p.diffAbVorher, vorMi: i > 0 ? si.punkte[i - 1].mi : null, start: si.start };
}

/** Where the account stands, the end of a sentence with "liegen" */
const lage = (d: number): string => (Math.abs(d) < 0.5 ? t`genau auf dem Plan` : d > 0 ? t`${eur(d)} über dem Plan` : t`${eur(-d)} unter dem Plan`);

/** „Seit Ende Oktober kamen 230 € mehr dazu als geplant. Insgesamt liegt ihr 1.240 € unter dem Plan seit Beginn im Januar 2027.“ */
export function vergleichSatz(v: AbschlussVergleich): string {
	const wo = lage(v.diff), beginn = monthLong(v.start);
	if (v.vorMi === null) return t`Ende ${MONATE[v.mi % 12]} liegt ihr damit ${wo}, gerechnet seit Beginn im ${beginn}.`;
	const d = v.diffAbVorher, vorher = monthLong(v.vorMi);
	const zuletzt =
		Math.abs(d) < 0.5 ? t`Seit Ende ${vorher} lief alles genau nach Plan.` : d > 0 ? t`Seit Ende ${vorher} kamen ${eur(d)} mehr dazu als geplant.` : t`Seit Ende ${vorher} fehlen ${eur(-d)} gegenüber dem Plan.`;
	return `${zuletzt} ${t`Insgesamt liegt ihr ${wo}, gerechnet seit Beginn im ${beginn}.`}`;
}

/** Short form for the message after closing: "230 € über dem Plan" (since the previous actual balance, else since the start) */
export function vergleichKurz(v: AbschlussVergleich): string {
	return v.vorMi === null ? lage(v.diff) : t`seit ${MONATE[v.vorMi % 12]} ${lage(v.diffAbVorher)}`;
}

export interface TopfImMonat {
	id: string;
	name: string;
	/** Balance at the end of the month, with all bookings up to then */
	stand: number;
	/** expenses already booked in this month */
	ausgaben: Buchung[];
}

/** The pots of the planning with their balance at month end and the expenses already booked in the month */
export function toepfeImMonat(R: Ruecklagen, mi: number): TopfImMonat[] {
	const k = Math.min(Math.max(mi - R.first, 0), R.N - 1);
	const imMonat = R.proMonat.get(k) ?? [];
	return [...R.toepfe.values()]
		.filter((t) => t.plan)
		.map((t) => ({ id: t.id, name: t.name, stand: t.bal[k], ausgaben: imMonat.filter((b) => b.von === t.id && !b.nach) }));
}

/** Date for an expense from the closing: today if the month is currently running, otherwise its last day */
export function abschlussDatum(mk: string, heute: string): string {
	if (heute.slice(0, 7) === mk) return heute;
	const [y, m] = mk.split('-').map(Number);
	return `${mk}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

export interface Erinnerung {
	enabled: boolean;
	/** Day of the month, 1 to ERINNERUNG_MAX_TAG */
	day: number;
	/** HH:MM */
	at: string;
}
/** Every month has this day; mirrors FinanceReminderMaxDay in the backend */
export const ERINNERUNG_MAX_TAG = 28;

/** „am 1. jedes Monats um 9:00 Uhr“ */
export function erinnerungText(e: Pick<Erinnerung, 'day' | 'at'>): string {
	const [h, m] = e.at.split(':');
	const zeit = `${+h}:${m}`;
	return t`am ${selectOrdinal(e.day, { other: '#.' })} jedes Monats um ${zeit} Uhr`;
}
