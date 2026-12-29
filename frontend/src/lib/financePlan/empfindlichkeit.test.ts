import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL, FIXED_NOW } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { newScenario, normalize, type Posten, type Szenario } from './model';
import { renteFruehestens, renteRechnen, simulate, type RenteErgebnis } from './simulate';
import { empfindlichkeit, laeufe, masse, type Basis } from './empfindlichkeit';

const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const leer = { ist: {}, ruecklagen: { buchungen: [] } };
const text = (s: string) => s.replaceAll('\u00a0', ' ');
const mi = ymToIdx;

/** 4,000 € in, 3,000 € out, without interest and inflation, five years */
function plan(x: Partial<Szenario['grund']> = {}): Szenario {
	const sz = newScenario('Plan', { startkapital: 10000, startmonat: '2027-01', jahre: 5, rendite: 0, inflation: 0, ...x });
	sz.posten = [posten('Gehalt', 'einnahme', 4000), posten('Leben', 'ausgabe', 3000)];
	return sz;
}
const basis = (sz: Szenario): Basis => {
	const sim = simulate(sz, {});
	const R = renteRechnen(sim, true);
	return { sim, rente: R && !R.leer ? (R as RenteErgebnis) : null, frueh: null };
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('empfindlichkeit', () => {
	it('Einnahmen und Ausgaben je 10 %, ohne Zinsen keine Wirkung der Rendite, ohne Inflation keine Senkung', () => {
		const sz = plan();
		const l = laeufe(sz, leer, false);
		// Return twice, inflation only upward, expenses and income twice, without retirement no pension start
		expect(l.map((x) => `${x.key} ${x.v}`)).toEqual(['rendite -1', 'rendite 1', 'inflation 1', 'ausgaben -10', 'ausgaben 10', 'einnahmen -10', 'einnahmen 10']);
		const e = empfindlichkeit(basis(sz), l, 'kapital', mi('2031-12'), leer);
		expect(e.zeilen.map((z) => z.key).slice(0, 2)).toEqual(['einnahmen', 'ausgaben']);
		const ein = e.zeilen[0].seiten.map((s) => [s.text, s.d, text(s.wirkung)]);
		// 400 € per month more or less, 60 months
		expect(ein).toEqual([['10 % weniger', -24000, '−24.000 €'], ['10 % mehr', 24000, '+24.000 €']]);
		expect(e.zeilen[1].seiten.map((s) => [s.text, s.besser])).toEqual([['10 % weniger', 18000], ['10 % mehr', -18000]]);
		expect(e.max).toBe(24000);
		expect(text(e.satz)).toBe('Am stärksten hängt das Kapital Ende Dezember 2031 an den Einnahmen: 10 % weniger kostet 24.000 €, 10 % mehr bringt 24.000 €. Danach kommen die Ausgaben. Die Rendite und die Inflation spielen kaum eine Rolle.');
	});

	it('mit Rendite: ein Punkt mehr bringt mehr, als ein Punkt weniger kostet', () => {
		const sz = plan({ rendite: 4, startkapital: 500000, jahre: 20 });
		const e = empfindlichkeit(basis(sz), laeufe(sz, leer, false), 'kapital', mi('2046-12'), leer);
		expect(e.zeilen[0].key).toBe('rendite');
		const [weniger, mehr] = e.zeilen[0].seiten;
		expect(weniger.d).toBeLessThan(0);
		expect(mehr.d).toBeGreaterThan(-weniger.d);
		expect(text(e.satz)).toMatch(/^Am stärksten hängt das Kapital Ende Dezember 2046 an der Rendite: 1 Punkt weniger kostet [\d.]+ €, 1 Punkt mehr bringt [\d.]+ €\./);
	});

	it('Ruhestand: Puffer und frühester Beginn, beim frühesten Beginn ist der Rentenbeginn kein Hebel', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const sz = d.szenarien[0];
		const sim = simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente);
		const R = renteRechnen(sim, true) as RenteErgebnis;
		const b: Basis = { sim, rente: R, frueh: renteFruehestens(sz, sim, d) };
		expect(masse(b)).toEqual(b.frueh && !('nie' in b.frueh) ? ['kapital', 'puffer', 'frueh'] : ['kapital', 'puffer']);
		const l = laeufe(sz, d, true);
		expect(l.filter((x) => x.key === 'rente').map((x) => x.text)).toEqual(['2 Jahre früher', '2 Jahre später']);
		const p = empfindlichkeit(b, l, 'puffer', sim.start + sim.n - 1, d);
		expect(p.zeilen.map((z) => z.key)).toContain('rente');
		// Retiring later means more buffer
		const rente = p.zeilen.find((z) => z.key === 'rente')!;
		expect(rente.seiten.find((s) => s.v > 0)!.besser).toBeGreaterThan(0);
		expect(text(p.satz)).toMatch(/^Am stärksten hängt das Geld im Ruhestand an /);
		if (masse(b).includes('frueh')) {
			const f = empfindlichkeit(b, l, 'frueh', sim.start + sim.n - 1, d);
			expect(f.zeilen.map((z) => z.key)).not.toContain('rente');
			// More return: not retiring later
			expect(f.zeilen.find((z) => z.key === 'rendite')!.seiten.find((s) => s.v > 0)!.d).toBeLessThanOrEqual(0);
			expect(l.filter((x) => x.key !== 'rente').every((x) => x.frueh !== undefined)).toBe(true);
		}
	});

	it('geht der Ruhestand schon jetzt, sagt der Satz das', () => {
		const sz = plan({ startkapital: 5_000_000, jahre: 30 });
		const sim = simulate(sz, {});
		const b: Basis = { sim, rente: null, frueh: { d: 0, mi: mi('2027-01'), sofort: true, pers: [] } };
		// Without retirement in the plan there is no earliest start to shift: all cases stay without a value
		const e = empfindlichkeit(b, laeufe(sz, leer, false), 'frueh', mi('2056-12'), leer);
		expect(e.satz).toBe('Rechnerisch ginge der Ruhestand schon ab Januar 2027. Daran ändert keine dieser Annahmen etwas.');
	});

	it('nichts bewegt sich: ein Satz dazu', () => {
		const sz = plan({ startkapital: 0 });
		sz.posten = [];
		const e = empfindlichkeit(basis(sz), laeufe(sz, leer, false), 'kapital', mi('2031-12'), leer);
		expect(e.satz).toBe('Keine dieser Annahmen verschiebt das Ergebnis spürbar.');
		expect(e.zeilen.every((z) => z.spanne === 0)).toBe(true);
	});
});
