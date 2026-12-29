import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { normalize } from './model';
import { renteRechnen, simulate, teuerung, type RenteErgebnis, type Sim } from './simulate';

/*
 * "Today's money" refers to the current month, not to the start of the plan (December 2026,
 * before that as in the original app). Net pension, expenses in retirement and reserve are given in
 * today's money, for instance from the pension statement; a plan that has been running for years must not
 * set them higher. financePlan.test.ts checks the rest of the calculation against the original.
 */

const DEZ_2026 = ymToIdx('2026-12');
// Scenario "Basis": inflation 2.5 %, Anna (born May 1980) retires at 65, 1,450 € net
const I_M = Math.pow(1.025, 1 / 12) - 1;

function rechne(startmonat?: string, heute: number | undefined = DEZ_2026): Sim {
	const d = normalize(structuredClone(DATASET_FULL));
	const sz = d.szenarien[0];
	if (startmonat) sz.grund.startmonat = startmonat;
	return simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente, heute === undefined ? {} : { heute });
}
const zeile = (s: Sim, mi: number) => s.rows.find((r) => r.mi === mi)!;
const renteAnna = (s: Sim, mi: number) => zeile(s, mi).items.find((i) => i.id === 'rente-1')!.betrag;

afterEach(() => vi.useRealTimers());

describe('heutiges Geld', () => {
	it('rechnet die Rente vom laufenden Monat an hoch', () => {
		const s = rechne();
		const ab = s.rp!.byW['1'].ab;
		expect(ab).toBe(ymToIdx('2045-06'));
		expect(renteAnna(s, ab)).toBeCloseTo(1450 * Math.pow(1 + I_M, ab - DEZ_2026 + 1), 6);
	});

	it('hängt nicht davon ab, wann der Plan begonnen hat', () => {
		const spaet = rechne('2027-01'),
			frueh = rechne('2024-01');
		const ab = spaet.rp!.byW['1'].ab;
		expect(renteAnna(frueh, ab)).toBeCloseTo(renteAnna(spaet, ab), 6);
		// In the original the pension of the earlier plan was higher by three years of inflation
		expect(renteAnna(rechne('2024-01', ymToIdx('2024-01')), ab) / renteAnna(spaet, ab)).toBeCloseTo(Math.pow(1 + I_M, 35), 6);
	});

	it('rechnet die Kaufkraft auf heute um, auch für vergangene Monate', () => {
		const s = rechne('2024-01');
		const jetzt = zeile(s, DEZ_2026),
			vorher = zeile(s, ymToIdx('2025-12'));
		expect(jetzt.real).toBeCloseTo(jetzt.saldo / (1 + I_M), 6);
		expect(vorher.real).toBeCloseTo(vorher.saldo * Math.pow(1 + I_M, 11), 6);
		expect(vorher.real).toBeGreaterThan(vorher.saldo);
	});

	it('nimmt ohne Angabe den laufenden Monat', () => {
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 11, 15, 12));
		expect(rechne(undefined, undefined).heute).toBe(DEZ_2026);
	});

	it('teuerung ist am Anfang des laufenden Monats 1', () => {
		const s = rechne();
		expect(teuerung(s, DEZ_2026 - 1)).toBe(1);
		expect(teuerung(s, DEZ_2026 + 11)).toBeCloseTo(1.025, 10);
	});

	it('rechnet Reserve und Bedarf im Ruhestand mit demselben Bezug', () => {
		const s = rechne('2024-01');
		const R = renteRechnen(s) as RenteErgebnis;
		expect(R.need[R.need.length - 1]).toBeCloseTo(15000 * teuerung(s, R.endeMi), 4);
		expect(R.bedarfHeute).toBeCloseTo(R.bedarf / teuerung(s, R.vorMi), 4);
	});
});
