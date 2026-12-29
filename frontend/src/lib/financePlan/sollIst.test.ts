import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { normalize } from './model';
import { simulate } from './simulate';
import { abweichungen, sollIst, type SollIst, type SollIstPunkt } from './sollIst';

const plan = () => normalize(structuredClone(DATASET_FULL));
const opts = { heute: ymToIdx('2026-12') };

describe('sollIst', () => {
	it('vergleicht jeden Ist-Stand mit dem Plan ohne Ist-Stände', () => {
		const d = plan();
		const sz = d.szenarien[0]; // Actual balances March 2027 (9,100 €) and August 2027 (15,500.50 €), adjustment on
		const r = sollIst(sz, d.ist, d.ruecklagen.buchungen, d.rente, opts);
		const ohne = simulate({ ...sz, grund: { ...sz.grund, istAnpassen: false } }, {}, d.ruecklagen.buchungen, d.rente, opts);
		const soll = (ym: string) => ohne.rows.find((x) => x.mi === ymToIdx(ym))!.saldo;
		expect(r.punkte.map((p) => p.mi)).toEqual([ymToIdx('2027-03'), ymToIdx('2027-08')]);
		expect(r.punkte[0]).toMatchObject({ ist: 9100, monate: 3 });
		expect(r.punkte[0].soll).toBeCloseTo(soll('2027-03'), 6);
		expect(r.punkte[0].diff).toBeCloseTo(9100 - soll('2027-03'), 6);
		// the first actual balance: since plan start = since the previous one
		expect(r.punkte[0].diffAbVorher).toBeCloseTo(r.punkte[0].diff, 6);
		expect(r.letzter!.monate).toBe(5);
		expect(r.proMonat).toBeCloseTo(r.letzter!.diff / 8, 6);
	});

	it('rechnet die Abweichung seit dem vorigen Ist-Stand ab dessen echtem Wert', () => {
		const d = plan();
		const sz = d.szenarien[0];
		const r = sollIst(sz, d.ist, d.ruecklagen.buchungen, d.rente, opts);
		// Plan from March with the real March balance: the plan without actuals, shifted by the March deviation plus five months of interest (3 %)
		const [maerz, aug] = r.punkte;
		expect(aug.sollAbVorher - aug.soll).toBeCloseTo(maerz.diff * Math.pow(1.03, 5 / 12), 2);
		expect(aug.diffAbVorher).toBeCloseTo(aug.ist - aug.sollAbVorher, 6);
		expect(aug.diff).toBeCloseTo(aug.ist - aug.soll, 6);
	});

	it('gibt ohne Ist-Stände leere Ergebnisse', () => {
		const d = plan();
		const r = sollIst(d.szenarien[0], {}, [], d.rente, opts);
		expect(r).toMatchObject({ punkte: [], letzter: null, proMonat: null });
	});
});

describe('abweichungen', () => {
	const punkt = (mi: number, diff = 1): SollIstPunkt => ({ mi, ist: 0, soll: 0, diff, sollAbVorher: 0, diffAbVorher: 0, monate: 1 });
	const si = (mis: number[]): SollIst => ({ punkte: mis.map((m) => punkt(m)), letzter: mis.length ? punkt(mis[mis.length - 1]) : null, proMonat: null, start: 0 });

	it('gibt jedem Monat einen Platz, auch ohne Ist-Stand, und ist mindestens ein Jahr breit', () => {
		const a = abweichungen(si([10, 13, 14]))!;
		expect([a.von, a.bis, a.aeltere]).toEqual([10, 21, 0]);
		expect(a.plaetze.map((p) => p?.mi ?? null)).toEqual([10, null, null, 13, 14, null, null, null, null, null, null, null]);
	});
	it('zeigt die letzten drei Jahre und zählt, was davor liegt', () => {
		const a = abweichungen(si([10, 20, 30, 60]))!;
		expect([a.von, a.bis, a.aeltere]).toEqual([25, 60, 2]);
		expect(a.plaetze).toHaveLength(36);
	});
	it('braucht zwei Ist-Stände', () => {
		expect(abweichungen(null)).toBeNull();
		expect(abweichungen(si([]))).toBeNull();
		expect(abweichungen(si([10]))).toBeNull();
	});
});
