import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL, FIXED_NOW } from './__tests__/fixtures';
import { geaendertText, geraeteStand, partnerText, planKennzahlen, VERLAUF_PUNKTE } from './dashboard';
import { ymToIdx } from './format';
import { normalize } from './model';
import { simulate } from './simulate';

const device = { data: {}, unsynced: false, planId: 'p1', version: 4 };

describe('geraeteStand', () => {
	it('trusts the device copy while the server is unknown', () => {
		expect(geraeteStand(device, undefined)).toBe('offline');
	});

	it('drops the copy when the account has no plan or another one', () => {
		expect(geraeteStand(device, null)).toBe('fremd');
		expect(geraeteStand(device, { id: 'p2', version: 4 })).toBe('fremd');
		expect(geraeteStand({ ...device, planId: null }, { id: 'p1', version: 4 })).toBe('fremd');
	});

	it('tells a newer save on the server from unsaved changes here', () => {
		expect(geraeteStand(device, { id: 'p1', version: 4 })).toBe('aktuell');
		expect(geraeteStand(device, { id: 'p1', version: 5 })).toBe('veraltet');
		expect(geraeteStand({ ...device, unsynced: true }, { id: 'p1', version: 4 })).toBe('ungesichert');
	});
});

describe('planKennzahlen', () => {
	// evalEtappen reads the clock itself (starting late means needing more per month)
	beforeAll(() => {
		vi.useFakeTimers();
		vi.setSystemTime(FIXED_NOW);
	});
	afterAll(() => vi.useRealTimers());

	const data = normalize(structuredClone(DATASET_FULL));
	// Runs before beforeAll, so the month has to be named
	const sim = simulate(data.szenarien[0], data.ist, data.ruecklagen.buchungen, data.rente, { heute: ymToIdx('2026-12') });
	const rows = sim.rows.slice(0, sim.n);

	it('leaves a loan paid out to the savings account out of the monthly surplus', () => {
		const jetzt = ymToIdx('2028-06');
		const mit = structuredClone(DATASET_FULL) as typeof DATASET_FULL & { szenarien: { kredite?: unknown[] }[] };
		mit.szenarien[0].kredite = [{ id: 'k', name: 'Auto', betrag: 30000, zins: 4, rate: 0.01, start: '2028-08', aufsKonto: true, sonder: 0, konto: '', aktiv: true }];
		const ohne = planKennzahlen(DATASET_FULL, jetzt)!.ueberschuss;
		// Installment almost 0, so only the payout counts: the surplus stays practically the same instead of 2,500 € more
		expect(planKennzahlen(mit, jetzt)!.ueberschuss).toBeCloseTo(ohne, 0);
	});

	it('Gesamtvermögen: Kapital plus Vermögenswerte minus Schulden, ohne beides keins', () => {
		const jetzt = ymToIdx('2028-06');
		expect(planKennzahlen(DATASET_FULL, jetzt)!.gesamt).toBeNull();
		const mit = structuredClone(DATASET_FULL) as typeof DATASET_FULL & { szenarien: { kredite?: unknown[]; werte?: unknown[] }[] };
		mit.szenarien[0].werte = [{ id: 'w', name: 'Wohnung', wert: 300000, monat: '2027-01', steigerung: 0, notiz: '', aktiv: true }];
		mit.szenarien[0].kredite = [{ id: 'k', name: 'Wohnung', betrag: 200000, zins: 3, rate: 1000, start: '2027-01', aufsKonto: false, sonder: 0, konto: '', aktiv: true }];
		const k = planKennzahlen(mit, jetzt)!;
		const s = simulate(normalize(structuredClone(mit)).szenarien[0], data.ist, data.ruecklagen.buchungen, data.rente);
		const r = s.rows.find((x) => x.mi === jetzt)!;
		expect(r.werte).toBe(300000);
		expect(k.gesamt).toBeCloseTo(r.saldo + 300000 - r.schuld, 6);
	});

	it('shows the month-end capital of now, like the overview', () => {
		const jetzt = ymToIdx('2028-06');
		const k = planKennzahlen(DATASET_FULL, jetzt)!;
		expect(k.vorStart).toBe(false);
		expect(k.jetztMi).toBe(jetzt);
		expect(k.kapital).toBeCloseTo(rows[jetzt - sim.start].saldo, 6);
		expect(k.szenario).toBe('Basis');
		expect(k.szenarien).toBe(2);
		expect(k.endeMi).toBe(rows[rows.length - 1].mi);
		expect(k.ende).toBeCloseTo(rows[rows.length - 1].saldo, 6);
	});

	it('averages the regular surplus of the next twelve months', () => {
		const jetzt = ymToIdx('2028-06');
		const next = rows.slice(jetzt - sim.start, jetzt - sim.start + 12);
		const avg = next.reduce((s, r) => s + r.regulaer, 0) / 12;
		expect(planKennzahlen(DATASET_FULL, jetzt)!.ueberschuss).toBeCloseTo(avg, 6);
	});

	it('uses the start capital before the plan begins', () => {
		const k = planKennzahlen(DATASET_FULL, ymToIdx('2026-12'))!;
		expect(k.vorStart).toBe(true);
		expect(k.kapital).toBe(8000);
		expect(k.jetztMi).toBe(sim.start);
		expect(k.jetztAnteil).toBe(0);
	});

	it('stops at the last month after the plan has ended', () => {
		const k = planKennzahlen(DATASET_FULL, ymToIdx('2099-01'))!;
		expect(k.jetztMi).toBe(rows[rows.length - 1].mi);
		expect(k.jetztAnteil).toBe(1);
		expect(k.naechste).toBeNull();
	});

	it('thins the curve but keeps its first and last month', () => {
		const k = planKennzahlen(DATASET_FULL, ymToIdx('2028-06'))!;
		expect(rows.length).toBeGreaterThan(VERLAUF_PUNKTE);
		expect(k.verlauf).toHaveLength(VERLAUF_PUNKTE);
		expect(k.verlauf[0]).toBe(rows[0].saldo);
		expect(k.verlauf.at(-1)).toBe(rows[rows.length - 1].saldo);
	});

	it('names the next milestone by date, not the retirement that leads the list', () => {
		const k = planKennzahlen(DATASET_FULL, ymToIdx('2027-01'))!;
		expect(k.naechste?.name).toBe('Notgroschen');
		expect(k.naechste?.mi).toBe(ymToIdx('2027-10'));
		expect(k.naechste?.ruhestand).toBe(false);
		expect(k.naechste?.betrag).toBeGreaterThanOrEqual(0);
		// Retirement plus the three goals of one's own
		expect(k.etappenAlle).toBe(4);
		expect(k.etappenOk).toBeLessThanOrEqual(k.etappenAlle);
	});

	it('gives up on data it cannot read', () => {
		expect(planKennzahlen(null, ymToIdx('2027-01'))).toBeNull();
	});
});

describe('geaendertText', () => {
	const now = new Date(2026, 11, 16, 20, 0);

	it('says today and yesterday with the time, then days, then the date', () => {
		expect(geaendertText(new Date(2026, 11, 16, 9, 5).toISOString(), now)).toBe('heute, 9:05');
		expect(geaendertText(new Date(2026, 11, 15, 18, 30).toISOString(), now)).toBe('gestern, 18:30');
		expect(geaendertText(new Date(2026, 11, 12, 8, 0).toISOString(), now)).toBe('vor 4 Tagen');
		expect(geaendertText(new Date(2026, 11, 2, 8, 0).toISOString(), now)).toBe('am 2. Dezember');
		expect(geaendertText(new Date(2025, 10, 30, 8, 0).toISOString(), now)).toBe('am 30. November 2025');
	});

	it('stays empty without a date', () => {
		expect(geaendertText(null, now)).toBe('');
		expect(geaendertText('kein Datum', now)).toBe('');
	});
});

describe('partnerText', () => {
	it('lists the other members', () => {
		expect(partnerText([])).toBe('');
		expect(partnerText(['Anna'])).toBe('mit Anna');
		expect(partnerText(['Anna', 'Ben'])).toBe('mit Anna und Ben');
		expect(partnerText(['Anna', 'Ben', 'Cara'])).toBe('mit Anna, Ben und Cara');
	});
});
