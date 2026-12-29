import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beispielDaten, normalize, type FinanzDaten } from './model';
import { createSitzung, type Sitzung, type WirkungKarte } from './sitzung';

let meldungen: { text: string; aktion?: { label: string; fn: () => void } }[], karten: WirkungKarte[], gespeichert: number, gemerkt: number, s: Sitzung;
const kopie = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Two scenarios with the same entries, the first one is shown */
function plan(): FinanzDaten {
	const d = beispielDaten();
	d.szenarien = [d.szenarien[0], { ...kopie(d.szenarien[0]), id: 'zwei', name: 'Zwei', farbe: 1 }];
	d.aktivesSzenario = d.szenarien[0].id;
	return normalize(d);
}
const neueSitzung = () =>
	createSitzung({ userId: 'u', speichern: () => void gespeichert++, merken: () => void gemerkt++, melde: (text, aktion) => void meldungen.push({ text, aktion }), zeigeWirkung: (k) => void karten.push(k) });
const sz = (i: number) => s.daten()!.szenarien[i];
const betrag = (i: number, id: string) => sz(i).posten.find((p) => p.id === id)?.betrag;
const setze = (id: string, wert: number, ziele?: string[]) => s.imSzenario((x) => void (x.posten.find((p) => p.id === id)!.betrag = wert), ziele ? { ziele } : {});
const A = () => s.getAnsicht();
let p0: string, vorher: number;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 10) });
	localStorage.clear();
	meldungen = [];
	karten = [];
	s = neueSitzung();
	s.ersetzen(plan());
	gespeichert = gemerkt = 0;
	const p = sz(0).posten.find((x) => x.rhythmus === 1 && x.betrag > 0)!;
	p0 = p.id;
	vorher = p.betrag;
});
afterEach(() => {
	s.destroy();
	vi.useRealTimers();
});

describe('Ändern', () => {
	it('rechnet neu, speichert und meldet einen neuen Stand, der alte bleibt, wie er war', () => {
		const alt = A(), daten = s.daten(), gehoert = vi.fn();
		s.subscribe(gehoert);
		setze(p0, vorher + 100, []);
		expect(gehoert).toHaveBeenCalled();
		expect(A()).not.toBe(alt);
		expect(A().App.sim).not.toBe(alt.App.sim);
		expect(alt.App.data).toBe(daten);
		expect(daten!.szenarien[0].posten.find((p) => p.id === p0)!.betrag).toBe(vorher);
		expect(gespeichert).toBe(1);
		expect(karten).toHaveLength(1);
		expect(karten[0].alt).not.toBe(karten[0].neu);
	});

	it('gibt mit jedem Stand neue Funktionen heraus, sonst hielte der React Compiler ihr Ergebnis fest', () => {
		const alt = A();
		s.zeige({ compare: true });
		for (const k of Object.keys(alt) as (keyof typeof alt)[]) if (typeof alt[k] === 'function') expect(A()[k], k).not.toBe(alt[k]);
	});

	it('nimmt Schritt für Schritt zurück und sagt, wenn nichts mehr da ist', () => {
		setze(p0, 1, []);
		setze(p0, 2, []);
		expect(A().App.kannZurueck).toBe(true);
		s.undo();
		expect(betrag(0, p0)).toBe(1);
		s.undo();
		expect(betrag(0, p0)).toBe(vorher);
		expect(A().App.kannZurueck).toBe(false);
		s.undo();
		expect(meldungen.at(-1)!.text).toBe('Es gibt nichts zum Rückgängigmachen.');
	});

	it('meldet ohne sichtbare Wirkung statt der Karte einen Satz, mit Rückgängig', () => {
		s.imSzenario((x) => void (x.posten[0].notiz = 'x'), { ziele: [], toast: 'Notiert.', undoable: true });
		expect(karten).toHaveLength(0);
		expect(meldungen.at(-1)).toMatchObject({ text: 'Notiert.', aktion: { label: 'Rückgängig' } });
		meldungen.at(-1)!.aktion!.fn();
		expect(sz(0).posten[0].notiz ?? '').toBe('');
	});

	it('lässt gleiche Werte in Feldern ohne Wirkung', () => {
		s.grund('rendite', sz(0).grund.rendite);
		s.istStand('2026-12', 'spar', null);
		s.monat('2026-12', { depot: null });
		s.monat('2026-12', { korrektur: 0 });
		s.monat('2026-12', { notiz: '' });
		s.rentePerson('alter', 0, sz(0).rente?.alter[0] ?? 67);
		expect(gespeichert).toBe(0);
	});

	it('wirft leere Monatseinträge weg', () => {
		s.monat('2027-03', { korrektur: 50 });
		s.monat('2027-03', { notiz: 'Bonus' });
		expect(sz(0).monate['2027-03']).toEqual({ korrektur: 50, notiz: 'Bonus' });
		s.monat('2027-03', { korrektur: 0 });
		s.monat('2027-03', { notiz: '' });
		expect(sz(0).monate).not.toHaveProperty('2027-03');
	});
});

describe('Übernahme in andere Szenarien', () => {
	it('fragt nach einer Änderung ohne Entscheidung, zusammengefasst über mehrere', () => {
		setze(p0, 5);
		setze(p0, 6);
		const [x, ...rest] = A().uebernahmen;
		expect(rest).toEqual([]);
		expect(x.src.id).toBe(sz(0).id);
		expect(x.es).toHaveLength(1);
		s.uebernahmeVorschlagen(x);
		expect(betrag(1, p0)).toBe(6);
		expect(A().uebernahmen).toEqual([]);
		expect(meldungen.at(-1)!.text).toBe('Übernommen in „Zwei“.');
	});

	it('fragt nach dem Zurücknehmen einer Übernahme wieder, nach dem der Änderung selbst nicht', () => {
		setze(p0, 5);
		s.uebernahmeVorschlagen(A().uebernahmen[0]);
		s.undo();
		expect(betrag(1, p0)).toBe(vorher);
		expect(A().uebernahmen).toHaveLength(1);
		s.undo();
		expect(betrag(0, p0)).toBe(vorher);
		expect(A().uebernahmen).toEqual([]);
	});

	it('fragt nicht, wenn schon entschieden ist oder es nur hier gelten soll', () => {
		setze(p0, 5, ['zwei']);
		expect([betrag(0, p0), betrag(1, p0)]).toEqual([5, 5]);
		expect(A().uebernahmen).toEqual([]);
		setze(p0, 7);
		s.uebernahmeNurHier(A().uebernahmen[0]);
		expect([betrag(0, p0), betrag(1, p0)]).toEqual([7, 5]);
		expect(A().uebernahmen).toEqual([]);
		expect(meldungen.at(-1)!.text).toMatch(/^Gilt nur in „/);
	});

	it('merkt sich Offenes je Szenario und zählt Übernahmen von anderswo nicht dazu', () => {
		setze(p0, 5);
		s.szenarioZeigen('zwei');
		s.imSzenario((x) => void (x.posten.find((p) => p.id === p0)!.name = 'Anders'));
		expect(A().uebernahmen.map((x) => x.src.name)).toEqual([sz(0).name, 'Zwei']);
		// Carried over from "Zwei" to here: after that, it is not a change that would still be open for "here"
		s.uebernahmeVorschlagen(A().uebernahmen[1]);
		expect(A().uebernahmen).toHaveLength(1);
		expect(A().uebernahmen[0].es.map((e) => e.key)).toHaveLength(1);
	});
});

describe('Stand von drüben', () => {
	it('gilt sofort, zählt nicht als eigene Änderung, und Rückgängig nimmt nur Eigenes zurück', () => {
		const base = kopie(s.daten()!);
		setze(p0, 5);
		const remote = kopie(base), zusammen = kopie(s.daten()!);
		for (const d of [remote, zusammen]) d.szenarien[0].posten.find((p) => p.id !== p0)!.name = 'Von drüben';
		s.uebernehmen(zusammen, base, remote);
		expect(A().uebernahmen[0].es).toHaveLength(1);
		s.undo();
		expect(betrag(0, p0)).toBe(vorher);
		expect(sz(0).posten.map((p) => p.name)).toContain('Von drüben');
	});
});

describe('Szenarien', () => {
	it('zeigt ein anderes, ohne zu speichern', () => {
		s.szenarioZeigen('zwei');
		expect(A().S().id).toBe('zwei');
		expect([gespeichert, gemerkt]).toEqual([0, 1]);
	});

	it('legt höchstens acht an, jedes mit eigener Farbe', () => {
		while (!s.szenarienVoll()) s.szenarioKopieren(`Nr. ${s.daten()!.szenarien.length + 1}`);
		const farben = s.daten()!.szenarien.map((x) => x.farbe);
		expect(farben).toHaveLength(8);
		expect(new Set(farben).size).toBe(8);
		expect(meldungen.at(-1)!.text).toBe('Es gehen höchstens 8 Szenarien.');
	});

	it('macht aus Durchgespieltem ein Szenario und setzt die Regler zurück', async () => {
		s.probeKlappen();
		s.probeSetzen({ ausgaben: -10 });
		await vi.waitFor(() => expect(A().probe.state.ergebnis).not.toBeNull());
		const erwartet = A().probe.state.ergebnis!.sim.horizon.at(-1)!.saldo;
		s.probeAlsSzenario('Sparsam');
		expect(A().S().name).toBe('Sparsam');
		expect(A().App.sim!.horizon.at(-1)!.saldo).toBeCloseTo(erwartet, 6);
		expect(A().probe.state).toMatchObject({ offen: true, ergebnis: null });
	});
});

describe('Auswahl', () => {
	it('klappt in „Monat für Monat“ vom Vorschlag aus auf und zu', () => {
		const start = A().App.sim!.horizon[0].mi, erstes = Math.floor(start / 12);
		const auf = () => [...A().offeneJahre()].sort();
		expect(auf()).toContain(erstes);
		s.jahrKlappen(erstes);
		expect(auf()).not.toContain(erstes);
		s.jahreKlappen();
		expect(auf().length).toBeGreaterThan(2);
		s.jahreKlappen();
		expect(auf()).toEqual([erstes]);
	});

	it('fällt auf den Standard zurück, wenn es eine Auswahl nicht mehr gibt', () => {
		s.grund('jahre', 40);
		s.zeige({ range: '360' });
		s.grund('jahre', 10);
		expect(A().App.range).toBe('alle');
	});

	it('vergisst beim Wechsel zu einem anderen Plan Rückgängig und Offenes', () => {
		setze(p0, 5);
		s.ersetzen(plan());
		expect(A().App.kannZurueck).toBe(false);
		expect(A().uebernahmen).toEqual([]);
		s.ersetzen(null);
		expect(A().App).toMatchObject({ data: null, sim: null, etappen: [] });
	});
});
