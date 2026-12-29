import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXED_NOW } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { newScenario, type Posten, type Szenario } from './model';
import { simulate } from './simulate';
import { abHeute, standHeute, standVor, tiefsterStand, ueberschussAb, zeitraeume, zeitraum } from './zeitraum';
import { auswerten, kennzahlen } from './vergleich';

const mi = ymToIdx;
const HEUTE = mi('2026-12');
const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2025-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
/** Plan since January 2025: 500 € left over per month, only 100 € from June 2027 */
function plan(jahre = 10, p: Posten[] = [], x: Partial<Szenario> = {}): Szenario {
	const sz = newScenario('Plan', { startkapital: 20000, startmonat: '2025-01', jahre, rendite: 0, inflation: 0 });
	sz.posten = [posten('Gehalt', 'einnahme', 2500), posten('Leben', 'ausgabe', 2000), ...p];
	return Object.assign(sz, x);
}
const kind = posten('Kita', 'ausgabe', 400, { start: '2027-06' });

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('zeitraum', () => {
	const p = { start: mi('2025-01'), n: 120 };
	it('beginnt mit dem laufenden Monat, „Gesamt“ ist der ganze Plan', () => {
		expect(zeitraum(p, '12', HEUTE)).toEqual({ von: HEUTE, bis: mi('2027-11'), n: 12, k0: 23, ganz: false });
		expect(zeitraum(p, 'alle', HEUTE)).toEqual({ von: p.start, bis: mi('2034-12'), n: 120, k0: 0, ganz: true });
	});
	it('vor dem Planbeginn ab dem ersten Monat, nach dem Planende immer der ganze Plan', () => {
		expect(zeitraum(p, '12', mi('2024-03'))).toMatchObject({ von: p.start, n: 12, k0: 0 });
		expect(zeitraum(p, '12', mi('2036-03'))).toMatchObject({ von: p.start, n: 120, ganz: true });
		expect(abHeute(p, mi('2036-03'))).toBe(p.start);
	});
	it('bietet nur an, was vom Plan noch übrig ist', () => {
		// 10-year plan with 97 months left: there would be no 10 years anymore, counted from the start of the plan there would
		expect(zeitraeume(p, HEUTE)).toEqual([
			{ v: '12', label: '12 Monate' }, { v: '36', label: '3 Jahre' }, { v: '60', label: '5 Jahre' }, { v: 'alle', label: 'Gesamt, 10 Jahre' },
		]);
		expect(zeitraum(p, '120', HEUTE).ganz).toBe(true);
		expect(zeitraeume(p, mi('2036-03')).map((o) => o.v)).toEqual(['alle']);
		expect(zeitraeume({ start: p.start, n: 717 }, HEUTE).at(-1)!.label).toBe('Gesamt, bis 2084');
	});
	it('jede angebotene Auswahl gilt auch, und keine reicht über den Plan hinaus', () => {
		for (const n of [1, 12, 13, 35, 36, 37, 60, 200, 720])
			for (const h of [mi('2024-01'), p.start, mi('2025-02'), HEUTE, mi('2050-05')]) {
				const plan = { start: p.start, n };
				for (const { v } of zeitraeume(plan, h)) {
					const z = zeitraum(plan, v, h);
					expect(z.ganz).toBe(v === 'alle');
					expect(z.von).toBeGreaterThanOrEqual(plan.start);
					expect(z.bis).toBeLessThanOrEqual(plan.start + n - 1);
					expect(z.bis - z.von + 1).toBe(z.n);
					expect(z.k0).toBe(z.von - plan.start);
				}
			}
	});
});

describe('Stand', () => {
	it('heute: Ende des letzten Monats laut Plan, mit Ist-Stand der', () => {
		// 23 months at 500 €
		expect(standHeute(simulate(plan(), {}), HEUTE)).toEqual({ mi: mi('2026-11'), wert: 31500, ist: false, vorBeginn: false });
		const sz = plan();
		sz.grund.istAnpassen = false;
		expect(standHeute(simulate(sz, { '2026-11': 33000 }), HEUTE)).toEqual({ mi: mi('2026-11'), wert: 33000, ist: true, vorBeginn: false });
	});
	it('vor dem Planbeginn der Startstand, nach dem Planende der letzte', () => {
		const sim = simulate(plan(1), {});
		expect(standHeute(sim, mi('2024-05'))).toEqual({ mi: mi('2024-12'), wert: 20000, ist: false, vorBeginn: true });
		expect(standHeute(sim, HEUTE)).toMatchObject({ mi: mi('2025-12'), wert: 26000 });
	});
	it('vor einem Monat steht der Stand vom Ende des Monats davor', () => {
		const sim = simulate(plan(), {});
		expect(standVor(sim, sim.start).saldo).toBe(20000);
		expect(standVor(sim, HEUTE)).toEqual({ saldo: 31500, spar: 31500, depot: 0, schuld: 0, werte: 0 });
	});
});

describe('Kennzahlen ab heute', () => {
	it('Überschuss der nächsten zwölf Monate, nicht der ersten zwölf des Plans', () => {
		const sim = simulate(plan(10, [kind]), {});
		// 6 months 500 €, 6 months 100 €
		const u = ueberschussAb(sim.rows, HEUTE, mi('2034-12'));
		expect(u.monate).toBe(12);
		expect(u.proMonat).toBeCloseTo(300, 6);
		expect(u.quote).toBeCloseTo(12, 6);
		// The plan ends earlier: only the remaining months
		expect(ueberschussAb(sim.rows, HEUTE, mi('2027-02')).monate).toBe(3);
		expect(ueberschussAb(sim.rows, mi('2040-01'), mi('2041-01'))).toEqual({ monate: 0, proMonat: 0, quote: null });
	});
	it('tiefster Stand: was vor heute war, zählt nicht mehr', () => {
		const sim = simulate(plan(10, [posten('Auto', 'ausgabe', 15000, { rhythmus: 0, start: '2028-03' })]), {});
		expect(tiefsterStand(sim, sim.start, mi('2034-12'))).toEqual({ wert: 20000, mi: null });
		// End of February 2028: 20,000 + 38 × 500 = 39,000, then 24,500, only the start of the plan is lower
		expect(tiefsterStand(sim, HEUTE, mi('2034-12'))).toEqual({ wert: 24500, mi: mi('2028-03') });
		expect(tiefsterStand(sim, HEUTE, mi('2027-11'))).toEqual({ wert: 31500, mi: null });
	});
	it('im Vergleich zeigen Überschuss und tiefster Stand, was sich ab heute unterscheidet', () => {
		const leer = { ist: {}, ruecklagen: { buchungen: [] } };
		const a = auswerten(simulate(plan(), {}), leer), b = auswerten(simulate(plan(10, [kind, posten('Umzug', 'ausgabe', 8000, { rhythmus: 0, start: '2027-01' })]), {}), leer);
		const k = Object.fromEntries(kennzahlen(a, b, mi('2034-12'), 'kapital', { heute: HEUTE }).map((x) => [x.key, x]));
		expect(k.ueberschuss.vorn).toBe('a');
		expect(k.ueberschuss.titel).toBe('Im Schnitt der nächsten zwölf Monate');
		expect(k.tief.a.sub).toBe('heute');
		expect(k.tief.b.sub).toBe('Jan 2027');
		expect(k.tief.vorn).toBe('a');
	});
	it('Erträge und Steuern im Vergleich zählen ab dem Zeitraum', () => {
		const leer = { ist: {}, ruecklagen: { buchungen: [] } };
		const sz = plan();
		sz.grund.rendite = 3;
		const a = auswerten(simulate(sz, {}), leer);
		const ertrag = (von?: number) => kennzahlen(a, a, mi('2027-11'), 'kapital', { von, heute: HEUTE }).find((x) => x.key === 'ertrag')!.a.text.replace(/\D/g, '');
		expect(+ertrag()).toBeGreaterThan(+ertrag(HEUTE) * 2);
	});
});
