import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL, FIXED_NOW } from './__tests__/fixtures';
import { sum, yearOf, ymToIdx } from './format';
import { normalize, type FinanzDaten } from './model';
import { ruecklagenRechnen } from './ruecklagen';
import { abschnittText, rueckblick, rueckblickHinweisJahr, rueckblickJahre, rueckblickSatz, rueckblickStandardJahr, zumVorjahr } from './rueckblick';
import { evalEtappen, simulate } from './simulate';
import { sollIst } from './sollIst';

const daten = (): FinanzDaten => normalize(structuredClone(DATASET_FULL));

describe('Jahresrückblick', () => {
	// evalEtappen reads the clock
	beforeAll(() => {
		vi.useFakeTimers();
		vi.setSystemTime(FIXED_NOW);
	});
	afterAll(() => vi.useRealTimers());

	const d = daten();
	const sz = d.szenarien[0];
	const sim = simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente);
	const R = ruecklagenRechnen(sim, d.ruecklagen.buchungen, d);
	const etappen = evalEtappen(sim);
	const heute = ymToIdx('2030-01');
	const rb = (y: number, h = heute) => rueckblick(sim, d, R, etappen, y, h)!;

	it('kennt die Jahre vom Planbeginn bis heute und zeigt im Dezember das laufende', () => {
		expect(rueckblickJahre(sim, ymToIdx('2026-12'))).toBeNull();
		expect(rueckblickJahre(sim, ymToIdx('2028-05'))).toEqual({ von: 2027, bis: 2028 });
		expect(rueckblickStandardJahr(sim, ymToIdx('2028-05'))).toBe(2027);
		expect(rueckblickStandardJahr(sim, ymToIdx('2028-12'))).toBe(2028);
		// In the first plan year there is no previous one yet
		expect(rueckblickStandardJahr(sim, ymToIdx('2027-04'))).toBe(2027);
	});

	it('weist ab Mitte Dezember und im Januar darauf hin, aber nie auf ein Jahr, das gerade erst beginnt', () => {
		const am = (ym: string, tag: number) => rueckblickHinweisJahr(sim, ymToIdx(ym), tag);
		expect(am('2027-12', 14)).toBeNull();
		expect(am('2027-12', 15)).toBe(2027);
		expect(am('2028-01', 1)).toBe(2027);
		expect(am('2028-01', 31)).toBe(2027);
		expect(am('2028-02', 1)).toBeNull();
		// The plan began in this January
		expect(am('2027-01', 1)).toBeNull();
		expect(am('2027-01', 31)).toBeNull();
		// It has not begun yet
		expect(am('2026-12', 20)).toBeNull();
	});

	it('Plan und Wirklichkeit: Startkapital, letzter Ist-Stand und die Abweichung über die Ist-Stände des Jahres', () => {
		const x = rb(2027);
		expect(x.anfang).toMatchObject({ mi: ymToIdx('2026-12'), ist: 8000, plan: 8000, planbeginn: true });
		expect(x.ende).toMatchObject({ mi: ymToIdx('2027-08'), ist: 15500.5 });
		const si = sollIst(sz, d.ist, d.ruecklagen.buchungen, d.rente);
		expect(x.abweichung!.anzahl).toBe(2);
		expect(x.abweichung!.vonMi).toBe(ymToIdx('2026-12'));
		expect(x.abweichung!.bisMi).toBe(ymToIdx('2027-08'));
		expect(x.abweichung!.summe).toBeCloseTo(sum(si.punkte, (p) => p.diffAbVorher), 6);
		// Plan without actual balances: as far off as "Plan und Wirklichkeit" in the overview
		expect(x.ende.plan).toBeCloseTo(si.letzter!.soll, 6);
		expect(x.ende.ist! - x.ende.plan).toBeCloseTo(si.letzter!.diff, 6);
		const abschnitte = [x.bester, x.schwaechster].filter(Boolean);
		expect(abschnitte.length).toBeGreaterThan(0);
		expect(rueckblickSatz(x)).toMatch(/^2027 ist euer Kapital bis Ende August von 8\.000\u00a0€ \(Planbeginn im Januar\) auf 15\.50\d\u00a0€ gewachsen\. Das sind .* als geplant\.$/);
	});

	it('Geldfluss: Einnahmen minus Ausgaben ist der Überschuss, mit Zinsen und Zieletappen ergibt er das Kapital', () => {
		const ohneIst = simulate({ ...sz, grund: { ...sz.grund, istAnpassen: false } }, d.ist, d.ruecklagen.buchungen, d.rente);
		const x = rueckblick(ohneIst, d, R, etappen, 2029, heute)!;
		const g = x.geld;
		expect(g.monate).toBe(12);
		expect(g.einnahmen - g.ausgaben).toBeCloseTo(g.ueberschuss, 6);
		expect(x.ende.plan - x.anfang.plan).toBeCloseTo(g.ueberschuss - g.zieletappen + g.zinsen - g.steuern, 4);
		expect(g.quote).toBeCloseTo((g.ueberschuss / g.einnahmen) * 100, 6);
		expect(x.vorjahr!.monate).toBe(12);
		// Without an actual balance in the year the sentence says that everything comes from the plan
		expect(x.abweichung).toBeNull();
		expect(rueckblickSatz(x)).toMatch(/^Laut Plan wuchs das Kapital 2029 von .* auf .*\. Für 2029 ist kein Ist-Stand eingetragen/);
		expect(rueckblickSatz(rueckblick(ohneIst, d, R, etappen, 2029, ymToIdx('2029-06'))!)).toMatch(/^Laut Plan wächst/);
	});

	it('Kategorien: die größten Ausgaben, verglichen im Schnitt pro Monat', () => {
		const x = rb(2028);
		expect(x.kategorien.length).toBeLessThanOrEqual(6);
		expect(x.kategorien.map((k) => k.betrag)).toEqual([...x.kategorien.map((k) => k.betrag)].sort((a, b) => b - a));
		// 2028 the kitchen is added, it did not exist in 2027
		const kueche = x.kategorien.find((k) => k.name === 'Anschaffungen')!;
		expect(kueche.betrag).toBe(9000);
		expect(kueche.aenderung).toBeNull();
		// The rent rises by 2.5 % a year
		expect(x.kategorien.find((k) => k.name === 'Wohnen')!.aenderung).toBeCloseTo(2.5, 6);
	});

	it('Töpfe: angespart, ausgegeben und die größten Ausgaben', () => {
		const x = rb(2027);
		const urlaub = x.toepfe.find((t) => t.name === 'Urlaub')!;
		expect(urlaub.angespart).toBeCloseTo(12 * 250, 6);
		expect(urlaub.ausgegeben).toBe(1800);
		const auto = x.toepfe.find((t) => t.name === 'Auto-Reparaturen')!;
		// two half-yearly installments and the opening balance
		expect(auto.angespart).toBeCloseTo(600 + 600 + 500, 6);
		// transfers between pots are not expenses
		expect(x.ausgaben).toEqual([{ text: 'Urlaub Italien', topf: 'Urlaub', betrag: 1800, datum: '2027-07-12' }]);
		expect(x.notizen).toEqual([{ mi: ymToIdx('2027-04'), text: 'Zahnarzt' }]);
		// 2028 starts with what was left from 2027
		const u28 = rb(2028).toepfe.find((t) => t.name === 'Urlaub')!;
		expect(u28.anfang).toBeCloseTo(urlaub.ende, 6);
		// plus 1,000 € moved over from the savings account (March 2028), which is neither saved up nor spent
		expect(u28.ende - (u28.anfang + u28.angespart - u28.ausgegeben)).toBeCloseTo(1000, 6);
	});

	it('Ausblick: Zieletappen des Jahres und des nächsten, Veränderungen im nächsten Jahr', () => {
		const x = rb(2027);
		expect(x.etappen.map((e) => e.name)).toEqual(['Notgroschen']);
		for (const e of x.naechste) expect(yearOf(e.mi)).toBe(2028);
		const y = rb(2029);
		expect(y.naechste.map((e) => e.name)).toContain('Auto');
		const v = rb(2030);
		expect(v.aenderungen.length).toBeLessThanOrEqual(6);
		for (const a of v.aenderungen) expect(yearOf(a.mi)).toBe(2031);
		expect(v.aenderungen.map((a) => a.mi)).toEqual([...v.aenderungen.map((a) => a.mi)].sort((a, b) => a - b));
		// The inheritance in September 2031 is one-time
		expect(v.aenderungen.find((a) => a.text.includes('Erbe'))).toMatchObject({ mi: ymToIdx('2031-09'), betrag: 20000, einmalig: true });
	});

	it('nach dem ersten Jahr zählt der Satz die Abweichung im Jahr, ab dem letzten Ist-Stand davor', () => {
		const d2 = daten();
		d2.ist = { '2027-08': 15000, '2028-03': 21000, '2028-09': 26000 };
		const s2 = simulate(d2.szenarien[0], d2.ist, d2.ruecklagen.buchungen, d2.rente);
		const x = rueckblick(s2, d2, null, [], 2028, heute)!;
		expect(x.anfang.planbeginn).toBe(false);
		expect(x.anfang.ist).toBeNull();
		expect(x.abweichung!.vonMi).toBe(ymToIdx('2027-08'));
		expect(rueckblickSatz(x)).toMatch(/^Ende September 2028 lag euer Kapital bei 26\.000\u00a0€\. Im Jahr kamen .* weniger als geplant dazu, gerechnet ab dem Ist-Stand Ende August 2027\.$/);
		const nurEiner = rueckblick(simulate(d2.szenarien[0], { '2028-09': 26000 }, d2.ruecklagen.buchungen, d2.rente), { ...d2, ist: { '2028-09': 26000 } }, null, [], 2028, heute)!;
		expect(rueckblickSatz(nurEiner)).toMatch(/, gerechnet ab Planbeginn im Januar 2027\.$/);
		expect(nurEiner.bester).toBeNull();
		d2.ist['2027-12'] = 18000;
		const s3 = simulate(d2.szenarien[0], d2.ist, d2.ruecklagen.buchungen, d2.rente);
		const y = rueckblick(s3, d2, null, [], 2028, heute)!;
		expect(y.anfang.ist).toBe(18000);
		expect(rueckblickSatz(y)).toMatch(/^2028 ist euer Kapital bis Ende September von 18\.000\u00a0€ auf 26\.000\u00a0€ gewachsen\. Im Jahr kamen .* als geplant dazu\.$/);
	});

	it('vor dem Plan und nach seinem Ende gibt es nichts', () => {
		expect(rueckblick(sim, d, R, etappen, 2026, heute)).toBeNull();
		// If the capital drops, the sentence says so
		const teuer = daten();
		teuer.szenarien[0].posten.push({ ...teuer.szenarien[0].posten[0], id: 'x', art: 'ausgabe', name: 'Teuer', betrag: 9000, kategorie: 'Sonstiges' });
		const st = simulate(teuer.szenarien[0], {}, teuer.ruecklagen.buchungen, teuer.rente);
		expect(rueckblickSatz(rueckblick(st, { ...teuer, ist: {} }, null, [], 2028, heute)!)).toMatch(/^Laut Plan sank das Kapital 2028 von /);
	});
});

describe('Texte', () => {
	it('nennt Abschnitte zwischen zwei Ist-Ständen', () => {
		expect(abschnittText({ vorMi: ymToIdx('2027-02'), mi: ymToIdx('2027-03') })).toBe('im März 2027');
		expect(abschnittText({ vorMi: ymToIdx('2026-12'), mi: ymToIdx('2027-03') })).toBe('von Januar bis März 2027');
		expect(abschnittText({ vorMi: ymToIdx('2026-10'), mi: ymToIdx('2027-03') })).toBe('von November 2026 bis März 2027');
	});

	it('vergleicht mit dem Vorjahr im Schnitt pro Monat', () => {
		expect(zumVorjahr(1200, 12, 600, 6)).toBeCloseTo(0, 6);
		expect(zumVorjahr(1300, 12, 1200, 12)).toBeCloseTo(8.333, 2);
		expect(zumVorjahr(1300, 12, 0, 12)).toBeNull();
		expect(zumVorjahr(1300, 12, undefined, undefined)).toBeNull();
		// a smaller minus is better
		expect(zumVorjahr(-500, 12, -1000, 12)).toBeCloseTo(50, 6);
	});
});
