import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXED_NOW } from './__tests__/fixtures';
import { ausgabenBlick, ausgabenJahre, ausgabenSatz, MAX_ZEILEN } from './ausgaben';
import { ymToIdx } from './format';
import { newScenario, type Posten, type Szenario } from './model';
import { simulate } from './simulate';

const mi = ymToIdx;
const HEUTE = mi('2026-12');
const text = (s: string) => s.replaceAll('\u00a0', ' ');
const posten = (name: string, betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art: 'ausgabe', name, betrag, rhythmus: 1, start: '2025-01', ende: null, steigerung: 0, wieInflation: true,
	kategorie: name, konto: '', person: '', notiz: '', aktiv: true, ...x,
});
function plan(p: Posten[], x: Partial<Szenario['grund']> = {}): Szenario {
	const sz = newScenario('Plan', { startkapital: 50000, startmonat: '2025-01', jahre: 30, rendite: 0, inflation: 2, ...x });
	sz.posten = p;
	return sz;
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('ausgabenBlick', () => {
	it('nimmt den Schnitt der nächsten zwölf Monate und des Vergleichsjahrs, beides in heutigem Geld', () => {
		const p = [posten('Miete', 1000, { start: '2026-12' }), posten('Kita', 300, { start: '2026-12', ende: '2028-06' }), posten('Urlaub', 1200, { start: '2027-07', rhythmus: 12 })];
		const b = ausgabenBlick(simulate(plan(p), {}), HEUTE, '10');
		expect(b).toMatchObject({ von: HEUTE, n: 12 });
		expect(b.zeilen.map((z) => z.name)).toEqual(['Miete', 'Kita', 'Urlaub']);
		// The rent rises with inflation: in today's money it stays at around 1,000 € even in ten years
		expect(b.zeilen[0].jetzt).toBeGreaterThan(985);
		expect(b.zeilen[0].jetzt).toBeLessThanOrEqual(1000.01);
		expect(Math.abs(b.zeilen[0].dann - b.zeilen[0].jetzt)).toBeLessThan(1);
		expect(b.zeilen[1].dann).toBe(0);
		expect(b.zeilen[2].jetzt).toBeGreaterThan(98);
		expect(b.zeilen[2].jetzt).toBeLessThan(101);
		expect(b.gesamt).toBeCloseTo(b.zeilen.reduce((s, z) => s + z.jetzt, 0), 8);
		expect(b.dann!.gesamt).toBeCloseTo(b.zeilen.reduce((s, z) => s + z.dann, 0), 8);
		expect(b.max).toBeCloseTo(b.zeilen[0].jetzt, 0);
	});

	it('fasst kleine Kategorien zusammen, lässt aber stehen, was erst im späteren Jahr groß ist', () => {
		const p = Array.from({ length: 12 }, (_, i) => posten(`K${i}`, 100 + i * 10));
		p.push(posten('Pflege', 2000, { start: '2036-01' }));
		const b = ausgabenBlick(simulate(plan(p), {}), HEUTE, '10');
		expect(b.zeilen).toHaveLength(MAX_ZEILEN);
		expect(b.zeilen.at(-1)!.name).toBe('Weitere');
		expect(b.zeilen.find((z) => z.name === 'Pflege')).toMatchObject({ jetzt: 0 });
		const ohne = ausgabenBlick(simulate(plan(p.slice(0, 3)), {}), HEUTE, '10');
		expect(ohne.zeilen.map((z) => z.name)).toEqual(['K2', 'K1', 'K0']);
	});

	it('eine eigene Kategorie „Weitere“ geht in der Sammelzeile auf, statt doppelt dazustehen', () => {
		const p = [posten('Weitere', 5000), ...Array.from({ length: 12 }, (_, i) => posten(`K${i}`, 100 + i * 10))];
		const b = ausgabenBlick(simulate(plan(p), {}), HEUTE, '10');
		expect(b.zeilen).toHaveLength(MAX_ZEILEN);
		expect(b.zeilen.filter((z) => z.name === 'Weitere')).toHaveLength(1);
		expect(b.zeilen.at(-1)!.jetzt).toBeGreaterThan(4900);
		expect(b.gesamt).toBeCloseTo(b.zeilen.reduce((s, z) => s + z.jetzt, 0), 8);
	});

	const inRente = (ausgaben: number | null) => {
		const sz = plan([posten('Miete', 1000), posten('Pendeln', 200, { ende: '2036-12' })]);
		sz.rente = { alter: [67, null], netto: [1500, null], ausgaben, rendite: null, reserve: null } as unknown as Szenario['rente'];
		return simulate(sz, {}, [], { personen: [{ geburt: '1975-03', bis: 90 }, { geburt: '', bis: null }] } as never);
	};
	it('vergleicht ohne Wahl mit dem ersten Jahr im Ruhestand, wenn die einzelnen Ausgaben dort weiterlaufen', () => {
		const sim = inRente(null), b = ausgabenBlick(sim, HEUTE, null);
		expect(sim.rp!.beginn).toBe(sim.rp!.pers[0].ab);
		expect(b.dann!.jahr).toMatchObject({ v: 'rente', von: sim.rp!.beginn });
		expect(b.zeilen.map((z) => z.name)).toEqual(['Miete', 'Pendeln']);
		// In today's money the rent costs as much then as it does now, the commuting is over
		expect(Math.abs(b.zeilen[0].dann / b.zeilen[0].jetzt - 1)).toBeLessThan(0.01);
		expect(b.zeilen[1].jetzt).toBeGreaterThan(200);
		expect(b.zeilen[1].dann).toBe(0);
	});
	it('vergleicht nur mit Jahren davor, wenn der Ruhestand einen eigenen Betrag hat', () => {
		const sim = inRente(1800), b = ausgabenBlick(sim, HEUTE, null);
		expect(b.optionen.length).toBeGreaterThan(0);
		for (const o of b.optionen) expect(o.von + 11).toBeLessThan(sim.rp!.beginn);
		expect(b.dann!.jahr.v).toBe('10');
		expect(b.zeilen.map((z) => z.name)).not.toContain('Lebenshaltung im Ruhestand');
	});

	it('bietet nur Jahre an, die ganz im Plan liegen, ohne Ruhestand das späteste bis zehn Jahre', () => {
		const sim = (jahre: number) => simulate(plan([posten('Miete', 1000)], { jahre }), {});
		expect(ausgabenJahre(sim(30), HEUTE).map((o) => o.v)).toEqual(['5', '10', '20']);
		expect(ausgabenBlick(sim(30), HEUTE, null).dann!.jahr.v).toBe('10');
		expect(ausgabenBlick(sim(8), HEUTE, null).dann!.jahr.v).toBe('5');
		expect(ausgabenBlick(sim(8), HEUTE, '20').dann!.jahr.v).toBe('5');
		const kurz = ausgabenBlick(sim(3), HEUTE, null);
		expect(kurz.dann).toBeNull();
		expect(kurz.optionen).toEqual([]);
	});

	it('endet mit dem Plan und beginnt nicht vor ihm', () => {
		const sim = simulate(plan([posten('Miete', 1000)], { jahre: 2 }), {});
		expect(ausgabenBlick(sim, mi('2026-10'), null)).toMatchObject({ von: mi('2026-10'), n: 3 });
		expect(ausgabenBlick(sim, mi('2024-03'), null)).toMatchObject({ von: mi('2025-01'), n: 12 });
	});
});

describe('ausgabenSatz', () => {
	it('nennt Schnitt, größte Kategorie und den Unterschied zum späteren Jahr', () => {
		const p = [posten('Miete', 1000, { start: '2026-12' }), posten('Kita', 250, { start: '2026-12', ende: '2028-06' })];
		const b = ausgabenBlick(simulate(plan(p, { inflation: 0 }), {}), HEUTE, '10');
		expect(text(ausgabenSatz(b))).toBe('In den nächsten zwölf Monaten gehen im Schnitt 1.250 € im Monat raus, am meisten für Miete (80 %). In 10 Jahren sind es 1.000 €, 250 € weniger.');
		expect(text(ausgabenSatz({ ...b, dann: null, n: 3 }, true))).toBe('In den ersten 3 Monaten gehen im Schnitt 1.250 € im Monat raus, am meisten für Miete (80 %).');
		expect(ausgabenSatz({ ...b, n: 1, dann: null })).toContain('In diesem Monat');
		expect(ausgabenSatz({ ...b, dann: { jahr: b.optionen[0], gesamt: b.gesamt, gleich: false } })).toContain('zusammen also gleich viel');
	});
	it('sagt es in einem Satz, wenn das spätere Jahr in jedem Bereich gleich ist', () => {
		const b = ausgabenBlick(simulate(plan([posten('Miete', 1000), posten('Strom', 80)], { inflation: 0 }), {}), HEUTE, '5');
		expect(b.dann).toMatchObject({ gleich: true });
		expect(ausgabenSatz(b)).toMatch(/ Auch in 5 Jahren ist es laut Plan in jedem Bereich so viel\.$/);
		const anders = ausgabenBlick(simulate(plan([posten('Miete', 1000, { ende: '2030-01' }), posten('Neue Miete', 1000, { start: '2030-02' })], { inflation: 0 }), {}), HEUTE, '5');
		expect(anders.dann!.gleich).toBe(false);
	});
});
