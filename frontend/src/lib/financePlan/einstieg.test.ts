import { describe, expect, it } from 'vitest';
import { alterAus, einstiegAngaben, einstiegPlan, einstiegVorschau, geburtAusAlter, monatsAusgaben, monatsEinnahmen, notgroschenBetrag, vorschauSatz, zielFehler } from './einstieg';
import { eur, ymToIdx } from './format';
import { normalize } from './model';
import { simulate } from './simulate';

const heute = ymToIdx('2027-03');
const zaehler = () => {
	let n = 0;
	return () => `e${++n}`;
};
const roh = (x: Record<string, string> = {}): Record<string, string> => ({
	zuZweit: '1',
	p1Name: 'Anna',
	p1Geburt: '1990-05',
	p2Name: 'Ben',
	p2Geburt: '1988-11',
	spar: '12.000',
	p1Netto: '2.800',
	p2Netto: '2.400',
	a_wohnen: '1.300',
	a_lebensmittel: '700',
	a_versicherungen: '150',
	a_urlaub: '2.400',
	...x,
});

describe('Angaben lesen', () => {
	it('liest Text wie getippt, leere Felder werden Vorschläge oder 0', () => {
		const a = einstiegAngaben(roh());
		expect(a.zuZweit).toBe(true);
		expect(a.personen[0]).toEqual({ name: 'Anna', geburt: '1990-05', netto: 2800, rentenalter: 67, rente: 0 });
		expect([a.spar, a.zins, a.steigerung, a.depot, a.notgroschen]).toEqual([12000, 2, 2, null, true]);
		expect(a.ausgaben.wohnen).toBe(1300);
		expect(a.ausgaben.energie).toBe(0);
		// Vacation counts with one twelfth
		expect(monatsAusgaben(a)).toBeCloseTo(1300 + 700 + 150 + 200, 6);
		expect(monatsEinnahmen(a)).toBe(5200);
		expect(notgroschenBetrag(a)).toBe(7000);
		expect(einstiegAngaben(roh({ zuZweit: '' })).zuZweit).toBe(false);
		expect(monatsEinnahmen(einstiegAngaben(roh({ zuZweit: '' })))).toBe(2800);
	});

	it('Ziele nur mit Betrag und Monat, sonst ein Hinweis', () => {
		expect(einstiegAngaben(roh({ z1Name: 'Auto', z1Betrag: '20.000', z1Monat: '2029-06', z1Weg: '1' })).ziele).toEqual([{ name: 'Auto', betrag: 20000, monat: '2029-06', weg: true }]);
		expect(einstiegAngaben(roh({ z1Name: 'Auto', z1Betrag: '' })).ziele).toEqual([]);
		expect(einstiegAngaben(roh({ z1Betrag: '9000', z1Monat: '2030-01' })).ziele).toEqual([{ name: 'Ziel 1', betrag: 9000, monat: '2030-01', weg: true }]);
		expect(einstiegAngaben(roh({ z1Betrag: '9000', z1Monat: '2030-01', z1Weg: '' })).ziele[0].weg).toBe(false);
		expect(zielFehler(roh({ z1Name: 'Auto' }), 1)).toBe('Ziel 1: Bitte einen Betrag eintragen.');
		expect(zielFehler(roh({ z1Betrag: '5000' }), 1)).toBe('Ziel 1: Bitte den Monat wählen.');
		expect(zielFehler(roh(), 2)).toBeNull();
	});

	it('Alter und Geburtsmonat', () => {
		expect(geburtAusAlter(38, heute)).toBe('1989-03');
		expect(alterAus('1990-05', heute)).toBe(36);
		expect(alterAus('', heute)).toBeNull();
	});
});

describe('Plan bauen', () => {
	it('Gehälter mit Person und Steigerung, Ausgaben mit Inflation, Urlaub im Juli', () => {
		const d = einstiegPlan(einstiegAngaben(roh()), heute, zaehler());
		const sz = d.szenarien[0];
		expect(d.personen).toEqual(['Anna', 'Ben']);
		expect(sz.grund).toMatchObject({ startkapital: 12000, startmonat: '2027-03', rendite: 2, inflation: 2, bisLebensende: true });
		expect(sz.posten.find((p) => p.name === 'Gehalt Anna')).toMatchObject({ art: 'einnahme', betrag: 2800, person: '1', steigerung: 2, kategorie: 'Gehalt' });
		expect(sz.posten.find((p) => p.name === 'Gehalt Ben')).toMatchObject({ person: '2', betrag: 2400 });
		expect(sz.posten.find((p) => p.name === 'Miete oder Wohnen')).toMatchObject({ art: 'ausgabe', betrag: 1300, wieInflation: true, kategorie: 'Wohnen', rhythmus: 1 });
		expect(sz.posten.find((p) => p.name === 'Urlaub im Jahr')).toMatchObject({ rhythmus: 12, start: '2027-07', betrag: 2400 });
		expect(sz.posten.some((p) => p.kategorie === 'Energie')).toBe(false);
		// without an investment account: emergency fund as a goal in one year
		expect(sz.etappen).toEqual([expect.objectContaining({ name: 'Notgroschen', betrag: 7000, monat: '2028-03', entnahme: false })]);
		expect(d.rente!.personen).toEqual([{ geburt: '1990-05', bis: 90 }, { geburt: '1988-11', bis: 90 }]);
		// Taxes from the start, tax allowance for both
		expect(sz.steuer).toEqual({ satz: 26.375, frei: 2000, teilfrei: 30 });
		// survives normalization unchanged (as when saving)
		expect(normalize(structuredClone(d))).toEqual(d);
	});

	it('nach dem Juli kommt der Urlaub im nächsten Jahr', () => {
		const sz = einstiegPlan(einstiegAngaben(roh()), ymToIdx('2027-09'), zaehler()).szenarien[0];
		expect(sz.posten.find((p) => p.name === 'Urlaub im Jahr')!.start).toBe('2028-07');
	});

	it('mit Depot: Anteil der Sparrate, Notgroschen bleibt auf dem Sparkonto', () => {
		const sz = einstiegPlan(einstiegAngaben(roh({ depot: '1', depotStart: '20.000', depotAnteil: '60' })), heute, zaehler()).szenarien[0];
		expect(sz.depot).toMatchObject({ start: 20000, rendite: 5, notgroschen: 7000, plaene: [expect.objectContaining({ von: '2027-03', bis: null, anteil: 60 })] });
		expect(sz.etappen).toEqual([]);
	});

	it('Ruhestand: Rente laut Renteninformation mit Abschlägen, nur mit Geburtsmonat', () => {
		const sz = einstiegPlan(einstiegAngaben(roh({ p1Alter: '63', p1Rente: '1.600', p2Rente: '1.400', p2Geburt: '' })), heute, zaehler()).szenarien[0];
		expect(sz.rente.alter).toEqual([63, 67]);
		expect(sz.rente.netto).toEqual([1600, 1400]);
		expect(sz.rente.gesetzlich).toEqual([true, false]);
	});

	it('allein und ohne Geburtsmonat: 30 Jahre, keine Lebensdaten', () => {
		const d = einstiegPlan(einstiegAngaben(roh({ zuZweit: '', p1Geburt: '', p1Name: '' })), heute, zaehler());
		const sz = d.szenarien[0];
		expect(sz.grund).toMatchObject({ jahre: 30, bisLebensende: false });
		expect(d.rente).toBeUndefined();
		expect(d.personen![0]).toBe('Person 1');
		expect(sz.posten.filter((p) => p.kategorie === 'Gehalt').map((p) => p.name)).toEqual(['Gehalt Person 1']);
		expect(sz.rente.gesetzlich).toBeUndefined();
		expect(sz.steuer!.frei).toBe(1000);
	});

	it('der Plan rechnet: Überschuss im ersten Monat wie Einnahmen minus Ausgaben', () => {
		const a = einstiegAngaben(roh({ a_urlaub: '' }));
		const d = einstiegPlan(a, heute, zaehler());
		const sim = simulate(d.szenarien[0], d.ist, d.ruecklagen.buchungen, d.rente);
		expect(sim.rows[0].regulaer).toBeCloseTo(monatsEinnahmen(a) - monatsAusgaben(a), 6);
		const v = einstiegVorschau(a, heute);
		expect(v.uebrig).toBeCloseTo(5200 - 2150, 6);
		expect(v.in10!.mi).toBe(heute + 119);
		expect(vorschauSatz(v, eur)).toMatch(/^Kapital in zehn Jahren \(Februar 2037\) etwa .*, am Ende des Plans \(.*\) .*\.$/);
	});
});
