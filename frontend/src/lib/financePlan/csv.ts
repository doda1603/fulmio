import { t } from '@lingui/core/macro';
import { decimalMark } from '../i18n/format';
import type { Ruecklagen } from './ruecklagen';
import type { Sim, SimRow } from './simulate';

const zahl = (v: number | null | undefined): string => (v === null || v === undefined ? '' : (Math.round(v * 100) / 100).toFixed(2).replace('.', decimalMark));
/** What a spreadsheet of this language expects between two columns */
const TRENNER = decimalMark === ',' ? ';' : ',';

/** The plan's monthly values for a spreadsheet: in German with semicolon and decimal comma, as Excel expects them there, plus a BOM */
export function monatswerteCsv(sim: Sim, rl: Ruecklagen | null): string {
	const schuld = sim.horizon.some((r) => r.schuld > 0.005), depot = !!sim.sz.depot, steuer = !!sim.sz.steuer;
	const rlStand = (mi: number) => (rl && mi >= rl.first && mi <= rl.last ? rl.total[mi - rl.first] : null);
	const spalten: [string, (r: SimRow) => number | null | undefined, wenn?: boolean][] = [
		[t`Einnahmen`, (r) => r.ein],
		[t`Ausgaben`, (r) => r.aus],
		[t`Pauschal`, (r) => r.pausch],
		[t`Korrektur`, (r) => r.korr],
		[t`Umbuchung Rücklagenkonto`, (r) => r.umb],
		[t`Entnahmen Zieletappen`, (r) => r.entnahme],
		[t`Zinsen`, (r) => r.zins],
		[t`Steuern`, (r) => r.steuer, steuer],
		[t`Überschuss`, (r) => r.ueberschuss],
		[t`Ins Depot`, (r) => r.depotZu - r.depotVerkauf, depot],
		[t`Sparkonto`, (r) => r.spar, depot],
		[t`Depot`, (r) => r.depot, depot],
		[t`Kapital`, (r) => r.saldo],
		[t`Ist-Stand`, (r) => (depot ? r.istSpar : r.ist)],
		[t`Ist Depot`, (r) => r.istDepot, depot],
		[t`Rücklagenkonto`, (r) => rlStand(r.mi)],
		[t`Restschuld Kredite`, (r) => r.schuld, schuld],
	];
	const da = spalten.filter(([, , wenn = true]) => wenn);
	const zeilen = sim.horizon.map((r) => [r.mk, ...da.map(([, wert]) => zahl(wert(r))), `"${(r.notiz || '').replace(/"/g, '""')}"`]);
	return '\ufeff' + [[t`Monat`, ...da.map(([name]) => name), t`Notiz`], ...zeilen].map((z) => z.join(TRENNER)).join('\r\n');
}
