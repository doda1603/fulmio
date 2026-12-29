import { describe, expect, it } from 'vitest';
import { kreditPlan } from './kredit';
import type { Kredit } from './model';
import { anlageAus, sonderKurz, sonderSatz, sonderVergleich, type Anlage } from './sondertilgung';

/*
 * Extra repayment or invest: both ways get the same money every month, the comparison is made when
 * the loan is paid off without extra repayment. If the investment earns exactly the loan interest, both are equal.
 */

const kredit = (x: Partial<Kredit> = {}): Kredit => ({
	id: 'k1', name: 'Haus', betrag: 300000, zins: 3.5, rate: 1375, start: '2027-01', aufsKonto: false, sonder: 5000,
	zinsbindung: null, konto: 'Fixkostenkonto', notiz: '', aktiv: true, ...x,
});
const depot = (rendite: number, steuer: Anlage['steuer'] = null): Anlage => ({ art: 'depot', rendite, steuer });
/** Effective annual interest rate of a loan with monthly interest */
const effektiv = (zins: number) => (Math.pow(1 + zins / 1200, 12) - 1) * 100;
const STEUER = { satz: 0.26375, pflicht: 0.7 };

describe('sonderVergleich', () => {
	it('ohne Sondertilgung gibt es nichts zu vergleichen', () => {
		expect(sonderVergleich(kredit({ sonder: 0 }), depot(6))).toBeNull();
	});

	it('Eckdaten: früher getilgt, weniger Zinsen, verglichen am Ende ohne Sondertilgung', () => {
		const v = sonderVergleich(kredit(), depot(6))!;
		const mit = kreditPlan(kredit()),
			ohne = kreditPlan(kredit({ sonder: 0 }));
		expect(v.bis).toBe(ohne.ende);
		expect(v.endeMit).toBe(mit.ende);
		expect(v.zinsenGespart).toBeCloseTo(ohne.zinsen - mit.zinsen, 6);
		expect(v.zinsenGespart).toBeGreaterThan(0);
	});

	it('bringt die Anlage genau den Kreditzins, enden beide Wege gleich', () => {
		for (const zins of [1.5, 3.5, 6]) {
			const v = sonderVergleich(kredit({ zins, rate: (300000 * (zins + 2)) / 1200 }), depot(effektiv(zins)))!;
			expect(Math.abs(v.vorsprung)).toBeLessThan(1);
			expect(v.schwelle!).toBeCloseTo(effektiv(zins), 1);
		}
	});

	it('teurer Kredit gegen magere Anlage: Sondertilgung vorn, günstiger gegen gute: Anlage vorn', () => {
		const teuer = sonderVergleich(kredit({ zins: 6, rate: 2000 }), depot(3))!;
		expect(teuer.vorsprung).toBeGreaterThan(0);
		expect(teuer.mitSonder).toBeGreaterThan(teuer.mitAnlage);
		const guenstig = sonderVergleich(kredit({ zins: 1, rate: 1000 }), depot(6))!;
		expect(guenstig.vorsprung).toBeLessThan(0);
	});

	it('mit Steuern muss die Anlage mehr bringen', () => {
		const ohne = sonderVergleich(kredit(), depot(5))!,
			mit = sonderVergleich(kredit(), depot(5, STEUER))!;
		expect(mit.schwelle!).toBeGreaterThan(ohne.schwelle!);
		expect(mit.mitAnlage).toBeLessThan(ohne.mitAnlage);
		// on the savings account the tax weighs more heavily (in full and ongoing)
		const spar = sonderVergleich(kredit(), { art: 'sparkonto', rendite: 5, steuer: STEUER })!;
		expect(spar.schwelle!).toBeGreaterThan(mit.schwelle!);
	});

	it('ein höherer Zins nach der Zinsbindung macht die Sondertilgung wertvoller', () => {
		const ohneAnschluss = sonderVergleich(kredit({ zinsbindung: '2037-01' }), depot(5))!,
			teurer = sonderVergleich(kredit({ zinsbindung: '2037-01', anschlussZins: 6 }), depot(5))!;
		expect(teurer.vorsprung).toBeGreaterThan(ohneAnschluss.vorsprung);
		expect(teurer.schwelle!).toBeGreaterThan(ohneAnschluss.schwelle!);
	});

	it('wird der Kredit ohne Sondertilgung nie getilgt, gibt es keinen Vergleich', () => {
		expect(sonderVergleich(kredit({ zins: 6, rate: 1400 }), depot(5))).toBeNull(); // 1,400 € don't cover the 1,500 € of interest
	});
});

describe('Anlage und Sätze', () => {
	const grund = { rendite: 2 } as Parameters<typeof anlageAus>[0]['grund'];

	it('Depot des Szenarios, sonst das Sparkonto; Steuern mit Teilfreistellung nur im Depot', () => {
		expect(anlageAus({ grund, depot: { start: 0, rendite: 6, plaene: [] }, steuer: { satz: 26.375, frei: 1000, teilfrei: 30 } })).toEqual({ art: 'depot', rendite: 6, steuer: { satz: 0.26375, pflicht: 0.7 } });
		expect(anlageAus({ grund, steuer: { satz: 26.375, frei: 1000, teilfrei: 30 } })).toEqual({ art: 'sparkonto', rendite: 2, steuer: { satz: 0.26375, pflicht: 1 } });
		expect(anlageAus({ grund })).toEqual({ art: 'sparkonto', rendite: 2, steuer: null });
	});

	const ohneNbsp = (s: string) => s.replaceAll('\u00a0', ' ');

	it('Satz, wenn die Sondertilgung vorn liegt', () => {
		const k = kredit({ zins: 6, rate: 2000 });
		const v = sonderVergleich(k, depot(3))!;
		const s = ohneNbsp(sonderSatz(v, k));
		expect(s).toMatch(/^Sondertilgung oder Depot\? Mit der Sondertilgung ist der Kredit im \S+ \d{4} getilgt statt im \S+ \d{4} und kostet [\d.]+ € weniger Zinsen\./);
		expect(s).toContain('Geht das Geld stattdessen ins Depot (3 %), sind es');
		expect(s).toMatch(/Die Sondertilgung liegt [\d.]+ € vorn\. Das Depot müsste mehr als [\d,]+ % im Jahr bringen\.$/);
		expect(ohneNbsp(sonderKurz(v))).toMatch(/^Sondertilgung lohnt sich mehr als das Depot: [\d.]+ € bis/);
	});

	it('Satz, wenn die Anlage vorn liegt, mit Hinweis auf den Zins nach der Zinsbindung', () => {
		const k = kredit({ zins: 1, rate: 1000, zinsbindung: '2031-01' });
		const v = sonderVergleich(k, { art: 'sparkonto', rendite: 5, steuer: { satz: 0.26375, pflicht: 1 } })!;
		const s = ohneNbsp(sonderSatz(v, k));
		expect(s).toContain('Sondertilgung oder Sparkonto?');
		expect(s).toContain('aufs Sparkonto (5 %, nach Steuern)');
		expect(s).toMatch(/Das Sparkonto liegt [\d.]+ € vorn\. Das gilt, solange es mehr als [\d,]+ % im Jahr bringt\. Die Sondertilgung ist dafür sicher\./);
		expect(s.endsWith('Nach der Zinsbindung ist mit dem bisherigen Zins gerechnet.')).toBe(true);
		expect(ohneNbsp(sonderKurz(v))).toMatch(/^Das Sparkonto lohnt sich mehr als die Sondertilgung: [\d.]+ € bis \S+ \d{4}, solange es über [\d,]+ % bringt$/);
	});
});
