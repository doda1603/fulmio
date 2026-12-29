import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { idxToYm, ymToIdx } from './format';
import { newScenario, type Etappe, type Grund, type Posten, type RentePerson, type Szenario } from './model';
import { evalEtappen, naechsteEtappe, renteEtappe, renteFruehestens, renteRechnen, simulate, type RenteErgebnis, type Sim } from './simulate';

/*
 * What the plan derives from the monthly run: "X € mehr pro Monat", withdrawals in the same month, earliest
 * pension start and the verdict in retirement. It is always checked against the monthly run itself: the amount
 * stated really has to be enough in the plan. In December 2026 it was not in several cases.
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
const etappe = (name: string, betrag: number, monat: string, entnahme = false): Etappe => ({ id: name, name, betrag, monat, entnahme, notiz: '' });
/** Salary 3,500 €, expenses 2,900 €: 600 € surplus per month */
function szenario(grund: Partial<Grund> = {}, mehr: Partial<Szenario> = {}): Szenario {
	const sz = newScenario('T', { startkapital: 10000, startmonat: '2027-01', jahre: 30, rendite: 1.5, inflation: 2, ...grund });
	sz.posten = [posten('Gehalt', 'einnahme', 3500), posten('Leben', 'ausgabe', 2900)];
	return Object.assign(sz, mehr);
}
/** The same plan with `x` € more surplus in every month from `ab` to `bis` */
function mitMehr(sz: Szenario, ab: number, bis: number, x: number): Szenario {
	const c = structuredClone(sz);
	for (let mi = ab; mi <= bis; mi++) {
		const k = idxToYm(mi),
			m = c.monate[k] ?? { korrektur: 0, notiz: '' };
		c.monate[k] = { ...m, korrektur: m.korrektur + x };
	}
	return c;
}
const person = (geburt: string | null, bis = 90): RentePerson => ({ geburt, bis });

describe('„X € mehr pro Monat“', () => {
	/** The stated amount is enough, two euros less is not */
	function pruefe(sz: Szenario, name: string) {
		const lies = (s: Szenario) => evalEtappen(simulate(s, {})).find((e) => e.e.name === name)!;
		const e = lies(sz);
		expect(e.ok).toBe(false);
		const x = Math.ceil(e.extra!);
		expect(lies(mitMehr(sz, e.extraAb!, e.t, x)).ok).toBe(true);
		expect(lies(mitMehr(sz, e.extraAb!, e.t, x - 2)).ok).toBe(false);
		return x;
	}

	it('stimmt ohne Depot', () => {
		expect(pruefe(szenario({}, { etappen: [etappe('Haus', 200000, '2041-12')] }), 'Haus')).toBe(331);
	});

	it.each([
		[25, 5, 659],
		[50, 6, 359],
		[80, 6, 187],
	])('rechnet mit Depot (%i % der Sparrate zu %i %) dessen Rendite mit', (anteil, rendite, erwartet) => {
		// Before, only with the savings account's interest: 790, 565 and 358 €
		const sz = szenario({}, { etappen: [etappe('Ziel', 700000, '2056-12')], depot: { start: 0, rendite, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil }] } });
		expect(pruefe(sz, 'Ziel')).toBe(erwartet);
	});

	it('rechnet den Notgroschen mit: Bis er voll ist, bleibt der Anteil auf dem Sparkonto', () => {
		const depot = { start: 0, rendite: 6, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 80 }] };
		const ohne = pruefe(szenario({}, { etappen: [etappe('Ziel', 700000, '2056-12')], depot }), 'Ziel');
		const mit = pruefe(szenario({}, { etappen: [etappe('Ziel', 700000, '2056-12')], depot: { ...depot, notgroschen: 30000 } }), 'Ziel');
		expect(ohne).toBe(187);
		expect(mit).toBeGreaterThan(ohne); // less in the investment account, less return
	});

	it('stimmt mit „Sparkonto nicht antasten“, auch wenn eine Lücke aus dem Depot kommt', () => {
		const sz = szenario({ rendite: 1 }, { etappen: [etappe('Ziel', 300000, '2046-12')], depot: { start: 20000, rendite: 6, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 50 }], halten: true } });
		sz.posten.push(posten('Küche', 'ausgabe', 15000, { rhythmus: 0, start: '2029-03' }));
		pruefe(sz, 'Ziel');
	});

	it('reicht auch, wenn das Kapital zwischendurch im Minus liegt (dort gibt es keine Zinsen)', () => {
		const sz = szenario({ rendite: 4 }, { etappen: [etappe('Haus', 80000, '2033-12')] });
		sz.posten.push(posten('Küche', 'ausgabe', 40000, { rhythmus: 0, start: '2027-06' }));
		pruefe(sz, 'Haus');
	});

	it('für die Rente mit Depot reicht es damit bis zum Lebensende', () => {
		const sz = szenario({ bisLebensende: true }, { depot: { start: 0, rendite: 6, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 60 }] } });
		sz.posten[0].person = '1';
		sz.rente = { alter: [67, 67], netto: [1200, 0], ausgaben: 2400, rendite: 3, reserve: 0 };
		const rg = { personen: [person('1988-05'), person(null)] };
		const lies = (s: Szenario) => {
			const sim = simulate(s, {}, [], rg);
			const R = renteRechnen(sim) as RenteErgebnis;
			return { R, e: evalEtappen(sim, renteEtappe(R))[0] };
		};
		const { R, e } = lies(sz);
		expect(R.ok).toBe(false);
		const x = Math.ceil(e.extra!);
		expect(x).toBe(167); // before 273 €
		expect(lies(mitMehr(sz, e.extraAb!, e.t, x)).R.ok).toBe(true);
		expect(lies(mitMehr(sz, e.extraAb!, e.t, x - 2)).R.ok).toBe(false);
	});

	it('zählt erst nach dem letzten Ist-Stand und nicht für vergangene Monate', () => {
		const sz = szenario({ startmonat: '2026-06', istAnpassen: true, rendite: 0 }, { etappen: [etappe('vorbei', 50000, '2026-10'), etappe('Ziel', 20000, '2027-06')] });
		const [vorbei, ziel] = evalEtappen(simulate(sz, { '2026-12': 10000 }));
		expect(vorbei).toMatchObject({ ok: false });
		expect(vorbei.extra).toBeUndefined();
		// Actual balance end of December: six months from January remain, at 600 € each (3,600 €), 6,400 € are missing
		expect(ziel.extraAb).toBe(ymToIdx('2027-01'));
		expect(ziel.extraMonate).toBe(6);
		expect(ziel.extra).toBeCloseTo(6400 / 6, 6);
	});
});

describe('Zieletappen', () => {
	it('zwei Entnahmen im selben Monat: Das Geld zählt nur einmal', () => {
		// End of June 16,000 € there, of which 14,000 € kitchen: 2,000 € remain for the car
		const sz = szenario({ rendite: 0, startkapital: 12400 }, { etappen: [etappe('Auto', 15000, '2027-06', true), etappe('Küche', 14000, '2027-06', true)] });
		const sim = simulate(sz, {});
		const [kueche, auto] = evalEtappen(sim);
		expect(kueche).toMatchObject({ ok: true, wert: 16000, puffer: 2000 });
		expect(auto).toMatchObject({ ok: false, wert: 2000, davor: 14000, luecke: 13000 });
		expect(sim.rows[5].saldo).toBe(-13000);
	});

	it('eine verfehlte Entnahme wartet, bis das Geld da ist, und zieht es nicht schon vorher ab', () => {
		const sz = szenario({ rendite: 0, startkapital: 0 }, { etappen: [etappe('Auto', 12000, '2027-12', true)] });
		const [auto] = evalEtappen(simulate(sz, {}));
		expect(auto).toMatchObject({ ok: false, wert: 7200, diff: 8 }); // 600 € per month: 12,000 € after 20 months
		expect(auto.reachIdx).toBe(ymToIdx('2028-08'));
	});

	it('verfehlt heißt: wieder erreicht erst nach dem Zielmonat, auch wenn das Geld früher schon da war', () => {
		const sz = szenario({ rendite: 0, startkapital: 30000 }, { etappen: [etappe('Polster', 25000, '2027-12')] });
		sz.posten.push(posten('Auto', 'ausgabe', 20000, { rhythmus: 0, start: '2027-03' }));
		const [e] = evalEtappen(simulate(sz, {}));
		expect(e).toMatchObject({ ok: false, wert: 17200 });
		expect(e.diff).toBe(13); // before −11: "Januar 2027, −11 Monate später"
	});

	it('die nächste ist die zeitlich nächste, nicht der Ruhestand, der in der Liste vorn steht', () => {
		const sz = szenario({}, { etappen: [etappe('Haus', 1000, '2040-01'), etappe('Notgroschen', 1000, '2027-06')] });
		const list = evalEtappen(simulate(sz, {}), { ...etappe('Rente', 1000, '2052-05'), auto: true });
		expect(list.map((e) => e.e.name)).toEqual(['Rente', 'Notgroschen', 'Haus']);
		expect(naechsteEtappe(list, ymToIdx('2026-12'))!.e.name).toBe('Notgroschen');
		expect(naechsteEtappe(list, ymToIdx('2030-01'))!.e.name).toBe('Haus');
		expect(naechsteEtappe(list, ymToIdx('2060-01'))).toBeNull();
	});
});

describe('Ruhestand', () => {
	it('einmalige Einnahmen einer Person zählen auch nach ihrem Rentenbeginn, regelmäßige nicht', () => {
		const sz = szenario({ rendite: 0, inflation: 0 });
		sz.posten[0].person = '1';
		sz.posten.push(posten('Lebensversicherung', 'einnahme', 50000, { rhythmus: 0, start: '2028-03', person: '1' }));
		sz.posten.push(posten('nach dem Lebensende', 'einnahme', 7000, { rhythmus: 0, start: '2055-01', person: '1' }));
		sz.rente = { alter: [60, 67], netto: [1500, 0], ausgaben: null, rendite: null, reserve: 0 };
		const sim = simulate(sz, {}, [], { personen: [person('1967-12', 85), person(null)] }); // until November 2053
		const zeile = (ym: string) => sim.rows.find((r) => r.mk === ym);
		expect(zeile('2027-12')!.ein).toBe(3500);
		expect(zeile('2028-02')!.ein).toBe(1500);
		expect(zeile('2028-03')!.ein).toBe(51500);
		expect(sim.rows.flatMap((r) => r.items).some((i) => i.name === 'nach dem Lebensende')).toBe(false);
	});

	const daten = (rg: { personen: RentePerson[] }, ist: Record<string, number> = {}) => ({ ist, istDepot: undefined, ruecklagen: { buchungen: [] }, rente: rg });
	/** Try every month, without any shortcut */
	function durchprobieren(sz: Szenario, sim: Sim, rg: { personen: RentePerson[] }): number | null {
		const lo = Math.max(sim.start, ymToIdx('2026-12')) + 1 - sim.rp!.beginn;
		for (let d = lo; d <= sim.rp!.ende - sim.rp!.beginn; d++) {
			const R = renteRechnen(simulate(sz, {}, [], rg, { shift: d, light: true }), true);
			if (R && !R.leer && (R as RenteErgebnis).ok) return d;
		}
		return null;
	}

	it('„frühestens in Rente“ findet den ersten Monat, auch wenn länger arbeiten später nicht mehr hilft', () => {
		// Salary without increase, expenses with inflation: at 67 it is enough, shortly before the end of life no longer.
		// The search by halving reported "nie" here, next to "Ja, das reicht".
		const rg = { personen: [person('1975-06'), person(null)] };
		let widerspruch = 0;
		for (const gehalt of [2800]) for (const netto of [1400, 1800]) for (const rendite of [1, 3, 5]) for (const ausgaben of [null, 1800]) for (const depot of [false, true]) {
			const sz = szenario({ rendite, startkapital: 80000, bisLebensende: true });
			sz.posten = [posten('Gehalt', 'einnahme', gehalt, { person: '1' }), posten('Leben', 'ausgabe', 2400, { wieInflation: true })];
			sz.rente = { alter: [67, 67], netto: [netto, 0], ausgaben, rendite: null, reserve: 0 };
			if (depot) sz.depot = { start: 5000, rendite: 4, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 40 }] };
			const sim = simulate(sz, {}, [], rg);
			const f = renteFruehestens(sz, sim, daten(rg))!;
			const d = 'nie' in f ? null : f.d;
			expect({ gehalt, netto, rendite, ausgaben, depot, d }).toEqual({ gehalt, netto, rendite, ausgaben, depot, d: durchprobieren(sz, sim, rg) });
			if ((renteRechnen(sim, true) as RenteErgebnis).ok) {
				expect(d).not.toBeNull();
				expect(d!).toBeLessThanOrEqual(0);
				const ende = renteRechnen(simulate(sz, {}, [], rg, { shift: sim.rp!.ende - sim.rp!.beginn }), true) as RenteErgebnis;
				if (!ende.ok) widerspruch++;
			}
		}
		expect(widerspruch).toBeGreaterThan(0); // the case really occurs in these plans
	}, 30_000); // takes about three seconds, together with all the other tests more than the usual five

	it('rechnet auch mit absurder Inflation zu Ende', () => {
		// The missing amount is then so large that two numbers no longer differ by half a cent at all
		for (const inflation of [300, 400, 500, 600, 800]) {
			const sz = szenario({ rendite: 2, startkapital: 8000, bisLebensende: true, inflation });
			sz.posten = [posten('Gehalt', 'einnahme', 2600, { person: '1', steigerung: 2 }), posten('Leben', 'ausgabe', 2400, { wieInflation: true })];
			sz.rente = { alter: [67, 67], netto: [1450, 0], ausgaben: 2600, rendite: 3, reserve: 15000 };
			const sim = simulate(sz, {}, [], { personen: [person('1985-06'), person(null)] });
			expect(evalEtappen(sim, renteEtappe(renteRechnen(sim) as RenteErgebnis))).toHaveLength(1);
		}
	});

	it('„frühestens in Rente“ mit „Sparkonto nicht antasten“', () => {
		const rg = { personen: [person('1975-06'), person(null)] };
		let gefunden = 0;
		for (const netto of [1400, 1800]) for (const rendite of [1, 5]) {
			const sz = szenario({ rendite, startkapital: 80000, bisLebensende: true });
			sz.posten = [posten('Gehalt', 'einnahme', 2800, { person: '1' }), posten('Leben', 'ausgabe', 2400, { wieInflation: true })];
			sz.rente = { alter: [67, 67], netto: [netto, 0], ausgaben: null, rendite: null, reserve: 0 };
			sz.depot = { start: 5000, rendite: 4, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 40 }], halten: true };
			const sim = simulate(sz, {}, [], rg);
			const f = renteFruehestens(sz, sim, daten(rg))!;
			const d = 'nie' in f ? null : f.d;
			expect({ netto, rendite, d }).toEqual({ netto, rendite, d: durchprobieren(sz, sim, rg) });
			if (d !== null) gefunden++;
		}
		expect(gefunden).toBeGreaterThan(0);
	});

	it('„frühestens in Rente“ mit zwei Personen, die verschieden in Rente gehen', () => {
		const rg = { personen: [person('1980-05', 88), person('1986-10', 92)] };
		const sz = szenario({ rendite: 3, startkapital: 60000, bisLebensende: true });
		sz.posten = [posten('A', 'einnahme', 2600, { person: '1', steigerung: 2 }), posten('B', 'einnahme', 2400, { person: '2', steigerung: 1 }), posten('Leben', 'ausgabe', 3400, { wieInflation: true })];
		sz.rente = { alter: [65, 63], netto: [1450, 1300], ausgaben: 2900, rendite: 2, reserve: 15000 };
		const sim = simulate(sz, {}, [], rg);
		const f = renteFruehestens(sz, sim, daten(rg))!;
		expect('nie' in f ? null : f.d).toBe(durchprobieren(sz, sim, rg));
	});

	describe('schon in Rente', () => {
		const rg = { personen: [person('1958-12', 85), person(null)] };
		function ruhestand(ist: Record<string, number>, depot: boolean, istAnpassen = true) {
			const sz = szenario({ startkapital: 100000, startmonat: '2024-01', bisLebensende: true, rendite: 0, inflation: 0, istAnpassen });
			sz.posten = [posten('Leben', 'ausgabe', 1500, { start: '2024-01' })];
			sz.rente = { alter: [65, 67], netto: [1000, 0], ausgaben: null, rendite: null, reserve: 0 };
			if (depot) sz.depot = { start: 0, rendite: 0, plaene: [] };
			const sim = simulate(sz, ist, [], rg);
			return { sim, R: renteRechnen(sim) as RenteErgebnis, frueh: renteFruehestens(sz, sim, daten(rg, ist)) };
		}

		it.each([false, true])('gilt das Urteil ab dem jüngsten Ist-Stand (Depot: %s)', (depot) => {
			// 500 € per month are missing. From the start of the plan 251 months (125,500 €), from December 2026 still 216 (108,000 €)
			const ohne = ruhestand({}, depot).R;
			expect(ohne).toMatchObject({ ok: false, istMi: null, vorMi: ymToIdx('2023-12') });
			expect(ohne.bedarf).toBeCloseTo(125500, 0);

			const viel = ruhestand({ '2026-11': 300000 }, depot);
			expect(viel.R).toMatchObject({ ok: true, knapp: null, prognose: 300000, istMi: ymToIdx('2026-11'), vorMi: ymToIdx('2026-11') });
			expect(viel.R.bedarf).toBeCloseTo(108000, 0);
			expect(viel.frueh && 'nie' in viel.frueh).toBeFalsy();

			const wenig = ruhestand({ '2025-06': 300000, '2026-11': 10000 }, depot).R;
			expect(wenig.ok).toBe(false);
			expect(wenig.knappMi).toBe(ymToIdx('2028-08')); // 20 months at 500 €, then negative
			const e = evalEtappen(ruhestand({ '2026-11': 10000 }, depot).sim, renteEtappe(wenig))[0];
			expect(e).toMatchObject({ wert: 10000, ok: false });
			expect(e.extra).toBeUndefined(); // no "mehr pro Monat" for a past month
		});

		it('ohne „Prognose an Ist-Stände anpassen“ bleibt es beim Plan', () => {
			expect(ruhestand({ '2026-11': 300000 }, false, false).R).toMatchObject({ ok: false, istMi: null });
		});
	});
});
