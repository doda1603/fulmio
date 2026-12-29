import type { Ruecklagen } from './ruecklagen';
import type { Sim, SimRow } from './simulate';

const zahl = (v: number | null | undefined): string => (v === null || v === undefined ? '' : (Math.round(v * 100) / 100).toFixed(2).replace('.', ','));

/** The plan's monthly values for a spreadsheet: semicolon, decimal comma and BOM, as German Excel expects them */
export function monatswerteCsv(sim: Sim, rl: Ruecklagen | null): string {
	const schuld = sim.horizon.some((r) => r.schuld > 0.005), depot = !!sim.sz.depot, steuer = !!sim.sz.steuer;
	const rlStand = (mi: number) => (rl && mi >= rl.first && mi <= rl.last ? rl.total[mi - rl.first] : null);
	const spalten: [string, (r: SimRow) => number | null | undefined, wenn?: boolean][] = [
		['Einnahmen', (r) => r.ein],
		['Ausgaben', (r) => r.aus],
		['Pauschal', (r) => r.pausch],
		['Korrektur', (r) => r.korr],
		['Umbuchung Rücklagenkonto', (r) => r.umb],
		['Entnahmen Zieletappen', (r) => r.entnahme],
		['Zinsen', (r) => r.zins],
		['Steuern', (r) => r.steuer, steuer],
		['Überschuss', (r) => r.ueberschuss],
		['Ins Depot', (r) => r.depotZu - r.depotVerkauf, depot],
		['Sparkonto', (r) => r.spar, depot],
		['Depot', (r) => r.depot, depot],
		['Kapital', (r) => r.saldo],
		['Ist-Stand', (r) => (depot ? r.istSpar : r.ist)],
		['Ist Depot', (r) => r.istDepot, depot],
		['Rücklagenkonto', (r) => rlStand(r.mi)],
		['Restschuld Kredite', (r) => r.schuld, schuld],
	];
	const da = spalten.filter(([, , wenn = true]) => wenn);
	const zeilen = sim.horizon.map((r) => [r.mk, ...da.map(([, wert]) => zahl(wert(r))), `"${(r.notiz || '').replace(/"/g, '""')}"`]);
	return '\ufeff' + [['Monat', ...da.map(([name]) => name), 'Notiz'], ...zeilen].map((z) => z.join(';')).join('\r\n');
}
