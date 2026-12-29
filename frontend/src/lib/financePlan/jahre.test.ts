import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { inSchritten, jahresSummen, OHNE_SCHRITTE } from './jahre';
import { normalize } from './model';
import { simulate } from './simulate';

const d = normalize(structuredClone(DATASET_FULL));
const sim = simulate({ ...d.szenarien[0], grund: { ...d.szenarien[0].grund, jahre: 20 } }, d.ist, d.ruecklagen.buchungen, d.rente, { heute: ymToIdx('2026-12') });

describe('jahresSummen', () => {
	it('zählt Zahlungen je Jahr zusammen und nimmt den Stand am Ende', () => {
		const rows = sim.horizon.slice(5, 30), j = jahresSummen(rows);
		expect(j.reduce((s, x) => s + x.n, 0)).toBe(25);
		expect(j.reduce((s, x) => s + x.zu, 0)).toBeCloseTo(rows.reduce((s, r) => s + r.zu, 0), 6);
		expect(j.at(-1)!.end).toBe(rows.at(-1)!.saldo);
	});
});

describe('inSchritten', () => {
	it('lässt kurze Zeiträume ohne Schritte', () => {
		expect(inSchritten(jahresSummen(sim.horizon).slice(0, OHNE_SCHRITTE))).toBeNull();
	});
	it('teilt auf runden Jahren und verliert keins', () => {
		const jahre = jahresSummen(sim.horizon), b = inSchritten(jahre)!;
		expect(b.flatMap((x) => x.jahre)).toEqual(jahre);
		for (const x of b.slice(1)) expect(x.von % 5).toBe(0);
		for (const x of b) expect(x.bis - x.von).toBeLessThan(5);
	});
	it('zeigt den Schnitt pro Jahr, angebrochene Jahre nach ihren Monaten, und den Stand am Ende', () => {
		const j = (y: number, n: number, zu: number, end: number) => ({ y, n, zu, ab: 0, ue: zu, zins: 0, steuer: 0, insDepot: 0, end, depot: 1, schuld: 2 });
		// 1,000 € a month, the first year has only three months
		const b = inSchritten([j(2028, 3, 3000, 1), ...[2029, 2030, 2031, 2032, 2033, 2034, 2035, 2036].map((y) => j(y, 12, 12000, y))])!;
		expect(b.map((x) => [x.von, x.bis])).toEqual([[2028, 2029], [2030, 2034], [2035, 2036]]);
		expect(b[0].schnitt).toMatchObject({ zu: 12000, end: 2029, depot: 1, schuld: 2 });
		expect(b[1].schnitt).toMatchObject({ zu: 12000, end: 2034 });
	});
	it('gibt einem einzelnen Jahr keinen Schnitt', () => {
		const jahre = Array.from({ length: 12 }, (_, i) => ({ y: 2029 + i, n: 12, zu: 1, ab: 0, ue: 1, zins: 0, steuer: 0, insDepot: 0, end: 0, depot: 0, schuld: 0 }));
		const b = inSchritten(jahre)!;
		expect([b[0].von, b[0].bis, b[0].schnitt]).toEqual([2029, 2029, null]);
	});
});
