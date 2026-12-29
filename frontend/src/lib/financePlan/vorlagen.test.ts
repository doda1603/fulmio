import { i18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { kreditPlan } from './kredit';
import { normalize, type FinanzDaten, type Szenario } from './model';
import { simulate } from './simulate';
import {
	autoAnzahlung,
	autoVorschlag,
	immoEigenkapital,
	immoWohnkosten,
	jobBetrag,
	kindElterngeld,
	elterngeldVorschlag,
	gehaelter,
	immoKredit,
	immoVorschlag,
	istFehler,
	jobVorschlag,
	kindVorschlag,
	postenBetragAm,
	rateFuerLaufzeit,
	vorlageAuto,
	vorlageImmobilie,
	vorlageJob,
	vorlageKind,
	vorlageWirkung,
	wirkungSatz,
	type Vorlage,
	type VorlageOderFehler,
} from './vorlagen';

const daten = (): FinanzDaten => normalize(structuredClone(DATASET_FULL));
const namen = (w: number | string) => ['Anna', 'Ben'][+w - 1] ?? `Person ${w}`;
const zaehler = () => {
	let n = 0;
	return () => `v${++n}`;
};
const ok = (v: VorlageOderFehler): Vorlage => {
	if (istFehler(v)) throw new Error(v.fehler);
	return v;
};
/** Apply the template and send it through normalize, as when saving */
function mit(d: FinanzDaten, v: Vorlage): Szenario {
	const x = structuredClone(d);
	v.anwenden(x.szenarien[0]);
	return normalize(x).szenarien[0];
}
const heute = ymToIdx('2027-03');

describe('Hilfen', () => {
	it('rechnet Gehälter mit ihrer Steigerung wie der Plan', () => {
		const sz = daten().szenarien[0];
		const [g1, g2] = gehaelter(sz, ymToIdx('2028-01'));
		expect([g1.name, g2.name]).toEqual(['Gehalt 1', 'Gehalt 2']);
		expect(postenBetragAm(g1, ymToIdx('2028-01'), 2.5)).toBeCloseTo(2600 * 1.02, 6);
		expect(postenBetragAm(g2, ymToIdx('2029-01'), 2.5)).toBeCloseTo(3100 * 1.025 ** 2, 6);
		// nothing runs before the start
		expect(gehaelter(sz, ymToIdx('2026-12'))).toEqual([]);
	});

	it('Vorschläge ziehen mit: Elterngeld, Eigenkapital, Wohnkosten, neues Netto, Anzahlung', () => {
		const sz = daten().szenarien[0];
		expect(kindElterngeld(sz, 'g1', '2029-02')).toBe(elterngeldVorschlag(2600 * 1.02 ** 2));
		expect(kindElterngeld(sz, '', '2029-02')).toBe(300);
		expect(immoEigenkapital({ preis: 300000, nebenkosten: 12 })).toBe(96000);
		expect(immoWohnkosten(300000)).toBe(380);
		expect(jobBetrag(sz, 'g1', '2028-02')).toBe(2920);
		expect(autoAnzahlung(23450)).toBe(4700);
	});

	it('Elterngeld: 65 % des Nettos, zwischen 300 und 1.800 €', () => {
		expect(elterngeldVorschlag(2000)).toBe(1300);
		expect(elterngeldVorschlag(300)).toBe(300);
		expect(elterngeldVorschlag(4000)).toBe(1800);
	});

	it('Rate für eine feste Laufzeit tilgt den Kredit genau', () => {
		expect(rateFuerLaufzeit(4800, 0, 48)).toBe(100);
		const rate = rateFuerLaufzeit(24000, 5.9, 48);
		const plan = kreditPlan({ betrag: 24000, zins: 5.9, rate, start: '2027-09', sonder: 0, zinsbindung: null });
		expect(plan.restAm(ymToIdx('2027-09') + 48)).toBeLessThan(1);
		expect(plan.restAm(ymToIdx('2027-09') + 47)).toBeGreaterThan(100);
	});
});

describe('Kind', () => {
	const d = daten();
	const a = { ...kindVorschlag(d.szenarien[0], heute), teilzeit: 80 };
	const v = ok(vorlageKind(d.szenarien[0], a, namen, zaehler()));
	const sz = mit(d, v);
	const p = (name: string) => sz.posten.find((x) => x.name === name)!;

	it('schlägt Geburt in neun Monaten und Elterngeld aus den Gehältern vor', () => {
		expect(a.geburt).toBe('2027-12');
		expect(a.person).toBe('g1');
		expect(a.elterngeld).toBe(1690);
		expect(a.partner).toBe('g2');
		expect(a.partnerMonate).toBe(2);
		expect(a.partnerElterngeld).toBe(1800);
		expect(v.name).toBe('Mit Kind');
	});

	it('pausiert das Gehalt für die Elternzeit, Teilzeit danach, dann wie vorher', () => {
		expect(p('Gehalt 1').ende).toBe('2027-11');
		const tz = p('Gehalt 1, Teilzeit 80 %');
		expect([tz.start, tz.ende]).toEqual(['2028-12', '2033-11']);
		expect(tz.betrag).toBeCloseTo(0.8 * 2600 * 1.02, 2);
		const weiter = p('Gehalt 1 ab Dez 2033');
		expect(weiter.start).toBe('2033-12');
		expect(weiter.ende).toBeNull();
		expect(weiter.betrag).toBeCloseTo(2600 * 1.02 ** 6, 2);
		expect(weiter.steigerung).toBe(2);
		// The second person follows on with two months
		expect(p('Gehalt 2').ende).toBe('2028-11');
		expect(p('Gehalt 2 ab Feb 2029').start).toBe('2029-02');
		expect(p('Gehalt 2 ab Feb 2029').betrag).toBeCloseTo(3100 * 1.025 ** 2, 2);
	});

	it('Elterngeld, Kindergeld, Kita und Kosten mit den richtigen Zeiträumen', () => {
		expect([p('Kind: Elterngeld Anna').start, p('Kind: Elterngeld Anna').ende, p('Kind: Elterngeld Anna').betrag]).toEqual(['2027-12', '2028-11', 1690]);
		expect([p('Kind: Elterngeld Ben').start, p('Kind: Elterngeld Ben').ende]).toEqual(['2028-12', '2029-01']);
		expect([p('Kind: Kindergeld').start, p('Kind: Kindergeld').ende, p('Kind: Kindergeld').betrag]).toEqual(['2027-12', '2045-11', 259]);
		expect([p('Kind: Kita').start, p('Kind: Kita').ende]).toEqual(['2028-12', '2033-11']);
		expect(p('Kind: Erstausstattung').rhythmus).toBe(0);
		expect(p('Kind: laufende Kosten').wieInflation).toBe(true);
	});

	it('im Plan: während der Elternzeit Elterngeld statt Gehalt', () => {
		const sim = simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente);
		const im = (ym: string) => sim.rows[ymToIdx(ym) - sim.start].items.map((i) => i.name);
		expect(im('2028-03')).toContain('Kind: Elterngeld Anna');
		expect(im('2028-03')).not.toContain('Gehalt 1');
		expect(im('2029-01')).toContain('Kind: Elterngeld Ben');
		expect(im('2029-01')).not.toContain('Gehalt 2');
		expect(im('2034-01')).toContain('Gehalt 1 ab Dez 2033');
	});

	it('zeigt in der Vorschau, was pausiert und was neu ist', () => {
		const t = v.teile.map((x) => `${x.was}: ${x.text}`);
		expect(t).toContain('endet: Gehalt 1 pausiert');
		expect(t).toContain('aendert: Gehalt 1, Teilzeit 80 %');
		expect(t).toContain('neu: Kind: Kindergeld');
	});

	it('nennt ein zweites Kind „Kind 2“ und prüft die Angaben', () => {
		expect(kindVorschlag(sz, heute).name).toBe('Kind 2');
		expect(vorlageKind(d.szenarien[0], { ...a, geburt: '' }, namen)).toMatchObject({ feld: 'geburt' });
		expect(vorlageKind(d.szenarien[0], { ...a, teilzeit: 120 }, namen)).toMatchObject({ feld: 'teilzeit' });
	});

	it('schlägt nur echte Gehälter vor und nennt Elterngeld ohne Person schlicht', () => {
		const d2 = daten();
		const s0 = d2.szenarien[0];
		s0.posten = s0.posten.filter((p) => p.id !== 'g2');
		s0.posten.push({ ...s0.posten.find((p) => p.id === 'g1')!, id: 'n1', name: 'Nebenprojekt', kategorie: 'Nebeneinkommen', person: '' });
		const g1 = s0.posten.find((p) => p.id === 'g1')!;
		g1.person = '';
		const b = kindVorschlag(s0, heute);
		expect([b.person, b.partner, b.partnerMonate]).toEqual(['g1', '', 0]);
		const sz2 = mit(d2, ok(vorlageKind(s0, b, namen, zaehler())));
		expect(sz2.posten.some((p) => p.name === 'Kind: Elterngeld')).toBe(true);
	});

	it('läuft ein Gehalt bei der Geburt nicht, kommt nur Elterngeld dazu', () => {
		const v2 = ok(vorlageKind(d.szenarien[0], { ...a, geburt: '2026-06' }, namen, zaehler()));
		const s2 = mit(d, v2);
		expect(s2.posten.find((x) => x.id === 'g1')!.ende).toBeNull();
		expect(s2.posten.some((x) => x.name === 'Kind: Elterngeld Anna')).toBe(true);
	});

	it('kostet Kapital', () => {
		const w = vorlageWirkung(d.szenarien[0], v, d);
		expect(w.nachher).toBeLessThan(w.vorher);
		expect(wirkungSatz(w)).toMatch(/^Kapital Ende .*: .* statt .* \(−.*\)\.$/);
	});
});

describe('Immobilienkauf', () => {
	const d = daten();
	const a = immoVorschlag(d.szenarien[0], heute);
	const v = ok(vorlageImmobilie(d.szenarien[0], a, zaehler()));
	const sz = mit(d, v);

	it('schlägt Eigenkapital, Kredit und die Miete vor, die wegfällt', () => {
		expect(a).toMatchObject({ kauf: '2029-03', preis: 400000, nebenkosten: 10, eigenkapital: 120000, miete: 'w1', wohnkosten: 500 });
		expect(immoKredit(a)).toBe(320000);
		expect(immoKredit({ ...a, eigenkapital: 500000 })).toBe(0);
	});

	it('legt Zieletappe, Kredit, Vermögenswert und Wohnkosten an, die Miete endet', () => {
		expect(sz.etappen.find((e) => e.name === 'Eigenkapital Wohnung')).toMatchObject({ betrag: 120000, monat: '2029-03', entnahme: true });
		expect(sz.kredite![0]).toMatchObject({ name: 'Kredit Wohnung', betrag: 320000, zins: 3.5, rate: 1466.67, start: '2029-03', aufsKonto: false, zinsbindung: '2039-03' });
		expect(sz.werte![0]).toMatchObject({ name: 'Wohnung', wert: 400000, monat: '2029-03', steigerung: 1.5 });
		expect(sz.posten.find((p) => p.id === 'w1')!.ende).toBe('2029-02');
		expect(sz.posten.find((p) => p.name === 'Wohnung: Hausgeld und Rücklage')).toMatchObject({ betrag: 500, start: '2029-03', kategorie: 'Wohnen' });
		expect(v.name).toBe('Mit Wohnung');
	});

	it('ohne Kredit, wenn das Eigenkapital reicht', () => {
		const v2 = ok(vorlageImmobilie(d.szenarien[0], { ...a, eigenkapital: 440000 }, zaehler()));
		expect(mit(d, v2).kredite ?? []).toEqual([]);
		expect(vorlageImmobilie(d.szenarien[0], { ...a, tilgung: 0, zins: 0 })).toMatchObject({ feld: 'tilgung' });
	});
});

describe('Jobwechsel, Teilzeit, Sabbatical', () => {
	const d = daten();
	const a = jobVorschlag(d.szenarien[0], heute);

	it('neues Gehalt ab einem Monat, dauerhaft', () => {
		const sz = mit(d, ok(vorlageJob(d.szenarien[0], { ...a, betrag: 3000 }, namen, zaehler())));
		expect(a.ab).toBe('2027-06');
		expect(sz.posten.find((p) => p.id === 'g1')!.ende).toBe('2027-05');
		const neu = sz.posten.find((p) => p.name === 'Gehalt 1 ab Jun 2027')!;
		expect([neu.betrag, neu.start, neu.ende, neu.person]).toEqual([3000, '2027-06', null, '1']);
		expect(sz.posten.filter((p) => p.name.startsWith('Gehalt 1')).length).toBe(2);
	});

	it('Teilzeit bis zu einem Monat, danach wie vorher', () => {
		const v = ok(vorlageJob(d.szenarien[0], { ...a, art: 'teilzeit', prozent: 75, bis: '2029-12' }, namen, zaehler()));
		const sz = mit(d, v);
		expect(v.name).toBe('Teilzeit Anna');
		const tz = sz.posten.find((p) => p.name === 'Gehalt 1, Teilzeit 75 %')!;
		expect([tz.start, tz.ende]).toEqual(['2027-06', '2029-12']);
		expect(tz.betrag).toBeCloseTo(0.75 * 2600, 2);
		expect(sz.posten.find((p) => p.name === 'Gehalt 1 ab Jan 2030')!.betrag).toBeCloseTo(2600 * 1.02 ** 3, 2);
	});

	it('Sabbatical: das Gehalt pausiert und kommt zurück', () => {
		const v = ok(vorlageJob(d.szenarien[0], { ...a, art: 'sabbatical', monate: 6 }, namen, zaehler()));
		const sz = mit(d, v);
		expect(sz.posten.find((p) => p.id === 'g1')!.ende).toBe('2027-05');
		expect(sz.posten.find((p) => p.name === 'Gehalt 1 ab Dez 2027')!.start).toBe('2027-12');
		expect(v.teile.map((t) => t.was)).toEqual(['endet', 'endet', 'aendert']);
	});

	it('beginnt der Wechsel mit dem Gehalt, wird es ersetzt', () => {
		const sz = mit(d, ok(vorlageJob(d.szenarien[0], { ...a, ab: '2027-01', betrag: 2800 }, namen, zaehler())));
		expect(sz.posten.some((p) => p.id === 'g1')).toBe(false);
		expect(sz.posten.find((p) => p.name === 'Gehalt 1 ab Jan 2027')!.betrag).toBe(2800);
	});

	it('endet das Gehalt vorher, zeigt die Vorschau nur bis dahin', () => {
		const d2 = daten();
		d2.szenarien[0].posten.find((p) => p.id === 'g1')!.ende = '2028-08';
		const v = ok(vorlageJob(d2.szenarien[0], { ...a, art: 'teilzeit', prozent: 80, bis: '2029-12' }, namen, zaehler()));
		expect(v.teile.map((t) => t.wann)).toEqual(['letzte im Mai 2027', 'im Monat, Jun 2027 bis Aug 2028']);
		const sz = mit(d2, v);
		expect(sz.posten.find((p) => p.name === 'Gehalt 1, Teilzeit 80 %')!.ende).toBe('2028-08');
		expect(sz.posten.some((p) => p.name.startsWith('Gehalt 1 ab'))).toBe(false);
		// without a person the scenario is named only after the event
		const g1 = d2.szenarien[0].posten.find((p) => p.id === 'g1')!;
		g1.person = '';
		expect(ok(vorlageJob(d2.szenarien[0], { ...a, art: 'sabbatical' }, namen)).name).toBe('Sabbatical');
	});

	it('prüft Monat, Prozent und Länge', () => {
		expect(vorlageJob(d.szenarien[0], { ...a, ab: '2026-05' }, namen)).toMatchObject({ feld: 'ab' });
		expect(vorlageJob(d.szenarien[0], { ...a, art: 'teilzeit', prozent: 100 }, namen)).toMatchObject({ feld: 'prozent' });
		expect(vorlageJob(d.szenarien[0], { ...a, art: 'teilzeit', bis: '2027-01' }, namen)).toMatchObject({ feld: 'bis' });
		expect(vorlageJob(d.szenarien[0], { ...a, art: 'sabbatical', monate: 0 }, namen)).toMatchObject({ feld: 'monate' });
		expect(vorlageJob(d.szenarien[0], { ...a, person: 'x' }, namen)).toMatchObject({ feld: 'person' });
	});
});

describe('Auto', () => {
	const d = daten();
	const a = autoVorschlag(d.szenarien[0], heute);

	it('bar: Zieletappe und Wertverlust; laufende Kosten nur, wenn es noch keine gibt', () => {
		// The sample already has an item for mobility
		expect(a.laufend).toBe(0);
		const sz = mit(d, ok(vorlageAuto(d.szenarien[0], a, zaehler())));
		expect(sz.etappen.find((e) => e.name === 'Auto kaufen')).toMatchObject({ betrag: 30000, monat: '2027-09', entnahme: true });
		expect(sz.werte![0]).toMatchObject({ wert: 30000, steigerung: -15 });
		expect(sz.kredite ?? []).toEqual([]);
		expect(sz.posten.some((p) => p.name === 'Auto: laufende Kosten')).toBe(false);
	});

	it('finanziert: Anzahlung, Kredit über die Laufzeit, Erlös für das alte', () => {
		const v = ok(vorlageAuto(d.szenarien[0], { ...a, finanziert: true, erloes: 4000, laufend: 250 }, zaehler()));
		const sz = mit(d, v);
		expect(sz.etappen.find((e) => e.name === 'Anzahlung Auto')!.betrag).toBe(6000);
		expect(sz.kredite![0]).toMatchObject({ betrag: 24000, zins: 5.9, rate: rateFuerLaufzeit(24000, 5.9, 48) });
		expect(sz.posten.find((p) => p.name === 'Verkauf des alten Autos')).toMatchObject({ art: 'einnahme', betrag: 4000, rhythmus: 0 });
		expect(sz.posten.find((p) => p.name === 'Auto: laufende Kosten')!.betrag).toBe(250);
		expect(vorlageAuto(d.szenarien[0], { ...a, finanziert: true, anzahlung: 30000 })).toMatchObject({ feld: 'anzahlung' });
	});
});

describe('in einer anderen Sprache', () => {
	afterEach(() => {
		i18n.loadAndActivate({ locale: 'de', messages: {} });
		vi.resetModules();
	});

	it('erkennt Gehalt, Miete und Kinder auch am übersetzten Namen, Kategorien bleiben deutsch', async () => {
		i18n.loadAndActivate({ locale: 'en', messages: { [msg`Gehalt`.id]: 'Salary', [msg`Miete`.id]: 'Rent', [msg`Kind`.id]: 'Child' } });
		vi.resetModules();
		const en = await import('./vorlagen');
		const d = daten(), sz = d.szenarien[0];
		const p = (id: string, name: string, art: 'einnahme' | 'ausgabe' = 'ausgabe') => ({ ...sz.posten[0], id, name, art, kategorie: '' });
		expect(['Salary Anna', 'Monatslohn', 'Side job', 'Salaryman'].map((name) => en.istGehalt(p('x', name)))).toEqual([true, true, false, false]);

		sz.posten = [...sz.posten.filter((x) => x.kategorie === 'Gehalt'), p('a', 'Trip with parents'), p('b', 'Rent'), p('c', 'Child: nursery')];
		expect(en.immoVorschlag(sz, heute).miete).toBe('b');
		expect(en.kindVorschlag(sz, heute).name).toBe('Kind 2');
		const neu = mit(d, ok(en.vorlageKind(sz, { ...en.kindVorschlag(sz, heute), name: '' }, namen, zaehler())));
		expect(new Set(neu.posten.map((x) => x.kategorie))).toEqual(new Set(['Gehalt', '', 'Elterngeld', 'Kindergeld', 'Kind']));
		expect(neu.posten.some((x) => x.name === 'Child: Kita')).toBe(true);
	});
});
