import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { newScenario, normalize, type Posten, type Szenario } from './model';
import { simulate } from './simulate';
import { alterText, bisDahin, ertragsJahre, kreuzungsJahr, meilensteine, STUFEN, stufeKurz, stufeLang } from './meilensteine';

const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
function plan(sparen: number, x: Partial<Szenario['grund']> = {}, p: Posten[] = []): Szenario {
	const sz = newScenario('Plan', { startkapital: 12000, startmonat: '2027-01', jahre: 30, rendite: 0, inflation: 0, ...x });
	sz.posten = [posten('Gehalt', 'einnahme', 3000 + sparen), posten('Leben', 'ausgabe', 3000), ...p];
	return sz;
}
const mi = ymToIdx;
const text = (s: string) => s.replaceAll('\u00a0', ' ');
const JAN_2027 = mi('2027-01');

describe('Beträge', () => {
	it('erstmals erreicht, die größten fünf, dazu der nächste, den der Plan nicht schafft', () => {
		// 1,000 € a month without interest: 12,000 € to start, 360,000 € added
		const m = meilensteine(simulate(plan(1000), {}), JAN_2027);
		const betraege = m.liste.filter((x) => x.art === 'betrag');
		expect(betraege.map((x) => [x.betrag, x.mi])).toEqual([
			[25000, mi('2028-01')], [50000, mi('2030-02')], [100000, mi('2034-04')], [250000, mi('2046-10')], [500000, null],
		]);
		expect(text(betraege[4].satz)).toBe('Im Plan nicht erreicht, am höchsten 372.000 € im Dezember 2056.');
		expect(betraege.every((x) => !x.erreicht)).toBe(true);
		expect(m.naechster!.key).toBe('betrag-25000');
	});

	it('was vor heute liegt, ist erreicht; der Fortschritt zählt vom zuletzt erreichten Betrag', () => {
		const sim = simulate(plan(1000), {});
		const m = meilensteine(sim, mi('2031-01'));
		expect(m.liste.filter((x) => x.erreicht).map((x) => x.key)).toEqual(['betrag-25000', 'betrag-50000']);
		expect(m.naechster!.key).toBe('betrag-100000');
		// End of December 2030: 12,000 + 48 × 1,000
		expect(m.fortschritt).toEqual({ jetzt: 60000, mi: mi('2030-12'), von: 50000, bis: 100000, anteil: 0.2 });
	});

	it('mehr als fünf: der nächste bleibt, dann die größten, dann ältere erreichte', () => {
		// 3,000 € a month: 25k in May 2027, 50k January 2028, 100k June 2029, 250k August 2033, 500k July 2040, 1 million June 2054
		const sim = simulate(plan(3000), {});
		const keys = (heute: string) => meilensteine(sim, mi(heute)).liste.filter((x) => x.art === 'betrag').map((x) => x.betrag);
		expect(keys('2027-01')).toEqual([25000, 100000, 250000, 500000, 1e6, 2e6]);
		expect(keys('2029-07')).toEqual([50000, 100000, 250000, 500000, 1e6, 2e6]);
		expect(meilensteine(sim, mi('2029-07')).naechster!.betrag).toBe(250000);
	});

	it('mit Ist-Stand zählt der Ist-Stand', () => {
		const sz = plan(1000);
		const m = meilensteine(simulate(sz, { '2030-12': 75000 }), mi('2031-01'));
		expect(m.fortschritt!.jetzt).toBe(75000);
		expect(m.fortschritt!.anteil).toBe(0.5);
	});

	it('Kurzform und Langform', () => {
		expect(STUFEN.map(stufeKurz).slice(3, 8)).toEqual(['100 Tsd.', '250 Tsd.', '500 Tsd.', '1 Mio.', '2 Mio.']);
		expect([250000, 1e6, 2e6].map((b) => text(stufeLang(b)))).toEqual(['250.000 €', '1 Million €', '2 Millionen €']);
	});
});

describe('Erträge gegen Sparen und Ausgaben', () => {
	it('Jahre, Kreuzung und Erträge so hoch wie die Ausgaben', () => {
		// 5 % return, 500 € saved per month, 3,000 € spent
		const sim = simulate(plan(500, { rendite: 5, startkapital: 150000 }), {});
		const jahre = ertragsJahre(sim);
		expect(jahre).toHaveLength(30);
		expect(jahre[0]).toMatchObject({ y: 2027, n: 12, gespart: 6000, ausgaben: 36000 });
		const k = kreuzungsJahr(jahre)!;
		// In the very first year 150,000 € at 5 % bring in more than the 6,000 € saved: a crossover from the start
		expect(k).toBe(2027);
		const m = meilensteine(sim, JAN_2027);
		const kr = m.liste.find((x) => x.art === 'kreuzung')!;
		expect(kr.mi).toBe(JAN_2027);
		expect(text(kr.satz)).toMatch(/^Ab 2027 bringt das Ersparte im Jahr mehr ein, als ihr dazu spart: [\d.]+ € gegen 6.000 €\.$/);
		const frei = m.liste.find((x) => x.art === 'frei')!;
		const j = jahre.find((x) => x.ertrag >= x.ausgaben)!;
		expect(frei.mi).toBe(j.y * 12);
		expect(jahre.filter((x) => x.y < j.y).every((x) => x.ertrag < x.ausgaben)).toBe(true);
	});

	it('ein schwaches Sparjahr ist noch keine Kreuzung, und sie muss bis zum Ende des Sparens halten', () => {
		const j = (y: number, gespart: number, ertrag: number) => ({ y, n: 12, gespart, ertrag, ausgaben: 30000 });
		expect(kreuzungsJahr([j(2027, 10000, 2000), j(2028, 1000, 2500), j(2029, 10000, 3000), j(2030, 10000, 11000), j(2031, 9000, 12000), j(2032, -20000, 12000)])).toBe(2030);
		expect(kreuzungsJahr([j(2027, 10000, 12000), j(2028, 10000, 9000)])).toBeNull();
		expect(kreuzungsJahr([j(2027, -100, 12000)])).toBeNull();
	});

	it('ohne Kreuzung steht, wie weit es fehlt', () => {
		const m = meilensteine(simulate(plan(1000, { rendite: 1, jahre: 10 }), {}), JAN_2027);
		const kr = m.liste.find((x) => x.art === 'kreuzung')!;
		expect(kr.mi).toBeNull();
		expect(text(kr.satz)).toMatch(/^Im Plan nicht erreicht: 2036 bringt das Ersparte [\d.]+ € ein, gespart werden 12.000 €\.$/);
		expect(text(m.liste.find((x) => x.art === 'frei')!.satz)).toMatch(/^Im Plan nicht erreicht: Am meisten decken die Erträge 2036, \d+ % der Ausgaben\.$/);
		// What the plan does not reach is at the end
		expect(m.liste.slice(-3).every((x) => x.mi === null)).toBe(true);
	});
});

describe('Hilfen', () => {
	it('Alter und Abstand', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const sim = simulate(d.szenarien[0], d.ist, d.ruecklagen.buchungen, d.rente);
		expect(alterText(sim.rp, mi('2031-03'), (w) => ['Anna', 'Ben'][+w - 1])).toBe('Anna 50, Ben 47');
		expect(alterText(null, mi('2031-03'), String)).toBeUndefined();
		expect(bisDahin(mi('2030-05'), mi('2027-01'))).toBe('in 3 Jahren und 4 Monaten');
		expect(bisDahin(mi('2028-01'), mi('2027-01'))).toBe('in 1 Jahr');
		expect(bisDahin(mi('2027-01'), mi('2027-01'))).toBe('diesen Monat');
		// Milestones of a real plan: in order
		const m = meilensteine(sim, mi('2026-12'), (w) => ['Anna', 'Ben'][+w - 1]);
		const zeiten = m.liste.filter((x) => x.mi !== null).map((x) => x.mi!);
		expect(zeiten).toEqual([...zeiten].sort((a, b) => a - b));
		expect(m.liste.find((x) => x.mi !== null)!.alter).toMatch(/^Anna \d+, Ben \d+$/);
	});
});
