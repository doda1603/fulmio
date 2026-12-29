import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { freieFarbe, MAX_SZENARIEN, newData, normalize } from './model';

const plan = (farben: (number | undefined)[]) => {
	const d = newData();
	return { ...d, szenarien: farben.map((farbe, i) => ({ ...structuredClone(d.szenarien[0]), id: `s${i}`, name: `Szenario ${i + 1}`, farbe })) };
};

describe('Szenarien', () => {
	it('erlaubt acht Szenarien', () => {
		expect(MAX_SZENARIEN).toBe(8);
	});

	it('behält acht Szenarien mit ihren Farben', () => {
		const d = normalize(plan([0, 1, 2, 3, 4, 5, 6, 7]));
		expect(d.szenarien.map((s) => s.id)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7']);
		expect(d.szenarien.map((s) => s.farbe)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
	});

	it('gibt doppelten, fehlenden und ungültigen Farben eine freie', () => {
		const d = normalize(plan([1, 1, undefined, 9, 5, 5, 7, 7]));
		expect(d.szenarien[0].farbe).toBe(1);
		expect(new Set(d.szenarien.map((s) => s.farbe)).size).toBe(8);
		expect(Math.max(...d.szenarien.map((s) => s.farbe))).toBeLessThan(MAX_SZENARIEN);
	});

	it('nimmt höchstens acht', () => {
		const d = normalize(plan([0, 1, 2, 3, 4, 5, 6, 7, 0]));
		expect(d.szenarien).toHaveLength(MAX_SZENARIEN);
		expect(d.szenarien.at(-1)!.id).toBe('s7');
	});

	it('findet die erste freie Farbe', () => {
		expect(freieFarbe(new Set())).toBe(0);
		expect(freieFarbe(new Set([0, 1, 3]))).toBe(2);
		expect(freieFarbe(new Set([0, 1, 2, 3, 4, 5]))).toBe(6);
		expect(freieFarbe(new Set([0, 1, 2, 3, 4, 5, 6]))).toBe(7);
	});

	it('hat für jedes Szenario eine Linienfarbe, hell und dunkel', () => {
		const css = readFileSync('src/components/financePlan/finanzplan.css', 'utf8');
		for (let i = 1; i <= MAX_SZENARIEN; i++) expect(css.match(new RegExp(`--s${i}: #[0-9a-f]{6};`, 'g'))).toHaveLength(2);
	});
});

describe('private Ausgaben', () => {
	it('fehlen, solange es keine gibt, und werden sonst bereinigt', () => {
		expect('privat' in normalize(newData())).toBe(false);
		const d = normalize({
			...newData(),
			privat: [null, { id: 'a', person: '2', name: 'Handy', betrag: -25, rhythmus: 12 }, { person: 7, betrag: 'x', rhythmus: 0 }],
		});
		expect(d.privat![0]).toEqual({ id: 'a', person: '2', name: 'Handy', betrag: 25, rhythmus: 12 });
		expect(d.privat![1]).toMatchObject({ person: '1', name: 'Ohne Namen', betrag: 0, rhythmus: 1 });
		expect(d.privat![1].id).toBeTruthy();
	});
});
