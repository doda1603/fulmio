import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL, FIXED_NOW } from './__tests__/fixtures';
import { monthLong, ymToIdx } from './format';
import { auswertungHeutig, etappeHeutig, GELD, inHeutigemGeld, renteHeutig } from './heutigesGeld';
import { empfindlichkeit, laeufe } from './empfindlichkeit';
import { meilensteine } from './meilensteine';
import { newScenario, normalize, type Posten, type Szenario } from './model';
import { evalEtappen, renteFruehestens, renteRechnen, simulate, teuerung, type RenteErgebnis } from './simulate';
import { unterschied, veraenderungen } from './veraenderungen';
import { auswerten, bruecke, vermoegen } from './vergleich';

const mi = ymToIdx;
const text = (s: string) => s.replaceAll('\u00a0', ' ');
const posten = (name: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id: name, art, name, betrag, rhythmus: 1, start: '2026-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
function plan(p: Posten[], inflation = 2, x: Partial<Szenario['grund']> = {}): Szenario {
	const sz = newScenario('Plan', { startkapital: 50000, startmonat: '2026-01', jahre: 30, rendite: 0, inflation, ...x });
	sz.posten = p;
	return sz;
}
const leben = [posten('Gehalt', 'einnahme', 3000, { person: '1', kategorie: 'Gehalt' }), posten('Leben', 'ausgabe', 2500, { kategorie: 'Alltag' })];

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterEach(() => vi.useRealTimers());

describe('inHeutigemGeld', () => {
	it('teilt jeden Betrag durch die Teuerung seines Monats, gemerkt und ohne Inflation unverändert', () => {
		const sim = simulate(plan(leben), {}), h = inHeutigemGeld(sim);
		const k = 240, t = teuerung(sim, sim.start + k);
		expect(h.rows[k].saldo).toBeCloseTo(sim.rows[k].saldo / t, 8);
		expect(h.rows[k].saldo).toBeCloseTo(sim.rows[k].real, 8);
		expect(h.rows[k].items[0].betrag).toBeCloseTo(3000 / t, 8);
		expect(h.rows[k].cats.Alltag).toBeCloseTo(2500 / t, 8);
		// At the end of November 2026 it is today's money, before that money was worth more
		expect(h.rows[10].saldo).toBeCloseTo(sim.rows[10].saldo, 8);
		expect(h.startkapital).toBeGreaterThan(sim.startkapital);
		expect(h.nominal).toBe(sim);
		expect(inHeutigemGeld(sim)).toBe(h);
		expect(inHeutigemGeld(h)).toBe(h);
		const ohne = simulate(plan(leben, 0), {});
		expect(inHeutigemGeld(ohne)).toBe(ohne);
	});

	it('kennt jeden Betrag der Monatszeile: Ein neues Feld muss hier eingeordnet werden', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const r = simulate(d.szenarien[0], d.ist, d.ruecklagen.buchungen, d.rente).rows[2];
		const keinGeld = ['k', 'mi', 'mk', 'ruhe', 'depotAnteil', 'items', 'cats', 'catsIn', 'notiz', 'etappen', 'vor', 'real'];
		expect(Object.keys(r).sort()).toEqual([...GELD, ...keinGeld].sort());
	});

	it('ändert die ursprüngliche Rechnung nicht', () => {
		const sim = simulate(plan(leben), {}), vorher = JSON.stringify(sim);
		inHeutigemGeld(sim);
		expect(JSON.stringify(sim)).toBe(vorher);
	});
});

describe('Veränderungen und Unterschiede in heutigem Geld', () => {
	it('ein gleiches Gehalt unter neuem Namen bleibt gleich, statt um die Inflation zu sinken', () => {
		const p = [posten('Gehalt Anna', 'einnahme', 3000, { person: '1', kategorie: 'Gehalt', ende: '2036-12' }), posten('Gehalt Anna neu', 'einnahme', 4000, { person: '1', kategorie: 'Gehalt', start: '2037-01' }), leben[1]];
		const sim = simulate(plan(p), {}), h = inHeutigemGeld(sim);
		const nominal = veraenderungen(sim).find((v) => v.mi === mi('2037-01'))!, v = veraenderungen(h).find((x) => x.mi === mi('2037-01'))!;
		const t = teuerung(sim, mi('2037-01'));
		expect(nominal.proMonat).toBeCloseTo(1000, 6);
		expect(v.proMonat).toBeCloseTo(1000 / t, 6);
		expect(v.danach).toBeCloseTo(1500 / t, 6);
		expect(text(v.gruende[0].text)).toBe(`Gehalt Anna steigt von ${Math.round(3000 / t).toLocaleString('de-DE')} € auf ${Math.round(4000 / t).toLocaleString('de-DE')} €`);
		// Nothing changes in the other months just because money loses value
		expect(veraenderungen(h).map((x) => x.mi)).toEqual(veraenderungen(sim).map((x) => x.mi));
	});

	it('die Ursachen ergeben zusammen den Abstand der beiden Linien, auch bei anderer Inflation', () => {
		const a = simulate(plan(leben), {}), mehr = [{ ...leben[0], betrag: 3200 }, leben[1]];
		for (const inflation of [2, 3.5, 0]) {
			const b = simulate(plan(mehr, inflation), {});
			const x = inHeutigemGeld(a), y = inHeutigemGeld(b), bis = mi('2050-06');
			const u = unterschied(x, y, bis);
			const abstand = vermoegen(y, bis, 'kapital')! - vermoegen(x, bis, 'kapital')!;
			expect(u.diff).toBeCloseTo(abstand, 4);
			expect(u.ursachen.reduce((s, c) => s + c.betrag, 0)).toBeCloseTo(abstand, 4);
			expect(u.ursachen.map((c) => c.name).filter((n) => n.includes('Inflation'))).toEqual(inflation === 2 ? [] : [inflation > 2 ? 'höhere Inflation' : 'niedrigere Inflation']);
			const br = bruecke(x, y, bis, 'kapital', String)!;
			expect(br.schritte.at(-1)!.bis).toBeCloseTo(br.diff, 4);
		}
	});
});

describe('Urteile in heutigem Geld', () => {
	const d = normalize(structuredClone(DATASET_FULL));
	it('Ruhestand und Zieletappen behalten ihr Urteil, die Beträge schrumpfen', () => {
		const sim = simulate(d.szenarien[0], d.ist, d.ruecklagen.buchungen, d.rente);
		const R = renteRechnen(sim) as RenteErgebnis, h = renteHeutig(R, sim);
		expect(h.ok).toBe(R.ok);
		expect(h.bedarf).toBeCloseTo(R.bedarfHeute, 6);
		expect(h.prognose - h.bedarf).toBeCloseTo(h.puffer, 6);
		expect(h.need).toHaveLength(R.need.length);
		expect(h.need[R.kU - R.kB]).toBeCloseTo(h.bedarf, 0);
		// First retirement year and the years: converted month by month, the balance at year end as in the row
		expect(h.erstes!.ab).toBeCloseTo(R.erstes!.abHeute, 6);
		expect(h.erstes!.ein).toBeLessThan(R.erstes!.ein);
		expect(h.erstes!.posten[0].mtl).toBeCloseTo(R.erstes!.posten[0].heute, 6);
		expect(h.jahre).toHaveLength(R.jahre!.length);
		h.jahre!.forEach((J, i) => {
			const N = R.jahre![i], t = teuerung(sim, N.last), t0 = teuerung(sim, N.last - N.n + 1);
			expect(J.end).toBeCloseTo(N.end / t, 6);
			expect(J.ab).toBeCloseTo(N.abHeute, 6);
			expect(J.rente).toBeLessThanOrEqual(N.rente / t0 + 1e-6);
			expect(J.rente).toBeGreaterThanOrEqual(N.rente / t - 1e-6);
		});
		const e = evalEtappen(sim).find((x) => x.e.name === 'Eigenheim')!, g = etappeHeutig(e, sim);
		expect(g.ok).toBe(e.ok);
		expect(g.ziel).toBeCloseTo(90000 / teuerung(sim, mi('2036-01')), 6);
		expect(g.wert!).toBeCloseTo(inHeutigemGeld(sim).rows[e.kT].saldo, 6);
		const w = auswertungHeutig(auswerten(sim, d));
		expect(w.rente!.puffer).toBeCloseTo(h.puffer, 4);
		expect(w.etappen).toHaveLength(4);
	});

	it('Meilensteine zählen dann runde Beträge in heutigem Geld, sie kommen später', () => {
		const sim = simulate(plan([posten('Gehalt', 'einnahme', 4000), leben[1]]), {});
		const wann = (s: typeof sim) => meilensteine(s, mi('2026-12')).liste.find((m) => m.betrag === 250000)!.mi!;
		expect(wann(sim)).toBe(mi('2037-02'));
		expect(wann(inHeutigemGeld(sim))).toBeGreaterThan(wann(sim) + 12);
	});

	it('mehr Inflation kostet in heutigem Geld, auch wenn die Zahl auf dem Konto gleich bleibt', () => {
		const sz = plan(leben), sim = simulate(sz, {}), daten = { ist: {}, istDepot: undefined, ruecklagen: { buchungen: [] }, rente: null } as never;
		const alle = laeufe(sz, daten, false), basis = { sim, rente: null, frueh: null }, bis = mi('2055-12');
		const seite = (heutig: boolean) => empfindlichkeit(basis, alle, 'kapital', bis, daten, heutig).zeilen.find((z) => z.key === 'inflation')!.seiten.find((s) => s.v > 0)!;
		expect(seite(false).d).toBeCloseTo(0, 6);
		expect(seite(true).d).toBeLessThan(-10000);
		expect(empfindlichkeit(basis, alle, 'kapital', bis, daten, true).plan).toBeCloseTo(sim.rows[bis - sim.start].real, 6);
	});
	it('der früheste Rentenbeginn hängt nicht am Schalter', () => {
		const sim = simulate(d.szenarien[0], d.ist, d.ruecklagen.buchungen, d.rente);
		const f = renteFruehestens(d.szenarien[0], sim, d);
		expect(f && !('nie' in f) ? monthLong(f.mi) : null).toBe(auswertungHeutig(auswerten(sim, d)).frueh ? monthLong((auswerten(sim, d).frueh as { mi: number }).mi) : null);
	});
});
