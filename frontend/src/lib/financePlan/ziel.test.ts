import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ymToIdx } from './format';
import { newScenario, normRente, type Posten, type Szenario } from './model';
import { probeLeer, probeSzenario } from './probe';
import { renteRechnen, simulate, type RenteErgebnis } from './simulate';
import { kleinster, mitSparen, zielName, zielOptionen, zielRechnen, zielSatz, type ZielErgebnis } from './ziel';

const posten = (id: string, art: Posten['art'], betrag: number, x: Partial<Posten> = {}): Posten => ({
	id, art, name: id, betrag, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true, ...x,
});
const rg = { personen: [{ geburt: '1975-06', bis: 90 }, { geburt: '1978-02', bis: 90 }] };
const daten = { ist: {}, istDepot: undefined, ruecklagen: { buchungen: [] }, rente: rg };
const name = (w: number) => ['Anna', 'Ben'][w - 1];
const HEUTE = ymToIdx('2026-12');
const text = (s: string) => s.replaceAll('\u00a0', ' ');

function szenario(): Szenario {
	const sz = newScenario('Basis', { startkapital: 40000, startmonat: '2027-01', jahre: 30, rendite: 3, inflation: 2, bisLebensende: true });
	sz.posten = [posten('Gehalt', 'einnahme', 4200, { person: '1' }), posten('Gehalt 2', 'einnahme', 2000, { person: '2' }), posten('Miete', 'ausgabe', 1500, { wieInflation: true }), posten('Leben', 'ausgabe', 2200, { wieInflation: true })];
	sz.rente = normRente({ alter: [66, 66], netto: [1500, 1000], ausgaben: null, rendite: null, reserve: 0 });
	return sz;
}
const urteil = (s: Szenario) => renteRechnen(simulate(s, {}, [], rg), true) as RenteErgebnis;

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(Date.UTC(2026, 11, 15, 12));
});
afterEach(() => vi.useRealTimers());

describe('zielOptionen', () => {
	it('wie geplant und bis zu zehn Jahre früher, je Jahr zwölf Monate früher', () => {
		const sim = simulate(szenario(), {}, [], rg);
		const o = zielOptionen(sim, HEUTE);
		expect(o.map((x) => x.jahre)).toEqual([0, -1, -2, -3, -4, -5, -6, -7, -8, -9, -10]);
		expect(o[0].alter).toEqual([{ w: 1, alter: 66 }, { w: 2, alter: 66 }]);
		expect(o[3].alter).toEqual([{ w: 1, alter: 63 }, { w: 2, alter: 63 }]);
		expect(o[1].beginn).toBe(o[0].beginn - 12);
		// What would already have begun is not offered
		expect(zielOptionen(sim, o[4].beginn).map((x) => x.jahre)).toEqual([0, -1, -2, -3]);
	});
});

describe('kleinster', () => {
	it('sucht den kleinsten Wert, der reicht, und gibt auf, wenn auch das Maximum nicht reicht', () => {
		expect(kleinster((x) => x >= 37.3, 5, 100, 0.01)).toBeCloseTo(37.3, 1);
		expect(kleinster((x) => x >= 37.3, 5, 100, 0.01)).toBeGreaterThanOrEqual(37.3);
		expect(kleinster(() => true, 5, 100, 1)).toBeLessThanOrEqual(1);
		expect(kleinster((x) => x >= 500, 5, 100, 1)).toBeNull();
	});
});

describe('zielRechnen', () => {
	const sz = szenario();
	const ergebnisse = zielOptionen(simulate(sz, {}, [], rg), HEUTE).map((o) => zielRechnen(sz, daten, o.jahre, HEUTE, { heute: HEUTE })!);

	it('reicht es schon, braucht es keinen Hebel; früher reicht es irgendwann nicht mehr', () => {
		const reicht = ergebnisse.filter((e) => e.reicht), fehlt = ergebnisse.filter((e) => !e.reicht);
		expect(reicht.length).toBeGreaterThan(0);
		expect(fehlt.length).toBeGreaterThan(0);
		expect(reicht.every((e) => e.hebel.length === 0 && e.puffer >= -0.5)).toBe(true);
		// The earlier, the less buffer
		for (let i = 1; i < ergebnisse.length; i++) expect(ergebnisse[i].puffer).toBeLessThan(ergebnisse[i - 1].puffer);
	});

	it('jeder Hebel ist der kleinste, der reicht (bis auf die Rundung)', () => {
		const e = ergebnisse.find((x) => !x.reicht && x.hebel.every((h) => h.wert !== null))!;
		expect(e).toBeDefined();
		const basis = probeSzenario(sz, { ...probeLeer(), rente: e.jahre });
		const [sparen, ausgaben, rendite] = e.hebel;
		expect(sparen.wert! % 10).toBe(0);
		expect(urteil(sparen.sz!).ok).toBe(true);
		expect(urteil(mitSparen(basis, sparen.wert! - 10, HEUTE + 1, e.beginn)).ok).toBe(false);
		expect(urteil(ausgaben.sz!).ok).toBe(true);
		expect(urteil(probeSzenario(basis, { ...probeLeer(), ausgaben: -(ausgaben.wert! - 0.5) })).ok).toBe(false);
		expect(urteil(rendite.sz!).ok).toBe(true);
		expect(urteil(probeSzenario(basis, { ...probeLeer(), rendite: rendite.wert! - 0.1 })).ok).toBe(false);
		expect(sparen.puffer!).toBeGreaterThanOrEqual(-0.5);
		// Saving more runs from the current month until before the start of the pension
		const p = sparen.sz!.posten.find((x) => x.id === 'ziel-sparen')!;
		expect([p.start, p.ende, p.betrag]).toEqual(['2027-01', `${Math.floor((e.beginn - 1) / 12)}-${String(((e.beginn - 1) % 12) + 1).padStart(2, '0')}`, sparen.wert]);
		expect(text(sparen.satz)).toMatch(/^im Monat, von Januar 2027 bis \w+ \d{4}$/);
		expect(text(ausgaben.satz)).toMatch(/^alle Ausgaben der Planung und im Ruhestand, heute etwa [\d.]+ € im Monat$/);
		expect(text(rendite.satz)).toMatch(/^Kapital [\d,]+ % im Jahr$/);
		expect(zielName(e, sparen).length).toBeLessThanOrEqual(40);
		expect(zielName(e, sparen)).toMatch(/^\d+ J\. früher: [\d.]+ € mehr sparen$/);
	});

	it('Sätze', () => {
		const ok = ergebnisse.find((x) => x.reicht)!;
		expect(text(zielSatz(ok, name))).toMatch(/: Das reicht schon so, mit [\d.]+ € Puffer\.$/);
		const nicht = ergebnisse.find((x) => !x.reicht)!;
		expect(text(zielSatz(nicht, name))).toMatch(new RegExp(`^${-nicht.jahre} Jahre? früher in Rente, ab \\w+ \\d{4} \\(Anna mit \\d+, Ben mit \\d+\\): Dafür fehlen zum Rentenbeginn [\\d.]+ €\\. Jede dieser Änderungen reicht allein dafür:$`));
		const keins: ZielErgebnis = { ...nicht, hebel: nicht.hebel.map((h) => ({ ...h, wert: null })) };
		expect(zielSatz(keins, name)).toMatch(/Keine dieser Änderungen reicht allein dafür\.$/);
	});

	it('ohne Ruhestand gibt es kein Ziel', () => {
		const s = szenario();
		expect(zielRechnen(s, { ...daten, rente: undefined }, 0, HEUTE)).toBeNull();
	});
});
