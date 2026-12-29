import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { newScenario, normalize, type Depot, type Etappe, type Posten, type Szenario } from './model';
import { notgroschenAm, renteRechnen, simulate, teuerung, type RenteErgebnis } from './simulate';
import { sollIst } from './sollIst';

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});

/** Salary 3,000 €, rent 2,000 €: savings rate 1,000 € per month, start with 10,000 € in the savings account */
function szenario(depot?: Partial<Depot>, mehr: Partial<Szenario> = {}): Szenario {
	const sz = newScenario('Test', { startkapital: 10000, startmonat: '2027-01', jahre: 3, rendite: 0, inflation: 0 });
	sz.posten = [posten('gehalt', 'einnahme', 3000), posten('miete', 'ausgabe', 2000, { konto: 'Fixkostenkonto' })];
	if (depot) sz.depot = { start: 0, rendite: 0, plaene: [{ id: 'p1', von: '2027-01', bis: null, anteil: 25 }], ...depot };
	return Object.assign(sz, mehr);
}
const zeile = (sim: ReturnType<typeof simulate>, ym: string) => sim.rows.find((r) => r.mi === ymToIdx(ym))!;

describe('Depot', () => {
	it('ohne Depot steht alles auf dem Sparkonto', () => {
		const sim = simulate(szenario(), {});
		const r = zeile(sim, '2027-03');
		expect(r.saldo).toBe(13000);
		expect(r.spar).toBe(13000);
		expect(r.depot).toBe(0);
		expect(r.depotZu).toBe(0);
		expect(r.sparrate).toBe(1000);
		expect(sim.depotStart).toBe(0);
	});

	it('legt jeden Monat den Anteil der Sparrate ins Depot, das Kapital bleibt gleich', () => {
		const ohne = simulate(szenario(), {}),
			mit = simulate(szenario({ start: 5000 }), {});
		expect(mit.startkapital).toBe(15000);
		const r = zeile(mit, '2027-03');
		expect(r.depotZu).toBe(250);
		expect(r.spar).toBe(10000 + 3 * 750);
		expect(r.depot).toBe(5000 + 3 * 250);
		expect(r.saldo).toBe(zeile(ohne, '2027-03').saldo + 5000);
	});

	it('Ausgaben vom Sparkonto und eine Kreditauszahlung ändern die Sparrate nicht', () => {
		const sz = szenario({});
		sz.posten.push(posten('urlaub', 'ausgabe', 600, { konto: 'Sparkonto' }));
		sz.posten.push(posten('auto', 'ausgabe', 400));
		sz.kredite = [{ id: 'k', name: 'Auto', betrag: 20000, zins: 0, rate: 0.01, start: '2027-02', aufsKonto: true, sonder: 0, zinsbindung: null, konto: '', notiz: '', aktiv: true }];
		const sim = simulate(sz, {});
		// 3,000 − 2,000 − 400 = 600 into the savings account, the vacation is paid from there
		expect(zeile(sim, '2027-01').sparrate).toBe(600);
		expect(zeile(sim, '2027-01').depotZu).toBe(150);
		expect(zeile(sim, '2027-02').depotZu).toBeCloseTo(150, 6); // without the 20,000 € payout
	});

	it('Zeiträume: außerhalb geht nichts ins Depot, der später beginnende gilt', () => {
		const sim = simulate(
			szenario({
				plaene: [
					{ id: 'a', von: '2027-02', bis: '2027-12', anteil: 25 },
					{ id: 'b', von: '2027-06', bis: '2027-07', anteil: 50 },
					{ id: 'c', von: '2028-03', bis: null, anteil: 10 },
				],
			}),
			{},
		);
		const zu = (ym: string) => zeile(sim, ym).depotZu;
		expect([zu('2027-01'), zu('2027-02'), zu('2027-06'), zu('2027-08'), zu('2028-01'), zu('2028-03'), zu('2029-12')]).toEqual([0, 250, 500, 250, 0, 100, 100]);
	});

	it('ein Betrag im Monat ersetzt den Anteil: 0 heißt nichts, minus holt Geld aus dem Depot', () => {
		const sz = szenario({ start: 3000 });
		sz.monate = {
			'2027-02': { korrektur: 0, notiz: '', depot: 0 },
			'2027-03': { korrektur: 0, notiz: '', depot: 4000 },
			'2027-04': { korrektur: 0, notiz: '', depot: -2000 },
		};
		const sim = simulate(sz, {});
		expect(zeile(sim, '2027-02').depotZu).toBe(0);
		expect(zeile(sim, '2027-03').depotZu).toBe(4000);
		expect(zeile(sim, '2027-04').depotZu).toBe(-2000);
		expect(zeile(sim, '2027-04').depot).toBe(3000 + 250 + 4000 - 2000);
	});

	it('ins Depot geht höchstens, was auf dem Sparkonto liegt', () => {
		const sz = szenario({});
		sz.monate = { '2027-01': { korrektur: 0, notiz: '', depot: 50000 } };
		const r = zeile(simulate(sz, {}), '2027-01');
		expect(r.depotZu).toBe(11000);
		expect(r.spar).toBe(0);
	});

	it('reicht das Sparkonto nicht, kommt der Rest aus dem Depot', () => {
		const e: Etappe = { id: 'e', name: 'Auto', betrag: 18000, monat: '2027-06', entnahme: true, notiz: '' };
		const sim = simulate(szenario({ start: 20000 }, { etappen: [e] }), {});
		const r = zeile(sim, '2027-06');
		// Savings account end of May 13,750, in June +1,000 − 18,000 = −3,250 → from the investment account
		expect(r.depotZu).toBe(0);
		expect(r.depotVerkauf).toBe(3250);
		expect(r.spar).toBe(0);
		expect(r.depot).toBe(20000 + 5 * 250 - 3250);
		expect(r.saldo).toBe(zeile(simulate(szenario({ start: 20000, plaene: [] }, { etappen: [e] }), {}), '2027-06').saldo);
	});

	it('Sparkonto und Depot haben eigene Renditen, die des Ruhestands gilt nur fürs Depot', () => {
		const sz = szenario({ start: 12000, rendite: 6, plaene: [] }, { grund: { ...szenario().grund, rendite: 2 } });
		const sim = simulate(sz, {});
		const r = zeile(sim, '2027-01');
		const rS = Math.pow(1.02, 1 / 12) - 1,
			rD = Math.pow(1.06, 1 / 12) - 1;
		expect(r.zins).toBeCloseTo(10000 * rS + 12000 * rD, 6);
		expect(r.depot).toBeCloseTo(12000 * (1 + rD), 6);

		const d = normalize(structuredClone(DATASET_FULL));
		const s2 = d.szenarien[0];
		s2.depot = { start: 50000, rendite: 6, plaene: [] };
		s2.rente.rendite = 3;
		const mit = simulate(s2, {}, [], d.rente);
		const ab = mit.rp!.beginn,
			k = ab - mit.start;
		const vorher = mit.rows[k - 1],
			erste = mit.rows[k];
		const rS2 = Math.pow(1 + s2.grund.rendite / 100, 1 / 12) - 1,
			rD2 = Math.pow(1.03, 1 / 12) - 1;
		expect(erste.zins).toBeCloseTo(Math.max(0, vorher.spar) * rS2 + vorher.depot * rD2, 4);
		// Amount needed in retirement with the blended return
		const w = Math.max(0, vorher.spar) + vorher.depot;
		expect(mit.rM2).toBeCloseTo((Math.max(0, vorher.spar) * rS2 + vorher.depot * rD2) / w, 12);
		expect(renteRechnen(mit)).not.toBeNull();
	});

	it('Ist-Stände: Sparkonto und Depot zusammen, fehlt einer, gilt der Plan', () => {
		const sz = szenario({ start: 5000 }, { grund: { ...szenario().grund, istAnpassen: true } });
		const sim = simulate(sz, { '2027-02': 12000, '2027-04': 13000 }, [], null, { istDepot: { '2027-02': 4000, '2027-03': 6000 } });
		const feb = zeile(sim, '2027-02'),
			mae = zeile(sim, '2027-03'),
			apr = zeile(sim, '2027-04');
		expect([feb.ist, feb.istSpar, feb.istDepot]).toEqual([16000, 12000, 4000]);
		expect([feb.spar, feb.depot]).toEqual([12000, 4000]); // adjusted
		expect(mae.ist).toBe(12750 + 6000); // Savings account from the plan
		expect(apr.ist).toBe(13000 + 6250);
		expect(zeile(sim, '2027-05').ist).toBeNull();
	});

	it('ohne Depot im Szenario zählt ein eingetragener Depotstand zum Kapital', () => {
		const sim = simulate(szenario(), { '2027-02': 12000 }, [], null, { istDepot: { '2027-02': 4000, '2027-03': 1000 } });
		expect(zeile(sim, '2027-02').ist).toBe(16000);
		expect(zeile(sim, '2027-03').ist).toBeNull();
	});

	it('Soll-Ist vergleicht das Kapital aus Sparkonto und Depot', () => {
		const si = sollIst(szenario({ start: 5000 }), { '2027-02': 12000 }, [], null, { istDepot: { '2027-02': 6000 } });
		expect(si.punkte[0]).toMatchObject({ ist: 18000, soll: 17000, diff: 1000 });
	});

	it('Soll-Ist: Ein Rückstand im Depot bleibt, auch wenn danach nur das Sparkonto eingetragen wird', () => {
		// January: investment account 2,000 € below plan. February: only the savings account, exactly as expected
		const sz = szenario({ start: 10000, plaene: [] });
		const ist = { '2027-01': 11000, '2027-02': 12000 },
			istDepot = { '2027-01': 8000 };
		const si = sollIst(sz, ist, [], null, { istDepot });
		expect(si.punkte[0]).toMatchObject({ ist: 19000, soll: 21000, diff: -2000, diffAbVorher: -2000 });
		// Before, the plan from the start applied to the investment account again: 22,000 €, so "2,000 € more than planned"
		expect(si.punkte[1]).toMatchObject({ ist: 20000, soll: 22000, diff: -2000, diffAbVorher: 0 });
		// The actual balance in the chart is the same whether the plan adjusts or not
		for (const istAnpassen of [false, true]) {
			const sim = simulate({ ...sz, grund: { ...sz.grund, istAnpassen } }, ist, [], null, { istDepot });
			expect(zeile(sim, '2027-02').ist).toBe(20000);
			expect(zeile(sim, '2027-02').saldo).toBe(istAnpassen ? 20000 : 22000);
		}
	});

	it('normalize: Depot, Monatsbetrag und Ist-Stände des Depots nur, wenn es sie gibt', () => {
		const ohne = normalize(structuredClone(DATASET_FULL));
		expect(ohne.szenarien.every((s) => !('depot' in s))).toBe(true);
		expect('istDepot' in ohne).toBe(false);
		expect(Object.values(ohne.szenarien[0].monate).every((m) => !('depot' in m))).toBe(true);

		const roh = structuredClone(DATASET_FULL) as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
		roh.szenarien[0].depot = { start: '-5', rendite: '5.5', plaene: [{ von: '2027-03', bis: '2026-01', anteil: 140 }, null] };
		roh.szenarien[0].monate['2027-05'] = { korrektur: 0, notiz: '', depot: '0' };
		roh.istDepot = { '2027-02': '4000', kaputt: 3, '2027-03': '' };
		const d = normalize(roh);
		expect(d.szenarien[0].depot).toMatchObject({ start: 0, rendite: 5.5, plaene: [{ von: '2027-03', bis: null, anteil: 100 }] });
		expect(d.szenarien[0].depot!.plaene[0].id).toBeTruthy();
		expect(d.szenarien[0].monate['2027-05'].depot).toBe(0);
		expect(d.istDepot).toEqual({ '2027-02': 4000 });
	});

	describe('Notgroschen', () => {
		/* Before, the share of the savings rate went into the investment account as soon as the savings account was positive.
		   Now an emergency fund stays there: it fills up first, only what is above it goes into the investment account. */
		const heute = ymToIdx('2026-12');
		const mitNotgroschen = (n: number, mehr: Partial<Szenario> = {}) => simulate(szenario({ notgroschen: n }, mehr), {}, [], null, { heute });

		it('füllt zuerst den Notgroschen, danach geht der Anteil ins Depot', () => {
			// Start 10,000 €, savings rate 1,000 €, 25 % into the investment account, emergency fund 12,900 €
			const sim = mitNotgroschen(12900);
			expect(zeile(sim, '2027-01')).toMatchObject({ spar: 11000, depotZu: 0 });
			expect(zeile(sim, '2027-02')).toMatchObject({ spar: 12000, depotZu: 0 });
			expect(zeile(sim, '2027-03')).toMatchObject({ spar: 12900, depotZu: 100 }); // only the part above the emergency fund
			expect(zeile(sim, '2027-04')).toMatchObject({ spar: 13650, depotZu: 250 });
			// The capital stays the same as without an emergency fund
			const ohne = simulate(szenario({}), {}, [], null, { heute });
			expect(zeile(sim, '2027-12').saldo).toBe(zeile(ohne, '2027-12').saldo);
		});

		it('steigt mit der Inflation, eingetragen ist heutiges Geld', () => {
			const sim = simulate(szenario({ notgroschen: 12900 }, {}), {}, [], null, { heute });
			const infl = simulate({ ...sim.sz, grund: { ...sim.sz.grund, inflation: 2 } }, {}, [], null, { heute });
			const r = zeile(infl, '2027-03');
			const boden = notgroschenAm(infl, r.mi);
			expect(boden).toBeCloseTo(12900 * teuerung(infl, r.mi), 6);
			expect(boden).toBeGreaterThan(12900);
			expect(r.spar).toBeCloseTo(boden, 6);
			expect(r.depotZu).toBeCloseTo(13000 - boden, 6);
		});

		it('ein eigener Betrag im Monat geht trotzdem ins Depot, danach füllt die Sparrate wieder auf', () => {
			const sim = mitNotgroschen(12000, { monate: { '2027-01': { korrektur: 0, notiz: '', depot: 5000 } } });
			expect(zeile(sim, '2027-01')).toMatchObject({ depotZu: 5000, spar: 6000 });
			expect(zeile(sim, '2027-02').depotZu).toBe(0);
			expect(zeile(sim, '2027-07')).toMatchObject({ spar: 12000, depotZu: 0 });
			expect(zeile(sim, '2027-08')).toMatchObject({ spar: 12750, depotZu: 250 });
		});

		it('geplante Ausgaben greifen ihn an, verkauft wird erst unter null', () => {
			const sim = mitNotgroschen(12000, { etappen: [{ id: 'auto', name: 'Auto', betrag: 9000, monat: '2027-06', entnahme: true, notiz: '' }] });
			const r = zeile(sim, '2027-06');
			expect(r.depotVerkauf).toBe(0);
			expect(r.depotZu).toBe(0);
			expect(r.spar).toBeLessThan(12000);
			// after that everything goes into the savings account until the emergency fund is full again
			const wieder = sim.rows.find((x) => x.mi > r.mi && x.depotZu > 0)!;
			expect(wieder.spar).toBeCloseTo(12000, 6);
			expect(sim.rows.filter((x) => x.mi > r.mi && x.mi < wieder.mi).every((x) => x.depotZu === 0)).toBe(true);
		});

		it('normalize: nur mit Betrag', () => {
			const d = normalize({ ...structuredClone(DATASET_FULL) });
			d.szenarien[0].depot = { start: 0, rendite: 5, plaene: [], notgroschen: 0 };
			d.szenarien[1].depot = { start: 0, rendite: 5, plaene: [], notgroschen: 9000 };
			const n = normalize(d);
			expect(n.szenarien[0].depot).not.toHaveProperty('notgroschen');
			expect(n.szenarien[1].depot!.notgroschen).toBe(9000);
		});
	});

	describe('Sparkonto nicht antasten', () => {
		/* The call money account is the buffer that is not to be touched: if money is missing, the investment account is sold
		   first, the savings account only drops once it is empty. Without the checkbox, shortfalls came out of savings first. */
		const auto = (betrag: number, monat = '2027-06'): Etappe => ({ id: 'auto', name: 'Auto', betrag, monat, entnahme: true, notiz: '' });
		const lauf = (depot: Partial<Depot>, mehr: Partial<Szenario> = {}) => simulate(szenario(depot, mehr), {});

		it('in Monaten ohne Lücke ändert sich nichts', () => {
			expect(zeile(lauf({ halten: true }), '2027-03')).toMatchObject({ depotZu: 250, spar: 12250, depotVerkauf: 0 });
		});

		it('eine Lücke kommt aus dem Depot, das Sparkonto bleibt stehen', () => {
			// End of May 13,750 € in savings, 21,250 € in the investment account; in June 1,000 € savings rate and 9,000 € for the car
			const mit = lauf({ start: 20000, halten: true }, { etappen: [auto(9000)] }),
				ohne = lauf({ start: 20000 }, { etappen: [auto(9000)] });
			expect(zeile(mit, '2027-06')).toMatchObject({ spar: 13750, depot: 13250, depotZu: 0, depotVerkauf: 8000 });
			expect(zeile(ohne, '2027-06')).toMatchObject({ spar: 5500, depot: 21500, depotVerkauf: 0 });
			expect(zeile(mit, '2027-06').saldo).toBe(zeile(ohne, '2027-06').saldo); // without return the same capital
			expect(zeile(mit, '2027-07')).toMatchObject({ depotZu: 250, spar: 14500 }); // after that as planned again
		});

		it('ist das Depot leer, sinkt das Sparkonto um den Rest', () => {
			expect(zeile(lauf({ start: 3000, halten: true }, { etappen: [auto(9000, '2027-01')] }), '2027-01')).toMatchObject({ depotVerkauf: 3000, depot: 0, spar: 5000 });
		});

		it('mit Steuern wird so viel mehr verkauft, dass das Sparkonto genau stehen bleibt', () => {
			const sz = szenario({ start: 20000, rendite: 6, halten: true }, { etappen: [auto(9000)], steuer: { satz: 26.375, frei: 0, teilfrei: 0 } });
			const sim = simulate(sz, {});
			const mai = zeile(sim, '2027-05'),
				juni = zeile(sim, '2027-06');
			expect(juni.spar).toBeCloseTo(mai.spar, 6);
			expect(juni.depotVerkauf).toBeGreaterThan(8000);
			expect(juni.steuer).toBeGreaterThan(0);
		});

		it('mit Notgroschen: erst füllt er sich, danach bleibt stehen, was auf dem Sparkonto liegt', () => {
			const sim = lauf({ notgroschen: 12900, halten: true }, { etappen: [auto(3000)] });
			expect(zeile(sim, '2027-03')).toMatchObject({ spar: 12900, depotZu: 100 });
			expect(zeile(sim, '2027-05')).toMatchObject({ spar: 14400, depot: 600 });
			// June: 1,000 € savings rate, 3,000 € for the car. The investment account only has 600 €, the rest comes from savings
			expect(zeile(sim, '2027-06')).toMatchObject({ depotVerkauf: 600, depot: 0, spar: 13000 });
		});

		it('normalize: nur mit Haken', () => {
			const d = normalize({ ...structuredClone(DATASET_FULL) });
			d.szenarien[0].depot = { start: 0, rendite: 5, plaene: [], halten: false };
			d.szenarien[1].depot = { start: 0, rendite: 5, plaene: [], halten: true };
			const n = normalize(d);
			expect(n.szenarien[0].depot).not.toHaveProperty('halten');
			expect(n.szenarien[1].depot!.halten).toBe(true);
		});
	});

	describe('Ruhestand mit Depot', () => {
		/* Before, the amount needed was calculated with a fixed blended return of savings and investment account at retirement.
		   But the simulation empties the savings account first while the investment account keeps growing: in about 5 % of
		   cases it said "es fehlen bis zu 124.000 €" although the plan never fell below zero, and with a low investment
		   return also the other way around. Now the verdict has to match the path. */
		const rg = { personen: [{ geburt: '1975-03', bis: 90 }, { geburt: null, bis: 90 }] };
		function ruhestand(o: { spar: number; depot: number; rr: number | null; reserve: number; anteil: number; netto: number; gehalt: number; notgroschen?: number; halten?: boolean }) {
			const sz = newScenario('D', { startkapital: 20000, startmonat: '2027-01', jahre: 10, bisLebensende: true, rendite: o.spar, inflation: 2 });
			sz.posten = [posten('g', 'einnahme', o.gehalt, { person: '1', steigerung: 2 }), posten('m', 'ausgabe', 2500, { wieInflation: true })];
			sz.depot = {
				start: 30000,
				rendite: o.depot,
				plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: o.anteil }],
				...(o.notgroschen ? { notgroschen: o.notgroschen } : {}),
				...(o.halten ? { halten: true } : {}),
			};
			sz.rente = { alter: [65, 67], netto: [o.netto, 0], ausgaben: null, rendite: o.rr, reserve: o.reserve };
			return simulate(sz, {}, [], rg, { heute: ymToIdx('2026-12') });
		}
		const faelle: Parameters<typeof ruhestand>[0][] = [];
		for (const spar of [0, 2, 3]) for (const depot of [-2, 4, 8]) for (const rr of [null, 3]) for (const reserve of [0, 20000])
			for (const anteil of [30, 80]) for (const netto of [800, 1600]) for (const gehalt of [3800, 4500]) faelle.push({ spar, depot, rr, reserve, anteil, netto, gehalt });

		it('„reicht“ genau dann, wenn das Kapital im Ruhestand nie unter die Reserve fällt', () => {
			for (const f of faelle) {
				const sim = ruhestand(f);
				const R = renteRechnen(sim, true) as RenteErgebnis;
				let nieKnapp = true;
				for (let k = R.kS; k <= R.kE; k++) if (sim.rows[k].saldo < f.reserve * teuerung(sim, sim.start + k) - 0.5) nieKnapp = false;
				expect({ f, ok: R.ok }).toEqual({ f, ok: nieKnapp });
				expect(R.knapp === null).toBe(nieKnapp);
			}
		});

		it('mit Notgroschen passt das Urteil genauso zum Verlauf', () => {
			let anders = 0;
			for (const f of faelle.filter((_, i) => i % 5 === 0)) {
				const g = { ...f, notgroschen: 25000 };
				const sim = ruhestand(g);
				const R = renteRechnen(sim, true) as RenteErgebnis;
				let nieKnapp = true;
				for (let k = R.kS; k <= R.kE; k++) if (sim.rows[k].saldo < f.reserve * teuerung(sim, sim.start + k) - 0.5) nieKnapp = false;
				expect({ g, ok: R.ok }).toEqual({ g, ok: nieKnapp });
				if (Math.abs(R.bedarf - (renteRechnen(ruhestand(f), true) as RenteErgebnis).bedarf) > 1) anders++;
			}
			expect(anders).toBeGreaterThan(0); // the emergency fund really changes the path
		});

		it('mit „Sparkonto nicht antasten“ passt das Urteil zum Verlauf, und das Sparkonto bleibt, solange das Depot reicht', () => {
			let anders = 0,
				gehalten = 0;
			for (const f of faelle.filter((_, i) => i % 5 === 2)) {
				const g = { ...f, halten: true };
				const sim = ruhestand(g);
				const R = renteRechnen(sim, true) as RenteErgebnis;
				let nieKnapp = true;
				for (let k = R.kS; k <= R.kE; k++) if (sim.rows[k].saldo < f.reserve * teuerung(sim, sim.start + k) - 0.5) nieKnapp = false;
				expect({ g, ok: R.ok }).toEqual({ g, ok: nieKnapp });
				// In retirement: as long as something is still in the investment account afterwards, the savings account does not drop
				for (let k = Math.max(1, R.kS); k <= R.kE; k++) {
					if (sim.rows[k].depot > 0.01) {
						expect(sim.rows[k].spar).toBeGreaterThanOrEqual(sim.rows[k - 1].spar - 1e-6);
						gehalten++;
					}
				}
				if (Math.abs(R.bedarf - (renteRechnen(ruhestand(f), true) as RenteErgebnis).bedarf) > 1) anders++;
			}
			expect(gehalten).toBeGreaterThan(100);
			expect(anders).toBeGreaterThan(0);
		});

		it('der Bedarf ist der kleinste Stand, der reicht: etwas weniger reicht nicht mehr', () => {
			let geprueft = 0;
			for (const f of faelle.filter((_, i) => i % 7 === 0).flatMap((f, i) => (i % 2 ? [f, { ...f, notgroschen: 25000 }] : [f, { ...f, halten: true }]))) {
				const sim = ruhestand(f);
				const R = renteRechnen(sim, true) as RenteErgebnis;
				if (R.bedarf < 100) continue;
				// Set the capital before the pension starts to the amount needed or 50 € below it (same savings to investment ratio)
				const vor = sim.rows[R.kB];
				const mit = (x: number) => {
					const a = vor.depot / (Math.max(0, vor.spar) + vor.depot);
					const sz = { ...sim.sz, grund: { ...sim.sz.grund, istAnpassen: true } };
					const s2 = simulate(sz, { [vor.mk]: x * (1 - a) }, [], rg, { heute: ymToIdx('2026-12'), istDepot: { [vor.mk]: x * a } });
					return renteRechnen(s2, true) as RenteErgebnis;
				};
				expect(mit(R.bedarf + 1).knapp).toBeNull();
				expect(mit(R.bedarf - 50).knapp).not.toBeNull();
				geprueft++;
			}
			expect(geprueft).toBeGreaterThan(10);
		});

		it('die Kurve „mindestens nötig“ beginnt beim Bedarf und endet bei der Reserve', () => {
			const sim = ruhestand({ spar: 2, depot: 6, rr: null, reserve: 20000, anteil: 30, netto: 800, gehalt: 3800 });
			const R = renteRechnen(sim) as RenteErgebnis;
			expect(R.need[0]).toBe(R.bedarf);
			expect(R.need[R.need.length - 1]).toBeCloseTo(20000 * teuerung(sim, R.endeMi), 6);
			for (let k = R.kS; k < R.kE; k++) expect(R.need[k - R.kB]).toBeGreaterThanOrEqual(20000 * teuerung(sim, sim.start + k) - 1e-6);
		});
	});
});
