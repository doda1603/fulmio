import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXED_NOW } from './__tests__/fixtures';
import { etappenWeg, nachDatum, wannText, ZIEL_BEI, zielBalken } from './etappenWeg';
import { ymToIdx } from './format';
import { newScenario, type Etappe, type Posten, type Szenario } from './model';
import { evalEtappen, simulate, type EtappenErgebnis } from './simulate';

const mi = ymToIdx;
const HEUTE = mi('2026-12');
const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2025-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const etappe = (name: string, betrag: number, monat: string, entnahme = false): Etappe => ({ id: name, name, betrag, monat, entnahme, notiz: '' }) as Etappe;
/** Since January 2025, 500 € are added every month, 20,000 € at the start: at the end of November 2026 it is 31,500 € */
function plan(etappen: Etappe[]): Szenario {
	const sz = newScenario('Plan', { startkapital: 20000, startmonat: '2025-01', jahre: 10, rendite: 0, inflation: 0 });
	sz.posten = [posten('Gehalt', 'einnahme', 2500), posten('Leben', 'ausgabe', 2000)];
	sz.etappen = etappen;
	return sz;
}
const rechne = (etappen: Etappe[]) => {
	const sim = simulate(plan(etappen), {});
	return { sim, erg: evalEtappen(sim) };
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('nachDatum', () => {
	const e = (name: string, t: number, auto = false, ziel = 1) => ({ e: { name }, t, auto, ziel }) as unknown as EtappenErgebnis;
	const namen = (l: EtappenErgebnis[]) => l.map((x) => x.e.name);

	it('stellt nach vorn, was als Nächstes kommt, und trennt ab, was vorbei ist', () => {
		const { offen, vorbei } = nachDatum([e('Rente', 400, true), e('alt', 90), e('jünger', 95), e('spät', 200), e('jetzt', 100), e('früh', 150)], 100);
		expect(namen(offen)).toEqual(['jetzt', 'früh', 'spät', 'Rente']);
		expect(namen(vorbei)).toEqual(['jünger', 'alt']);
	});
	it('lässt den Ruhestand offen, auch wenn er schon läuft', () => {
		expect(namen(nachDatum([e('Rente', 50, true), e('Auto', 120)], 100).offen)).toEqual(['Rente', 'Auto']);
	});
});

describe('wannText', () => {
	it('nennt Monate, ab zwei Jahren gerundete Jahre', () => {
		expect([100, 101, 116, 124, 130, 160].map((t) => wannText(t, 100))).toEqual(['diesen Monat', 'in 1 Monat', 'in 16 Monaten', 'in 2 Jahren', 'in rund 3 Jahren', 'in 5 Jahren']);
		expect(wannText(99, 100)).toBe('vorbei');
	});
});

describe('zielBalken', () => {
	const arten = (b: ReturnType<typeof zielBalken>) => b.teile.map((t) => [t.art, Math.round(t.von * 10) / 10, Math.round(t.bis * 10) / 10]);

	it('zeigt den Puffer rechts vom Ziel, das in jeder Zeile an derselben Stelle liegt', () => {
		expect(arten(zielBalken({ ziel: 10000, wert: 12000 }, 5000))).toEqual([['da', 0, 20], ['dazu', 20, 40], ['puffer', 40, 48]]);
	});
	it('zeigt die Lücke links vom Ziel', () => {
		expect(arten(zielBalken({ ziel: 10000, wert: 8000 }, 4000))).toEqual([['da', 0, 16], ['dazu', 16, 32], ['fehlt', 32, 40]]);
	});
	it('nennt das Vielfache und sagt, wenn die Prognose über den Balken hinausgeht', () => {
		expect(zielBalken({ ziel: 10000, wert: 50000 }, 20000)).toMatchObject({ mehr: true, fach: 5 });
		expect(arten(zielBalken({ ziel: 10000, wert: 50000 }, 20000))).toEqual([['da', 0, 40], ['puffer', 40, 100]]);
		expect(zielBalken({ ziel: 10000, wert: 25000 }, 0)).toMatchObject({ mehr: false, fach: 2.5 });
		expect(zielBalken({ ziel: 10000, wert: 12000 }, 0).fach).toBeNull();
	});
	it('trifft die Prognose das Ziel genau, bleibt weder Puffer noch Lücke', () => {
		expect(arten(zielBalken({ ziel: 10000, wert: 10000 }, 0))).toEqual([['dazu', 0, 40]]);
	});
	it('zählt als „schon da“ nur, was im Zielmonat noch da ist', () => {
		expect(arten(zielBalken({ ziel: 10000, wert: 6000 }, 9000))).toEqual([['da', 0, 24], ['fehlt', 24, 40]]);
	});
	it('kommt mit Minus und mit einem Ziel von 0 € zurecht', () => {
		expect(arten(zielBalken({ ziel: 10000, wert: -3000 }, -500))).toEqual([['fehlt', 0, 40]]);
		expect(zielBalken({ ziel: 0, wert: 500 }, 100)).toEqual({ teile: [{ art: 'da', von: 0, bis: ZIEL_BEI }], mehr: false, fach: null });
		expect(arten(zielBalken({ ziel: 0, wert: -500 }, 100))).toEqual([['fehlt', 0, ZIEL_BEI]]);
	});
});

describe('etappenWeg', () => {
	it('führt vom Ende des letzten Monats bis zur Prognose im Zielmonat', () => {
		const { sim, erg } = rechne([etappe('Topf', 33000, '2027-06')]);
		const w = etappenWeg(sim, erg[0], HEUTE)!;
		expect(w.punkte[0]).toEqual({ b: HEUTE, v: 31500 });
		expect(w.punkte).toHaveLength(8);
		expect(w.punkte[7]).toEqual({ b: mi('2027-07'), v: erg[0].wert });
		expect(w.punkte[7].v).toBe(35000);
		// 33,000 € are there at the end of February 2027
		expect(w.erreicht).toBe(mi('2027-02'));
		expect(w.erreicht).toBe(erg[0].reachIdx);
	});
	it('endet bei einer Entnahme mit dem Stand, bevor das Geld abgeht', () => {
		const { sim, erg } = rechne([etappe('Auto', 30000, '2027-03', true)]);
		const w = etappenWeg(sim, erg[0], HEUTE)!;
		expect(w.punkte[w.punkte.length - 1].v).toBe(erg[0].wert);
		expect(w.punkte[w.punkte.length - 1].v).toBeGreaterThan(sim.rows[erg[0].kT].saldo);
		expect(w.erreicht).toBeNull(); // already there today
	});
	it('zählt erst ab dem Monat, ab dem das Ziel erreicht bleibt', () => {
		// 33,000 € are there at the end of February 2027, the car in April pushes the balance below it once more
		const { sim, erg } = rechne([etappe('Auto', 5000, '2027-04', true), etappe('Topf', 33000, '2028-06')]);
		const topf = erg.find((x) => x.e.name === 'Topf')!, w = etappenWeg(sim, topf, HEUTE)!;
		expect(topf.reachIdx).toBe(mi('2027-02'));
		expect(w.erreicht).toBeGreaterThan(mi('2027-04'));
		const ab = w.punkte.findIndex((p) => p.b === w.erreicht! + 1);
		expect(w.punkte.slice(ab).every((p) => p.v >= 33000)).toBe(true);
		expect(w.punkte[ab - 1].v).toBeLessThan(33000);
	});
	it('nennt bei einem verfehlten Ziel keinen Monat', () => {
		const { sim, erg } = rechne([etappe('Haus', 90000, '2028-01')]);
		expect(erg[0].ok).toBe(false);
		expect(etappenWeg(sim, erg[0], HEUTE)!.erreicht).toBeNull();
	});
	it('gibt für vergangene Etappen nichts zurück, für den laufenden Monat den Weg seit Ende des letzten', () => {
		const { sim, erg } = rechne([etappe('vorher', 100, '2024-05'), etappe('alt', 21000, '2025-06'), etappe('jetzt', 32000, '2026-12')]);
		expect(etappenWeg(sim, erg[0], HEUTE)).toBeNull();
		expect(etappenWeg(sim, erg[1], HEUTE)).toBeNull();
		expect(etappenWeg(sim, erg[2], HEUTE)!.punkte).toEqual([{ b: HEUTE, v: 31500 }, { b: HEUTE + 1, v: 32000 }]);
	});
	it('rechnet auch bis zu einem Zielmonat nach dem Planende', () => {
		const { sim, erg } = rechne([etappe('spät', 50000, '2036-06')]);
		expect(erg[0].ausserhalb).toBe(true);
		expect(etappenWeg(sim, erg[0], HEUTE)!.punkte.at(-1)).toEqual({ b: mi('2036-07'), v: erg[0].wert });
	});
	it('beginnt vor dem Planbeginn mit dem Startkapital', () => {
		const { sim, erg } = rechne([etappe('Topf', 22000, '2025-06')]);
		expect(etappenWeg(sim, erg[0], mi('2024-10'))!.punkte[0]).toEqual({ b: mi('2025-01'), v: 20000 });
	});
});
