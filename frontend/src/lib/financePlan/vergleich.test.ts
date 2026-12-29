import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL, FIXED_NOW } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { newScenario, normalize, type Kredit, type Posten, type Szenario, type Vermoegenswert } from './model';
import { renteRechnen, simulate, type RenteErgebnis } from './simulate';
import { abstand, auswerten, bruecke, gemeinsamBis, kennzahlen, mitGesamt, vergleichSatz, vermoegen } from './vergleich';

const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
function plan(name: string, p: Posten[], x: Partial<Szenario> = {}, jahre = 5): Szenario {
	const sz = newScenario(name, { startkapital: 10000, startmonat: '2027-01', jahre, rendite: 0, inflation: 0 });
	sz.posten = p;
	return Object.assign(sz, x);
}
const rechne = (sz: Szenario) => simulate(sz, {});
const mi = ymToIdx;
const JETZT = { heute: ymToIdx('2026-12') };
const text = (s: string) => s.replaceAll('\u00a0', ' ');
const gehalt = posten('Gehalt', 'einnahme', 3000, { person: '1', kategorie: 'Gehalt' });

/** Renting vs. buying: buying pays 30,000 € in the first month and then no more rent */
const mieten = plan('Mieten', [gehalt, posten('Miete', 'ausgabe', 1500, { kategorie: 'Wohnen' })]);
const kaufen = plan('Kaufen', [gehalt, posten('Kauf', 'ausgabe', 30000, { rhythmus: 0, kategorie: 'Wohnen' })]);

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('abstand', () => {
	it('findet den Monat, ab dem das andere Szenario vorn liegt', () => {
		const a = rechne(mieten), b = rechne(kaufen);
		const ab = abstand(a, b, a.start - 1, mi('2031-12'), 'kapital');
		expect(ab.punkte).toHaveLength(61);
		expect(ab.punkte[0]).toEqual({ mi: mi('2026-12'), a: 10000, b: 10000, d: 0 });
		// At the end of August 2028 both are equal (20 × 1,500 € = 30,000 €), the one month does not count as a section of its own
		expect(ab.punkte.find((p) => p.mi === mi('2028-08'))!.d).toBe(0);
		expect(ab.abschnitte).toEqual([
			{ von: mi('2026-12'), bis: mi('2026-12'), vorn: null },
			{ von: mi('2027-01'), bis: mi('2028-08'), vorn: 'a' },
			{ von: mi('2028-09'), bis: mi('2031-12'), vorn: 'b' },
		]);
		expect(ab.wechsel).toEqual([{ mi: mi('2028-09'), vorn: 'b' }]);
		expect(text(vergleichSatz('Mieten', 'Kaufen', ab, 'kapital'))).toBe('Ende Dezember 2031 hat „Kaufen“ 60.000 € mehr Kapital als „Mieten“. Bis August 2028 liegt „Mieten“ vorn, ab September 2028 „Kaufen“.');
		// Read the other way around
		expect(text(vergleichSatz('Kaufen', 'Mieten', abstand(b, a, a.start - 1, mi('2031-12'), 'kapital'), 'kapital'))).toBe('Ende Dezember 2031 hat „Kaufen“ 60.000 € mehr Kapital als „Mieten“. Bis August 2028 liegt „Mieten“ vorn, ab September 2028 „Kaufen“.');
	});

	it('gleiche Szenarien und eins, das die ganze Zeit vorn liegt', () => {
		const a = rechne(mieten);
		const gleich = abstand(a, rechne(structuredClone(mieten)), a.start - 1, mi('2031-12'), 'kapital');
		expect(gleich.wechsel).toEqual([]);
		expect(text(vergleichSatz('A', 'B', gleich, 'kapital'))).toBe('„A“ und „B“ verlaufen bis Dezember 2031 gleich.');
		const mehr = plan('Mehr', [{ ...gehalt, betrag: 3200 }, mieten.posten[1]]);
		const vorn = abstand(a, rechne(mehr), a.start - 1, mi('2031-12'), 'kapital');
		expect(text(vergleichSatz('Mieten', 'Mehr', vorn, 'kapital'))).toBe('Ende Dezember 2031 hat „Mehr“ 12.000 € mehr Kapital als „Mieten“. „Mehr“ liegt die ganze Zeit vorn.');
		// If the paths only separate later, the sentence says so
		const spaeter = plan('Später', [gehalt, mieten.posten[1], posten('Bonus', 'einnahme', 100, { start: '2029-01' })]);
		expect(text(vergleichSatz('Mieten', 'Später', abstand(a, rechne(spaeter), a.start - 1, mi('2031-12'), 'kapital'), 'kapital')))
			.toBe('Ende Dezember 2031 hat „Später“ 3.600 € mehr Kapital als „Mieten“. Bis Dezember 2028 verlaufen beide gleich, danach liegt „Später“ vorn.');
		// … also if the lead changes afterwards
		const kauf = plan('Kauf', [gehalt, mieten.posten[1], posten('Kauf', 'ausgabe', 30000, { rhythmus: 0, start: '2028-01' }), posten('Ohne Miete', 'einnahme', 1500, { start: '2028-01' })]);
		expect(text(vergleichSatz('Mieten', 'Kauf', abstand(a, rechne(kauf), a.start - 1, mi('2031-12'), 'kapital'), 'kapital')))
			.toBe('Ende Dezember 2031 hat „Kauf“ 42.000 € mehr Kapital als „Mieten“. Bis Dezember 2027 verlaufen beide gleich, danach liegt „Mieten“ vorn, ab September 2029 „Kauf“.');
	});

	it('eine kurze Führung zählt nicht als Wechsel', () => {
		// B is 100 € a month ahead, A gets a bonus two months earlier: in June and July 2028 A is briefly ahead
		const bonus = (start: string) => posten('Bonus', 'einnahme', 3000, { rhythmus: 0, start });
		const a = rechne(plan('A', [gehalt, bonus('2028-06')]));
		const b = rechne(plan('B', [{ ...gehalt, betrag: 3100 }, bonus('2028-08')]));
		const ab = abstand(a, b, a.start - 1, mi('2031-12'), 'kapital');
		expect(ab.punkte.find((p) => p.mi === mi('2028-06'))!.d).toBeLessThan(0);
		expect(ab.wechsel).toEqual([]);
		expect(text(vergleichSatz('A', 'B', ab, 'kapital'))).toContain('„B“ liegt die ganze Zeit vorn.');
		// The same yearly payment in different months: no back and forth
		const urlaub = (start: string) => posten('Urlaub', 'ausgabe', 1000, { rhythmus: 12, start });
		const c = abstand(rechne(plan('C', [gehalt, urlaub('2027-07')])), rechne(plan('D', [gehalt, urlaub('2027-08')])), mi('2026-12'), mi('2031-12'), 'kapital');
		expect(c.wechsel).toEqual([]);
		expect(c.abschnitte).toHaveLength(1);
	});

	it('mehrere Wechsel nennt der Satz zusammengefasst', () => {
		const a = rechne(plan('A', [gehalt]));
		const b = rechne(plan('B', [gehalt, posten('Ausgabe', 'ausgabe', 10000, { rhythmus: 0, start: '2027-03' }), posten('Mehr', 'einnahme', 1000, { ende: '2028-12' }), posten('Ausgabe 2', 'ausgabe', 20000, { rhythmus: 0, start: '2029-06' })]));
		const ab = abstand(a, b, mi('2026-12'), mi('2031-12'), 'kapital');
		expect(ab.wechsel.map((w) => w.vorn)).toEqual(['b', 'a']);
		expect(text(vergleichSatz('A', 'B', ab, 'kapital'))).toContain('Die Führung wechselt 2 Mal, zuletzt im Juni 2029 zu „A“.');
	});
});

describe('gemeinsamBis und vermoegen', () => {
	it('vergleicht nur Monate, die beide haben', () => {
		const a = rechne(mieten), b = rechne(plan('Kurz', mieten.posten, {}, 2));
		expect(gemeinsamBis(a, b, mi('2031-12'))).toBe(mi('2028-12'));
		expect(gemeinsamBis(a, b, mi('2027-06'))).toBe(mi('2027-06'));
		const spaet = rechne(plan('Später', mieten.posten, { grund: { ...mieten.grund, startmonat: '2035-01' } }));
		expect(gemeinsamBis(a, spaet, mi('2031-12'))).toBeNull();
		expect(vermoegen(a, mi('2026-12'), 'kapital')).toBe(10000);
		expect(vermoegen(a, mi('2026-11'), 'kapital')).toBeNull();
		expect(vermoegen(a, mi('2032-01'), 'kapital')).toBeNull();
	});
});

describe('kennzahlen', () => {
	it('stellt beide nebeneinander und sagt, wer vorn liegt', () => {
		const A = auswerten(rechne(mieten), { ist: {}, ruecklagen: { buchungen: [] } });
		const B = auswerten(rechne(kaufen), { ist: {}, ruecklagen: { buchungen: [] } });
		const k = kennzahlen(A, B, mi('2031-12'), 'kapital', JETZT);
		expect(k.map((x) => x.key)).toEqual(['kapital', 'ueberschuss', 'tief', 'ertrag']);
		const kap = k[0];
		expect([text(kap.a.text), text(kap.b.text), text(kap.diff), kap.vorn]).toEqual(['100.000 €', '160.000 €', '+60.000 €', 'b']);
		const tief = k.find((x) => x.key === 'tief')!;
		expect(tief.a).toEqual({ text: text('10.000 €').replace(' ', '\u00a0'), sub: 'zu Beginn' });
		expect(text(tief.b.text)).toBe('-17.000 €'.replace('-', '−'));
		expect(tief.b.sub).toBe('im Minus, Jan 2027');
		expect(tief.vorn).toBe('a');
		// Equal is nobody's advantage
		expect(k.find((x) => x.key === 'ertrag')!.vorn).toBeNull();
	});

	it('Ruhestand, frühester Beginn und Zieletappen aus dem Beispielplan', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const sims = d.szenarien.map((s) => simulate(s, d.ist, d.ruecklagen.buchungen, d.rente));
		const [A, B] = sims.map((s) => auswerten(s, d));
		// Retirement in mode kurz judges exactly like the full calculation of the overview
		const voll = renteRechnen(sims[0]) as RenteErgebnis;
		expect(A.rente!.ok).toBe(voll.ok);
		expect(A.rente!.puffer).toBeCloseTo(voll.puffer, 2);
		// For retirement, the monthly calculation runs beyond the period, the chart shows it that way too
		const bis = gemeinsamBis(sims[0], sims[1], Infinity)!;
		expect(bis).toBe(Math.min(...sims.map((s) => s.start + s.rows.length - 1)));
		const k = kennzahlen(A, B, bis, 'kapital', JETZT);
		expect(k.map((x) => x.key)).toEqual(['kapital', 'ueberschuss', 'tief', 'ertrag', 'rente', 'beginn', 'frueh', 'etappen']);
		const beginn = k.find((x) => x.key === 'beginn')!;
		expect(beginn.a.text).toBe('Jun 2045');
		expect(beginn.vorn).toBeNull();
		const etappen = k.find((x) => x.key === 'etappen')!;
		expect(etappen.a.text).toMatch(/^\d von 3$/);
		expect(etappen.b.text).toMatch(/^\d von 1$/);
	});

	it('Gesamtvermögen und Restschuld nur mit Krediten oder Werten', () => {
		const wohnung: Vermoegenswert = { id: 'w', name: 'Wohnung', wert: 300000, monat: '2027-01', steigerung: 0, notiz: '', aktiv: true };
		const kredit: Kredit = { id: 'k', name: 'Baukredit', betrag: 240000, zins: 0, rate: 1000, start: '2027-01', aufsKonto: false, sonder: 0, zinsbindung: null, konto: '', notiz: '', aktiv: true };
		const haus = plan('Haus', [gehalt, posten('Eigenkapital', 'ausgabe', 60000, { rhythmus: 0, kategorie: 'Wohnen' })], { kredite: [kredit], werte: [wohnung], grund: { ...mieten.grund, startkapital: 70000 } });
		const a = rechne(plan('Miete', mieten.posten, { grund: { ...mieten.grund, startkapital: 70000 } })), b = rechne(haus);
		expect(mitGesamt(a, b, mi('2031-12'))).toBe(true);
		expect(mitGesamt(a, a, mi('2031-12'))).toBe(false);
		const k = kennzahlen(auswerten(a, { ist: {}, ruecklagen: { buchungen: [] } }), auswerten(b, { ist: {}, ruecklagen: { buchungen: [] } }), mi('2031-12'), 'kapital', JETZT);
		expect(k.map((x) => x.key).slice(0, 3)).toEqual(['kapital', 'gesamt', 'schuld']);
		// Whoever compares total wealth sees it first
		expect(kennzahlen(auswerten(a, { ist: {}, ruecklagen: { buchungen: [] } }), auswerten(b, { ist: {}, ruecklagen: { buchungen: [] } }), mi('2031-12'), 'gesamt', JETZT).map((x) => x.key).slice(0, 3)).toEqual(['gesamt', 'kapital', 'schuld']);
		const schuld = k.find((x) => x.key === 'schuld')!;
		// The first installment goes out in the month after the payout: 59 installments until December 2031
		expect(text(schuld.b.text)).toBe('181.000 €');
		expect(schuld.vorn).toBe('a');
	});
});

describe('bruecke', () => {
	it('geht von A nach B, erst was B mehr hat, dann was fehlt', () => {
		const a = rechne(mieten), b = rechne(kaufen);
		const br = bruecke(a, b, mi('2031-12'), 'kapital', (w) => `P${w}`)!;
		expect(br.diff).toBe(60000);
		expect(br.schritte.map((s) => [s.name, s.betrag, s.von, s.bis])).toEqual([['Wohnen', 60000, 0, 60000]]);
		// Before the plan start there is nothing to break down, outside no balance
		expect(bruecke(a, b, mi('2026-12'), 'kapital', String)!.schritte).toEqual([]);
		expect(bruecke(a, b, mi('2026-11'), 'kapital', String)).toBeNull();
	});

	it('fasst Kleines zu „Übriges“ zusammen und kommt genau bei B an', () => {
		const viele = (n: number, x = 0) => Array.from({ length: n }, (_, i) => posten(`Posten ${i}`, i % 2 ? 'einnahme' : 'ausgabe', 50 * (i + 1) + x, { kategorie: `K${i}` }));
		const a = rechne(plan('A', [gehalt, ...viele(9)])), b = rechne(plan('B', [gehalt, ...viele(9, 7)]));
		const br = bruecke(a, b, mi('2029-06'), 'kapital', String, 5)!;
		expect(br.schritte).toHaveLength(5);
		expect(br.weitere).toBe(5);
		expect(br.schritte[4].name).toBe('Übriges');
		const plus = br.schritte.slice(0, 4).map((s) => s.betrag);
		expect(plus.filter((x) => x > 0)).toEqual([...plus.filter((x) => x > 0)].sort((x, y) => y - x));
		expect(br.schritte[br.schritte.length - 1].bis).toBeCloseTo(br.diff, 6);
	});

	it('mit Gesamtvermögen: Vermögenswerte und Restschuld kommen dazu', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const x = structuredClone(d.szenarien[0]);
		const y = structuredClone(x);
		y.id = 'haus';
		y.werte = [{ id: 'w', name: 'Wohnung', wert: 350000, monat: '2028-05', steigerung: 1.5, notiz: '', aktiv: true }];
		y.kredite = [{ id: 'k', name: 'Baukredit', betrag: 280000, zins: 3.5, rate: 1300, start: '2028-05', aufsKonto: false, sonder: 0, zinsbindung: null, konto: '', notiz: '', aktiv: true }];
		y.etappen = [...y.etappen, { id: 'ek', name: 'Eigenkapital', betrag: 70000, monat: '2028-05', entnahme: true, notiz: '' }];
		const a = simulate(x, d.ist, d.ruecklagen.buchungen, d.rente), b = simulate(y, d.ist, d.ruecklagen.buchungen, d.rente);
		for (const m of ['2028-04', '2028-05', '2035-07', '2050-01']) {
			const br = bruecke(a, b, mi(m), 'gesamt', String)!;
			const soll = vermoegen(b, mi(m), 'gesamt')! - vermoegen(a, mi(m), 'gesamt')!;
			expect(br.diff).toBeCloseTo(soll, 6);
			expect(Math.abs(br.schritte.reduce((s, t) => s + t.betrag, 0) - br.diff)).toBeLessThan(5);
		}
		const br = bruecke(a, b, mi('2035-07'), 'gesamt', String)!;
		const namen = br.schritte.map((s) => s.name);
		expect(namen).toContain('Vermögenswerte');
		expect(namen).toContain('Restschuld der Kredite');
		expect(br.schritte.find((s) => s.name === 'Vermögenswerte')!.teile).toEqual(['Wohnung']);
	});
});
