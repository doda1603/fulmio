import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newScenario, normRente, type Posten, type Szenario } from './model';
import { renteRechnen, simulate, type RenteErgebnis } from './simulate';
import { monatsQuellen, QUELLEN, ruhestandQuellen } from './quellen';

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const rg = { personen: [{ geburt: '1962-06', bis: 85 }, { geburt: null, bis: 85 }] };
const text = (s: string) => s.replaceAll('\u00a0', ' ');

/** Anna retires in 2027 at 65: 1,500 € pension, 2,500 € expenses, 300 € rent from an apartment with no person */
function szenario(x: Partial<Szenario> = {}, start = 200000): Szenario {
	const sz = newScenario('Basis', { startkapital: start, startmonat: '2027-01', jahre: 30, rendite: 0, inflation: 0, bisLebensende: true });
	sz.posten = [posten('Gehalt', 'einnahme', 3000, { person: '1' }), posten('Leben', 'ausgabe', 2500), posten('Miete rein', 'einnahme', 300)];
	sz.rente = normRente({ alter: [65, 67], netto: [1500, 0], ausgaben: null, rendite: null, reserve: 0 });
	return Object.assign(sz, x);
}
const rechne = (sz: Szenario) => {
	const sim = simulate(sz, {}, [], rg);
	return { sim, R: renteRechnen(sim) as RenteErgebnis };
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.UTC(2026, 11, 15, 12));
});
afterEach(() => vi.useRealTimers());

describe('ruhestandQuellen', () => {
	it('Rente, weitere Einnahmen, der Rest aus dem Ersparten; zusammen genau die Ausgaben', () => {
		const { sim, R } = rechne(szenario());
		const q = ruhestandQuellen(sim, R);
		const j = q.jahre[1];
		expect(j.n).toBe(12);
		expect([j.ausgaben, j.rente, j.einnahmen, j.spar, j.depot, j.luecke]).toEqual([30000, 18000, 3600, 8400, 0, 0]);
		for (const x of q.jahre) expect(QUELLEN.reduce((s, k) => s + x[k], 0)).toBeCloseTo(x.ausgaben, 6);
		expect(q.anteil.rente + q.anteil.einnahmen + q.anteil.spar + q.anteil.depot + q.anteil.luecke).toBeCloseTo(1, 9);
		expect(text(q.satz)).toBe('Von allen Ausgaben im Ruhestand bezahlen die Rente 60 %, weitere Einnahmen 12 % und das Ersparte 28 %.');
	});

	it('reicht das Ersparte nicht, zählt der Rest als Lücke', () => {
		const { sim, R } = rechne(szenario({}, 20000));
		const q = ruhestandQuellen(sim, R);
		expect(q.anteil.luecke).toBeGreaterThan(0);
		// 700 € are missing per month: 20,000 € last into the 29th month after retirement begins
		const erst = q.jahre.find((x) => x.luecke > 0)!;
		expect(erst.kapital).toBeLessThan(0);
		expect(text(q.satz)).toMatch(/Für \d+ % reicht das Geld nicht, ab \w+ \d{4} fehlt es\./);
	});

	it('mit Depot: was aus dem Depot verkauft wird, und wann das Sparkonto leer ist', () => {
		const sz = szenario({ depot: { start: 100000, rendite: 5, plaene: [] } }, 50000);
		const { sim, R } = rechne(sz);
		const q = ruhestandQuellen(sim, R);
		expect(q.summe.depot).toBeGreaterThan(0);
		expect(q.sparLeer).not.toBeNull();
		// Until the savings account is empty, nothing comes from the investment account
		expect(q.jahre.filter((x) => x.last < q.sparLeer! - 12).every((x) => x.depot === 0)).toBe(true);
		expect(text(q.satz)).toMatch(/Ab \w+ \d{4} ist das Sparkonto leer, dann kommt alles aus dem Depot\./);
		expect(text(q.satz)).toMatch(/bringt das Ersparte noch [\d.]+ € Erträge/);
	});

	it('mehr Einnahmen als Ausgaben: nichts aus dem Ersparten, der Rest ist übrig', () => {
		const sz = szenario();
		sz.rente.netto = [2500, 0];
		const { sim, R } = rechne(sz);
		const q = ruhestandQuellen(sim, R);
		expect(q.summe.spar).toBe(0);
		expect(q.jahre[1].uebrig).toBe(3600);
		// The pension alone covers everything, the rent is left over
		expect(text(q.satz)).toBe('Von allen Ausgaben im Ruhestand bezahlt die Rente 100 %. Das Ersparte müsst ihr dafür nicht angreifen.');
	});

	it('monatsQuellen hält die Reihenfolge ein', () => {
		const { sim, R } = rechne(szenario());
		const r = sim.rows[R.kS + 3];
		const q = monatsQuellen(r, false);
		expect([q.ausgaben, q.rente, q.einnahmen, q.spar]).toEqual([2500, 1500, 300, 700]);
	});
});
