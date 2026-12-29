import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { aenderungen, aenderungenKurz, type Aenderung } from './aenderungen';
import { normalize, type FinanzDaten, type Posten } from './model';

const plan = (): FinanzDaten => normalize(structuredClone(DATASET_FULL));
const sz = (d: FinanzDaten, id = 'sz1') => d.szenarien.find((s) => s.id === id)!;
const posten = (d: FinanzDaten, id: string, szId = 'sz1') => sz(d, szId).posten.find((p) => p.id === id)!;
/** Only one scenario: then no scenario name precedes the lines */
const einSzenario = (): FinanzDaten => {
	const d = plan();
	d.szenarien = [sz(d)];
	return d;
};
/** Changed as specified; non-breaking spaces before € and % appear here as normal ones, see separate test */
const nach = (vorher: FinanzDaten, aendern: (d: FinanzDaten) => void) => {
	const d = structuredClone(vorher);
	aendern(d);
	return aenderungen(vorher, d).map((a) => (a.sz ? `${a.sz}: ${a.text}` : a.text).replaceAll('\u00a0', ' '));
};

describe('aenderungen', () => {
	it('trennt Zahl und Einheit mit geschütztem Leerzeichen wie überall in der App', () => {
		const v = einSzenario();
		const d = structuredClone(v);
		sz(d).grund.rendite = 5;
		expect(aenderungen(v, d)).toEqual([{ text: 'Rendite: 3\u00a0% → 5\u00a0%', sz: null }]);
	});

	it('meldet nichts, wenn nur das Szenario gewechselt oder neu gespeichert wurde', () => {
		expect(nach(plan(), (d) => { d.aktivesSzenario = 'sz2'; d.geaendert = '2030-01-01T00:00:00.000Z'; })).toEqual([]);
	});

	it('nennt geänderte Beträge, Namen und Schalter von Posten', () => {
		const v = einSzenario();
		expect(nach(v, (d) => { posten(d, 'w1').betrag = 1500; })).toEqual(['„Warmmiete“: 1.400 € → 1.500 €']);
		expect(nach(v, (d) => { posten(d, 'w1').name = 'Miete'; })).toEqual(['„Warmmiete“ heißt jetzt „Miete“']);
		expect(nach(v, (d) => { posten(d, 'w1').name = 'Miete'; posten(d, 'w1').betrag = 1500; })).toEqual(['„Miete“ (vorher „Warmmiete“): 1.400 € → 1.500 €']);
		expect(nach(v, (d) => { posten(d, 'h1').aktiv = false; })).toEqual(['„Haushalt“: ausgeschaltet']);
		expect(nach(v, (d) => { posten(d, 'h1').kategorie = 'Essen'; })).toEqual(['„Haushalt“: geändert']);
		expect(nach(v, (d) => { posten(d, 'v1').rhythmus = 6; posten(d, 'v1').ende = '2030-12'; })).toEqual(['„Versicherungen“: jetzt halbjährlich, bis Dezember 2030']);
		expect(nach(v, (d) => { posten(d, 'w1').steigerung = 3; })).toEqual(['„Warmmiete“: Steigerung 2,5 % → 3 %']);
	});

	it('nennt neue und gelöschte Posten, Töpfe und Zieletappen', () => {
		const v = einSzenario();
		const neu: Posten = { ...posten(v, 'w1'), id: 'neu', name: 'Strom', betrag: 90 };
		const kueche: Posten = { ...posten(v, 'e1'), id: 'k2', name: 'Bad', betrag: 7000, start: '2029-03' };
		expect(nach(v, (d) => { sz(d).posten.push(neu, kueche); })).toEqual(['Neue Ausgabe „Strom“: 90 € monatlich', 'Neue Ausgabe „Bad“: 7.000 € im März 2029']);
		expect(nach(v, (d) => { sz(d).posten = sz(d).posten.filter((p) => p.id !== 'p1' && p.id !== 't1'); })).toEqual(['„Hobby Anna“ gelöscht', 'Topf „Urlaub“ gelöscht']);
		expect(nach(v, (d) => { posten(d, 't1').betrag = 300; })).toEqual(['Topf „Urlaub“: 250 € → 300 €']);
		expect(nach(v, (d) => { sz(d).etappen.push({ id: 'z4', name: 'Urlaub', betrag: 5000, monat: '2027-06', entnahme: true, notiz: '' }); })).toEqual(['Neue Zieletappe „Urlaub“: 5.000 € bis Juni 2027']);
		expect(nach(v, (d) => { sz(d).etappen[0].betrag = 15000; sz(d).etappen[0].monat = '2028-03'; })).toEqual(['Zieletappe „Notgroschen“: 12.000 € → 15.000 €, bis März 2028']);
		expect(nach(v, (d) => { sz(d).etappen.splice(1, 1); })).toEqual(['Zieletappe „Auto“ gelöscht']);
	});

	it('nennt Grundlagen, Monatswerte und Ruhestand', () => {
		const v = einSzenario();
		expect(nach(v, (d) => { sz(d).grund.rendite = 5; sz(d).grund.bisLebensende = false; sz(d).grund.jahre = 10; })).toEqual([
			'Zeitraum: bis Lebensende → 10 Jahre',
			'Rendite: 3 % → 5 %',
		]);
		expect(nach(v, (d) => { sz(d).monate['2027-04'].korrektur = -400; delete sz(d).monate['2029-11']; })).toEqual([
			'Korrektur April 2027: −400 €',
			'Korrektur November 2029 entfernt',
		]);
		expect(nach(v, (d) => { for (const m of ['2028-01', '2028-02', '2028-03']) sz(d).monate[m] = { korrektur: 10, notiz: '' }; })).toEqual(['Korrekturen und Notizen in 3 Monaten']);
		expect(nach(v, (d) => { sz(d).rente.netto[0] = 1500; sz(d).rente.ausgaben = null; })).toEqual(['Rente Anna: 1.450 € → 1.500 €', 'Ausgaben im Ruhestand: 2.600 € im Monat → wie in der Planung']);
	});

	it('stellt bei mehreren Szenarien den Namen voran, außer eine Zeile gilt für alle', () => {
		const v = plan();
		expect(nach(v, (d) => { posten(d, 'w1', 'sz2').betrag = 1500; })).toEqual(['Früher in Rente: „Warmmiete“: 1.400 € → 1.500 €']);
		// Renaming a pot changes it in all scenarios
		expect(nach(v, (d) => { posten(d, 't1').name = 'Reisen'; posten(d, 't1', 'sz2').name = 'Reisen'; })).toEqual(['Topf „Urlaub“ heißt jetzt „Reisen“']);
		expect(nach(v, (d) => { sz(d, 'sz2').name = 'Früh'; d.szenarien.push({ ...structuredClone(sz(d)), id: 'sz3', name: 'Teilzeit' }); })).toEqual([
			'Szenario „Früher in Rente“ heißt jetzt „Früh“',
			'Neues Szenario „Teilzeit“',
		]);
		expect(nach(v, (d) => { d.szenarien = [sz(d)]; })).toEqual(['Szenario „Früher in Rente“ gelöscht']);
	});

	it('nennt Namen, Lebensdaten, Ist-Stände und Buchungen', () => {
		const v = einSzenario();
		expect(nach(v, (d) => { d.personen = ['Anna', 'Benedikt']; })).toEqual(['„Ben“ heißt jetzt „Benedikt“']);
		expect(nach(v, (d) => { d.rente!.personen[1].bis = 95; })).toEqual(['Lebenserwartung Ben: 92 → 95 Jahre']);
		expect(nach(v, (d) => { delete d.rente; })).toEqual(['Ruhestand entfernt']);
		expect(nach(v, (d) => { d.ist['2027-09'] = 17000; })).toEqual(['Ist-Stand September 2027: 17.000 €']);
		expect(nach(v, (d) => { d.ist = {}; d.ist['2027-09'] = 1; })).toEqual(['Ist-Stände in 3 Monaten']);
		expect(nach(v, (d) => { d.ruecklagen.buchungen.push({ id: 'b9', art: 'ausgabe', datum: '2027-08-03', betrag: 120, von: 't1', nach: '', text: '' }); })).toEqual([
			'Rücklagen: Ausgabe am 3. August 2027 neu, 120 €',
		]);
		expect(nach(v, (d) => { d.ruecklagen.buchungen[0].betrag = 1900; })).toEqual(['Rücklagen: „Urlaub Italien“: 1.800 € → 1.900 €']);
	});

	it('nennt zuerst, was für alle Szenarien gilt', () => {
		const v = plan();
		delete v.rente;
		for (const s of v.szenarien) s.grund.bisLebensende = false;
		expect(nach(v, (d) => {
			d.rente = { personen: [{ geburt: '1980-05', bis: 88 }, { geburt: null, bis: 90 }] };
			for (const s of d.szenarien) s.grund.bisLebensende = true;
			sz(d).rente.netto[0] = 1500;
		})).toEqual([
			'Ruhestand eingerichtet',
			'Basis: Zeitraum: 30 Jahre → bis Lebensende',
			'Basis: Rente Anna: 1.450 € → 1.500 €',
			'Früher in Rente: Zeitraum: 12 Jahre → bis Lebensende',
		]);
	});

	it('nennt Depot, Zeiträume, Monatsbeträge und Ist-Stände des Depots', () => {
		const v = einSzenario();
		expect(nach(v, (d) => { sz(d).depot = { start: 5000, rendite: 5.4, plaene: [{ id: 'p1', von: '2027-03', bis: null, anteil: 25 }] }; })).toEqual([
			'Depot angelegt: Startstand 5.000 €, Rendite 5,4 %, 25 % der Sparrate ab März 2027',
		]);
		const mit = structuredClone(v);
		sz(mit).depot = { start: 5000, rendite: 5.4, plaene: [{ id: 'p1', von: '2027-03', bis: null, anteil: 25 }] };
		expect(nach(mit, (d) => { sz(d).grund.rendite = 2; sz(d).depot!.rendite = 6; })).toEqual(['Zins Sparkonto: 3 % → 2 %', 'Depot, Rendite: 5,4 % → 6 %']);
		expect(nach(mit, (d) => { sz(d).depot!.plaene[0].anteil = 30; })).toEqual(['Ins Depot ab März 2027: 25 % → 30 %']);
		expect(nach(mit, (d) => { sz(d).depot!.plaene[0].bis = '2027-12'; })).toEqual(['Ins Depot ab März 2027 → März 2027 bis Dezember 2027: 25 %']);
		expect(nach(mit, (d) => { sz(d).depot!.plaene.push({ id: 'p2', von: '2028-01', bis: null, anteil: 0 }); })).toEqual(['Ins Depot: 0 % der Sparrate ab Januar 2028']);
		expect(nach(mit, (d) => { sz(d).monate['2027-05'] = { korrektur: 0, notiz: '', depot: 0 }; })).toEqual(['Ins Depot im Mai 2027: 0 €']);
		expect(nach(mit, (d) => { d.istDepot = { '2027-04': 6100 }; })).toEqual(['Ist Depot April 2027: 6.100 €']);
		expect(nach(mit, (d) => { delete sz(d).depot; })).toEqual(['Depot entfernt']);
	});

	it('nennt neue, geänderte und gelöschte Kredite', () => {
		const v = einSzenario();
		const k = { id: 'k1', name: 'Wohnung', betrag: 320000, zins: 3.5, rate: 1466.67, start: '2027-06', aufsKonto: false, sonder: 0, zinsbindung: null, konto: '', notiz: '', aktiv: true };
		expect(nach(v, (d) => { sz(d).kredite = [k]; })).toEqual(['Neuer Kredit „Wohnung“: 320.000 € zu 3,5 %, Rate 1.467 € ab Juni 2027']);
		const mit = structuredClone(v);
		sz(mit).kredite = [k];
		const schluss = (d: typeof mit) => Object.assign(sz(d).kredite![0], { schluss: 90000, schlussMonat: '2037-06' });
		expect(nach(mit, schluss)).toEqual(['Kredit „Wohnung“: Schlussrate 90.000 € im Juni 2037']);
		const mitSchluss = structuredClone(mit);
		schluss(mitSchluss);
		expect(nach(mitSchluss, (d) => { delete sz(d).kredite![0].schluss; delete sz(d).kredite![0].schlussMonat; })).toEqual(['Kredit „Wohnung“: ohne Schlussrate']);
		expect(nach(mit, (d) => { sz(d).kredite![0].rate = 1600; sz(d).kredite![0].sonder = 5000; })).toEqual(['Kredit „Wohnung“: Rate 1.467 € → 1.600 €, Sondertilgung 0 € → 5.000 € im Jahr']);
		expect(nach(mit, (d) => { sz(d).kredite = []; })).toEqual(['Kredit „Wohnung“ gelöscht']);
	});

	it('nennt neue, geänderte und gelöschte Vermögenswerte', () => {
		const v = einSzenario();
		const w = { id: 'w1', name: 'Wohnung', wert: 400000, monat: '2027-06', steigerung: 2, notiz: '', aktiv: true };
		expect(nach(v, (d) => { sz(d).werte = [w]; })).toEqual(['Neuer Vermögenswert „Wohnung“: 400.000 € im Juni 2027, 2 % pro Jahr']);
		const mit = structuredClone(v);
		sz(mit).werte = [w];
		expect(nach(mit, (d) => { Object.assign(sz(d).werte![0], { verkauf: '2045-06', kosten: 6 }); })).toEqual(['Vermögenswert „Wohnung“: Verkauf im Juni 2045, 6 % Kosten']);
		expect(nach(mit, (d) => { sz(d).werte![0].wert = 420000; sz(d).werte![0].steigerung = 1.5; })).toEqual(['Vermögenswert „Wohnung“: Wert 400.000 € → 420.000 €, 2 % → 1,5 % pro Jahr']);
		expect(nach(mit, (d) => { sz(d).werte = []; })).toEqual(['Vermögenswert „Wohnung“ gelöscht']);
	});

	it('nennt die Anschlussfinanzierung eines Kredits', () => {
		const v = einSzenario();
		const k = { id: 'k1', name: 'Wohnung', betrag: 320000, zins: 3.5, rate: 1466.67, start: '2027-06', aufsKonto: false, sonder: 0, zinsbindung: '2037-05', konto: '', notiz: '', aktiv: true };
		sz(v).kredite = [k];
		expect(nach(v, (d) => { Object.assign(sz(d).kredite![0], { anschlussZins: 4.5 }); })).toEqual(['Kredit „Wohnung“: nach der Zinsbindung 4,5 %']);
		const mit = structuredClone(v);
		Object.assign(sz(mit).kredite![0], { anschlussZins: 4.5 });
		expect(nach(mit, (d) => { sz(d).kredite![0].anschlussRate = 1700; })).toEqual(['Kredit „Wohnung“: nach der Zinsbindung 4,5 %, Rate 1.700 €']);
		expect(nach(mit, (d) => { delete sz(d).kredite![0].anschlussZins; })).toEqual(['Kredit „Wohnung“: ohne Anschlusszins']);
		const neu = einSzenario();
		expect(nach(neu, (d) => { sz(d).kredite = [{ ...k, anschlussZins: 4.5, anschlussRate: 1700 }]; })).toEqual([
			'Neuer Kredit „Wohnung“: 320.000 € zu 3,5 %, Rate 1.467 € ab Juni 2027, nach der Zinsbindung 4,5 %, Rate 1.700 €',
		]);
	});

	it('nennt neue, geänderte und gelöschte private Ausgaben mit der Person', () => {
		const v = einSzenario();
		const handy = { id: 'pa', person: '1' as const, name: 'Handy', betrag: 25, rhythmus: 1 };
		expect(nach(v, (d) => { d.privat = [handy]; })).toEqual(['Neue private Ausgabe „Handy“ von Anna: 25 € monatlich']);
		const mit = structuredClone(v);
		mit.privat = [handy];
		expect(nach(mit, (d) => { d.privat![0].betrag = 30; d.privat![0].rhythmus = 3; })).toEqual(['Private Ausgabe „Handy“: 25 € → 30 €, jetzt vierteljährlich']);
		expect(nach(mit, (d) => { d.privat![0].person = '2'; })).toEqual(['Private Ausgabe „Handy“: gehört jetzt Ben']);
		expect(nach(mit, (d) => { delete d.privat; })).toEqual(['Private Ausgabe „Handy“ gelöscht']);
	});

	it('ohne Stand vorher nichts, ohne Stand nachher „Plan geleert“', () => {
		expect(aenderungen(null, plan())).toEqual([]);
		expect(aenderungen(undefined, plan())).toEqual([]);
		expect(aenderungen(plan(), null)).toEqual([{ text: 'Plan geleert', sz: null }]);
	});
});

describe('aenderungenKurz', () => {
	const a = (text: string, sz: string | null = null): Aenderung => ({ text, sz });
	it('nimmt die ersten drei und zählt den Rest', () => {
		expect(aenderungenKurz([a('a'), a('b')])).toEqual({ text: 'a; b', mehr: 0, wo: null });
		expect(aenderungenKurz([a('a'), a('b'), a('c'), a('d')])).toEqual({ text: 'a; b; c und 1 weitere Änderung', mehr: 1, wo: null });
		expect(aenderungenKurz([a('a'), a('b'), a('c'), a('d'), a('e')], 2)).toEqual({ text: 'a; b und 3 weitere Änderungen', mehr: 3, wo: null });
	});

	it('nennt ein gemeinsames Szenario nur einmal, sonst je Zeile', () => {
		expect(aenderungenKurz([a('Rendite', 'Basis'), a('Inflation', 'Basis')])).toEqual({ text: 'Rendite; Inflation', mehr: 0, wo: 'Basis' });
		expect(aenderungenKurz([a('Rendite', 'Basis'), a('Inflation', 'Teilzeit'), a('Namen')])).toEqual({ text: 'Rendite (Basis); Inflation (Teilzeit); Namen', mehr: 0, wo: null });
	});
});
