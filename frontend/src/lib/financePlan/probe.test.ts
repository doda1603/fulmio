import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newScenario, normRente, type Posten, type RentePerson, type Szenario } from './model';
import { probeLeer, probeName, probeRechnen, probeSzenario, probeTeile, type ProbeWerte } from './probe';
import { simulate, type RenteErgebnis } from './simulate';

/*
 * "Schnell durchspielen": the what-if is a modified copy of the scenario and is calculated exactly
 * like the plan. The plan itself stays untouched.
 */

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.UTC(2026, 11, 15, 12));
});
afterEach(() => vi.useRealTimers());

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: art === 'ausgabe' ? 'Fixkostenkonto' : '', person: '', notiz: '', aktiv: true, ...x,
});
const person = (geburt: string | null, bis = 90): RentePerson => ({ geburt, bis });
const rg = { personen: [person('1975-06'), person('1978-02')] };
const daten = { ist: {}, istDepot: undefined, ruecklagen: { buchungen: [] }, rente: rg };
const name = (w: number) => ['Anna', 'Ben'][w - 1];
const werte = (x: Partial<ProbeWerte>): ProbeWerte => ({ ...probeLeer(), ...x });

function szenario(): Szenario {
	const sz = newScenario('Basis', { startkapital: 60000, startmonat: '2027-01', jahre: 30, rendite: 2, inflation: 2, bisLebensende: true });
	sz.posten = [posten('Gehalt', 'einnahme', 4200, { person: '1' }), posten('Miete', 'ausgabe', 1400), posten('Leben', 'ausgabe', 1000, { wieInflation: true })];
	sz.kredite = [{ id: 'k', name: 'Auto', betrag: 12000, zins: 4, rate: 300, start: '2027-03', aufsKonto: false, sonder: 0, zinsbindung: null, konto: '', notiz: '', aktiv: true }];
	sz.depot = { start: 10000, rendite: 6, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 50 }] };
	sz.rente = normRente({ alter: [63, 65], netto: [1600, 1200], ausgaben: 2600, rendite: 3, reserve: 0, gesetzlich: [true, false] });
	return sz;
}

describe('probeSzenario', () => {
	it('ändert nur die Kopie', () => {
		const sz = szenario(),
			vorher = structuredClone(sz);
		probeSzenario(sz, werte({ rendite: -1, inflation: 1, ausgaben: 10, rente: 2, lang45: [true, null] }));
		expect(sz).toEqual(vorher);
	});

	it('verschiebt jede Rendite um dieselben Punkte', () => {
		const s = probeSzenario(szenario(), werte({ rendite: -1.5 }));
		expect([s.grund.rendite, s.depot!.rendite, s.rente.rendite]).toEqual([0.5, 4.5, 1.5]);
		const ohne = szenario();
		ohne.rente.rendite = null; // "wie in den Grundlagen" stays that way and so follows by itself
		expect(probeSzenario(ohne, werte({ rendite: 1 })).rente.rendite).toBeNull();
	});

	it('Inflation nie unter 0 %', () => {
		expect(probeSzenario(szenario(), werte({ inflation: 1.5 })).grund.inflation).toBe(3.5);
		expect(probeSzenario(szenario(), werte({ inflation: -2 })).grund.inflation).toBe(0);
	});

	it('Ausgaben: alle Posten und der eigene Betrag im Ruhestand, Kreditraten und Einnahmen nicht', () => {
		const s = probeSzenario(szenario(), werte({ ausgaben: -10 }));
		expect(s.posten.map((p) => p.betrag)).toEqual([4200, 1260, 900]);
		expect(s.rente.ausgaben).toBe(2340);
		expect(s.kredite![0].rate).toBe(300);
	});

	it('Einnahmen: alle Posten der Planung, die Rente nicht', () => {
		const s = probeSzenario(szenario(), werte({ einnahmen: -10 }));
		expect(s.posten.map((p) => p.betrag)).toEqual([3780, 1400, 1000]);
		expect(s.rente.netto).toEqual([1600, 1200]);
	});

	it('Rentenbeginn für alle, 45 Beitragsjahre je Person', () => {
		const s = probeSzenario(szenario(), werte({ rente: 3, lang45: [true, null] }));
		expect(s.rente.alter).toEqual([66, 68]);
		expect(s.rente.lang45).toEqual([true, false]);
		expect(probeSzenario(szenario(), werte({ rente: -30 })).rente.alter).toEqual([40, 40]);
		expect(probeSzenario(szenario(), werte({ lang45: [false, null] })).rente).not.toHaveProperty('lang45');
	});
});

describe('probeTeile und probeName', () => {
	const rp = simulate(szenario(), {}, [], rg).rp;

	it('nennt, was vom Plan abweicht', () => {
		expect(probeTeile(szenario(), werte({ rendite: -1, inflation: 0.5, ausgaben: 10, einnahmen: -5, rente: 2, lang45: [true, null] }), name, rp)).toEqual([
			'Rendite −1 Punkt',
			'Inflation 2,5 %',
			'Ausgaben +10 %',
			'Einnahmen −5 %',
			'Rente 2 Jahre später',
			'Anna mit 45 Beitragsjahren',
		]);
	});

	it('lässt aus, was dem Plan entspricht oder nichts bewirkt', () => {
		const sz = szenario();
		expect(probeTeile(sz, probeLeer(), name, rp)).toEqual([]);
		expect(probeTeile(sz, werte({ lang45: [false, true] }), name, rp)).toEqual([]); // Anna does not have it, Ben no statutory pension
		sz.grund.inflation = 0;
		expect(probeTeile(sz, werte({ inflation: -1 }), name, rp)).toEqual([]);
		expect(probeTeile(sz, werte({ rente: 2 }), name, null)).toEqual([]); // without retirement
	});

	it('Name: Szenario und Teile, lang gekürzt', () => {
		expect(probeName(szenario(), ['Rendite −1 Punkt'])).toBe('Basis: Rendite −1 Punkt');
		const lang = probeName(szenario(), ['Rendite −1 Punkt', 'Inflation 3 %', 'Ausgaben +10 %', 'Rente 2 Jahre später']);
		expect(lang.length).toBeLessThanOrEqual(40);
		expect(lang.endsWith('…')).toBe(true);
	});
});

describe('probeRechnen', () => {
	it('ohne Änderung genau der Plan', () => {
		const sz = szenario();
		const plan = simulate(sz, {}, [], rg),
			p = probeRechnen(sz, daten, probeLeer());
		expect(p.sim.rows.map((r) => r.saldo)).toEqual(plan.rows.map((r) => r.saldo));
	});

	it('rechnet die geänderte Kopie wie den Plan', () => {
		const sz = szenario(),
			w = werte({ rendite: -1, ausgaben: 5 });
		const p = probeRechnen(sz, daten, w);
		expect(p.sim.rows.map((r) => r.saldo)).toEqual(simulate(probeSzenario(sz, w), {}, [], rg).rows.map((r) => r.saldo));
		expect(p.sim.rows.at(-1)!.saldo).toBeLessThan(simulate(sz, {}, [], rg).rows.at(-1)!.saldo);
	});

	it('später in Rente: weniger Abschlag, mehr Rente, das Urteil rechnet mit', () => {
		const sz = szenario();
		const plan = probeRechnen(sz, daten, probeLeer()),
			spaeter = probeRechnen(sz, daten, werte({ rente: 2 }));
		expect(spaeter.sim.rp!.byW['1'].rente).toBeGreaterThan(plan.sim.rp!.byW['1'].rente);
		expect((spaeter.rente as RenteErgebnis).puffer).toBeGreaterThan((plan.rente as RenteErgebnis).puffer);
		expect(spaeter.frueh).not.toBeNull();
	});

	it('45 Beitragsjahre: Anna mit 65 ohne Abschlag', () => {
		const sz = szenario();
		sz.rente.alter = [65, 65];
		const ohne = probeRechnen(sz, daten, probeLeer()),
			mit = probeRechnen(sz, daten, werte({ lang45: [true, null] }));
		expect(ohne.sim.rp!.byW['1'].gesetzlich!.faktor).toBeCloseTo(0.928, 10);
		expect(mit.sim.rp!.byW['1'].gesetzlich!.faktor).toBe(1);
	});
});
