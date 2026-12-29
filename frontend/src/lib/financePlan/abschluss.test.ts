import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL, FIXED_NOW } from './__tests__/fixtures';
import { abschlussDatum, abschlussMonat, abschlussVergleich, erinnerungText, erwartet, mitDepot, toepfeImMonat, vergleichKurz, vergleichSatz } from './abschluss';
import { ymToIdx } from './format';
import { normalize, type FinanzDaten } from './model';
import { ruecklagenRechnen } from './ruecklagen';
import { simulate } from './simulate';

const daten = (): FinanzDaten => normalize(structuredClone(DATASET_FULL));
const sz = (d: FinanzDaten) => d.szenarien[0];

describe('abschlussMonat', () => {
	it('nimmt den zuletzt beendeten Monat, solange er offen ist', () => {
		const d = daten();
		const m = abschlussMonat(d, sz(d), ymToIdx('2027-06'), 3)!;
		expect(m).toEqual({ mi: ymToIdx('2027-05'), mk: '2027-05', erledigt: false, vorgezogen: false });
	});

	it('meldet einen eingetragenen Monat als erledigt und zieht ab dem 25. den laufenden vor', () => {
		const d = daten();
		expect(abschlussMonat(d, sz(d), ymToIdx('2027-04'), 10)).toMatchObject({ mk: '2027-03', erledigt: true });
		expect(abschlussMonat(d, sz(d), ymToIdx('2027-04'), 25)).toMatchObject({ mk: '2027-04', erledigt: false, vorgezogen: true });
		// If the previous one is still open, it takes precedence
		expect(abschlussMonat(d, sz(d), ymToIdx('2027-05'), 28)).toMatchObject({ mk: '2027-04', vorgezogen: false });
	});

	it('ein Depotstand allein schließt den Monat nicht ab, das Sparkonto schon', () => {
		const d = daten();
		expect(mitDepot(d, sz(d))).toBe(false);
		sz(d).depot = { start: 0, rendite: 5, plaene: [] };
		expect(mitDepot(d, sz(d))).toBe(true);
		d.istDepot = { '2027-05': 100 };
		expect(abschlussMonat(d, sz(d), ymToIdx('2027-06'), 3)).toMatchObject({ mk: '2027-05', erledigt: false });
		expect(abschlussMonat(d, sz(d), ymToIdx('2027-04'), 3)).toMatchObject({ mk: '2027-03', erledigt: true });
	});

	it('vor dem Plan gibt es nichts abzuschließen, im ersten Monat erst ab dem 25.', () => {
		const d = daten();
		expect(abschlussMonat(d, sz(d), ymToIdx('2026-12'), 15)).toBeNull();
		expect(abschlussMonat(d, sz(d), ymToIdx('2027-01'), 10)).toBeNull();
		expect(abschlussMonat(d, sz(d), ymToIdx('2027-01'), 26)).toMatchObject({ mk: '2027-01', vorgezogen: true });
	});
});

describe('Vergleich mit dem Plan', () => {
	beforeAll(() => {
		vi.useFakeTimers();
		vi.setSystemTime(FIXED_NOW);
	});
	afterAll(() => vi.useRealTimers());

	it('erwartet, was der Plan ab dem letzten Ist-Stand rechnet, ohne den Stand des Monats selbst', () => {
		const d = daten();
		const e = erwartet(sz(d), d, '2027-08')!;
		// Calculated from the actual balance in March, the entered August does not count
		const ohne = structuredClone(d);
		delete ohne.ist['2027-08'];
		const sim = simulate({ ...sz(ohne), grund: { ...sz(ohne).grund, istAnpassen: true } }, ohne.ist, ohne.ruecklagen.buchungen, ohne.rente);
		const r = sim.rows[ymToIdx('2027-08') - sim.start];
		expect(e.gesamt).toBeCloseTo(r.saldo, 6);
		expect(e.spar + e.depot).toBeCloseTo(e.gesamt, 6);
	});

	it('vergleicht wie „Plan und Wirklichkeit“: seit dem vorigen Ist-Stand und seit Beginn', () => {
		const d = daten();
		const e = erwartet(sz(d), d, '2027-05')!;
		const v = abschlussVergleich(sz(d), d, '2027-05', Math.round(e.gesamt) + 230, null)!;
		expect(v.vorMi).toBe(ymToIdx('2027-03'));
		expect(v.sollAbVorher).toBeCloseTo(e.gesamt, 6);
		expect(v.diffAbVorher).toBeCloseTo(230 + Math.round(e.gesamt) - e.gesamt, 6);
		expect(vergleichSatz(v)).toMatch(/^Seit Ende März 2027 kamen 2\d\d\u00a0€ mehr dazu als geplant\. Insgesamt liegt ihr .* dem Plan, gerechnet seit Beginn im Januar 2027\.$/);
		expect(vergleichKurz(v)).toMatch(/^seit März 2\d\d\u00a0€ über dem Plan$/);
	});

	it('ohne vorigen Ist-Stand zählt der Abstand seit Beginn', () => {
		const d = daten();
		d.ist = {};
		const e = erwartet(sz(d), d, '2027-02')!;
		const v = abschlussVergleich(sz(d), d, '2027-02', e.gesamt - 100, null)!;
		expect(v.vorMi).toBeNull();
		expect(v.diff).toBeCloseTo(-100, 6);
		expect(vergleichSatz(v)).toBe('Ende Februar liegt ihr damit 100\u00a0€ unter dem Plan, gerechnet seit Beginn im Januar 2027.');
		expect(vergleichKurz(v)).toBe('100\u00a0€ unter dem Plan');
		expect(abschlussVergleich(sz(d), d, '2027-02', null, null)).toBeNull();
	});

	it('ein später eingetragener Stand ersetzt den alten des Monats', () => {
		const d = daten();
		const v = abschlussVergleich(sz(d), d, '2027-03', 9300, null)!;
		expect(v.ist).toBe(9300);
	});
});

describe('Töpfe im Monat', () => {
	it('nennt den Stand am Monatsende und die Ausgaben, die schon gebucht sind', () => {
		const d = daten();
		const sim = simulate(sz(d), d.ist, d.ruecklagen.buchungen, d.rente);
		const R = ruecklagenRechnen(sim, d.ruecklagen.buchungen, d);
		const juli = toepfeImMonat(R, ymToIdx('2027-07'));
		expect(juli.map((t) => t.name)).toEqual(['Urlaub', 'Auto-Reparaturen']);
		const urlaub = juli[0];
		expect(urlaub.ausgaben.map((b) => b.id)).toEqual(['b1']);
		// 7 months of 250 € saved up, 1,800 € for Italy
		expect(urlaub.stand).toBeCloseTo(7 * 250 - 1800, 6);
		// Rebookings do not count as an expense
		expect(toepfeImMonat(R, ymToIdx('2027-09'))[0].ausgaben).toEqual([]);
	});
});

describe('Kleinigkeiten', () => {
	it('bucht am letzten Tag eines vergangenen Monats, im laufenden heute', () => {
		expect(abschlussDatum('2027-02', '2027-03-04')).toBe('2027-02-28');
		expect(abschlussDatum('2028-02', '2028-03-01')).toBe('2028-02-29');
		expect(abschlussDatum('2027-03', '2027-03-27')).toBe('2027-03-27');
	});

	it('beschreibt die Erinnerung', () => {
		expect(erinnerungText({ day: 1, at: '09:00' })).toBe('am 1. jedes Monats um 9:00 Uhr');
		expect(erinnerungText({ day: 28, at: '18:30' })).toBe('am 28. jedes Monats um 18:30 Uhr');
	});
});
