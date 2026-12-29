import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { newScenario, normalize, steuerStandard, type Kredit, type Posten, type Szenario } from './model';
import { simulate } from './simulate';
import { auchIn, auswahl, stamm, unterschied, veraenderungen, zuletzt } from './veraenderungen';

const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const kredit = (name: string, betrag: number, rate: number, start: string, x: Partial<Kredit> = {}): Kredit => ({
	id: name, name, betrag, zins: 0, rate, start, aufsKonto: false, sonder: 0, zinsbindung: null, konto: 'Fixkostenkonto', notiz: '', aktiv: true, ...x,
});
function plan(p: Posten[], x: Partial<Szenario> = {}, jahre = 5): Szenario {
	const sz = newScenario('Test', { startkapital: 10000, startmonat: '2027-01', jahre, rendite: 0, inflation: 0 });
	sz.posten = p;
	return Object.assign(sz, x);
}
const rechne = (sz: Szenario) => simulate(sz, {});
/** Changes with normal spaces: [month, reasons, per month, one-time] */
const kurz = (sz: Szenario) => veraenderungen(rechne(sz)).map((v) => [v.mi, v.gruende.map((g) => g.text.replaceAll(' ', ' ')), Math.round(v.proMonat), Math.round(v.einmalig)]);
const mi = ymToIdx;

describe('veraenderungen', () => {
	it('meldet nichts, solange alles weiterläuft, auch nicht die jährliche Steigerung', () => {
		expect(kurz(plan([posten('Gehalt', 'einnahme', 3000, { steigerung: 5 }), posten('Miete', 'ausgabe', 1000, { steigerung: 10 })]))).toEqual([]);
	});

	it('nennt, was beginnt und endet, mit der Wirkung auf den Überschuss', () => {
		const sz = plan([posten('Gehalt', 'einnahme', 3000), posten('Kita', 'ausgabe', 400, { start: '2028-03', ende: '2029-02' })]);
		expect(kurz(sz)).toEqual([[mi('2028-03'), ['Kita beginnt'], -400, 0], [mi('2029-03'), ['Kita endet'], 400, 0]]);
		const [a, b] = veraenderungen(rechne(sz));
		expect(a.danach).toBe(2600);
		expect(b.danach).toBe(3000);
	});

	it('fasst eine Gehaltserhöhung zusammen, statt Ende und Anfang zu melden', () => {
		const sz = plan([posten('Gehalt 1', 'einnahme', 3000, { person: '1', ende: '2028-07' }), posten('Gehalt 1 ab August 2028', 'einnahme', 3500, { person: '1', start: '2028-08' })]);
		expect(kurz(sz)).toEqual([[mi('2028-08'), ['Gehalt 1 steigt von 3.000 € auf 3.500 €'], 500, 0]]);
	});

	it('Einnahmen derselben Person lösen sich ab, die einer anderen nicht', () => {
		const ab = { person: '2' as const, ende: '2027-12' }, neu = { person: '2' as const, start: '2028-01' };
		expect(kurz(plan([posten('Gehalt 2', 'einnahme', 3400, ab), posten('Elterngeld', 'einnahme', 1800, neu)]))).toEqual([[mi('2028-01'), ['Elterngeld statt Gehalt 2'], -1600, 0]]);
		const getrennt = kurz(plan([posten('Gehalt 2', 'einnahme', 3400, ab), posten('Minijob', 'einnahme', 500, { person: '1', start: '2028-01' })]));
		expect(getrennt).toEqual([[mi('2028-01'), ['Gehalt 2 endet', 'Minijob beginnt'], -2900, 0]]);
	});

	it('eine höhere Ausgabe mindert den Überschuss', () => {
		const k = { kategorie: 'Urlaub' };
		expect(kurz(plan([posten('Urlaubskasse', 'ausgabe', 170, { ...k, ende: '2028-12' }), posten('Urlaubskasse ab 2029', 'ausgabe', 350, { ...k, start: '2029-01' })])))
			.toEqual([[mi('2029-01'), ['Urlaubskasse steigt von 170 € auf 350 €'], -180, 0]]);
	});

	it('fasst ab drei Posten derselben Kategorie zusammen', () => {
		const k = { kategorie: 'Kind', start: '2028-01' };
		const sz = plan(['Essen', 'Windeln', 'Kleidung', 'Kurse'].map((n, i) => posten(`Kind: ${n}`, 'ausgabe', 100 - i * 10, k)));
		expect(kurz(sz)).toEqual([[mi('2028-01'), ['Kind: Essen, Windeln und 2 weitere beginnen'], -340, 0]]);
	});

	it('Schlussrate, und ein Kredit, der sie bezahlt', () => {
		const alt = kredit('Auto', 10000, 200, '2026-12', { schluss: 5000, schlussMonat: '2029-01' });
		expect(kurz(plan([], { kredite: [alt] })).filter((v) => v[3])).toEqual([[mi('2029-01'), ['Schlussrate Auto'], 0, -5000]]);
		const sz = plan([], { kredite: [alt, kredit('Anschluss', 5000, 100, '2029-01', { aufsKonto: true })] });
		const v = kurz(sz);
		expect(v[0]).toEqual([mi('2029-01'), ['„Anschluss“ löst „Auto“ ab'], 0, 0]);
		expect(v[1]).toEqual([mi('2029-02'), ['Anschluss statt Auto'], 100, 0]);
	});

	it('am Ende eines Kredits fällt die volle Rate weg, nicht der Rest der letzten', () => {
		const v = veraenderungen(rechne(plan([], { kredite: [kredit('Privat', 1050, 100, '2026-12')] })));
		expect(v).toHaveLength(1);
		expect(v[0].gruende).toEqual([{ text: 'Privat endet', betrag: 100, einmalig: false }]);
	});

	it('Einmaliges und Entnahmen für Etappen, Kleinigkeiten nicht', () => {
		const sz = plan([posten('Führerschein', 'ausgabe', 3400, { rhythmus: 0, start: '2028-06' }), posten('Buch', 'ausgabe', 20, { rhythmus: 0, start: '2028-09' })]);
		sz.etappen = [{ id: 'e', name: 'Küche', betrag: 5000, monat: '2029-04', entnahme: true, notiz: '' }];
		expect(kurz(sz)).toEqual([[mi('2028-06'), ['Führerschein'], 0, -3400], [mi('2029-04'), ['Zieletappe „Küche“'], 0, -5000]]);
	});

	it('zuletzt: die letzte Veränderung, die jeden Monat wirkt', () => {
		const v = veraenderungen(rechne(plan([posten('Kita', 'ausgabe', 400, { start: '2028-03' }), posten('Rad', 'ausgabe', 900, { rhythmus: 0, start: '2028-06' })])));
		expect(zuletzt(v, mi('2028-02') - mi('2027-01'))).toBeNull();
		expect(zuletzt(v, mi('2029-01') - mi('2027-01'))!.gruende[0].text).toBe('Kita beginnt');
	});

	it('auswahl: die wichtigsten, mit Abstand, der Reihe nach', () => {
		const v = veraenderungen(rechne(plan([
			posten('klein', 'ausgabe', 50, { start: '2027-06' }), posten('groß', 'ausgabe', 900, { start: '2027-07' }), posten('mittel', 'ausgabe', 300, { start: '2029-01' }),
		])));
		const x = (k: number) => k * 5;
		expect(auswahl(v, x, 20, 5).map((c) => c.gruende[0].text)).toEqual(['groß beginnt', 'mittel beginnt']);
		expect(auswahl(v, x, 20, 1).map((c) => c.gruende[0].text)).toEqual(['groß beginnt']);
		expect(auswahl(v, x, 1, 5)).toHaveLength(3);
		// Small things don't fill a gap
		const w = veraenderungen(rechne(plan([posten('Gehalt', 'einnahme', 4000, { start: '2027-06' }), posten('Abo', 'ausgabe', 30, { start: '2030-06' })])));
		expect(w).toHaveLength(2);
		expect(auswahl(w, x, 1, 5).map((c) => c.gruende[0].text)).toEqual(['Gehalt beginnt']);
	});

	it('stamm: gemeinsamer Anfang in ganzen Wörtern, eine Gruppe allein genügt nicht', () => {
		expect(stamm('Gehalt 2', 'Gehalt 2 (30 Stunden)')).toBe('Gehalt 2');
		expect(stamm('Kind: Essen 3 bis 6', 'Kind: Essen Grundschule')).toBe('Kind: Essen');
		expect(stamm('Kind: Essen', 'Kind: Kleidung')).toBe('');
		expect(stamm('Miete', 'Mietwagen')).toBe('');
	});
});

describe('unterschied', () => {
	const basis = [posten('Gehalt 2', 'einnahme', 3000, { person: '2', kategorie: 'Gehalt' }), posten('Miete', 'ausgabe', 1000, { kategorie: 'Wohnen' })];

	it('zerlegt den Abstand in Ursachen, gleiche Posten kommen nicht vor', () => {
		const a = rechne(plan(basis));
		const b = rechne(plan([
			{ ...basis[0], ende: '2027-12' }, posten('Elterngeld', 'einnahme', 1800, { person: '2', start: '2028-01' }), basis[1],
			posten('Kind: Essen', 'ausgabe', 100, { kategorie: 'Kind', start: '2028-01' }), posten('Kind: Kita', 'ausgabe', 300, { kategorie: 'Kind', start: '2028-01' }),
		]));
		expect(unterschied(a, b, mi('2028-12'), (w) => `P${w}`)).toEqual({
			diff: -12 * 1600,
			ursachen: [{ name: 'Einkommen P2', betrag: -12 * 1200, teile: ['Gehalt 2'] }, { name: 'Kind', betrag: -12 * 400, teile: ['Kita', 'Essen'] }],
		});
		// The other way around, the child is missing
		expect(unterschied(b, a, mi('2028-12')).ursachen[1]).toEqual({ name: 'ohne Kind', betrag: 4800, teile: [] });
		expect(unterschied(a, b, mi('2027-06'))).toEqual({ diff: 0, ursachen: [] });
	});

	it('nennt Startkapital, Zinsen und einen einzelnen Posten beim Namen', () => {
		const a = plan(basis), b = plan([...basis, posten('Verkauf', 'einnahme', 5000, { rhythmus: 0, start: '2027-03', kategorie: 'Sonstiges' })]);
		b.grund = { ...b.grund, startkapital: 12000 };
		a.grund = { ...a.grund, rendite: 2 };
		const u = unterschied(rechne(a), rechne(b), mi('2027-12'));
		expect(u.ursachen.map((x) => x.name)).toEqual(['Verkauf', 'Startkapital', 'ohne Zinsen']);
	});

	it('die Ursachen ergeben zusammen immer den Abstand', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const [x, y] = d.szenarien.map((s) => ({ ...structuredClone(s), grund: { ...s.grund, istAnpassen: false } }));
		const z = structuredClone(x);
		z.steuer = steuerStandard(2);
		z.kredite = [kredit('Auto', 24000, 300, '2027-05', { zins: 4.3, schluss: 12814, schlussMonat: '2031-05' })];
		const sims = [x, y, z].map((s) => simulate(s, d.ist, d.ruecklagen.buchungen, d.rente));
		for (const a of sims) for (const b of sims) for (const m of ['2026-12', '2028-02', '2035-07', '2060-01']) {
			const u = unterschied(a, b, mi(m));
			expect(Math.abs(u.ursachen.reduce((s, t) => s + t.betrag, 0) - u.diff)).toBeLessThan(5);
			expect(u.ursachen.some((t) => t.name === 'Ist-Stände')).toBe(false);
		}
	});

	it('übernimmt ein Szenario Ist-Stände, steht der Sprung als eigene Ursache da', () => {
		const a = plan(basis), b = plan(basis);
		b.grund = { ...b.grund, istAnpassen: true };
		const ist = { '2027-06': 15000 };
		expect(unterschied(simulate(a, ist), simulate(b, ist), mi('2027-12'))).toEqual({ diff: -7000, ursachen: [{ name: 'Ist-Stände', betrag: -7000, teile: [] }] });
	});

	it('auchIn erkennt dieselbe Veränderung im anderen Szenario', () => {
		const kita = posten('Kita', 'ausgabe', 400, { start: '2028-03' });
		const v = (p: Posten[]) => veraenderungen(rechne(plan(p)));
		const [c] = v([...basis, kita]);
		expect(auchIn(c, v([basis[1], kita]))).toBe(true);
		expect(auchIn(c, v([...basis, { ...kita, betrag: 500 }]))).toBe(false);
		expect(auchIn(c, v(basis))).toBe(false);
	});
});
