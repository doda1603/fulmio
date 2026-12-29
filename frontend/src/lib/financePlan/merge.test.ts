import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { gleich, gleicherInhalt, konfliktSatz, mergePlan, mitSzenario, undoNachziehen } from './merge';
import { normalize, type FinanzDaten, type Kredit, type Posten } from './model';

/** A fresh plan with two scenarios, pots, bookings and retirement */
const plan = (): FinanzDaten => normalize(structuredClone(DATASET_FULL));
const sz = (d: FinanzDaten, id = 'sz1') => d.szenarien.find((s) => s.id === id)!;
const posten = (d: FinanzDaten, id: string, szId = 'sz1') => sz(d, szId).posten.find((p) => p.id === id);
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const neuerPosten = (id: string, name: string): Posten => ({
	id, art: 'ausgabe', name, betrag: 10, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false,
	kategorie: '', konto: '', person: '', notiz: '', aktiv: true,
});

const neuerKredit = (id: string, name: string): Kredit => ({
	id, name, betrag: 100000, zins: 3, rate: 600, start: '2027-06', aufsKonto: false, sonder: 0, zinsbindung: null, konto: '', notiz: '', aktiv: true,
});

/** base, then two independent changes on top */
function drei(lokal: (d: FinanzDaten) => void, drueben: (d: FinanzDaten) => void) {
	const base = plan(),
		local = plan(),
		remote = plan();
	lokal(local);
	drueben(remote);
	return { base, local, remote, m: mergePlan(base, local, remote) };
}

describe('gleich', () => {
	it('vergleicht Inhalt, nicht Reihenfolge der Schlüssel', () => {
		expect(gleich({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
		expect(gleich({ a: 1, x: undefined }, { a: 1 })).toBe(true);
		expect(gleich([1, 2], [2, 1])).toBe(false);
		expect(gleich({ a: null }, { a: 0 })).toBe(false);
		expect(gleich({}, { constructor: 1 })).toBe(false);
	});
});

describe('mergePlan', () => {
	it('nimmt den Stand von drüben, wenn hier nichts geändert ist', () => {
		const { m } = drei(() => {}, (d) => { posten(d, 'w1')!.betrag = 1500; });
		expect(posten(m.data!, 'w1')!.betrag).toBe(1500);
		expect(m.fremd).toBe(true);
		expect(m.konflikte).toEqual([]);
	});

	it('behält den eigenen Stand, wenn drüben nichts geändert ist', () => {
		const { m } = drei((d) => { posten(d, 'w1')!.betrag = 1500; }, () => {});
		expect(posten(m.data!, 'w1')!.betrag).toBe(1500);
		expect(m.fremd).toBe(false);
	});

	it('behält Änderungen an verschiedenen Posten von beiden Seiten', () => {
		// Ben changes the rent, Anna the household at the same time: before, the newer version simply won
		const { m } = drei(
			(d) => { posten(d, 'h1')!.betrag = 950; },
			(d) => { posten(d, 'w1')!.betrag = 1500; },
		);
		expect(posten(m.data!, 'h1')!.betrag).toBe(950);
		expect(posten(m.data!, 'w1')!.betrag).toBe(1500);
		expect(m.konflikte).toEqual([]);
	});

	it('führt verschiedene Felder desselben Postens zusammen', () => {
		const { m } = drei(
			(d) => { posten(d, 'w1')!.name = 'Miete warm'; },
			(d) => { posten(d, 'w1')!.betrag = 1500; },
		);
		expect(posten(m.data!, 'w1')).toMatchObject({ name: 'Miete warm', betrag: 1500 });
		expect(m.konflikte).toEqual([]);
	});

	it('lässt bei demselben Feld die Eingabe von diesem Gerät gelten und meldet es', () => {
		const { m } = drei(
			(d) => { posten(d, 'w1')!.betrag = 1450; },
			(d) => { posten(d, 'w1')!.betrag = 1500; },
		);
		expect(posten(m.data!, 'w1')!.betrag).toBe(1450);
		expect(m.konflikte).toEqual([{ art: 'feld', wo: '„Warmmiete“' }]);
	});

	it('nimmt neue Posten von beiden Seiten auf, den von drüben hinter seinem Vorgänger', () => {
		const { m } = drei(
			(d) => { sz(d).posten.push(neuerPosten('hier', 'Neu hier')); },
			(d) => { sz(d).posten.splice(4, 0, neuerPosten('dort', 'Neu dort')); }, // after h1
		);
		const liste = ids(sz(m.data!).posten);
		expect(liste.indexOf('dort')).toBe(liste.indexOf('h1') + 1);
		expect(liste[liste.length - 1]).toBe('hier');
	});

	it('löscht, was eine Seite gelöscht und die andere nicht angefasst hat', () => {
		const { m } = drei(
			(d) => { sz(d).posten = sz(d).posten.filter((p) => p.id !== 'p1'); },
			(d) => { sz(d).etappen = sz(d).etappen.filter((e) => e.id !== 'z2'); },
		);
		expect(posten(m.data!, 'p1')).toBeUndefined();
		expect(ids(sz(m.data!).etappen)).toEqual(['z1', 'z3']);
		expect(m.konflikte).toEqual([]);
	});

	it('behält, was hier gelöscht und drüben geändert wurde, an seiner Stelle', () => {
		const { m } = drei(
			(d) => { sz(d).posten = sz(d).posten.filter((p) => p.id !== 'h1'); },
			(d) => { posten(d, 'h1')!.betrag = 1000; },
		);
		expect(posten(m.data!, 'h1')!.betrag).toBe(1000);
		expect(ids(sz(m.data!).posten).indexOf('h1')).toBe(3);
		expect(m.konflikte).toEqual([{ art: 'geloescht', wo: '„Haushalt“' }]);
	});

	it('behält, was hier geändert und drüben gelöscht wurde', () => {
		const { m } = drei(
			(d) => { posten(d, 'h1')!.betrag = 1000; },
			(d) => { sz(d).posten = sz(d).posten.filter((p) => p.id !== 'h1'); },
		);
		expect(posten(m.data!, 'h1')!.betrag).toBe(1000);
		expect(m.konflikte).toEqual([{ art: 'geloescht', wo: '„Haushalt“' }]);
	});

	it('führt Grundlagen, Ist-Stände und Monatswerte Feld für Feld zusammen', () => {
		const { m } = drei(
			(d) => {
				sz(d).grund.rendite = 5;
				d.ist['2027-09'] = 17000;
				sz(d).monate['2027-04'].notiz = 'Zahnarzt Anna';
			},
			(d) => {
				sz(d).grund.inflation = 3;
				d.ist['2027-10'] = 18000;
				delete d.ist['2027-03'];
				sz(d).monate['2027-05'] = { korrektur: 100, notiz: '' };
			},
		);
		expect(sz(m.data!).grund).toMatchObject({ rendite: 5, inflation: 3 });
		expect(m.data!.ist).toEqual({ '2027-08': 15500.5, '2027-09': 17000, '2027-10': 18000 });
		expect(sz(m.data!).monate['2027-04']).toEqual({ korrektur: -300, notiz: 'Zahnarzt Anna' });
		expect(sz(m.data!).monate['2027-05']).toEqual({ korrektur: 100, notiz: '' });
		expect(m.konflikte).toEqual([]);
	});

	it('benennt Konflikte in Grundlagen, Szenarien, Buchungen und beim Ruhestand', () => {
		const { m } = drei(
			(d) => {
				sz(d).grund.rendite = 5;
				sz(d, 'sz2').name = 'Früh A';
				d.ruecklagen.buchungen[0].betrag = 1900;
				d.rente!.personen[1].bis = 90;
			},
			(d) => {
				sz(d).grund.rendite = 4;
				sz(d, 'sz2').name = 'Früh B';
				d.ruecklagen.buchungen[0].betrag = 2000;
				d.rente!.personen[1].bis = 95;
			},
		);
		expect(m.konflikte.map((k) => k.wo)).toEqual(['Grundlagen', 'Szenario „Früh A“', '„Urlaub Italien“', 'Ruhestand']);
		expect(sz(m.data!).grund.rendite).toBe(5);
	});

	it('nimmt Kredite von beiden Seiten auf und meldet Konflikte mit ihrem Namen', () => {
		const { m } = drei(
			(d) => { sz(d).kredite = [neuerKredit('k1', 'Wohnung')]; },
			(d) => { sz(d).kredite = [neuerKredit('k2', 'Auto')]; },
		);
		expect(ids(sz(m.data!).kredite!).sort()).toEqual(['k1', 'k2']);
		expect(m.konflikte).toEqual([]);

		const base = plan();
		sz(base).kredite = [neuerKredit('k1', 'Wohnung')];
		const local = structuredClone(base), remote = structuredClone(base);
		sz(local).kredite![0].rate = 700;
		sz(remote).kredite![0].rate = 800;
		sz(remote).kredite![0].sonder = 2000;
		const m2 = mergePlan(base, local, remote);
		expect(sz(m2.data!).kredite![0]).toMatchObject({ rate: 700, sonder: 2000 });
		expect(m2.konflikte.map((k) => k.wo)).toEqual(['Kredit „Wohnung“']);
	});

	it('führt Depot-Zeiträume per ID und Ist-Stände des Depots je Monat zusammen', () => {
		const base = plan();
		sz(base).depot = { start: 1000, rendite: 5, plaene: [{ id: 'p1', von: '2027-01', bis: null, anteil: 25 }] };
		const local = structuredClone(base), remote = structuredClone(base);
		sz(local).depot!.plaene.push({ id: 'p2', von: '2028-01', bis: null, anteil: 30 });
		local.istDepot = { '2027-03': 1800 };
		sz(remote).depot!.rendite = 6;
		sz(remote).depot!.plaene[0].bis = '2027-12';
		remote.istDepot = { '2027-04': 2100 };
		const m = mergePlan(base, local, remote);
		expect(sz(m.data!).depot).toMatchObject({ start: 1000, rendite: 6, plaene: [{ id: 'p1', bis: '2027-12' }, { id: 'p2' }] });
		expect(m.data!.istDepot).toEqual({ '2027-03': 1800, '2027-04': 2100 });
		expect(m.konflikte).toEqual([]);

		const l2 = structuredClone(base), r2 = structuredClone(base);
		sz(l2).depot!.plaene[0].anteil = 20;
		sz(r2).depot!.plaene[0].anteil = 40;
		expect(mergePlan(base, l2, r2).konflikte.map((k) => k.wo)).toEqual(['ein Zeitraum fürs Depot']);
	});

	it('führt Namen und Angaben je Person einzeln zusammen', () => {
		const { m } = drei(
			(d) => { d.personen = ['Anne', 'Ben']; d.rente!.personen[0].bis = 90; sz(d).rente.netto[0] = 1500; },
			(d) => { d.personen = ['Anna', 'Benedikt']; d.rente!.personen[1].geburt = '1983-11'; sz(d).rente.alter[1] = 66; },
		);
		expect(m.data!.personen).toEqual(['Anne', 'Benedikt']);
		expect(m.data!.rente!.personen).toEqual([{ geburt: '1980-05', bis: 90 }, { geburt: '1983-11', bis: 92 }]);
		expect(sz(m.data!).rente).toMatchObject({ netto: [1500, 1700], alter: [65, 66] });
		expect(m.konflikte).toEqual([]);
	});

	it('behält das Szenario dieses Geräts, ein Wechsel ist keine Änderung', () => {
		const { m } = drei((d) => { d.aktivesSzenario = 'sz2'; }, (d) => { d.aktivesSzenario = 'sz1'; d.geaendert = '2026-12-16T09:00:00.000Z'; });
		expect(m.data!.aktivesSzenario).toBe('sz2');
		expect(m.fremd).toBe(false);
		expect(m.konflikte).toEqual([]);
		expect(m.data!.geaendert).toBe('2026-12-16T09:00:00.000Z');
	});

	it('fällt auf das Szenario von drüben zurück, wenn das eigene dort gelöscht wurde', () => {
		const { m } = drei((d) => { d.aktivesSzenario = 'sz2'; }, (d) => { d.szenarien = [sz(d)]; d.aktivesSzenario = 'sz1'; });
		expect(ids(m.data!.szenarien)).toEqual(['sz1']);
		expect(m.data!.aktivesSzenario).toBe('sz1');
	});

	it('übernimmt einen drüben geleerten Plan nur, wenn hier nichts geändert ist', () => {
		const base = plan();
		expect(mergePlan(base, plan(), null).data).toBeNull();
		const local = plan();
		posten(local, 'w1')!.betrag = 1500;
		const m = mergePlan(base, local, null);
		expect(posten(m.data!, 'w1')!.betrag).toBe(1500);
		expect(m.konflikte).toEqual([{ art: 'geloescht', wo: 'der Plan' }]);
	});

	it('nimmt den Stand von drüben, wenn es hier noch keinen gibt', () => {
		const m = mergePlan(null, null, plan());
		expect(ids(m.data!.szenarien)).toEqual(['sz1', 'sz2']);
	});

	it('vereinigt ohne gemeinsamen Stand, ohne etwas zu verlieren', () => {
		// local copy from before merging existed: without a base
		const local = plan(),
			remote = plan();
		posten(local, 'w1')!.betrag = 1450;
		sz(local).posten.push(neuerPosten('hier', 'Neu hier'));
		posten(remote, 'w1')!.betrag = 1500;
		sz(remote).posten = sz(remote).posten.filter((p) => p.id !== 'p1');
		sz(remote).posten.push(neuerPosten('dort', 'Neu dort'));
		const m = mergePlan(undefined, local, remote);
		expect(posten(m.data!, 'w1')!.betrag).toBe(1450);
		expect(posten(m.data!, 'hier')).toBeDefined();
		expect(posten(m.data!, 'dort')).toBeDefined();
		expect(posten(m.data!, 'p1')).toBeDefined(); // without a base a deletion cannot be detected
		expect(m.fremd).toBe(true);
	});

	it('behält bei zu vielen Szenarien die von diesem Gerät', () => {
		const { m } = drei(
			(d) => { for (const n of [3, 4, 5, 6, 7, 8]) d.szenarien.push({ ...structuredClone(sz(d)), id: `h${n}`, name: `Hier ${n}`, farbe: n - 1 }); },
			(d) => { d.szenarien.push({ ...structuredClone(sz(d)), id: 'd3', name: 'Dort 3', farbe: 2 }); },
		);
		expect(ids(m.data!.szenarien)).toEqual(['sz1', 'sz2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8']);
		expect(m.konflikte).toEqual([{ art: 'zuviel', wo: 'Szenario „Dort 3“' }]);
	});

	it('setzt Änderungen von drüben nicht zurück, wenn der gespeicherte Stand nicht normalisiert ist', () => {
		// Sample data is saved without account, person and "wie Inflation", this device has normalized it
		const roh = structuredClone(DATASET_FULL) as unknown as { szenarien: { posten: Record<string, unknown>[] }[] };
		for (const p of roh.szenarien[0].posten) {
			delete p.konto;
			delete p.person;
			delete p.wieInflation;
		}
		const local = normalize(structuredClone(roh));
		const remote = structuredClone(roh);
		Object.assign(remote.szenarien[0].posten.find((p) => p.id === 'w1')!, { konto: 'Fixkostenkonto', wieInflation: true, betrag: 1500 });
		const m = mergePlan(roh, local, remote);
		expect(posten(m.data!, 'w1')).toMatchObject({ konto: 'Fixkostenkonto', wieInflation: true, betrag: 1500 });
		expect(m.konflikte).toEqual([]);
	});

	it('wirft nicht, wenn jede Seite ein anderes Szenario löscht, und behält dabei alles von drüben', () => {
		const { m } = drei(
			(d) => { d.szenarien = d.szenarien.filter((s) => s.id !== 'sz2'); },
			(d) => { d.szenarien = d.szenarien.filter((s) => s.id !== 'sz1'); d.ist['2027-05'] = 11111; },
		);
		expect(ids(m.data!.szenarien)).toEqual(['sz1']);
		expect(m.data!.ist['2027-05']).toBe(11111);
		expect(m.konflikte).toEqual([{ art: 'geloescht', wo: 'Szenario „Basis“' }]);
	});

	it('nimmt bei beidseitig neu Angelegtem den echten Wert statt des Leerwerts von hier', () => {
		const base = plan();
		delete base.personen; // no names set yet
		const local = structuredClone(base),
			remote = structuredClone(base);
		sz(local).monate['2031-01'] = { korrektur: 200, notiz: '' };
		local.personen = ['Anna', 'Person 2']; // the dialog always writes both names
		sz(local).depot = { start: 0, rendite: 5, plaene: [{ id: 'ph', von: '2027-01', bis: null, anteil: 20 }] };
		sz(remote).monate['2031-01'] = { korrektur: 0, notiz: 'Urlaub' };
		remote.personen = ['Person 1', 'Ben'];
		sz(remote).depot = { start: 25000, rendite: 6, plaene: [{ id: 'pd', von: '2028-01', bis: null, anteil: 50 }] };
		const m = mergePlan(base, local, remote);
		expect(sz(m.data!).monate['2031-01']).toEqual({ korrektur: 200, notiz: 'Urlaub' });
		expect(m.data!.personen).toEqual(['Anna', 'Ben']);
		expect(sz(m.data!).depot).toMatchObject({ start: 25000, rendite: 5 }); // return on both sides: the one from here
		expect(ids(sz(m.data!).depot!.plaene).sort()).toEqual(['pd', 'ph']);
		expect(m.konflikte).toEqual([{ art: 'feld', wo: 'Depot' }]);
	});

	it('führt den Ruhestand zusammen, wenn beide Seiten ihn zum ersten Mal einrichten', () => {
		const base = plan();
		delete (base as Partial<FinanzDaten>).rente;
		const local = structuredClone(base),
			remote = structuredClone(base);
		local.rente = { personen: [{ geburt: '1980-05', bis: 90 }, { geburt: null, bis: 90 }] };
		remote.rente = { personen: [{ geburt: null, bis: 90 }, { geburt: '1983-10', bis: 92 }] };
		const m = mergePlan(base, local, remote);
		expect(m.data!.rente!.personen).toEqual([{ geburt: '1980-05', bis: 90 }, { geburt: '1983-10', bis: 92 }]);
		expect(m.konflikte).toEqual([]);
	});

	it('eine auf 0 gesetzte Korrektur bleibt 0, auch wenn drüben die Notiz des Monats geändert wurde', () => {
		const { m } = drei(
			(d) => { delete sz(d).monate['2029-11']; }, // correction 750 → 0 without a note: the entry is dropped
			(d) => { sz(d).monate['2029-11'].notiz = 'Bonus'; },
		);
		expect(sz(m.data!).monate['2029-11']).toEqual({ korrektur: 0, notiz: 'Bonus' });
		expect(m.konflikte).toEqual([]);
	});

	it('ein gelöschter letzter Depot-Ist-Stand kommt nicht zurück, wenn drüben ein neuer dazukommt', () => {
		const base = plan();
		base.istDepot = { '2027-03': 4000 };
		const local = structuredClone(base),
			remote = structuredClone(base);
		delete local.istDepot;
		remote.istDepot!['2027-04'] = 4200;
		const m = mergePlan(base, local, remote);
		expect(m.data!.istDepot).toEqual({ '2027-04': 4200 });
	});

	it('nimmt private Ausgaben von beiden Seiten auf und lässt eine geleerte Liste weg', () => {
		const handy = { id: 'pa', person: '1' as const, name: 'Handy', betrag: 25, rhythmus: 1 };
		const gym = { id: 'pb', person: '2' as const, name: 'Fitnessstudio', betrag: 35, rhythmus: 1 };
		const { m } = drei((d) => { d.privat = [handy]; }, (d) => { d.privat = [gym]; });
		expect(m.data!.privat).toEqual([gym, handy]);
		expect(m.konflikte).toEqual([]);

		const base = plan();
		base.privat = [handy];
		const local = structuredClone(base),
			remote = structuredClone(base);
		delete local.privat; // the last one deleted here, nothing changed on the other device
		remote.ist['2027-05'] = 12345;
		const m2 = mergePlan(base, local, remote);
		expect(m2.data!.privat).toBeUndefined();
		expect(m2.data!.ist['2027-05']).toBe(12345);

		local.privat = [{ ...handy, betrag: 30 }];
		remote.privat = [];
		expect(konfliktSatz(mergePlan(base, local, remote).konflikte)).toContain('private Ausgabe „Handy“');
	});

	it('führt die Angaben zur gesetzlichen Rente je Person zusammen, Fehlen heißt aus', () => {
		const base = plan();
		sz(base).rente = { ...sz(base).rente, gesetzlich: [true, false], erreicht: [900, 0] };
		const local = structuredClone(base),
			remote = structuredClone(base);
		delete sz(local).rente.gesetzlich; // off for person 1 here (the field is then dropped)
		sz(remote).rente.gesetzlich = [true, true]; // on for person 2 on the other device
		sz(remote).rente.lang45 = [false, true];
		const m = mergePlan(base, local, remote);
		expect(sz(m.data!).rente).toMatchObject({ gesetzlich: [false, true], erreicht: [900, 0], lang45: [false, true] });
		expect(m.konflikte).toEqual([]);

		// Both switch off: the field is missing again, instead of [false, false]
		delete sz(remote).rente.gesetzlich;
		delete sz(remote).rente.lang45;
		expect(sz(mergePlan(base, local, remote).data!).rente).not.toHaveProperty('gesetzlich');
	});

	it('nimmt Vermögenswerte von beiden Seiten auf und führt sie Feld für Feld zusammen', () => {
		const wohnung = { id: 'w1', name: 'Wohnung', wert: 400000, monat: '2027-06', steigerung: 2, notiz: '', aktiv: true };
		const auto = { id: 'w2', name: 'Auto', wert: 30000, monat: '2027-01', steigerung: -15, notiz: '', aktiv: true };
		const { m } = drei((d) => { sz(d).werte = [wohnung]; }, (d) => { sz(d).werte = [auto]; });
		expect(sz(m.data!).werte!.map((w) => w.id).sort()).toEqual(['w1', 'w2']);
		expect(m.konflikte).toEqual([]);

		const base = plan();
		sz(base).werte = [structuredClone(wohnung)];
		const local = structuredClone(base),
			remote = structuredClone(base);
		Object.assign(sz(local).werte![0], { verkauf: '2045-06', kosten: 6 });
		sz(remote).werte![0].steigerung = 1.5;
		expect(sz(mergePlan(base, local, remote).data!).werte![0]).toMatchObject({ verkauf: '2045-06', kosten: 6, steigerung: 1.5 });
	});

	it('Schwankung des Depots: fehlt heißt der Vorschlag, hier zurück auf den Vorschlag gegen drüben geändert gilt das von hier', () => {
		const base = plan();
		sz(base).depot = { start: 1000, rendite: 5, plaene: [], schwankung: 10 };
		const local = structuredClone(base),
			remote = structuredClone(base);
		delete sz(local).depot!.schwankung; // here: the suggestion again
		sz(remote).depot!.schwankung = 20;
		const m = mergePlan(base, local, remote);
		expect(sz(m.data!).depot).not.toHaveProperty('schwankung');
		expect(konfliktSatz(m.konflikte)).toContain('Depot');
	});

	it('„Sparkonto nicht antasten“: hier eingeschaltet, drüben den Notgroschen gesetzt gibt beides', () => {
		const base = plan();
		sz(base).depot = { start: 1000, rendite: 5, plaene: [] };
		const local = structuredClone(base),
			remote = structuredClone(base);
		sz(local).depot!.halten = true;
		sz(remote).depot!.notgroschen = 8000;
		const m = mergePlan(base, local, remote);
		expect(sz(m.data!).depot).toEqual({ start: 1000, rendite: 5, plaene: [], halten: true, notgroschen: 8000 });
		expect(m.konflikte).toEqual([]);
	});

	it('Notgroschen im Depot: fehlt heißt 0, hier entfernt und drüben die Rendite geändert gibt beides', () => {
		const base = plan();
		sz(base).depot = { start: 1000, rendite: 5, plaene: [], notgroschen: 10000 };
		const local = structuredClone(base),
			remote = structuredClone(base);
		delete sz(local).depot!.notgroschen;
		sz(remote).depot!.rendite = 6;
		const m = mergePlan(base, local, remote);
		expect(sz(m.data!).depot).toEqual({ start: 1000, rendite: 6, plaene: [] });
		expect(m.konflikte).toEqual([]);

		// removed here, changed on the other device: the same field, the input from here applies
		sz(remote).depot!.notgroschen = 15000;
		const m2 = mergePlan(base, local, remote);
		expect(sz(m2.data!).depot).not.toHaveProperty('notgroschen');
		expect(konfliktSatz(m2.konflikte)).toContain('Depot');
	});

	it('Löschen des Depots gegen eine Änderung drüben: es bleibt, wie bisher', () => {
		const base = plan();
		sz(base).depot = { start: 1000, rendite: 5, plaene: [] };
		const local = structuredClone(base),
			remote = structuredClone(base);
		delete sz(local).depot;
		sz(remote).depot!.rendite = 6;
		const m = mergePlan(base, local, remote);
		expect(sz(m.data!).depot).toMatchObject({ start: 1000, rendite: 6 });
		expect(m.konflikte).toEqual([{ art: 'geloescht', wo: 'Depot' }]);
	});

	it('vergibt Farben neu, wenn beide Seiten ein Szenario mit derselben Farbe anlegen', () => {
		const { m } = drei(
			(d) => { d.szenarien.push({ ...structuredClone(sz(d)), id: 'h3', name: 'Hier', farbe: 2 }); },
			(d) => { d.szenarien.push({ ...structuredClone(sz(d)), id: 'd3', name: 'Dort', farbe: 2 }); },
		);
		expect(new Set(m.data!.szenarien.map((s) => s.farbe)).size).toBe(4);
	});
});

describe('Hilfen', () => {
	it('gleicherInhalt sieht vom Szenario und vom Zeitstempel ab', () => {
		const a = plan(),
			b = plan();
		b.aktivesSzenario = 'sz2';
		b.geaendert = '2030-01-01T00:00:00.000Z';
		expect(gleicherInhalt(a, b)).toBe(true);
		b.ist['2027-01'] = 1;
		expect(gleicherInhalt(a, b)).toBe(false);
	});

	it('mitSzenario setzt nur Szenarien, die es gibt', () => {
		expect(mitSzenario(plan(), 'sz2').aktivesSzenario).toBe('sz2');
		expect(mitSzenario(plan(), 'weg').aktivesSzenario).toBe('sz1');
		expect(mitSzenario(null, 'sz2')).toBeNull();
	});

	it('undoNachziehen nimmt danach nur zurück, was hier geändert wurde', () => {
		const base = plan();
		// Undo step: the state before this device's own change to the household
		const vorher = JSON.stringify(plan());
		const remote = plan();
		posten(remote, 'w1')!.betrag = 1500;
		const [schritt] = undoNachziehen([vorher], base, remote).map((s) => JSON.parse(s) as FinanzDaten);
		expect(posten(schritt, 'w1')!.betrag).toBe(1500);
		expect(posten(schritt, 'h1')!.betrag).toBe(900);
		expect(undoNachziehen([vorher], base, null)).toEqual([]);
		expect(undoNachziehen([vorher], base, plan())).toEqual([vorher]);
	});

	it('konfliktSatz nennt die Stellen', () => {
		expect(konfliktSatz([])).toBe('');
		expect(konfliktSatz([{ art: 'feld', wo: '„Miete“' }, { art: 'feld', wo: 'Grundlagen' }])).toBe(
			' Wo beide Seiten dasselbe geändert haben, gilt die Eingabe von diesem Gerät: „Miete“ und Grundlagen.',
		);
		expect(konfliktSatz(['a', 'b', 'c', 'd', 'e'].map((wo) => ({ art: 'geloescht' as const, wo })))).toBe(
			' Gelöscht und zugleich geändert, deshalb noch da: a, b und 3 weitere.',
		);
	});
});
