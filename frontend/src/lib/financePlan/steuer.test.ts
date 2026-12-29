import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aenderungen } from './aenderungen';
import { ymToIdx } from './format';
import { mergePlan } from './merge';
import { newData, newScenario, normalize, normSteuer, steuerStandard, type FinanzDaten, type Posten, type Steuer, type Szenario } from './model';
import { evalEtappen, renteFruehestens, renteRechnen, simulate, teuerung, type RenteErgebnis, type Sim } from './simulate';
import { sollIst } from './sollIst';

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const SATZ = 0.26375;
const standard = steuerStandard(2);

/** Starting balances and returns, surplus 0, three years */
function szenario(o: { spar: number; zins: number; depot?: number; rendite?: number; steuer?: Steuer | null; startmonat?: string }): Szenario {
	const sz = newScenario('Test', { startkapital: o.spar, startmonat: o.startmonat ?? '2027-01', jahre: 3, rendite: o.zins, inflation: 0 });
	if (o.depot !== undefined) sz.depot = { start: o.depot, rendite: o.rendite ?? 0, plaene: [] };
	if (o.steuer !== null) sz.steuer = o.steuer ?? { ...standard };
	return sz;
}
const summe = (sim: Sim, jahr: string, f: 'zins' | 'steuer') => sim.rows.filter((r) => r.mk.startsWith(jahr)).reduce((s, r) => s + r[f], 0);
const zeile = (sim: Sim, mk: string) => sim.rows.find((r) => r.mk === mk)!;

/** No money disappears: balance = balance before + surplus + interest − taxes */
function bilanz(sim: Sim) {
	let vor = sim.startkapital;
	for (const r of sim.rows) {
		expect(r.saldo).toBeCloseTo(vor + r.ueberschuss + r.zins - r.steuer, 4);
		expect(r.vor).toBeCloseTo(r.saldo + r.entnahme, 6);
		expect(r.steuer).toBeGreaterThanOrEqual(0);
		vor = r.saldo;
	}
}

describe('Steuern auf Zinsen', () => {
	it('bleibt bis zum Freibetrag steuerfrei', () => {
		const sim = simulate(szenario({ spar: 90000, zins: 2 }), {});
		expect(summe(sim, '2027', 'zins')).toBeCloseTo(1800, 6);
		expect(summe(sim, '2027', 'steuer')).toBe(0);
	});

	it('versteuert, was über dem Freibetrag liegt, jedes Kalenderjahr neu', () => {
		const sim = simulate(szenario({ spar: 200000, zins: 3 }), {});
		for (const jahr of ['2027', '2028', '2029']) expect(summe(sim, jahr, 'steuer')).toBeCloseTo((summe(sim, jahr, 'zins') - 2000) * SATZ, 6);
		// The allowance is enough at the start of the year, after that tax is due
		expect(zeile(sim, '2028-01').steuer).toBe(0);
		expect(zeile(sim, '2028-12').steuer).toBeGreaterThan(100);
		bilanz(sim);
	});

	it('gibt im ersten Jahr auch dann den ganzen Freibetrag, wenn der Plan mittendrin beginnt', () => {
		const sim = simulate(szenario({ spar: 1000000, zins: 3, startmonat: '2027-10' }), {});
		expect(summe(sim, '2027', 'steuer')).toBeCloseTo((summe(sim, '2027', 'zins') - 2000) * SATZ, 6);
	});

	it('rechnet ohne Steuern und mit Steuersatz 0 gleich', () => {
		const ohne = simulate(szenario({ spar: 50000, zins: 3, depot: 80000, rendite: 5, steuer: null }), {});
		const null0 = simulate(szenario({ spar: 50000, zins: 3, depot: 80000, rendite: 5, steuer: { satz: 0, frei: 0, teilfrei: 0 } }), {});
		ohne.rows.forEach((r, k) => {
			expect(r.steuer).toBe(0);
			expect(null0.rows[k].saldo).toBeCloseTo(r.saldo, 6);
			expect(null0.rows[k].depot).toBeCloseTo(r.depot, 6);
		});
	});
});

describe('Steuern aufs Depot', () => {
	it('fallen nicht an, solange nichts verkauft wird', () => {
		const sim = simulate(szenario({ spar: 0, zins: 0, depot: 300000, rendite: 7 }), {});
		expect(sim.rows.every((r) => r.steuer === 0)).toBe(true);
		expect(zeile(sim, '2029-12').kauf).toBe(300000);
	});

	it('treffen beim Verkauf nur den Gewinn, zu 70 % und nach dem Freibetrag', () => {
		const sz = szenario({ spar: 0, zins: 0, depot: 100000, rendite: 10 });
		sz.monate['2029-12'] = { korrektur: 0, notiz: '', depot: -50000 };
		const sim = simulate(sz, {}), r = zeile(sim, '2029-12');
		const wert = 100000 * 1.1 ** 3, gewinn = 50000 * (1 - 100000 / wert);
		const steuer = (gewinn * 0.7 - 2000) * SATZ;
		expect(r.depotZu).toBe(-50000);
		expect(r.steuer).toBeCloseTo(steuer, 4);
		expect(r.spar).toBeCloseTo(50000 - steuer, 4);
		expect(r.depot).toBeCloseTo(wert - 50000, 4);
		expect(r.kauf).toBeCloseTo(100000 * (1 - 50000 / wert), 4);
		bilanz(sim);
	});

	it('verkauft so viel mehr, dass die Lücke nach Steuern genau gedeckt ist', () => {
		const sz = szenario({ spar: 0, zins: 0, depot: 100000, rendite: 10 });
		sz.posten = [posten('dach', 'ausgabe', 40000, { rhythmus: 0, start: '2029-12' })];
		const sim = simulate(sz, {}), r = zeile(sim, '2029-12');
		expect(r.spar).toBe(0);
		expect(r.steuer).toBeGreaterThan(500);
		expect(r.depotVerkauf).toBeCloseTo(40000 + r.steuer, 4);
		bilanz(sim);
	});

	it('reicht das Depot nach Steuern nicht, bleibt der Rest im Minus', () => {
		const sz = szenario({ spar: 0, zins: 0, depot: 100000, rendite: 10 });
		sz.posten = [posten('haus', 'ausgabe', 132000, { rhythmus: 0, start: '2029-12' })];
		const r = zeile(simulate(sz, {}), '2029-12'); // Investment account 133,100 €, after taxes below 132,000 €
		expect(r.depot).toBeCloseTo(0, 6);
		expect(r.spar).toBeLessThan(0);
	});

	it('Zinsen und Verkäufe teilen sich den Freibetrag', () => {
		const sz = szenario({ spar: 200000, zins: 3, depot: 100000, rendite: 10 });
		sz.monate['2029-12'] = { korrektur: 0, notiz: '', depot: -50000 };
		const r = zeile(simulate(sz, {}), '2029-12');
		expect(r.steuer).toBeGreaterThan(50000 * (1 - 1 / 1.1 ** 3) * 0.7 * SATZ); // Allowance already used up by the interest
	});

	it('ein Ist-Stand ändert den Gewinnanteil nicht, ein erster Depotstand zählt als eingezahlt', () => {
		const sz = szenario({ spar: 0, zins: 0, depot: 100000, rendite: 10 });
		sz.grund.istAnpassen = true;
		const plan = simulate(szenario({ spar: 0, zins: 0, depot: 100000, rendite: 10 }), {});
		const r = zeile(simulate(sz, {}, [], null, { istDepot: { '2028-12': 60000 } }), '2028-12');
		const p = zeile(plan, '2028-12');
		expect(r.kauf / r.depot).toBeCloseTo(p.kauf / p.depot, 10);
		const leer = szenario({ spar: 0, zins: 0, depot: 0, rendite: 10 });
		leer.grund.istAnpassen = true;
		expect(zeile(simulate(leer, {}, [], null, { istDepot: { '2028-12': 60000 } }), '2028-12').kauf).toBe(60000);
	});
});

describe('Steuern: Etappen und Soll-Ist', () => {
	// "X € mehr pro Monat" counts from the current month
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 11, 15, 12));
	});
	afterEach(() => vi.useRealTimers());

	it('„X € mehr pro Monat“ schließt die Lücke auch nach Steuern', () => {
		const sz = szenario({ spar: 150000, zins: 3 });
		sz.etappen = [{ id: 'e', name: 'Haus', betrag: 200000, monat: '2029-06', entnahme: false, notiz: '' }];
		const E = evalEtappen(simulate(sz, {}))[0];
		expect(E.ok).toBe(false);
		sz.posten = [posten('mehr', 'einnahme', E.extra!, { start: `${Math.floor(E.extraAb! / 12)}-${String((E.extraAb! % 12) + 1).padStart(2, '0')}` })];
		const r = zeile(simulate(sz, {}), '2029-06');
		expect(r.saldo).toBeGreaterThanOrEqual(200000 - 0.01);
		expect(r.saldo).toBeLessThan(200001);
	});

	it('Soll-Ist: Ein Ist-Stand genau auf dem Plan weicht nicht ab', () => {
		const sz = szenario({ spar: 200000, zins: 3 });
		const soll = zeile(simulate(sz, {}), '2028-06').saldo;
		const p = sollIst(sz, { '2028-06': soll }).punkte[0];
		expect(p.diff).toBeCloseTo(0, 6);
		expect(p.diffAbVorher).toBeCloseTo(0, 6);
	});
});

describe('Ruhestand mit Steuern', () => {
	const rg = { personen: [{ geburt: '1975-03', bis: 90 }, { geburt: null, bis: 90 }] };
	const heute = ymToIdx('2026-12');
	function ruhestand(o: { depot: boolean; spar: number; reserve: number; netto: number; gehalt: number; steuer: Steuer }) {
		const sz = newScenario('D', { startkapital: 60000, startmonat: '2027-01', jahre: 10, bisLebensende: true, rendite: o.spar, inflation: 2 });
		sz.posten = [posten('g', 'einnahme', o.gehalt, { person: '1', steigerung: 2 }), posten('m', 'ausgabe', 2500, { wieInflation: true })];
		if (o.depot) sz.depot = { start: 30000, rendite: 6, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 50 }] };
		sz.rente = { alter: [65, 67], netto: [o.netto, 0], ausgaben: null, rendite: null, reserve: o.reserve };
		sz.steuer = o.steuer;
		return sz;
	}
	const faelle: Parameters<typeof ruhestand>[0][] = [];
	for (const depot of [false, true]) for (const spar of [2, 4]) for (const reserve of [0, 20000]) for (const netto of [800, 1600, 2200]) for (const gehalt of [3800, 4500])
		for (const steuer of [standard, { satz: 28, frei: 0, teilfrei: 0 }]) faelle.push({ depot, spar, reserve, netto, gehalt, steuer });

	it('„reicht“ genau dann, wenn das Kapital nie unter die Reserve fällt, mit und ohne Depot', () => {
		const urteile = new Set<boolean>();
		for (const f of faelle) {
			const sim = simulate(ruhestand(f), {}, [], rg, { heute });
			bilanz(sim);
			const R = renteRechnen(sim, true) as RenteErgebnis;
			let nie = true;
			for (let k = R.kS; k <= R.kE; k++) if (sim.rows[k].saldo < f.reserve * teuerung(sim, sim.start + k) - 0.5) nie = false;
			expect({ f, ok: R.ok }).toEqual({ f, ok: nie });
			urteile.add(R.ok);
		}
		expect(urteile.size).toBe(2);
	});

	it('kostet Kapital: Der Bedarf ist mit Steuern nie kleiner als ohne', () => {
		for (const f of faelle.filter((_, i) => i % 5 === 0)) {
			const sz = ruhestand(f), ohne = structuredClone(sz);
			delete ohne.steuer;
			const b = (s: Szenario) => (renteRechnen(simulate(s, {}, [], rg, { heute }), true) as RenteErgebnis).bedarf;
			expect(b(sz)).toBeGreaterThanOrEqual(b(ohne) - 1);
		}
	});

	it('der früheste Rentenbeginn stimmt mit dem nachgerechneten Plan überein', () => {
		for (const f of faelle.filter((_, i) => i % 11 === 0)) {
			const sz = ruhestand(f), data = { ist: {}, ruecklagen: { buchungen: [] }, rente: rg };
			const sim = simulate(sz, {}, [], rg, { heute });
			const x = renteFruehestens(sz, sim, data);
			if (!x || 'nie' in x) continue;
			const ok = (d: number) => (renteRechnen(simulate(sz, {}, [], rg, { heute, shift: d }), true) as RenteErgebnis).ok;
			expect(ok(x.d)).toBe(true);
			if (!x.sofort) expect(ok(x.d - 1)).toBe(false);
		}
	});
});

describe('Steuern im Datenmodell', () => {
	const plan = (steuer?: Steuer): FinanzDaten => {
		const d = newData({ startmonat: '2027-01' });
		d.szenarien[0].id = 's';
		if (steuer) d.szenarien[0].steuer = steuer;
		return d;
	};
	const mit = (d: FinanzDaten, steuer?: Steuer) => {
		const x = structuredClone(d);
		if (steuer) x.szenarien[0].steuer = steuer;
		else delete x.szenarien[0].steuer;
		return x;
	};

	it('normalize legt sie nur an, wenn sie im Stand stehen, und begrenzt die Werte', () => {
		expect('steuer' in normalize(plan()).szenarien[0]).toBe(false);
		expect(normalize(plan(standard)).szenarien[0].steuer).toEqual(standard);
		expect(normSteuer({ satz: '90', frei: -5, teilfrei: 120 })).toEqual({ satz: 60, frei: 0, teilfrei: 100 });
		expect(steuerStandard(0).frei).toBe(1000);
	});

	it('führt Änderungen von zwei Geräten zusammen', () => {
		const basis = plan(standard);
		const m = mergePlan(basis, mit(basis, { ...standard, frei: 1000 }), mit(basis, { ...standard, satz: 27.995 }));
		expect(m.data!.szenarien[0].steuer).toEqual({ satz: 27.995, frei: 1000, teilfrei: 30 });
		expect(m.konflikte).toEqual([]);
		// only switched on on the other device, something else changed here
		const leer = plan(), hier = structuredClone(leer);
		hier.szenarien[0].grund.rendite = 2;
		const n = mergePlan(leer, hier, mit(leer, standard)).data!.szenarien[0];
		expect(n.steuer).toEqual(standard);
		expect(n.grund.rendite).toBe(2);
		// switched off stays switched off
		expect(mergePlan(basis, mit(basis), basis).data!.szenarien[0].steuer).toBeUndefined();
	});

	it('nennt Änderungen in Sätzen', () => {
		const texte = (a: FinanzDaten, b: FinanzDaten) => aenderungen(a, b).map((x) => x.text.replaceAll(' ', ' '));
		expect(texte(plan(), plan(standard))).toContain('Steuern auf Zinsen und Gewinne eingerechnet: 26,375 %, Freibetrag 2.000 € im Jahr');
		const basis = plan(standard);
		expect(texte(basis, mit(basis, { ...standard, teilfrei: 0 }))).toEqual(['Steuerfreier Teil der Depotgewinne: 30 % → 0 %']);
		expect(texte(basis, mit(basis))).toEqual(['Steuern auf Zinsen und Gewinne nicht mehr eingerechnet']);
	});
});
