import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL, FIXED_NOW } from './__tests__/fixtures';
import { newScenario, normalize, type Etappe, type Posten, type Szenario } from './model';
import { simulate } from './simulate';
import { auswerten } from './vergleich';
import { verlauf, wirkung } from './wirkung';

const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const etappe = (id: string, betrag: number, monat: string): Etappe => ({ id, name: id, betrag, monat, entnahme: false, notiz: '' });
function plan(miete: number, x: Partial<Szenario> = {}, jahre = 5): Szenario {
	const sz = newScenario('Plan', { startkapital: 10000, startmonat: '2027-01', jahre, rendite: 0, inflation: 0 });
	sz.posten = [posten('Gehalt', 'einnahme', 3000), posten('Miete', 'ausgabe', miete)];
	return Object.assign(sz, x);
}
const leer = { ist: {}, ruecklagen: { buchungen: [] } };
const aus = (sz: Szenario) => auswerten(simulate(sz, {}), leer);
const text = (s: string) => s.replaceAll('\u00a0', ' ');
const saetze = (w: ReturnType<typeof wirkung>) => w!.saetze.map((s) => [text(s.text), s.ton]);

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('wirkung', () => {
	it('nennt den Unterschied am Planende, ohne Urteile, die gleich bleiben', () => {
		const w = wirkung(aus(plan(1500)), aus(plan(1600)))!;
		expect([w.vorher, w.nachher, w.d]).toEqual([100000, 94000, -6000]);
		expect(w.saetze).toEqual([]);
		// Nothing changed: no card
		expect(wirkung(aus(plan(1500)), aus(plan(1500)))).toBeNull();
	});

	it('ins Minus und wieder heraus', () => {
		// 500 € short every month: the 10,000 € last 20 months, the account is negative in September 2028; with 700 € after 14
		expect(saetze(wirkung(aus(plan(1500)), aus(plan(3500))))).toEqual([['Das Kapital rutscht im September 2028 ins Minus.', 'schlecht']]);
		expect(saetze(wirkung(aus(plan(3500)), aus(plan(1500))))).toEqual([['Das Kapital bleibt jetzt immer im Plus.', 'gut']]);
		expect(saetze(wirkung(aus(plan(3500)), aus(plan(3700))))).toEqual([['Ins Minus schon im März 2028 statt September 2028.', 'schlecht']]);
	});

	it('Zieletappen, die kippen', () => {
		const mit = (miete: number) => plan(miete, { etappen: [etappe('Polster', 30000, '2028-12')] });
		// End of 2028: 10,000 € + 24 × 500 € = 22,000 €, 8,000 € short
		expect(saetze(wirkung(aus(mit(1500)), aus(mit(2500))))).toEqual([['„Polster“ jetzt knapp, es fehlen 8.000 €.', 'schlecht']]);
		expect(saetze(wirkung(aus(mit(2500)), aus(mit(1500))))).toEqual([['„Polster“ jetzt auf Kurs.', 'gut']]);
	});

	it('höchstens drei Sätze, das Wichtigste zuerst', () => {
		const mit = (miete: number) => plan(miete, { etappen: ['A', 'B', 'C'].map((n, i) => etappe(n, 20000 + i * 1000, '2028-12')) });
		const w = wirkung(aus(mit(1500)), aus(mit(3500)))!;
		expect(w.saetze.map((s) => text(s.text))).toEqual(['Das Kapital rutscht im September 2028 ins Minus.', '„A“ jetzt knapp, es fehlen 22.000 €.', '„B“ jetzt knapp, es fehlen 23.000 €.']);
		expect(w.weitere).toBe(1);
	});

	it('eine andere Laufzeit vergleicht am früheren Ende und sagt es', () => {
		const w = wirkung(aus(plan(1500)), aus(plan(1500, {}, 6)))!;
		expect(w.d).toBe(0);
		expect(saetze(w)).toEqual([['Der Plan reicht jetzt bis Dez 2032 statt Dez 2031.', 'neutral']]);
	});

	it('Ruhestand und frühester Beginn', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const mit = (ausgaben: number) => {
			const sz = structuredClone(d.szenarien[0]);
			sz.rente = { ...sz.rente, ausgaben };
			return auswerten(simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente), d);
		};
		const knapp = mit(1500), teuer = mit(9000);
		expect(knapp.rente!.ok).toBe(true);
		expect(teuer.rente!.ok).toBe(false);
		const w = wirkung(knapp, teuer)!;
		expect(text(w.saetze[0].text)).toMatch(/^Das Geld im Ruhestand reicht nicht mehr, es fehlen [\d.]+ €\.$/);
		expect(w.saetze[0].ton).toBe('schlecht');
		expect(text(wirkung(teuer, knapp)!.saetze[0].text)).toBe('Das Geld im Ruhestand reicht jetzt.');
		// More buffer without the verdict flipping
		const etwas = wirkung(mit(1500), mit(1400))!;
		expect(etwas.saetze.find((s) => s.text.startsWith('Im Ruhestand'))?.ton).toBe('gut');
	});
});

describe('verlauf', () => {
	it('Startkapital und jedes Monatsende des Plans', () => {
		const v = verlauf(simulate(plan(1500), {}));
		expect(v).toHaveLength(61);
		expect([v[0], v[1], v[60]]).toEqual([10000, 11500, 100000]);
	});
});
