import { describe, expect, it } from 'vitest';
import { ymToIdx } from './format';
import { newScenario, normalize, normWert, type Posten, type Szenario, type Vermoegenswert } from './model';
import { renteRechnen, simulate, type RenteErgebnis } from './simulate';
import { verkaufVon, wertAm } from './werte';

/*
 * Assets: a value with a yearly change in value that does not affect the money flow until it is sold.
 * Then the value minus costs goes into the savings account.
 */

const heute = ymToIdx('2026-12');
const wert = (x: Partial<Vermoegenswert> = {}): Vermoegenswert => ({
	id: 'w1', name: 'Wohnung', wert: 400000, monat: '2027-06', steigerung: 2, notiz: '', aktiv: true, ...x,
});
const posten = (id: string, art: Posten['art'], betrag: number): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true,
});
function szenario(werte?: Vermoegenswert[]): Szenario {
	const sz = newScenario('W', { startkapital: 10000, startmonat: '2027-01', jahre: 30, rendite: 0, inflation: 0 });
	sz.posten = [posten('g', 'einnahme', 3000), posten('m', 'ausgabe', 2500)];
	if (werte) sz.werte = werte;
	return sz;
}
const zeile = (sz: Szenario, ym: string) => simulate(sz, {}, [], null, { heute }).rows.find((r) => r.mi === ymToIdx(ym))!;

describe('wertAm und verkaufVon', () => {
	it('zählt ab seinem Monat, nach einem Jahr genau um die Rate verändert', () => {
		expect(wertAm(wert(), ymToIdx('2027-05'))).toBe(0);
		expect(wertAm(wert(), ymToIdx('2027-06'))).toBe(400000);
		expect(wertAm(wert(), ymToIdx('2028-06'))).toBeCloseTo(408000, 6);
		expect(wertAm(wert({ steigerung: -15 }), ymToIdx('2028-06'))).toBeCloseTo(340000, 6);
	});

	it('Verkauf: Wert im Verkaufsmonat abzüglich Kosten, ab dann zählt der Wert nicht mehr', () => {
		const w = wert({ verkauf: '2037-06', kosten: 6 });
		const v = verkaufVon(w)!;
		expect(v.mi).toBe(ymToIdx('2037-06'));
		expect(v.brutto).toBeCloseTo(400000 * Math.pow(1.02, 10), 6);
		expect(v.kosten).toBeCloseTo(v.brutto * 0.06, 6);
		expect(v.erloes).toBeCloseTo(v.brutto * 0.94, 6);
		expect(wertAm(w, ymToIdx('2037-05'))).toBeGreaterThan(0);
		expect(wertAm(w, ymToIdx('2037-06'))).toBe(0);
		expect(verkaufVon(wert())).toBeNull();
	});
});

describe('im Plan', () => {
	it('ohne Verkauf ändert ein Wert nichts am Kapital, er steht nur je Monat dabei', () => {
		const ohne = zeile(szenario(), '2030-01'),
			mit = zeile(szenario([wert()]), '2030-01');
		expect(mit.saldo).toBe(ohne.saldo);
		expect(mit.werte).toBeCloseTo(wertAm(wert(), ymToIdx('2030-01')), 6);
		expect(ohne.werte).toBe(0);
	});

	it('der Verkauf kommt als einmalige Einnahme aufs Sparkonto', () => {
		const w = wert({ verkauf: '2037-06', kosten: 6 });
		const sz = szenario([w]);
		const r = zeile(sz, '2037-06');
		const erloes = verkaufVon(w)!.erloes;
		expect(r.items.find((i) => i.id === 'w1:verkauf')).toMatchObject({ name: 'Verkauf Wohnung', art: 'einnahme', r: 0 });
		expect(r.catsIn['Verkauf']).toBeCloseTo(erloes, 6);
		expect(r.saldo - zeile(szenario(), '2037-06').saldo).toBeCloseTo(erloes, 6);
		expect(r.werte).toBe(0);
		expect(zeile(sz, '2037-05').werte).toBeCloseTo(verkaufVon(w)!.brutto / Math.pow(1.02, 1 / 12), 4);
		expect(r.sparrate).toBeCloseTo(500 + erloes, 6); // like any one-off income
	});

	it('ein ausgeschalteter Wert zählt nicht, ein Wert vor dem Plan zählt von Anfang an', () => {
		expect(zeile(szenario([wert({ aktiv: false })]), '2030-01').werte).toBe(0);
		const frueh = simulate(szenario([wert({ monat: '2020-01' })]), {}, [], null, { heute });
		expect(frueh.werteStart).toBeCloseTo(wertAm(wert({ monat: '2020-01' }), ymToIdx('2026-12')), 6);
	});

	it('ein Verkauf im Ruhestand rechnet beim Urteil mit', () => {
		const rg = { personen: [{ geburt: '1975-03', bis: 88 }, { geburt: null, bis: 90 }] };
		const ruhe = (werte?: Vermoegenswert[]) => {
			const sz = szenario(werte);
			sz.grund.bisLebensende = true;
			sz.posten = [{ ...posten('g', 'einnahme', 3000), person: '1' }, posten('m', 'ausgabe', 2500)];
			sz.rente = { alter: [65, 67], netto: [1200, 0], ausgaben: null, rendite: null, reserve: 0 };
			return renteRechnen(simulate(sz, {}, [], rg, { heute })) as RenteErgebnis;
		};
		expect(ruhe().ok).toBe(false);
		expect(ruhe([wert({ monat: '2020-01', verkauf: '2045-01', kosten: 5 })]).ok).toBe(true);
	});
});

describe('normalize', () => {
	it('Verkauf nur nach dem Stand, Kosten nur mit Verkauf, Wertänderung begrenzt', () => {
		expect(normWert({ name: 'Auto', wert: '-30000', monat: '2027-01', steigerung: -80, verkauf: '2026-01', kosten: 5 }, '2027-01')).toEqual({
			id: expect.any(String), name: 'Auto', wert: 0, monat: '2027-01', steigerung: -50, notiz: '', aktiv: true,
		});
		expect(normWert({ wert: 1000, monat: '2027-01', verkauf: '2030-01', kosten: 90 }, '2027-01')).toMatchObject({ verkauf: '2030-01', kosten: 50 });
	});

	it('die Liste nur, wenn sie im Stand steht', () => {
		const d = normalize({ app: 'Finanzplan', version: 1, szenarien: [{ ...szenario(), werte: [wert(), null] }, szenario()] } as never);
		expect(d.szenarien[0].werte).toHaveLength(1);
		expect('werte' in d.szenarien[1]).toBe(false);
	});
});
