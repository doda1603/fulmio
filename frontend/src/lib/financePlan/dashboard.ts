/**
 * Finance plan on the dashboard. The server only knows the encrypted envelope; the numbers
 * come from the state this device stored when the plan was last opened
 * (readDevicePlan in financePlanDevice.ts). The calculation is as in the overview tab: active
 * scenario, retirement as the first goal, capital at the end of the month.
 */
import { t } from '@lingui/core/macro';
import type { DevicePlan } from '../financePlanDevice';
import { listOf } from '../i18n/format';
import { locale } from '../i18n/language';
import { clamp, sum } from './format';
import { aktivesSzenario, normalize } from './model';
import { evalEtappen, naechsteEtappe, renteEtappe, renteRechnen, simulate } from './simulate';

/** At most this many points in the history, otherwise the line on the card turns into a solid stroke */
export const VERLAUF_PUNKTE = 72;

/** What the server says about the plan (dashboard, `finance_plan`) */
export interface PlanServerStand {
	id: string;
	version: number;
}

/**
 * Does the state on the device match the plan on the server?
 * - `offline`: server unknown (dashboard not loaded), the device state applies
 * - `aktuell`: same version
 * - `ungesichert`: the device has changes that are not saved yet
 * - `veraltet`: someone has saved since, the numbers are from before
 * - `fremd`: a different plan or none at all anymore, the device state does not count
 */
export type GeraeteStand = 'offline' | 'aktuell' | 'ungesichert' | 'veraltet' | 'fremd';

export function geraeteStand(device: DevicePlan, server: PlanServerStand | null | undefined): GeraeteStand {
	if (server === undefined) return 'offline';
	if (server === null || !device.planId || device.planId !== server.id) return 'fremd';
	if (server.version > device.version) return 'veraltet';
	return device.unsynced ? 'ungesichert' : 'aktuell';
}

export interface NaechsteEtappe {
	name: string;
	/** Target month as a month index */
	mi: number;
	ok: boolean;
	/** Buffer if on track, otherwise the missing amount (both ≥ 0) */
	betrag: number;
	ruhestand: boolean;
}

export interface PlanKennzahlen {
	szenario: string;
	szenarien: number;
	/** Month that "now" refers to, within the plan */
	jetztMi: number;
	/** The plan only starts after this month; the capital is then the starting capital */
	vorStart: boolean;
	kapital: number;
	/** Capital plus assets minus debts at the same point in time; null without assets and debts */
	gesamt: number | null;
	startMi: number;
	endeMi: number;
	ende: number;
	/** Capital at the end of each month over the whole plan, thinned to VERLAUF_PUNKTE */
	verlauf: number[];
	/** Position of "now" in the history, 0 to 1 */
	jetztAnteil: number;
	/** Average regular surplus per month over the next twelve months (without loan payouts) */
	ueberschuss: number;
	etappenOk: number;
	etappenAlle: number;
	naechste: NaechsteEtappe | null;
	/** First month from now on with negative capital */
	minusAb: number | null;
}

/** Takes every nth month, the last one always. */
function ausduennen(werte: number[], max: number): number[] {
	if (werte.length <= max) return werte;
	const schritt = (werte.length - 1) / (max - 1);
	return Array.from({ length: max }, (_, i) => werte[Math.round(i * schritt)]);
}

/** Key figures for the dashboard card; null if the state cannot be read. */
export function planKennzahlen(raw: unknown, jetzt: number): PlanKennzahlen | null {
	let data;
	try {
		data = normalize(raw);
	} catch {
		return null;
	}
	const sz = aktivesSzenario(data);
	if (!sz) return null;
	const personName = (w: number) => data.personen?.[w - 1] || t`Person ${w}`;
	const sim = simulate(sz, data.ist, data.ruecklagen.buchungen, data.rente, { personName, istDepot: data.istDepot });
	const rows = sim.rows.slice(0, sim.n);
	if (!rows.length) return null;

	const rente = renteRechnen(sim);
	const auto = rente && !rente.leer ? renteEtappe(rente) : null;
	const etappen = evalEtappen(sim, auto);

	const vorStart = jetzt < sim.start;
	const k = clamp(jetzt - sim.start, 0, rows.length - 1);
	const zwoelf = rows.slice(k, k + 12);
	const last = rows[rows.length - 1];
	const offen = naechsteEtappe(etappen, jetzt);
	const minus = rows.slice(k).find((r) => r.saldo < 0);
	// Total wealth: like the line in the overview, only if there are assets or debts
	const werte = vorStart ? sim.werteStart : rows[k].werte,
		schuld = vorStart ? sim.schuldStart : rows[k].schuld;
	const kapital = vorStart ? sim.startkapital : rows[k].saldo;

	return {
		szenario: sz.name,
		szenarien: data.szenarien.length,
		jetztMi: sim.start + k,
		vorStart,
		kapital,
		gesamt: werte > 0.5 || schuld > 0.5 ? kapital + werte - schuld : null,
		startMi: sim.start,
		endeMi: last.mi,
		ende: last.saldo,
		verlauf: ausduennen(
			rows.map((r) => r.saldo),
			VERLAUF_PUNKTE
		),
		jetztAnteil: rows.length > 1 ? (vorStart ? 0 : k / (rows.length - 1)) : 0,
		ueberschuss: zwoelf.length ? sum(zwoelf, (r) => r.regulaer - r.kreditEin + r.umgeschuldet) / zwoelf.length : 0,
		etappenOk: etappen.filter((e) => e.ok).length,
		etappenAlle: etappen.length,
		naechste: offen
			? {
					name: offen.e.name,
					mi: offen.t,
					ok: !!offen.ok,
					betrag: Math.max(0, offen.ok ? (offen.puffer ?? 0) : (offen.luecke ?? -(offen.puffer ?? 0))),
					ruhestand: offen.auto
				}
			: null,
		minusAb: minus ? minus.mi : null
	};
}

/** When it was last saved, in short: "heute, 9:05", "gestern, 18:30", "vor 3 Tagen", "am 2. Dezember". */
export function geaendertText(iso: string | null | undefined, now: Date): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	const tag = (x: Date) => Math.round(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86_400_000);
	const diff = tag(now) - tag(d);
	const zeit = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
	if (diff <= 0) return t`heute, ${zeit}`;
	if (diff === 1) return t`gestern, ${zeit}`;
	if (diff < 7) return t`vor ${diff} Tagen`;
	return t`am ${d.toLocaleDateString(locale, { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })}`;
}

/** „mit Anna“, „mit Anna und Ben“, „mit Anna, Ben und Cara“ */
export function partnerText(namen: readonly string[]): string {
	return namen.length ? t`mit ${listOf(namen)}` : '';
}
