/**
 * Finance plan: amounts in today's money, for the toggle in the overview and in the Rente tab. The plan is still
 * calculated and saved in the amounts that will actually flow; from them this builds a second monthly calculation
 * in which every amount is divided by the inflation of its month (`teuerung`, the inflation in the basic settings).
 * Charts and tables simply use that one, with no conversion of their own.
 *
 * It does not add up from month to month: the previous balance plus surplus plus interest is more than the new
 * balance, and inflation took what is missing. Anyone adding up payments across months (`unterschied`,
 * `veraenderungen`) therefore takes `nominal` and divides at the end.
 */
import type { Auswertung } from './vergleich';
import { teuerung, type EtappenErgebnis, type RenteErgebnis, type Sim, type SimRow } from './simulate';

/** Money amounts of a row. `vor` and `real` are handled separately, single items and categories are in lists */
/* eslint-disable lingui/no-unlocalized-strings -- keys */
export const GELD = [
	'ein', 'aus', 'pausch', 'korr', 'umb', 'entnahme', 'zins', 'regulaer', 'zu', 'ab', 'ueberschuss', 'saldo', 'ist', 'istSpar', 'istDepot',
	'spar', 'depot', 'depotZu', 'depotVerkauf', 'depotFest', 'sparrate', 'kreditEin', 'umgeschuldet', 'schuld', 'werte', 'steuer', 'kauf', 'frei',
] as const satisfies readonly (keyof SimRow)[];
/* eslint-enable lingui/no-unlocalized-strings */

const gemerkt = new WeakMap<Sim, Sim>();
const teile = (o: Record<string, number>, t: number) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / t]));

/** The same monthly calculation in today's money (remembered per calculation). Without inflation it is the same one */
export function inHeutigemGeld(sim: Sim): Sim {
	if (!sim.iM || sim.nominal) return sim;
	const da = gemerkt.get(sim);
	if (da) return da;
	const rows = sim.rows.map((r) => {
		const t = teuerung(sim, r.mi), x = { ...r };
		for (const k of GELD) if (r[k] !== null) (x[k] as number) = r[k]! / t;
		x.vor = r.vor / teuerung(sim, r.mi - 1);
		x.real = x.saldo;
		x.items = r.items.map((i) => ({ ...i, betrag: i.betrag / t }));
		x.cats = teile(r.cats, t);
		x.catsIn = teile(r.catsIn, t);
		x.etappen = r.etappen.map((e) => ({ ...e, betrag: e.betrag / t }));
		return x;
	});
	const t0 = teuerung(sim, sim.start - 1);
	const out: Sim = {
		...sim, rows, horizon: rows.slice(0, sim.n), nominal: sim,
		startkapital: sim.startkapital / t0, depotStart: sim.depotStart / t0, schuldStart: sim.schuldStart / t0, werteStart: sim.werteStart / t0,
	};
	gemerkt.set(sim, out);
	return out;
}

/** Pension from the rows the plan creates itself (as in renteRechnen) */
const renteVon = (r: SimRow) => r.items.reduce((s, i) => (i.auto && i.art === 'einnahme' ? s + i.betrag : s), 0);

/**
 * The retirement verdict in today's money: need, forecast and buffer at the end of the month it hinges on, the first
 * retirement year and the years until the end. Each month is converted on its own, `sim` is the calculation in actual
 * amounts.
 */
export function renteHeutig(R: RenteErgebnis, sim: Sim): RenteErgebnis {
	const t = teuerung(sim, R.vorMi), tE = teuerung(sim, R.endeMi), { rows } = inHeutigemGeld(sim);
	const summe = (teil: SimRow[], f: (r: SimRow) => number) => teil.reduce((s, r) => s + f(r), 0);
	const jahre = R.jahre?.map((J) => {
		const k = J.last - sim.start, teil = rows.slice(k - J.n + 1, k + 1);
		return { ...J, ab: J.abHeute, rente: summe(teil, renteVon), ue: summe(teil, (r) => r.ueberschuss), zins: summe(teil, (r) => r.zins), steuer: summe(teil, (r) => r.steuer), end: rows[k].saldo };
	});
	const e = R.erstes, erste = e ? rows.slice(R.kS, R.kS + e.m) : [];
	return {
		...R, bedarf: R.bedarf / t, prognose: R.prognose / t, puffer: R.puffer / t, endKapital: R.endKapital / tE,
		need: R.need.map((v, i) => v / teuerung(sim, sim.start + R.kB + i)),
		...(jahre ? { jahre } : {}),
		...(e
			? { erstes: { ...e, ab: e.abHeute, ein: summe(erste, (r) => r.zu) / e.m, rente: summe(erste, renteVon) / e.m, ausKapital: Math.max(0, -summe(erste, (r) => r.ueberschuss) / e.m), posten: e.posten.map((p) => ({ ...p, mtl: p.heute })) } }
			: {}),
	};
}

/** A goal in today's money, relative to its target month */
export function etappeHeutig(e: EtappenErgebnis, sim: Sim): EtappenErgebnis {
	const t = teuerung(sim, e.vorStart ? sim.start - 1 : e.t);
	const f = (v: number | undefined) => (v === undefined ? undefined : v / t);
	return { ...e, ziel: e.ziel / t, wert: f(e.wert), puffer: f(e.puffer), luecke: f(e.luecke), davor: f(e.davor) };
}

/** Monthly calculation, retirement and goals together, for the comparison and the card after a change */
export function auswertungHeutig(a: Auswertung): Auswertung {
	return { ...a, sim: inHeutigemGeld(a.sim), rente: a.rente && renteHeutig(a.rente, a.sim), etappen: a.etappen.map((e) => etappeHeutig(e, a.sim)) };
}
