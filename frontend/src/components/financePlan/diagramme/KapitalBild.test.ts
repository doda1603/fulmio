import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beispielDaten, normalize, type FinanzDaten } from '$lib/financePlan/model';
import { createSitzung, type Sitzung } from '$lib/financePlan/sitzung';
import type { FpUi } from '../ui';
import { FAHNE, fahneY, kapitalBild, mitTaste, punktAn, treffer, type KapitalBild } from './KapitalBild';

let s: Sitzung;
const ui = () => s.getAnsicht() as FpUi;
const bild = (breite = 1000): KapitalBild => kapitalBild(ui(), breite, null, null);
/** Two scenarios; in the second one the first income is dropped */
function plan(): FinanzDaten {
	const d = beispielDaten(), eins = d.szenarien[0];
	const zwei = JSON.parse(JSON.stringify(eins)) as typeof eins;
	zwei.posten = zwei.posten.filter((p) => p !== zwei.posten.find((x) => x.art === 'einnahme'));
	d.szenarien = [eins, { ...zwei, id: 'zwei', name: 'Zwei', farbe: 1 }];
	d.aktivesSzenario = eins.id;
	return normalize(d);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 10) });
	HTMLCanvasElement.prototype.getContext = () => null;
	s = createSitzung({ userId: 'u', speichern() {}, merken() {}, melde() {}, zeigeWirkung() {} });
	s.ersetzen(plan());
});
afterEach(() => {
	s.destroy();
	vi.useRealTimers();
});

describe('Ablesen', () => {
	it('trifft den Monat unter dem Zeiger, nahe an einer Nummer deren Monat', () => {
		const b = bild(), { links, iw, n, start } = b.achse;
		expect(treffer(b, links + iw, 200, 0)).toEqual({ k: n - 1, linie: 0 });
		expect(treffer(b, -50, 200, 0).k).toBe(0);
		const m = b.marken[0];
		expect(treffer(b, m.x + 3, m.y, 6).k).toBe(m.v.mi - start);
	});

	it('springt auf ein Fähnchen, wo immer man es trifft', () => {
		const b = bild(), f = b.flaggen.find((x) => x.etappe && x.platz)!;
		for (const x of [f.platz!.x0 + 1, f.platz!.x1 - 1]) expect(treffer(b, x, fahneY(f.platz!) + FAHNE / 2, 0).k).toBe(f.mi - b.achse.start);
	});

	it('geht mit den Pfeiltasten vom Ende her los und nie über den Rand', () => {
		const b = bild(), letzter = b.achse.n - 1, anfang = { k: -1, linie: 0 };
		expect(mitTaste(b, 'ArrowLeft', anfang)).toEqual({ k: letzter, linie: 0 });
		expect(mitTaste(b, 'ArrowRight', anfang)).toEqual({ k: 0, linie: 0 });
		expect(mitTaste(b, 'ArrowRight', { k: letzter, linie: 0 })!.k).toBe(letzter);
		// after switching to a shorter period
		expect(mitTaste(b, 'ArrowLeft', { k: letzter + 200, linie: 0 })!.k).toBe(letzter - 1);
		expect(mitTaste(b, 'ArrowUp', { k: 3, linie: 0 })).toBeNull();
		expect(mitTaste(b, 'x', anfang)).toBeNull();
	});
});

describe('Vergleich', () => {
	beforeEach(() => s.zeige({ compare: true }));

	it('zeigt das gezeigte Szenario zuerst und wechselt mit Hoch und Runter die Linie', () => {
		const b = bild(), k = b.achse.n - 1;
		expect(b.linien.map((l) => l.sim.sz.id)).toEqual([s.daten()!.szenarien[0].id, 'zwei']);
		expect(mitTaste(b, 'ArrowDown', { k, linie: 0 })).toEqual({ k, linie: 1 });
		expect(mitTaste(b, 'ArrowUp', { k, linie: 1 })).toEqual({ k, linie: 0 });
		expect(mitTaste(b, 'ArrowDown', { k, linie: 1 })).toEqual({ k, linie: 1 });
		const p = punktAn(b, { k, linie: 1 });
		expect(treffer(b, p.x, p.y + 2, 0)).toEqual({ k, linie: 1 });
	});

	it('setzt Punkte nur an Veränderungen, die es nicht in beiden Szenarien gibt', () => {
		// The same in both: that explains no difference
		s.commit((d) => {
			for (const sz of d.szenarien) sz.posten.push({ ...sz.posten[0], id: 'erbe', art: 'einnahme', name: 'Erbe', betrag: 90_000, rhythmus: 0, start: '2029-05', ende: null });
		}, { ziele: [] });
		expect(bild().punkte.map((p) => p.v.gruende[0].text).join()).not.toContain('Erbe');
		s.imSzenario((sz) => void (sz.posten.find((p) => p.id === 'erbe')!.betrag = 50_000), { ziele: [] });
		expect(bild().punkte.map((p) => p.v.gruende[0].text).join()).toContain('Erbe');
	});
});
