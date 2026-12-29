import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ymToIdx } from './format';
import { newScenario, normRente, type Kredit, type Posten, type Szenario } from './model';
import { simulate } from './simulate';
import { alterAm, lebenslinie } from './lebenslinie';

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const kredit = (id: string, start: string, betrag: number, rate: number): Kredit => ({ id, name: id, betrag, zins: 0, rate, start, aufsKonto: false, sonder: 0, zinsbindung: null, konto: '', notiz: '', aktiv: true });
const name = (w: number) => ['Anna', 'Ben'][w - 1];
const mi = ymToIdx;
const kurz = (z: ReturnType<typeof lebenslinie>[number]) => z.phasen.map((p) => [p.art, p.name, p.von, p.bis]);

function plan(p: Posten[], x: Partial<Szenario> = {}, grund: Partial<Szenario['grund']> = {}): Szenario {
	const sz = newScenario('Basis', { startkapital: 50000, startmonat: '2027-01', jahre: 10, rendite: 0, inflation: 0, ...grund });
	sz.posten = p;
	return Object.assign(sz, x);
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.UTC(2026, 11, 15, 12));
});
afterEach(() => vi.useRealTimers());

describe('lebenslinie', () => {
	it('Phasen je Person: Gehalt, Elterngeld, Teilzeit, dann ohne Einkommen', () => {
		const sz = plan([
			posten('Gehalt Anna', 'einnahme', 3000, { person: '1', kategorie: 'Gehalt', ende: '2028-12' }),
			posten('Elterngeld', 'einnahme', 1800, { person: '1', start: '2029-01', ende: '2029-12' }),
			posten('Gehalt Anna, Teilzeit', 'einnahme', 2000, { person: '1', kategorie: 'Gehalt', start: '2030-01', ende: '2031-06' }),
			posten('Nebenjob', 'einnahme', 300, { person: '1', start: '2030-01', ende: '2030-12' }),
			posten('Kindergeld', 'einnahme', 250),
			posten('Gehalt Ben', 'einnahme', 2500, { person: '2', kategorie: 'Gehalt' }),
		]);
		const z = lebenslinie(simulate(sz, {}), name);
		expect(z.map((x) => x.name)).toEqual(['Anna', 'Ben']);
		expect(kurz(z[0])).toEqual([
			['arbeit', 'Gehalt Anna', mi('2027-01'), mi('2028-12')],
			['einnahme', 'Elterngeld', mi('2029-01'), mi('2029-12')],
			['arbeit', 'Gehalt Anna, Teilzeit', mi('2030-01'), mi('2031-06')],
			['pause', 'Ohne Einkommen', mi('2031-07'), mi('2036-12')],
		]);
		expect(z[0].phasen[0].betrag).toBe(3000);
		expect(kurz(z[1])).toEqual([['arbeit', 'Gehalt Ben', mi('2027-01'), mi('2036-12')]]);
	});

	it('Ruhestand bis zum Lebensende, das Gehalt endet davor', () => {
		const sz = plan([posten('Gehalt', 'einnahme', 3000, { person: '1', kategorie: 'Gehalt' })], {}, { jahre: 30, bisLebensende: true });
		sz.rente = normRente({ alter: [63, 67], netto: [1200, 0], ausgaben: null, rendite: null, reserve: 0 });
		const sim = simulate(sz, {}, [], { personen: [{ geburt: '1970-03', bis: 85 }, { geburt: null, bis: 90 }] });
		const [anna] = lebenslinie(sim, name);
		const x = sim.rp!.byW['1'];
		expect(anna.geb).toBe(x.geb);
		expect(kurz(anna)).toEqual([['arbeit', 'Gehalt', mi('2027-01'), x.ab - 1], ['ruhestand', 'Ruhestand', x.ab, x.ende]]);
		expect(alterAm(x.geb, x.ab)).toBe(63);
		expect(anna.phasen[1].detail).toMatch(/^Rente 1.200\u00a0€ im Monat/);
	});

	it('Kredite und Werte, überlappende in eigenen Spuren', () => {
		const sz = plan([posten('Gehalt', 'einnahme', 3000, { person: '1' })], {
			kredite: [kredit('Auto', '2027-03', 12000, 500), kredit('Küche', '2028-01', 6000, 500)],
			werte: [{ id: 'w', name: 'Wohnung', wert: 300000, monat: '2030-01', steigerung: 0, verkauf: '2034-06', kosten: 5, notiz: '', aktiv: true }],
		});
		const z = lebenslinie(simulate(sz, {}), name).find((x) => x.key === 'gemeinsam')!;
		// Car: 24 installments from April 2027, kitchen: 12 installments from February 2028, both at the same time
		expect(z.phasen.map((p) => [p.name, p.von, p.bis, p.spur])).toEqual([
			['Auto', mi('2027-03'), mi('2029-03'), 0],
			['Küche', mi('2028-01'), mi('2029-01'), 1],
			['Wohnung', mi('2030-01'), mi('2034-05'), 0],
		]);
		expect(z.spuren).toBe(2);
	});

	it('ohne Personen und Kredite keine Zeilen', () => {
		expect(lebenslinie(simulate(plan([posten('Miete rein', 'einnahme', 500)]), {}), name)).toEqual([]);
	});
});
