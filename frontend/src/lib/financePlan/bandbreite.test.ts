import { describe, expect, it } from 'vitest';
import { ymToIdx } from './format';
import { newScenario, type Depot, type Etappe, type Posten, type Szenario } from './model';
import { bandbreite, evalEtappen, renteEtappe, renteRechnen, simulate, type RenteErgebnis } from './simulate';

/*
 * Range: the plan is recalculated many times with a fluctuating investment account. Before the current month
 * everything is fixed, the median path lies close to the line, and without fluctuation retirement and
 * goals give the same verdict as the plan.
 */

const heute = ymToIdx('2026-12');
const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
function szenario(depot: Partial<Depot> = {}, mehr: Partial<Szenario> = {}): Szenario {
	const sz = newScenario('B', { startkapital: 20000, startmonat: '2027-01', jahre: 30, rendite: 2, inflation: 2 });
	sz.id = 'sz-band';
	sz.posten = [posten('g', 'einnahme', 3500), posten('m', 'ausgabe', 2700)];
	sz.depot = { start: 30000, rendite: 6, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 60 }], ...depot };
	return Object.assign(sz, mehr);
}
const lauf = (sz: Szenario, start?: string) => {
	if (start) sz.grund.startmonat = start;
	return simulate(sz, {}, [], null, { heute });
};
const breite = (b: NonNullable<ReturnType<typeof bandbreite>>, k: number) => b.p90[k] - b.p10[k];

describe('bandbreite', () => {
	it('gibt es nur mit Depot und Schwankung', () => {
		const ohne = szenario();
		delete ohne.depot;
		expect(bandbreite(lauf(ohne))).toBeNull();
		expect(bandbreite(lauf(szenario({ schwankung: 0 })))).toBeNull();
		expect(bandbreite(lauf(szenario()))!.schwankung).toBe(15); // Suggestion without a value of one's own
	});

	it('vor dem laufenden Monat ist alles fest, danach geht das Band auf', () => {
		const sim = lauf(szenario(), '2025-01');
		const b = bandbreite(sim, [], null, 200)!;
		expect(b.ab).toBe(heute - sim.start);
		for (let k = 0; k < b.ab; k++) {
			expect(b.p10[k]).toBeCloseTo(sim.rows[k].saldo, 6);
			expect(b.p90[k]).toBeCloseTo(sim.rows[k].saldo, 6);
		}
		expect(breite(b, b.ab + 24)).toBeGreaterThan(0);
		expect(breite(b, sim.rows.length - 1)).toBeGreaterThan(breite(b, b.ab + 24)); // the further away, the wider
	});

	it('der mittlere Verlauf liegt nahe an der Linie: bei einer einmaligen Anlage genau im Median', () => {
		const sz = szenario({ start: 100000, plaene: [] }, { posten: [] });
		sz.grund.startkapital = 0;
		const sim = lauf(sz);
		const b = bandbreite(sim, [], null, 2000)!;
		const ende = sim.rows.length - 1;
		expect(b.p50[ende] / sim.rows[ende].saldo).toBeGreaterThan(0.94);
		expect(b.p50[ende] / sim.rows[ende].saldo).toBeLessThan(1.06);
		expect(b.p10[ende]).toBeLessThan(sim.rows[ende].saldo);
		expect(b.p90[ende]).toBeGreaterThan(sim.rows[ende].saldo);
	});

	it('mehr Schwankung, breiteres Band; gleiche Angaben, gleiches Band', () => {
		const ende = lauf(szenario()).rows.length - 1;
		const ruhig = bandbreite(lauf(szenario({ schwankung: 8 })), [], null, 200)!,
			wild = bandbreite(lauf(szenario({ schwankung: 22 })), [], null, 200)!;
		expect(breite(wild, ende)).toBeGreaterThan(breite(ruhig, ende) * 2);
		const nochmal = bandbreite(lauf(szenario({ schwankung: 22 })), [], null, 200)!;
		expect([...nochmal.p10]).toEqual([...wild.p10]);
	});

	describe('Urteile', () => {
		const rg = { personen: [{ geburt: '1975-03', bis: 90 }, { geburt: null, bis: 90 }] };
		function ruhestand(schwankung: number, netto: number) {
			const sz = szenario({ schwankung });
			sz.grund.bisLebensende = true;
			sz.posten = [posten('g', 'einnahme', 4200, { person: '1', steigerung: 2 }), posten('m', 'ausgabe', 2500, { wieInflation: true })];
			sz.rente = { alter: [65, 67], netto: [netto, 0], ausgaben: null, rendite: 3, reserve: 0 };
			const sim = simulate(sz, {}, [], rg, { heute });
			const R = renteRechnen(sim) as RenteErgebnis;
			return { sim, R, b: bandbreite(sim, evalEtappen(sim, renteEtappe(R)), R, 200)! };
		}

		it('ohne nennenswerte Schwankung dasselbe Urteil zum Ruhestand wie der Plan', () => {
			const urteile = new Set<boolean>();
			for (const netto of [400, 900, 1400, 1900]) {
				const { R, b } = ruhestand(0.01, netto);
				urteile.add(R.ok);
				expect({ netto, reicht: b.rente!.reicht }).toEqual({ netto, reicht: R.ok ? 1 : 0 });
				if (!R.ok) expect(b.rente!.knapp10).toBe(R.knappMi);
			}
			expect([...urteile].sort()).toEqual([false, true]); // both cases occur
		});

		it('mit Schwankung reicht es nicht in jedem Verlauf, im schlechtesten von zehn fehlt es früher', () => {
			let teils = 0;
			for (const netto of [400, 900, 1400, 1900]) {
				const { b } = ruhestand(25, netto);
				if (b.rente!.reicht > 0 && b.rente!.reicht < 1) teils++;
				if (b.rente!.reicht < 0.9) expect(b.rente!.knapp10).not.toBeNull();
				else expect(b.rente!.knapp10).toBeNull();
			}
			expect(teils).toBeGreaterThan(0);
		});

		it('Zieletappen: ohne Schwankung wie der Plan, auch mit Entnahme', () => {
			const ziele: Etappe[] = [
				{ id: 'a', name: 'Auto', betrag: 30000, monat: '2030-06', entnahme: true, notiz: '' },
				{ id: 'b', name: 'Haus', betrag: 400000, monat: '2040-01', entnahme: false, notiz: '' },
				{ id: 'c', name: 'Puffer', betrag: 60000, monat: '2035-01', entnahme: false, notiz: '' },
			];
			const sim = lauf(szenario({ schwankung: 0.01 }, { etappen: ziele }));
			const E = evalEtappen(sim);
			const b = bandbreite(sim, E, null, 50)!;
			for (const e of E) expect({ name: e.e.name, anteil: b.etappen.get(e.nr) }).toEqual({ name: e.e.name, anteil: e.ok ? 1 : 0 });
			expect(E.some((e) => e.ok) && E.some((e) => !e.ok)).toBe(true); // both cases occur
		});
	});

	it('ist schnell genug für jede Änderung: 500 Läufe über 50 Jahre', () => {
		const sz = szenario();
		sz.grund.jahre = 50;
		const sim = lauf(sz);
		const t = performance.now();
		bandbreite(sim);
		expect(performance.now() - t).toBeLessThan(1500);
	});
});
