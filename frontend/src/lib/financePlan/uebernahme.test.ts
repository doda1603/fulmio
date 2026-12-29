import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { normalize, type Kredit, type Posten, type Szenario } from './model';
import { uebertragen, vorschlag, type Einheit } from './uebernahme';

/**
 * Three scenarios: "Basis" (changes are made here), "Kopie" (a copy of Basis, as "Kopie anlegen"
 * makes it, with its own name) and "Früher in Rente" from the test data, in which a lot is different.
 */
function plan() {
	const d = normalize(structuredClone(DATASET_FULL));
	const basis = d.szenarien[0];
	const frueh = d.szenarien[1];
	const kopie: Szenario = { ...structuredClone(basis), id: 'sz3', name: 'Kopie', farbe: 2 };
	return { basis, kopie, frueh };
}
const geaendert = (s: Szenario, fn: (x: Szenario) => void): Szenario => {
	const x = structuredClone(s);
	fn(x);
	return x;
};
const posten = (s: Szenario, id: string) => s.posten.find((p) => p.id === id)!;
const ohneNbsp = (s: string) => s.replaceAll('\u00a0', ' ');
/** Short form: for each part the text and for each target state and note */
const kurz = (es: Einheit[]) =>
	es.map((e) => ({ key: e.key, text: ohneNbsp(e.text), ziele: Object.fromEntries(e.ziele.map((z) => [z.id, `${z.stand}${z.hinweis ? ': ' + ohneNbsp(z.hinweis) : ''}`])) }));

describe('vorschlag', () => {
	it('meldet nichts, wenn sich nur Name, Farbe oder nichts geändert hat', () => {
		const { basis, kopie, frueh } = plan();
		expect(vorschlag(basis, geaendert(basis, (s) => { s.name = 'Neu'; s.farbe = 4; }), [kopie, frueh])).toEqual([]);
	});

	it('schlägt nur die Szenarien vor, in denen vorher dasselbe stand', () => {
		const { basis, kopie, frueh } = plan();
		const n = geaendert(basis, (s) => { posten(s, 't1').betrag = 300; });
		const es = vorschlag(basis, n, [kopie, frueh]);
		expect(kurz(es)).toEqual([{ key: 'posten:t1', text: 'Topf „Urlaub“: 250 € → 300 €', ziele: { sz3: 'gleich', sz2: 'anders: dort 200 €' } }]);
		expect(es[0].ziele.map((z) => z.vor)).toEqual([true, false]);
	});

	it('sagt, wo ein Eintrag fehlt und wo schon das Neue steht', () => {
		const { basis, kopie, frueh } = plan();
		const n = geaendert(basis, (s) => { posten(s, 'h1').betrag = 950; });
		posten(kopie, 'h1').betrag = 950;
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))[0].ziele).toEqual({ sz3: 'schon: schon so', sz2: 'fehlt: fehlt dort' });
	});

	it('zählt nur die geänderten Felder: ein anderer Beginn dort stört eine neue Miete nicht', () => {
		const { basis, frueh } = plan();
		posten(frueh, 'w1').start = '2028-01';
		const n = geaendert(basis, (s) => { posten(s, 'w1').betrag = 1500; });
		expect(kurz(vorschlag(basis, n, [frueh]))[0].ziele).toEqual({ sz2: 'gleich' });
		posten(frueh, 'w1').betrag = 1350;
		expect(kurz(vorschlag(basis, n, [frueh]))[0].ziele).toEqual({ sz2: 'anders: dort 1.350 €' });
	});

	it('beschreibt abweichende Einträge mit ihren Werten', () => {
		const { basis, kopie } = plan();
		Object.assign(posten(kopie, 'w1'), { betrag: 1350, start: '2028-03', person: '2', notiz: 'alt' });
		const n = geaendert(basis, (s) => { Object.assign(posten(s, 'w1'), { betrag: 1500, start: '2027-06', person: '1' }); });
		const z = vorschlag(basis, n, [kopie], { personName: (w) => ['Anna', 'Ben'][w - 1] })[0].ziele[0];
		expect(ohneNbsp(z.hinweis)).toBe('dort 1.350 €, ab März 2028 …');
		const n2 = geaendert(basis, (s) => { posten(s, 'w1').person = '1'; });
		expect(vorschlag(basis, n2, [kopie], { personName: (w) => ['Anna', 'Ben'][w - 1] })[0].ziele[0].hinweis).toBe('dort Ben');
	});

	it('neue Einträge: dazu, wo es sie nicht gibt; Hinweis, wo es den Namen schon gibt', () => {
		const { basis, kopie, frueh } = plan();
		const neu: Posten = { ...posten(basis, 'h1'), id: 'n1', name: 'Urlaub', konto: '', betrag: 80 };
		const n = geaendert(basis, (s) => { s.posten.push(neu); });
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))[0].ziele).toEqual({ sz3: 'gleich', sz2: 'gleich' });
		// "Netflix" already exists there, created by hand
		const nf: Posten = { ...neu, id: 'n2', name: 'Netflix', betrag: 14 };
		frueh.posten.push({ ...nf, id: 'eigen', betrag: 13 });
		const n2 = geaendert(basis, (s) => { s.posten.push(nf); });
		expect(kurz(vorschlag(basis, n2, [frueh]))[0].ziele).toEqual({ sz2: 'doppelt: dort gibt es schon „Netflix“' });
		frueh.posten.at(-1)!.betrag = 14;
		expect(kurz(vorschlag(basis, n2, [frueh]))[0].ziele).toEqual({ sz2: 'schon: schon so' });
	});

	it('gelöschte Einträge: weg, wo sie gleich sind, Hinweis, wo sie abweichen', () => {
		const { basis, kopie, frueh } = plan();
		const n = geaendert(basis, (s) => { s.posten = s.posten.filter((p) => p.id !== 't1'); });
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))).toEqual([{ key: 'posten:t1', text: 'Topf „Urlaub“ gelöscht', ziele: { sz3: 'gleich', sz2: 'anders: dort 200 €' } }]);
		const n2 = geaendert(basis, (s) => { s.posten = s.posten.filter((p) => p.id !== 'h1'); });
		expect(kurz(vorschlag(basis, n2, [frueh]))[0].ziele).toEqual({ sz2: 'schon: schon weg' });
	});

	it('erkennt von Hand angelegte Einträge am Namen, aber nie Töpfe und nie bei doppelten Namen', () => {
		const { basis, frueh } = plan();
		posten(frueh, 'w1').id = 'handarbeit';
		const n = geaendert(basis, (s) => { posten(s, 'w1').betrag = 1500; });
		expect(kurz(vorschlag(basis, n, [frueh]))[0].ziele).toEqual({ sz2: 'gleich' });
		// A second entry with the same name there: not unique
		frueh.posten.push({ ...posten(frueh, 'handarbeit'), id: 'nochmal' });
		expect(kurz(vorschlag(basis, n, [frueh]))[0].ziele).toEqual({ sz2: 'fehlt: fehlt dort' });
		// Pots are tied to bookings and are never linked by name
		const p2 = plan();
		posten(p2.frueh, 't1').id = 'anderer-topf';
		const n2 = geaendert(p2.basis, (s) => { posten(s, 't1').betrag = 300; });
		expect(kurz(vorschlag(p2.basis, n2, [p2.frueh]))[0].ziele).toEqual({ sz2: 'fehlt: fehlt dort' });
	});

	it('Grundlagen Feld für Feld, Laufzeit als ein Teil', () => {
		const { basis, kopie, frueh } = plan();
		const n = geaendert(basis, (s) => { s.grund.rendite = 5; s.grund.bisLebensende = false; s.grund.jahre = 25; });
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))).toEqual([
			{ key: 'grund:jahre+bisLebensende', text: 'Zeitraum: bis Lebensende → 25 Jahre', ziele: { sz3: 'gleich', sz2: 'anders: dort 12 Jahre' } },
			{ key: 'grund:rendite', text: 'Rendite: 3 % → 5 %', ziele: { sz3: 'gleich', sz2: 'anders: dort 4 %' } },
		]);
	});

	it('Monat für Monat: jeder Wert eines Monats einzeln', () => {
		const { basis, kopie, frueh } = plan();
		kopie.monate['2027-04'].notiz = 'Zahnarzt und Brille';
		const n = geaendert(basis, (s) => { s.monate['2027-04'].korrektur = -500; s.monate['2027-04'].notiz = 'Zahnarzt, teurer'; });
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))).toEqual([
			{ key: 'monat:2027-04:korrektur', text: 'Korrektur April 2027: −500 €', ziele: { sz3: 'gleich', sz2: 'anders: dort keine Korrektur' } },
			{ key: 'monat:2027-04:notiz', text: 'Notiz im April 2027 geändert', ziele: { sz3: 'anders: dort „Zahnarzt und Brille“', sz2: 'anders: dort ohne Notiz' } },
		]);
	});

	it('Ruhestand je Person und Feld', () => {
		const { basis, kopie, frueh } = plan();
		const n = geaendert(basis, (s) => { s.rente.alter[0] = 66; });
		expect(kurz(vorschlag(basis, n, [kopie, frueh], { personName: (w) => ['Anna', 'Ben'][w - 1] }))).toEqual([
			{ key: 'rente:alter.0', text: 'Rentenalter Anna: 65 → 66', ziele: { sz3: 'gleich', sz2: 'anders: dort mit 61' } },
		]);
	});

	it('gesetzliche Rente je Person, fehlt zählt wie aus', () => {
		const { basis, kopie, frueh } = plan();
		const n = geaendert(basis, (s) => { s.rente.gesetzlich = [true, false]; s.rente.erreicht = [900, 0]; });
		frueh.rente.lang45 = [false, true]; // something else is set there, so the list exists there
		expect(kurz(vorschlag(basis, n, [kopie, frueh], { personName: (w) => ['Anna', 'Ben'][w - 1] }))).toEqual([
			{ key: 'rente:gesetzlich.0', text: 'Rente Anna: gesetzlich, mit Abschlägen und Zuschlägen', ziele: { sz3: 'gleich', sz2: 'gleich' } },
			{ key: 'rente:erreicht.0', text: 'Schon erreichte Rente Anna: keine Angabe → 900 €', ziele: { sz3: 'gleich', sz2: 'gleich' } },
		]);
	});

	it('Steuern und Depot: Einschalten als Ganzes, danach Feld für Feld', () => {
		const { basis, kopie } = plan();
		const an = geaendert(basis, (s) => { s.steuer = { satz: 26.375, frei: 2000, teilfrei: 30 }; });
		expect(kurz(vorschlag(basis, an, [kopie]))).toEqual([{ key: 'steuer', text: 'Steuern auf Zinsen und Gewinne eingerechnet: 26,375 %, Freibetrag 2.000 € im Jahr', ziele: { sz3: 'gleich' } }]);
		const mitSteuer = structuredClone(an);
		const satz = geaendert(mitSteuer, (s) => { s.steuer!.satz = 27.995; });
		expect(kurz(vorschlag(mitSteuer, satz, [kopie]))[0]).toEqual({ key: 'steuer:satz', text: 'Steuersatz auf Zinsen und Gewinne: 26,375 % → 27,995 %', ziele: { sz3: 'fehlt: dort ohne Steuern' } });
	});
});

describe('uebertragen', () => {
	it('überträgt nur die geänderten Felder, der Rest bleibt dort, wie er ist', () => {
		const { basis, frueh } = plan();
		posten(frueh, 'w1').start = '2028-01';
		const n = geaendert(basis, (s) => { posten(s, 'w1').betrag = 1500; });
		uebertragen(frueh, basis, n);
		expect(posten(frueh, 'w1')).toMatchObject({ betrag: 1500, start: '2028-01' });
	});

	it('überschreibt Abweichendes, wenn man es auswählt', () => {
		const { basis, frueh } = plan();
		const n = geaendert(basis, (s) => { posten(s, 't1').betrag = 300; s.grund.rendite = 5; });
		uebertragen(frueh, basis, n);
		expect(posten(frueh, 't1').betrag).toBe(300);
		expect(frueh.grund.rendite).toBe(5);
		expect(frueh.grund.jahre).toBe(12); // not changed, stays
	});

	it('nimmt nur die gewählten Teile', () => {
		const { basis, kopie } = plan();
		const n = geaendert(basis, (s) => { posten(s, 't1').betrag = 300; s.grund.rendite = 5; });
		uebertragen(kopie, basis, n, ['grund:rendite']);
		expect(posten(kopie, 't1').betrag).toBe(250);
		expect(kopie.grund.rendite).toBe(5);
	});

	it('setzt neue Einträge hinter ihren Vorgänger und löscht, was hier gelöscht wurde', () => {
		const { basis, frueh } = plan();
		const neu: Posten = { ...posten(basis, 'w1'), id: 'n1', name: 'Strom', betrag: 90 };
		const n = geaendert(basis, (s) => {
			s.posten.splice(s.posten.findIndex((p) => p.id === 'w1') + 1, 0, neu);
			s.posten = s.posten.filter((p) => p.id !== 'g1');
		});
		uebertragen(frueh, basis, n);
		expect(frueh.posten.map((p) => p.id)).toEqual(['w1', 'n1', 't1']);
	});

	it('verknüpft einen von Hand angelegten Eintrag über den Namen', () => {
		const { basis, frueh } = plan();
		posten(frueh, 'w1').id = 'handarbeit';
		posten(frueh, 'handarbeit').notiz = 'eigene Notiz';
		const n = geaendert(basis, (s) => { posten(s, 'w1').betrag = 1500; });
		uebertragen(frueh, basis, n);
		expect(frueh.posten.filter((p) => p.name === 'Warmmiete')).toEqual([expect.objectContaining({ id: 'w1', betrag: 1500, notiz: 'eigene Notiz' })]);
	});

	it('gleicht einen neuen Eintrag an, den es dort unter dem Namen schon gibt, statt ihn doppelt anzulegen', () => {
		const { basis, frueh } = plan();
		const nf: Posten = { ...posten(basis, 'h1'), id: 'n2', name: 'Netflix', betrag: 14 };
		frueh.posten.push({ ...nf, id: 'eigen', betrag: 13 });
		const n = geaendert(basis, (s) => { s.posten.push(nf); });
		uebertragen(frueh, basis, n);
		expect(frueh.posten.filter((p) => p.name === 'Netflix')).toEqual([nf]);
	});

	it('Monatswerte: setzt nur das Feld und räumt leere Monate weg', () => {
		const { basis, kopie } = plan();
		kopie.monate['2027-04'].notiz = 'eigene Notiz';
		const n = geaendert(basis, (s) => { s.monate['2027-04'].korrektur = -500; delete s.monate['2029-11']; });
		uebertragen(kopie, basis, n);
		expect(kopie.monate).toEqual({ '2027-04': { korrektur: -500, notiz: 'eigene Notiz' } });
	});

	it('Anschlussfinanzierung eines Kredits: Feld für Feld, mit dem Wert von dort im Hinweis', () => {
		const { basis, kopie, frueh } = plan();
		const k: Kredit = { id: 'k1', name: 'Wohnung', betrag: 300000, zins: 3.5, rate: 1400, start: '2027-06', aufsKonto: false, sonder: 0, zinsbindung: '2037-05', konto: '', notiz: '', aktiv: true };
		basis.kredite = [structuredClone(k)];
		kopie.kredite = [structuredClone(k)];
		frueh.kredite = [{ ...structuredClone(k), anschlussZins: 6 }];
		const n = geaendert(basis, (s) => { s.kredite![0].anschlussZins = 4.5; });
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))).toEqual([
			{ key: 'kredite:k1', text: 'Kredit „Wohnung“: nach der Zinsbindung 4,5 %', ziele: { sz3: 'gleich', sz2: 'anders: dort Zins danach 6 %' } },
		]);
		uebertragen(kopie, basis, n);
		expect(kopie.kredite![0]).toEqual({ ...k, anschlussZins: 4.5 });
	});

	it('Vermögenswerte: neu angelegt kommen sie dazu, ein geänderter Verkauf Feld für Feld', () => {
		const { basis, kopie, frueh } = plan();
		const w = { id: 'w1', name: 'Wohnung', wert: 400000, monat: '2027-06', steigerung: 2, notiz: '', aktiv: true };
		const n = geaendert(basis, (s) => { s.werte = [structuredClone(w)]; });
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))).toEqual([
			{ key: 'werte:w1', text: 'Neuer Vermögenswert „Wohnung“: 400.000 € im Juni 2027, 2 % pro Jahr', ziele: { sz3: 'gleich', sz2: 'gleich' } },
		]);
		uebertragen(kopie, basis, n);
		expect(kopie.werte).toEqual([w]);
		frueh.werte = [{ ...structuredClone(w), verkauf: '2050-01', kosten: 5 }];
		const n2 = geaendert(n, (s) => { Object.assign(s.werte![0], { verkauf: '2045-06', kosten: 6 }); });
		expect(kurz(vorschlag(n, n2, [kopie, frueh]))[0].ziele).toEqual({ sz3: 'gleich', sz2: 'anders: dort Verkauf im Januar 2050, Kosten 5 %' });
	});

	it('legt Kredite, Steuern und ein Depot an, wo es sie noch nicht gibt, und entfernt sie wieder', () => {
		const { basis, frueh } = plan();
		expect(frueh.kredite).toBeUndefined();
		const k: Kredit = { id: 'k1', name: 'Auto', betrag: 20000, zins: 4, rate: 400, start: '2027-06', aufsKonto: false, sonder: 0, zinsbindung: null, konto: 'Fixkostenkonto', notiz: '', aktiv: true };
		const n = geaendert(basis, (s) => {
			s.kredite = [k];
			s.steuer = { satz: 26.375, frei: 2000, teilfrei: 30 };
			s.depot = { start: 5000, rendite: 6, plaene: [{ id: 'd1', von: '2027-01', bis: null, anteil: 25 }] };
		});
		uebertragen(frueh, basis, n);
		expect(frueh.kredite).toEqual([k]);
		expect(frueh.steuer).toEqual(n.steuer);
		expect(frueh.depot).toEqual(n.depot);
		const ohne = geaendert(n, (s) => { delete s.steuer; delete s.depot; s.kredite = []; });
		uebertragen(frueh, n, ohne);
		expect(frueh.steuer).toBeUndefined();
		expect(frueh.depot).toBeUndefined();
		expect(frueh.kredite).toEqual([]);
	});

	it('ein neuer Zeitraum fürs Depot bringt das Depot mit, wo es keins gibt', () => {
		const { basis, kopie, frueh } = plan();
		const mit = geaendert(basis, (s) => { s.depot = { start: 5000, rendite: 6, plaene: [{ id: 'd1', von: '2027-01', bis: null, anteil: 25 }] }; });
		kopie.depot = structuredClone(mit.depot);
		const n = geaendert(mit, (s) => { s.depot!.plaene.push({ id: 'd2', von: '2030-01', bis: null, anteil: 50 }); });
		expect(kurz(vorschlag(mit, n, [kopie, frueh]))[0].ziele).toEqual({ sz3: 'gleich', sz2: 'fehlt: dort ohne Depot' });
		uebertragen(kopie, mit, n);
		uebertragen(frueh, mit, n);
		expect(kopie.depot!.plaene.map((p) => p.id)).toEqual(['d1', 'd2']);
		expect(frueh.depot).toEqual(n.depot);
	});

	it('Ruhestand: Feld je Person', () => {
		const { basis, frueh } = plan();
		const n = geaendert(basis, (s) => { s.rente.netto[1] = 1800; });
		uebertragen(frueh, basis, n);
		expect(frueh.rente).toEqual({ alter: [61, 63], netto: [1200, 1800], ausgaben: null, rendite: null, reserve: 0 });
	});

	it('Schwankung des Depots: als eigener Teil, der Vorschlag steht im Hinweis', () => {
		const { basis, kopie } = plan();
		basis.depot = { start: 5000, rendite: 5, plaene: [] };
		kopie.depot = { start: 5000, rendite: 5, plaene: [], schwankung: 12 };
		const n = geaendert(basis, (s) => { s.depot!.schwankung = 8; });
		expect(kurz(vorschlag(basis, n, [kopie]))).toEqual([
			{ key: 'depot:schwankung', text: 'Depot, Schwankung pro Jahr: 15 % → 8 %', ziele: { sz3: 'anders: dort Schwankung 12 %' } },
		]);
		const zurueck = geaendert(kopie, (s) => { delete s.depot!.schwankung; });
		expect(kurz(vorschlag(kopie, zurueck, [basis]))[0].ziele).toEqual({ sz1: 'schon: schon so' });
	});

	it('„Sparkonto nicht antasten“: als eigener Teil, Ausschalten entfernt das Feld dort', () => {
		const { basis, kopie } = plan();
		const depot = { start: 5000, rendite: 5, plaene: [] };
		basis.depot = structuredClone(depot);
		kopie.depot = structuredClone(depot);
		const an = geaendert(basis, (s) => { s.depot!.halten = true; });
		expect(kurz(vorschlag(basis, an, [kopie]))).toEqual([
			{ key: 'depot:halten', text: 'Sparkonto wird nicht angetastet, Fehlendes kommt aus dem Depot', ziele: { sz3: 'gleich' } },
		]);
		uebertragen(kopie, basis, an);
		expect(kopie.depot!.halten).toBe(true);
		const aus = geaendert(an, (s) => { delete s.depot!.halten; });
		uebertragen(kopie, an, aus);
		expect(kopie.depot).toEqual(depot);
	});

	it('Notgroschen im Depot: vorgeschlagen, wo das Depot gleich ist, Entfernen entfernt ihn dort', () => {
		const { basis, kopie, frueh } = plan();
		const depot = { start: 5000, rendite: 5, plaene: [] };
		basis.depot = structuredClone(depot);
		kopie.depot = structuredClone(depot);
		const n = geaendert(basis, (s) => { s.depot!.notgroschen = 12000; });
		expect(kurz(vorschlag(basis, n, [kopie, frueh]))).toEqual([
			{ key: 'depot:notgroschen', text: 'Notgroschen auf dem Sparkonto: keiner → 12.000 €', ziele: { sz3: 'gleich', sz2: 'fehlt: dort ohne Depot' } },
		]);
		uebertragen(kopie, basis, n);
		expect(kopie.depot!.notgroschen).toBe(12000);
		const weg = geaendert(n, (s) => { delete s.depot!.notgroschen; });
		uebertragen(kopie, n, weg);
		expect(kopie.depot).toEqual(depot);
	});

	it('Ruhestand: gesetzliche Rente als ganze Liste, Ausschalten entfernt sie', () => {
		const { basis, frueh } = plan();
		const an = geaendert(basis, (s) => { s.rente.gesetzlich = [false, true]; });
		uebertragen(frueh, basis, an);
		expect(frueh.rente.gesetzlich).toEqual([false, true]);
		const aus = geaendert(an, (s) => { delete s.rente.gesetzlich; });
		uebertragen(frueh, an, aus);
		expect(frueh.rente).not.toHaveProperty('gesetzlich');
	});

	it('nach dem Übertragen ist alles „schon so“', () => {
		const { basis, kopie, frueh } = plan();
		const n = geaendert(basis, (s) => {
			posten(s, 't1').betrag = 300;
			s.posten.push({ ...posten(s, 'h1'), id: 'n1', name: 'Strom' });
			s.etappen = s.etappen.filter((e) => e.id !== 'z2');
			s.grund.inflation = 2.2;
			s.monate['2030-01'] = { korrektur: 100, notiz: 'Bonus' };
			s.rente.reserve = 20000;
		});
		for (const z of [kopie, frueh]) uebertragen(z, basis, n);
		for (const e of vorschlag(basis, n, [kopie, frueh])) for (const z of e.ziele) expect([e.key, z.stand]).toEqual([e.key, 'schon']);
	});
});
