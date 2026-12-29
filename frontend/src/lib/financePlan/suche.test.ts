import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { normalize, type FinanzDaten } from './model';
import { buchungPasst, filterAuswahl, kreditPasst, norm, passt, planFilterAktiv, planFilterLeer, postenPasst, sucheAlles, wertPasst, type PlanFilter } from './suche';

const daten = (): FinanzDaten => normalize(structuredClone(DATASET_FULL));
const namen = (w: string) => ['Anna', 'Ben'][+w - 1];
const f = (x: Partial<PlanFilter>): PlanFilter => ({ ...planFilterLeer(), ...x });
const mi = ymToIdx('2028-06');

describe('Text', () => {
	it('ohne Groß und klein, Akzente und Umlaute', () => {
		expect(norm('Küche')).toBe(norm('kueche'));
		expect(norm('Küche')).toBe(norm('KUCHE'));
		expect(norm('Straße')).toBe('strasse');
		expect(passt('kü ext', 'Küche extra')).toBe(true);
		expect(passt('küche bad', 'Küche extra')).toBe(false);
		expect(passt('', 'egal')).toBe(true);
	});

	it('findet Beträge mit und ohne Tausenderpunkt', () => {
		expect(passt('1400', 'Miete', 1400)).toBe(true);
		expect(passt('1.400', 'Miete', 1400)).toBe(true);
		expect(passt('1500', 'Miete', 1400)).toBe(false);
	});
});

describe('Planung', () => {
	const sz = daten().szenarien[0];
	const p = (id: string) => sz.posten.find((x) => x.id === id)!;

	it('Text in Name, Kategorie, Konto, Notiz und Person', () => {
		expect(postenPasst(p('w1'), f({ q: 'warm' }), mi)).toBe(true);
		expect(postenPasst(p('w1'), f({ q: 'fixkosten' }), mi)).toBe(true);
		expect(postenPasst(p('p1'), f({ q: 'anna' }), mi, namen)).toBe(true);
		expect(postenPasst(p('w1'), f({ q: 'anna' }), mi, namen)).toBe(false);
	});

	it('Kategorie, Person (auch gemeinsam) und Konto (auch ohne)', () => {
		expect(sz.posten.filter((x) => postenPasst(x, f({ kategorie: 'Wohnen' }), mi)).map((x) => x.id)).toEqual(['w1']);
		expect(sz.posten.filter((x) => postenPasst(x, f({ person: '2' }), mi)).map((x) => x.id)).toEqual(['g2']);
		expect(postenPasst(p('w1'), f({ person: 'gemeinsam' }), mi)).toBe(true);
		expect(postenPasst(p('g1'), f({ person: 'gemeinsam' }), mi)).toBe(false);
		expect(sz.posten.filter((x) => postenPasst(x, f({ konto: 'Fixkostenkonto' }), mi)).map((x) => x.id)).toEqual(['w1', 'v1']);
		expect(postenPasst(p('g1'), f({ konto: '-' }), mi)).toBe(true);
		expect(postenPasst(p('w1'), f({ konto: '-' }), mi)).toBe(false);
	});

	it('Zeitraum: läuft jetzt, endet bald, später, beendet, ausgeschaltet', () => {
		const ids = (z: PlanFilter['zeitraum'], m = mi) => sz.posten.filter((x) => postenPasst(x, f({ zeitraum: z }), m)).map((x) => x.id);
		// The kitchen (one-time in May 2028) is over by June, the inheritance comes in 2031
		expect(ids('beendet')).toEqual(['e1']);
		expect(ids('kuenftig')).toEqual(['x1']);
		expect(ids('aus')).toEqual(['off']);
		expect(ids('jetzt')).not.toContain('off');
		expect(ids('jetzt')).toContain('w1');
		// Car repairs end December 2035
		expect(ids('endet', ymToIdx('2035-03'))).toEqual(['t2']);
		expect(ids('jetzt', ymToIdx('2028-05'))).toContain('e1');
	});

	it('Kredite und Vermögenswerte: eigene Kategorie, keine Person, Kredite mit Konto', () => {
		const k = { id: 'k', name: 'Auto', betrag: 20000, zins: 4, rate: 400, start: '2028-01', aufsKonto: false, sonder: 0, zinsbindung: null, konto: 'Fixkostenkonto', notiz: '', aktiv: true };
		expect(kreditPasst(k, f({}), mi)).toBe(true);
		expect(kreditPasst(k, f({ kategorie: 'Kredite' }), mi)).toBe(true);
		expect(kreditPasst(k, f({ kategorie: 'Wohnen' }), mi)).toBe(false);
		expect(kreditPasst(k, f({ person: '1' }), mi)).toBe(false);
		expect(kreditPasst(k, f({ person: 'gemeinsam', konto: 'Fixkostenkonto' }), mi)).toBe(true);
		expect(kreditPasst(k, f({ zeitraum: 'jetzt' }), mi)).toBe(true);
		expect(kreditPasst(k, f({ zeitraum: 'kuenftig' }), mi)).toBe(false);
		expect(kreditPasst(k, f({ q: '400' }), mi)).toBe(true);
		const w = { id: 'w', name: 'Wohnung', wert: 300000, monat: '2029-01', steigerung: 2, notiz: '', aktiv: true, verkauf: '2040-01', kosten: 5 };
		expect(wertPasst(w, f({ zeitraum: 'kuenftig' }), mi)).toBe(true);
		expect(wertPasst(w, f({ zeitraum: 'beendet' }), ymToIdx('2040-01'))).toBe(true);
		expect(wertPasst(w, f({ konto: 'Fixkostenkonto' }), mi)).toBe(false);
		expect(wertPasst(w, f({ kategorie: 'Vermögenswerte', q: 'wohn' }), mi)).toBe(true);
	});

	it('Auswahl der Filter und ob einer aktiv ist', () => {
		const a = filterAuswahl(sz);
		expect(a.kategorien).toContain('Wohnen');
		expect(a.konten).toEqual(['Eigenes Konto', 'Fixkostenkonto', 'Haushaltskonto', 'Rücklagenkonto', 'Sparkonto']);
		expect(a.ohneKonto).toBe(true);
		expect(a.personen).toBe(true);
		expect(planFilterAktiv(planFilterLeer())).toBe(false);
		expect(planFilterAktiv(f({ q: '  ' }))).toBe(false);
		expect(planFilterAktiv(f({ zeitraum: 'aus' }))).toBe(true);
	});

	it('eigene Kategorie „Kredite“ oder „Vermögenswerte“ steht nur einmal zur Wahl', () => {
		const kredit = { id: 'k', name: 'Auto', betrag: 20000, zins: 4, rate: 400, start: '2028-01' };
		const wert = { id: 'w', name: 'Wohnung', wert: 300000, monat: '2028-01' };
		const mit = (kategorien: string[], extra: object) => {
			const d = structuredClone(DATASET_FULL) as unknown as FinanzDaten;
			const s = d.szenarien[0];
			kategorien.forEach((k, i) => (s.posten[i].kategorie = k));
			Object.assign(s, extra);
			return normalize(d).szenarien[0];
		};
		const beide = mit(['Kredite', 'Vermögenswerte'], { kredite: [kredit], werte: [wert] });
		const { kategorien } = filterAuswahl(beide);
		// Duplicate entries are duplicate keys in the {#each}: the planning could no longer be opened
		expect(new Set(kategorien).size).toBe(kategorien.length);
		expect(kategorien).toEqual(expect.arrayContaining(['Kredite', 'Vermögenswerte']));
		// The one entry shows both, the item and the loan
		expect(postenPasst(beide.posten[0], f({ kategorie: 'Kredite' }), mi)).toBe(true);
		expect(kreditPasst(beide.kredite![0], f({ kategorie: 'Kredite' }), mi)).toBe(true);
		// Without an own category they are at the end as before, without loans and assets not at all
		expect(filterAuswahl(mit([], { kredite: [kredit], werte: [wert] })).kategorien.slice(-2)).toEqual(['Kredite', 'Vermögenswerte']);
		expect(filterAuswahl(mit([], {})).kategorien).not.toContain('Kredite');
	});
});

describe('Buchungen', () => {
	const d = daten();
	const topf = (id: string) => ({ t1: 'Urlaub', t2: 'Auto-Reparaturen' })[id] ?? id;
	const b = (id: string) => d.ruecklagen.buchungen.find((x) => x.id === id)!;
	it('Text, Topf, Betrag, Monat und Art', () => {
		expect(buchungPasst(b('b1'), 'italien', '', topf)).toBe(true);
		expect(buchungPasst(b('b1'), 'urlaub', '', topf)).toBe(true);
		expect(buchungPasst(b('b1'), '1800', '', topf)).toBe(true);
		expect(buchungPasst(b('b1'), 'juli', '', topf)).toBe(true);
		expect(buchungPasst(b('b1'), '', 'einzahlung', topf)).toBe(false);
		expect(buchungPasst(b('b2'), '', 'einzahlung', topf)).toBe(true);
		expect(buchungPasst(b('b3'), 'auto', 'umbuchung', topf)).toBe(true);
	});
});

describe('Suche über alles', () => {
	const d = daten();
	const sz = d.szenarien[0];
	const topf = (id: string) => sz.posten.find((p) => p.id === id)?.name ?? 'Gelöschter Topf';
	it('findet Posten, Etappen, Buchungen und Notizen, Namensanfang zuerst', () => {
		const t = sucheAlles(d, sz, 'urlaub', namen, topf);
		expect(t[0]).toMatchObject({ art: 'posten', id: 't1', titel: 'Urlaub', rang: 0 });
		expect(t.map((x) => `${x.art}:${x.titel}`)).toContain('buchung:Urlaub Italien');
		expect(sucheAlles(d, sz, 'zahnarzt', namen, topf)).toEqual([expect.objectContaining({ art: 'notiz', id: '2027-04', unter: 'Notiz im April 2027' })]);
		expect(sucheAlles(d, sz, 'notgroschen', namen, topf)[0]).toMatchObject({ art: 'etappe', id: 'z1' });
		expect(sucheAlles(d, sz, '', namen, topf)).toEqual([]);
	});

	it('mehrere Wörter und Grenze', () => {
		expect(sucheAlles(d, sz, 'gehalt ben', namen, topf).map((x) => x.id)).toEqual(['g2']);
		expect(sucheAlles(d, sz, 'e', namen, topf, 5).length).toBe(5);
	});
});
