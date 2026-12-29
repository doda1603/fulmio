import { describe, expect, it } from 'vitest';
import { fmtInput, fmtSatz, parseNum, pct, pctSatz, ymToIdx } from './format';
import { newScenario, type Posten } from './model';
import { laufendProMonat } from './planung';
import { rentePlan } from './simulate';

const p = (betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: 'p' + betrag, art: 'einnahme', name: 'p', betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const im = (ym: string, ...posten: Posten[]) => laufendProMonat(posten, ymToIdx(ym), 2);

describe('Summe pro Monat in der Planung', () => {
	it('zählt nur, was gerade läuft', () => {
		const alt = p(3000, { ende: '2027-12' }),
			neu = p(3500, { start: '2028-01' });
		expect(im('2027-06', alt, neu)).toBe(3000); // before 6,500
		expect(im('2027-12', alt, neu)).toBe(3000);
		expect(im('2028-01', alt, neu)).toBe(3500);
		expect(im('2027-06', p(100, { aktiv: false }), p(900, { rhythmus: 0 }))).toBe(0);
	});

	it('verteilt seltene Zahlungen auf den Monat, auch vor der ersten im Jahr', () => {
		const versicherung = p(1200, { rhythmus: 12, start: '2027-07', ende: '2028-12' });
		expect(im('2027-01', versicherung)).toBe(100);
		expect(im('2027-07', versicherung)).toBe(100);
		expect(im('2028-07', versicherung)).toBe(100);
		expect(im('2028-08', versicherung)).toBe(0); // the next one would come in July 2029, after the end
		expect(im('2026-07', versicherung)).toBe(0); // the first one is still a whole year away
		expect(im('2027-02', p(300, { rhythmus: 3 }))).toBe(100);
	});

	it('rechnet die Steigerung mit', () => {
		expect(im('2028-12', p(1000, { steigerung: 10 }))).toBeCloseTo(1100, 8);
		expect(im('2029-01', p(1000, { wieInflation: true }))).toBeCloseTo(1040.4, 8);
	});

	it('lässt weg, was der Ruhestand beendet hat', () => {
		const sz = newScenario('T', { startmonat: '2024-01' });
		sz.rente = { alter: [65, 67], netto: [1000, 0], ausgaben: 2000, rendite: null, reserve: 0 };
		const rp = rentePlan(sz, { personen: [{ geburt: '1960-05', bis: 90 }, { geburt: null, bis: 90 }] }); // pension from June 2025
		const gehalt = p(3000, { start: '2024-01', person: '1' }),
			miete = p(900, { start: '2024-01', art: 'ausgabe' });
		const summe = (ym: string, x: Posten) => laufendProMonat([x], ymToIdx(ym), 0, rp);
		expect([summe('2025-05', gehalt), summe('2025-06', gehalt)]).toEqual([3000, 0]);
		expect([summe('2025-05', miete), summe('2025-06', miete)]).toEqual([900, 0]);
	});
});

describe('Prozentsätze', () => {
	it('überstehen Anzeigen und Speichern ungekürzt', () => {
		for (const v of [3.875, 2.125, 0.001, 5.4, 3, 12.3456]) expect(parseNum(fmtSatz(v))).toBe(v);
		expect(parseNum(fmtInput(3.875))).toBe(3.88); // therefore not fmtInput
		expect([fmtSatz(null), fmtSatz(''), fmtSatz(0)]).toEqual(['', '', '0']);
	});

	it('stehen mit bis zu drei Nachkommastellen im Text', () => {
		expect([pctSatz(3.5), pctSatz(3.65), pctSatz(3.875), pctSatz(2)]).toEqual(['3,5 %', '3,65 %', '3,875 %', '2 %']);
		expect(pct(3.65)).toBe('3,7 %');
	});
});
