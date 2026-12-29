import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ymToIdx } from './format';
import { alterOhneAbschlag45, gesetzlicheRente, regelalter } from './gesetzlicheRente';
import { newScenario, normRente, type Posten, type RentePerson, type Szenario } from './model';
import { renteFruehestens, renteRechnen, simulate, teuerung, type RenteErgebnis, type Sim } from './simulate';

/*
 * Statutory pension: what is entered is the pension at standard retirement age, the plan calculates deduction,
 * supplement and missing contributions for the chosen start. Before, the entered pension applied to
 * every start, and "Frühestens in Rente" was too early.
 */

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.UTC(2026, 11, 15, 12));
});
afterEach(() => vi.useRealTimers());

const DEZ_2026 = ymToIdx('2026-12');
const J = (jahre: number, monate = 0) => jahre * 12 + monate;

describe('Altersgrenzen', () => {
	it('Regelaltersgrenze nach Geburtsjahr', () => {
		expect(regelalter(1946)).toBe(J(65));
		expect(regelalter(1947)).toBe(J(65, 1));
		expect(regelalter(1957)).toBe(J(65, 11));
		expect(regelalter(1958)).toBe(J(66));
		expect(regelalter(1959)).toBe(J(66, 2));
		expect(regelalter(1963)).toBe(J(66, 10));
		expect(regelalter(1964)).toBe(J(67));
		expect(regelalter(1990)).toBe(J(67));
	});

	it('abschlagsfrei mit 45 Beitragsjahren', () => {
		expect(alterOhneAbschlag45(1952)).toBe(J(63));
		expect(alterOhneAbschlag45(1953)).toBe(J(63, 2));
		expect(alterOhneAbschlag45(1958)).toBe(J(64));
		expect(alterOhneAbschlag45(1963)).toBe(J(64, 10));
		expect(alterOhneAbschlag45(1964)).toBe(J(65));
	});
});

describe('Rente je Beginn', () => {
	const geb = ymToIdx('1985-05');
	/** Pension start in the plan: month after the birthday */
	const mit = (jahre: number, monate = 0) => geb + J(jahre, monate) + 1;
	const rente = (ab: number, x: { erreicht?: number; lang45?: boolean } = {}) =>
		gesetzlicheRente({ geb, ab, netto: 2000, erreicht: x.erreicht ?? 0, lang45: !!x.lang45, heute: DEZ_2026 });

	it('ohne Abschlag zur Regelaltersgrenze', () => {
		expect(rente(mit(67))).toMatchObject({ renteAb: mit(67), regelAb: mit(67), faktor: 1, rente: 2000, monate: 0 });
	});

	it('0,3 % Abschlag je Monat früher, höchstens bis 63', () => {
		expect(rente(mit(63)).faktor).toBeCloseTo(1 - 0.144, 10);
		expect(rente(mit(65, 6)).faktor).toBeCloseTo(1 - 0.054, 10);
		expect(rente(mit(66, 11)).rente).toBeCloseTo(1994, 6);
	});

	it('0,5 % Zuschlag je Monat später', () => {
		expect(rente(mit(68)).faktor).toBeCloseTo(1.06, 10);
		expect(rente(mit(70)).monate).toBe(-36);
	});

	it('wer vor 63 aufhört, bekommt die Rente ab 63 mit dem höchsten Abschlag', () => {
		const r = rente(mit(60));
		expect(r.renteAb).toBe(mit(63));
		expect(r.faktor).toBeCloseTo(0.856, 10);
	});

	it('mit 45 Beitragsjahren ab 65 ohne Abschlag, davor wie sonst', () => {
		expect(rente(mit(65), { lang45: true })).toMatchObject({ faktor: 1, frei45: true });
		expect(rente(mit(64, 11), { lang45: true }).faktor).toBeCloseTo(1 - 0.003 * 25, 10);
		expect(rente(mit(68), { lang45: true }).faktor).toBeCloseTo(1.06, 10);
	});

	it('mit der schon erreichten Rente fehlen Beiträge, wenn früher Schluss ist', () => {
		// June 2052 is the standard pension, today is December 2026: 306 months, end after half of them
		const regelAb = mit(67);
		const halb = DEZ_2026 + (regelAb - DEZ_2026) / 2;
		const r = rente(halb, { erreicht: 800 });
		expect(r.basis).toBeCloseTo(1400, 6);
		expect(rente(regelAb, { erreicht: 800 }).rente).toBeCloseTo(2000, 6);
		expect(rente(regelAb + 12, { erreicht: 800 }).basis).toBeGreaterThan(2000); // working longer brings more
		expect(rente(DEZ_2026 - 5, { erreicht: 800 }).basis).toBe(800);
		// at 63: fewer contributions and a deduction
		const r63 = rente(mit(63), { erreicht: 800 });
		expect(r63.rente).toBeCloseTo((800 + (1200 * (mit(63) - DEZ_2026)) / (regelAb - DEZ_2026)) * 0.856, 6);
	});

	it('eine erreichte Rente über dem Betrag zur Regelaltersgrenze zählt nicht mehr als dieser', () => {
		expect(rente(mit(63), { erreicht: 5000 }).basis).toBe(2000);
	});
});

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: art === 'ausgabe' ? 'Fixkostenkonto' : '', person: '', notiz: '', aktiv: true, ...x,
});
const person = (geburt: string | null, bis = 90): RentePerson => ({ geburt, bis });

describe('im Plan', () => {
	const rg = { personen: [person('1975-06'), person(null)] };
	function szenario(alter: number, gesetzlich: boolean, x: { erreicht?: number; lang45?: boolean } = {}): Szenario {
		const sz = newScenario('T', { startkapital: 50000, startmonat: '2027-01', jahre: 30, rendite: 2, inflation: 2, bisLebensende: true });
		sz.posten = [posten('Gehalt', 'einnahme', 4200, { person: '1' }), posten('Leben', 'ausgabe', 2400, { wieInflation: true })];
		sz.rente = normRente({ alter: [alter, 67], netto: [1600, 0], gesetzlich: [gesetzlich, false], erreicht: [x.erreicht ?? 0, 0], lang45: [!!x.lang45, false] });
		return sz;
	}
	const rente = (s: Sim, mi: number) => s.rows.find((r) => r.mi === mi)!.items.find((i) => i.id === 'rente-1')?.betrag ?? 0;
	const gehalt = (s: Sim, mi: number) => s.rows.find((r) => r.mi === mi)!.items.find((i) => i.id === 'Gehalt')?.betrag ?? 0;

	it('ohne gesetzliche Rente wie bisher', () => {
		const s = simulate(szenario(63, false), {}, [], rg);
		const ab = s.rp!.byW['1'].ab;
		expect(rente(s, ab)).toBeCloseTo(1600 * teuerung(s, ab), 6);
	});

	it('zahlt die Rente mit Abschlag ab dem Rentenbeginn', () => {
		const s = simulate(szenario(63, true), {}, [], rg);
		const x = s.rp!.byW['1'];
		expect(x).toMatchObject({ ab: ymToIdx('2038-07'), renteAb: ymToIdx('2038-07') });
		expect(rente(s, x.ab)).toBeCloseTo(1600 * 0.856 * teuerung(s, x.ab), 6);
		expect(gehalt(s, x.ab - 1)).toBe(4200);
		expect(gehalt(s, x.ab)).toBe(0);
	});

	it('vor 63 endet das Gehalt, die Rente kommt erst mit 63', () => {
		const s = simulate(szenario(60, true), {}, [], rg);
		const x = s.rp!.byW['1'];
		expect(x.ab).toBe(ymToIdx('2035-07'));
		expect(x.renteAb).toBe(ymToIdx('2038-07'));
		expect(gehalt(s, x.ab)).toBe(0);
		expect(rente(s, x.renteAb - 1)).toBe(0);
		expect(rente(s, x.renteAb)).toBeCloseTo(1600 * 0.856 * teuerung(s, x.renteAb), 6);
		expect(s.rows.find((r) => r.mi === x.ab)!.ruhe).toBe(true); // Retirement starts when work ends
	});

	it('ändert ohne Angaben nichts am Stand', () => {
		const r = normRente({ alter: [63, 67], netto: [1600, 0], gesetzlich: [false, false], erreicht: [0, 0], lang45: [false, false] });
		expect(r).not.toHaveProperty('gesetzlich');
		expect(r).not.toHaveProperty('erreicht');
		expect(r).not.toHaveProperty('lang45');
		expect(normRente({ gesetzlich: [undefined, true] }).gesetzlich).toEqual([false, true]);
	});

	const daten = { ist: {}, istDepot: undefined, ruecklagen: { buchungen: [] }, rente: rg };
	/** Try every month, without any shortcut */
	function durchprobieren(sz: Szenario, sim: Sim, r: { personen: RentePerson[] }): number | null {
		const lo = Math.max(sim.start, DEZ_2026) + 1 - sim.rp!.beginn;
		for (let d = lo; d <= sim.rp!.ende - sim.rp!.beginn; d++) {
			const R = renteRechnen(simulate(sz, {}, [], r, { shift: d, light: true }), true);
			if (R && !R.leer && (R as RenteErgebnis).ok) return d;
		}
		return null;
	}
	const frueh = (sz: Szenario, r = rg) => {
		const sim = simulate(sz, {}, [], r);
		const f = renteFruehestens(sz, sim, { ...daten, rente: r })!;
		return { sim, f, d: 'nie' in f ? null : f.d };
	};

	it('„frühestens in Rente“ rechnet die Rente für jeden Beginn neu', () => {
		let spaeter = 0;
		for (const alter of [60, 66]) for (const erreicht of [0, 700]) for (const lang45 of [false, true]) for (const depot of [false, true]) {
			const sz = szenario(alter, true, { erreicht, lang45 });
			if (depot) sz.depot = { start: 5000, rendite: 4, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 40 }] };
			const { sim, d } = frueh(sz);
			expect({ alter, erreicht, lang45, depot, d }).toEqual({ alter, erreicht, lang45, depot, d: durchprobieren(sz, sim, rg) });
			const ohne = structuredClone(sz);
			ohne.rente = normRente({ ...ohne.rente, gesetzlich: [false, false] });
			const o = frueh(ohne).d;
			if (d !== null && o !== null && d > o) spaeter++;
		}
		expect(spaeter).toBe(16); // Deductions push the earliest start back in every one of these plans
	});

	it('mit 45 Beitragsjahren genau ab 65, wenn es vorher nur am Abschlag hängt', () => {
		const sz = szenario(60, true, { lang45: true });
		const { f } = frueh(sz);
		expect(f && !('nie' in f) && f.pers[0].monate).toBe(J(65));
	});

	it('„frühestens in Rente“ mit zwei Personen, eine gesetzlich', () => {
		const zwei = { personen: [person('1980-05', 88), person('1986-10', 92)] };
		const sz = newScenario('T', { startkapital: 60000, startmonat: '2027-01', jahre: 30, rendite: 3, inflation: 2, bisLebensende: true });
		sz.posten = [posten('A', 'einnahme', 2600, { person: '1', steigerung: 2 }), posten('B', 'einnahme', 2400, { person: '2', steigerung: 1 }), posten('Leben', 'ausgabe', 3400, { wieInflation: true })];
		sz.rente = normRente({ alter: [65, 61], netto: [1450, 1700], ausgaben: 2900, rendite: 2, reserve: 15000, gesetzlich: [false, true], erreicht: [0, 600] });
		const { sim, f, d } = frueh(sz, zwei);
		expect(d).toBe(durchprobieren(sz, sim, zwei));
		expect(d).not.toBeNull();
		if (f && !('nie' in f)) {
			expect(f.pers[0]).not.toHaveProperty('renteAb');
			expect(f.pers[1].renteAb).toBe(Math.max(f.pers[1].ab, ymToIdx('1986-10') + J(63) + 1));
		}
	});
});
