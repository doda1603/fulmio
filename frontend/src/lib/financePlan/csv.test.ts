import { describe, expect, it } from 'vitest';
import { monatswerteCsv } from './csv';
import { beispielDaten, normalize } from './model';
import { ruecklagenRechnen } from './ruecklagen';
import { simulate } from './simulate';

function csv(aendern: (sz: ReturnType<typeof beispielDaten>['szenarien'][number]) => void = () => {}) {
	const roh = beispielDaten();
	aendern(roh.szenarien[0]);
	const d = normalize(roh), sim = simulate(d.szenarien[0], d.ist, d.ruecklagen.buchungen, d.rente);
	const text = monatswerteCsv(sim, ruecklagenRechnen(sim, d.ruecklagen.buchungen, d));
	return { sim, text, zeilen: text.slice(1).split('\r\n').map((z) => z.split(';')) };
}

describe('Export für Excel', () => {
	it('beginnt mit dem BOM und hat je Monat eine Zeile mit gleich vielen Spalten', () => {
		const { sim, text, zeilen } = csv();
		expect(text.startsWith('\ufeffMonat;Einnahmen;Ausgaben;')).toBe(true);
		expect(zeilen).toHaveLength(sim.horizon.length + 1);
		expect(new Set(zeilen.map((z) => z.length)).size).toBe(1);
		const k = zeilen[0].indexOf('Kapital');
		expect(zeilen[1][k]).toBe(sim.horizon[0].saldo.toFixed(2).replace('.', ','));
	});

	it('nennt Depot, Steuern und Schulden nur, wenn es sie gibt', () => {
		const ohne = csv((sz) => { delete sz.depot; delete sz.steuer; delete sz.kredite; }).zeilen[0];
		expect(ohne).not.toContain('Depot');
		expect(ohne).not.toContain('Steuern');
		expect(ohne).not.toContain('Restschuld Kredite');
		const mit = csv((sz) => { sz.depot = { start: 1000, rendite: 5, plaene: [] } as never; sz.steuer = { satz: 26.375, frei: 1000, teil: 30 } as never; }).zeilen[0];
		expect(mit).toEqual(expect.arrayContaining(['Depot', 'Ins Depot', 'Ist Depot', 'Steuern']));
	});

	it('verdoppelt Anführungszeichen in Notizen', () => {
		const { sim } = csv(), mk = sim.horizon[0].mk;
		expect(csv((sz) => void (sz.monate = { [mk]: { korrektur: 0, notiz: 'Bonus "extra"' } })).text).toContain('"Bonus ""extra"""');
	});
});
