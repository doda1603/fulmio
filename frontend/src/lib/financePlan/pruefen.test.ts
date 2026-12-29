import { describe, expect, it } from 'vitest';
import { ymToIdx } from './format';
import { newScenario, normRente, steuerStandard, type Posten, type Szenario } from './model';
import { evalEtappen, renteRechnen, simulate, type RenteErgebnis } from './simulate';
import { planPruefen, type Pruefung } from './pruefen';

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: true,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const name = (w: number) => ['Anna', 'Ben'][w - 1];
const HEUTE = ymToIdx('2027-01');

/** Solid plan: inflation, increases, emergency fund, taxes, no accounts */
function plan(x: Partial<Szenario['grund']> = {}, p?: Posten[]): Szenario {
	const sz = newScenario('Basis', { startkapital: 20000, startmonat: '2027-01', jahre: 10, rendite: 2, inflation: 2, ...x });
	sz.posten = p ?? [posten('Gehalt', 'einnahme', 4000, { person: '1' }), posten('Miete', 'ausgabe', 1500), posten('Leben', 'ausgabe', 1500)];
	sz.steuer = steuerStandard(1);
	return sz;
}
function pruefe(sz: Szenario, o: { ist?: Record<string, number>; heute?: number; rente?: typeof rg } = {}) {
	const sim = simulate(sz, o.ist ?? {}, [], o.rente);
	const R = renteRechnen(sim);
	const rente = R && !R.leer ? (R as RenteErgebnis) : null;
	return planPruefen({ sim, rente, etappen: evalEtappen(sim), data: { ist: o.ist ?? {} }, heute: o.heute ?? HEUTE, name });
}
const rg = { personen: [{ geburt: '1975-06', bis: 80 }, { geburt: null, bis: 90 }] };
const nach = (ps: Pruefung[], id: string) => ps.find((p) => p.id === id);
const text = (s: string) => s.replaceAll('\u00a0', ' ');

describe('planPruefen', () => {
	it('ein solider Plan ist überall grün', () => {
		const ps = pruefe(plan());
		expect(ps.filter((p) => p.ampel !== 'gruen')).toEqual([]);
		expect(ps.map((p) => p.id)).toEqual(['minus', 'notgroschen', 'inflation', 'rendite', 'steigerung', 'steuer']);
	});

	it('Kapital im Minus und kein Notgroschen: rot, rot zuerst', () => {
		const sz = plan({ startkapital: 2000 }, [posten('Gehalt', 'einnahme', 3000), posten('Leben', 'ausgabe', 3100)]);
		const ps = pruefe(sz);
		expect(ps[0].ampel).toBe('rot');
		const m = nach(ps, 'minus')!;
		expect(m.ampel).toBe('rot');
		expect(m.ziel).toMatchObject({ art: 'monate' });
		// The savings account itself is negative: "minus" already says that, no second red emergency fund
		expect(nach(ps, 'notgroschen')).toBeUndefined();
		const knapp = pruefe(plan({ startkapital: 2000 }, [posten('Gehalt', 'einnahme', 3100), posten('Leben', 'ausgabe', 3000)]));
		expect(nach(knapp, 'notgroschen')!.ampel).toBe('rot');
		expect(text(nach(knapp, 'notgroschen')!.satz)).toMatch(/^Das Sparkonto fällt im Januar 2027 auf 2.1\d\d €, weniger als eine Monatsausgabe \(3.000 €\)/);
		const zwei = pruefe(plan({ startkapital: 6000 }, [posten('Gehalt', 'einnahme', 3010), posten('Leben', 'ausgabe', 3000)]));
		expect(nach(zwei, 'notgroschen')!.ampel).toBe('gelb');
	});

	it('Inflation 0, hohe Renditen, Ausgaben ohne Steigerung, keine Steuern', () => {
		const ps = pruefe(plan({ inflation: 0, rendite: 7 }));
		expect(nach(ps, 'inflation')!.ampel).toBe('gelb');
		expect(text(nach(ps, 'rendite')!.satz)).toMatch(/^Der Plan rechnet mit 7 % auf dem Kapital im Jahr\./);
		const sz = plan({}, [posten('Gehalt', 'einnahme', 4000), posten('Miete', 'ausgabe', 1500, { wieInflation: false }), posten('Leben', 'ausgabe', 500)]);
		sz.steuer = undefined;
		sz.depot = { start: 1000, rendite: 9, plaene: [] };
		const ps2 = pruefe(sz);
		expect(text(nach(ps2, 'steigerung')!.satz)).toBe('Eine regelmäßige Ausgabe steigt nie, zusammen 1.500 € im Monat (75 % der Ausgaben): Miete. Mit „wie Inflation“ wachsen sie mit.');
		expect(text(nach(ps2, 'rendite')!.satz)).toMatch(/^Der Plan rechnet mit 9 % im Depot im Jahr\./);
		expect(nach(ps2, 'steuer')!.ziel).toMatchObject({ art: 'steuer' });
		// With an investment account the emergency fund leads to the Depot panel: it can be set there
		const dp = plan({ startkapital: 1000 });
		dp.depot = { start: 0, rendite: 5, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 100 }] };
		expect(nach(pruefe(dp), 'notgroschen')!.ziel).toMatchObject({ art: 'depot' });
	});

	it('Konten nur, wenn der Plan sie nutzt', () => {
		expect(nach(pruefe(plan()), 'konto')).toBeUndefined();
		const p = [posten('Gehalt', 'einnahme', 4000), posten('Miete', 'ausgabe', 1500, { konto: 'Fixkostenkonto' }), posten('Leben', 'ausgabe', 1500), posten('Hobby', 'ausgabe', 50, { person: '1' })];
		const k = nach(pruefe(plan({}, p)), 'konto')!;
		expect(k.ampel).toBe('gelb');
		expect(text(k.satz)).toBe('Eine gemeinsame Ausgabe hat kein Konto: Leben. In den Überweisungen stehen sie unter „Ohne Konto“.');
	});

	it('Ist-Stände: veraltet, fehlend, aktuell', () => {
		const sz = plan();
		expect(nach(pruefe(sz, { heute: ymToIdx('2027-02') }), 'ist')).toBeUndefined();
		expect(nach(pruefe(sz, { heute: ymToIdx('2027-06') }), 'ist')!.titel).toBe('Noch kein Ist-Stand');
		expect(text(nach(pruefe(sz, { ist: { '2027-02': 21000 }, heute: ymToIdx('2027-08') }), 'ist')!.satz)).toMatch(/^Der letzte Ist-Stand ist von Februar 2027, seitdem sind 5 Monate vergangen\./);
		expect(nach(pruefe(sz, { ist: { '2027-06': 21000 }, heute: ymToIdx('2027-08') }), 'ist')!.ampel).toBe('gruen');
	});

	it('Ruhestand: nicht geplant, reicht nicht, kurze Lebenserwartung', () => {
		const lang = plan({ jahre: 20 });
		expect(nach(pruefe(lang), 'ruhestand')!.titel).toBe('Ruhestand nicht geplant');
		const sz = plan({ jahre: 30, bisLebensende: true }, [posten('Gehalt', 'einnahme', 3200, { person: '1' }), posten('Leben', 'ausgabe', 3000)]);
		sz.rente = normRente({ alter: [63, 67], netto: [500, 0], ausgaben: null, rendite: null, reserve: 0 });
		const ps = pruefe(sz, { rente: rg });
		expect(nach(ps, 'ruhestand')!.ampel).toBe('rot');
		expect(text(nach(ps, 'leben')!.satz)).toMatch(/^Der Plan rechnet für Anna bis 80\./);
	});

	it('Zieletappen, die noch kommen', () => {
		const sz = plan();
		sz.etappen = [{ id: 'a', name: 'Auto', betrag: 90000, monat: '2028-06', entnahme: false, notiz: '' }];
		const e = nach(pruefe(sz), 'etappen')!;
		expect(e.ampel).toBe('gelb');
		expect(text(e.satz)).toMatch(/^„Auto“ \(es fehlen [\d.]+ €\)\.$/);
	});
});
