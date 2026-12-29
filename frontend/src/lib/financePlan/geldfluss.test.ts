import { describe, expect, it } from 'vitest';
import { ymToIdx } from './format';
import { newScenario, type Kredit, type Posten, type Szenario } from './model';
import { simulate } from './simulate';
import { geldfluss, geldflussSatz, MAX_KATEGORIEN } from './geldfluss';
import { sankey } from './sankey';

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const name = (w: number) => ['Anna', 'Ben'][w - 1];
const MI = ymToIdx('2027-03');

function plan(x: Partial<Szenario> = {}): Szenario {
	const sz = newScenario('Basis', { startkapital: 10000, startmonat: '2027-01', jahre: 5, rendite: 0, inflation: 0 });
	sz.posten = [
		posten('Gehalt Anna', 'einnahme', 3000, { person: '1' }),
		posten('Gehalt Ben', 'einnahme', 1000, { person: '2' }),
		posten('Kindergeld', 'einnahme', 250),
		posten('Miete', 'ausgabe', 1200, { konto: 'Fixkostenkonto', kategorie: 'Wohnen' }),
		posten('Strom', 'ausgabe', 100, { konto: 'Fixkostenkonto', kategorie: 'Wohnen' }),
		posten('Essen', 'ausgabe', 600, { konto: 'Haushaltskonto', kategorie: 'Lebensmittel' }),
		posten('Hobby Anna', 'ausgabe', 150, { person: '1', kategorie: 'Freizeit' }),
		posten('Laptop', 'ausgabe', 900, { rhythmus: 0, start: '2027-03', konto: 'Sparkonto', kategorie: 'Anschaffungen' }),
	];
	return Object.assign(sz, x);
}
const wert = (g: ReturnType<typeof geldfluss>, von: string, nach: string) => g!.fluesse.find((f) => f.von === von && f.nach === nach)?.wert ?? 0;
/** What flows into a node and what flows out */
const bilanz = (g: NonNullable<ReturnType<typeof geldfluss>>, id: string) => [
	g.fluesse.filter((f) => f.nach === id).reduce((s, f) => s + f.wert, 0),
	g.fluesse.filter((f) => f.von === id).reduce((s, f) => s + f.wert, 0),
];

describe('geldfluss', () => {
	it('Gemeinsames im Verhältnis der Gehälter, Persönliches zahlt die Person, der Rest aufs Sparkonto', () => {
		const g = geldfluss(simulate(plan(), {}), plan(), MI, name)!;
		// Shared 1,900 €: Anna 3/4, Ben 1/4
		expect(wert(g, 'p1', 'k:Fixkostenkonto')).toBeCloseTo(975, 6);
		expect(wert(g, 'p2', 'k:Fixkostenkonto')).toBeCloseTo(325, 6);
		expect(wert(g, 'p1', 'privat1')).toBe(150);
		expect(wert(g, 'p1', 'spar')).toBeCloseTo(3000 - 975 - 450 - 150, 6);
		expect(wert(g, 'gem', 'spar')).toBe(250);
		// The laptop comes out of the savings account, the rest stays
		expect(wert(g, 'spar', 'zahlung')).toBe(900);
		expect(wert(g, 'spar', 'bleibt')).toBeCloseTo(4250 - 1900 - 150 - 900, 6);
		expect(wert(g, 'k:Fixkostenkonto', 'c:Wohnen')).toBe(1300);
		expect(g.fluesse.find((f) => f.nach === 'c:Wohnen')!.posten.map((p) => p.name)).toEqual(['Miete', 'Strom']);
		expect(g.knoten.find((k) => k.id === 'privat1')!.name).toBe('Anna persönlich');
		// Every node in the middle passes on what it gets
		for (const k of g.knoten.filter((x) => x.spalte === 1)) {
			const [a, b] = bilanz(g, k.id);
			expect(a).toBeCloseTo(b, 6);
		}
		expect(g.einnahmen).toBe(4250);
	});

	it('reicht ein Gehalt nicht für den eigenen Anteil, kommt der Rest aus dem Ersparten', () => {
		const sz = plan();
		sz.posten.push(posten('Auto Ben', 'ausgabe', 1500, { person: '2', konto: 'Fixkostenkonto', kategorie: 'Mobilität' }));
		const g = geldfluss(simulate(sz, {}), sz, MI, name)!;
		const [rein, raus] = bilanz(g, 'p2');
		expect(raus).toBeCloseTo(1000, 6);
		expect(rein).toBe(0);
		expect(g.fluesse.filter((f) => f.von === 'erspart').reduce((s, f) => s + f.wert, 0)).toBeGreaterThan(0);
		for (const k of g.knoten.filter((x) => x.spalte === 1)) {
			const [a, b] = bilanz(g, k.id);
			expect(a).toBeCloseTo(b, 6);
		}
	});

	it('Kredite: Rate vom Konto des Kredits, Kategorie Kredite; Depot und Weitere', () => {
		const k: Kredit = { id: 'k', name: 'Auto', betrag: 10000, zins: 0, rate: 300, start: '2027-01', aufsKonto: false, sonder: 0, zinsbindung: null, konto: 'Fixkostenkonto', notiz: '', aktiv: true };
		const viele = Array.from({ length: 10 }, (_, i) => posten(`Kat ${i}`, 'ausgabe', 10 + i, { konto: 'Haushaltskonto', kategorie: `K${i}` }));
		const sz = plan({ kredite: [k], depot: { start: 0, rendite: 5, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 50 }] } });
		sz.posten.push(...viele);
		const g = geldfluss(simulate(sz, {}), sz, MI, name)!;
		expect(wert(g, 'k:Fixkostenkonto', 'c:Kredite')).toBe(300);
		expect(wert(g, 'spar', 'depot')).toBeGreaterThan(0);
		expect(g.knoten.filter((x) => x.art === 'kategorie')).toHaveLength(MAX_KATEGORIEN);
		expect(g.knoten.some((x) => x.id === 'c:*')).toBe(true);
	});

	it('Satz: Konten, persönlich, Sparkonto', () => {
		const g = geldfluss(simulate(plan(), {}), plan(), MI, name)!;
		expect(geldflussSatz(g).replaceAll('\u00a0', ' ')).toBe('Von 4.250 € Einnahmen gehen 1.900 € (45 %) auf die Konten für Ausgaben, 150 € bleiben persönlich und 2.200 € (52 %) gehen aufs Sparkonto.');
	});

	it('ein Minus beim Pauschalen geht vom Sparkonto ab und steht im Satz', () => {
		const sz = plan();
		// The child benefit (250 €, without a person) offsets part of it, 150 € remain as a deduction
		sz.grund.pauschal = -400;
		const g = geldfluss(simulate(sz, {}), sz, MI, name)!;
		expect(g.abzug).toBe(150);
		expect(g.einnahmen).toBe(3850);
		expect(g.fluesse.find((f) => f.nach === 'zahlung')!.posten.map((p) => p.name)).toContain('Pauschal und Korrekturen');
		expect(geldflussSatz(g).replaceAll('\u00a0', ' ')).toContain('Pauschales und Korrekturen ziehen 150 € ab, sie gehen vom Sparkonto.');
	});

	it('außerhalb des Plans nichts', () => {
		expect(geldfluss(simulate(plan(), {}), plan(), ymToIdx('2040-01'))).toBeNull();
	});
});

describe('sankey', () => {
	it('Höhe nach Betrag, Bänder liegen lückenlos an ihren Knoten', () => {
		const sz = plan();
		const g = geldfluss(simulate(sz, {}), sz, MI, name)!;
		const s = sankey(g, { hoehe: 400, x: [0, 200, 400], knotenBreite: 10, luecke: 10, minHoehe: 0 });
		const knoten = new Map(s.knoten.map((k) => [k.id, k]));
		for (const k of s.knoten) {
			const raus = s.baender.filter((b) => b.von === k.id).sort((a, b) => a.y0 - b.y0);
			if (raus.length) {
				expect(raus[0].y0).toBeCloseTo(k.y, 6);
				for (let i = 1; i < raus.length; i++) expect(raus[i].y0).toBeCloseTo(raus[i - 1].y0 + raus[i - 1].dicke, 6);
			}
			const rein = s.baender.filter((b) => b.nach === k.id).sort((a, b) => a.y1 - b.y1);
			if (rein.length) expect(rein[0].y1).toBeCloseTo(k.y, 6);
		}
		// The fullest column fills the height, no column overlaps itself
		for (const sp of [0, 1, 2]) {
			const ks = s.knoten.filter((k) => k.spalte === sp).sort((a, b) => a.y - b.y);
			for (let i = 1; i < ks.length; i++) expect(ks[i].y).toBeGreaterThanOrEqual(ks[i - 1].y + ks[i - 1].h);
		}
		expect(Math.max(...s.knoten.map((k) => k.y + k.h))).toBeLessThanOrEqual(400.001);
		// Housing hangs off the fixed-cost account and is not placed on the right below what comes from the savings account
		expect(knoten.get('c:Wohnen')!.y).toBeLessThan(knoten.get('bleibt')!.y);
	});
});
