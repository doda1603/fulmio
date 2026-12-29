import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FIXED_NOW } from './__tests__/fixtures';
import { kontenVerteilung, personenVerteilung, privatGeld } from './konten';
import { EIGENES_KONTO, SPARKONTO, beispielDaten, type FinanzDaten, type PrivatAusgabe } from './model';
import { simulate } from './simulate';

/* The appearance test compares the amounts themselves with the original (Überweisungen tab);
   the point here is that every split adds up. */

beforeAll(() => {
	vi.useFakeTimers();
	vi.setSystemTime(FIXED_NOW);
});
afterAll(() => vi.useRealTimers());

function plan(mutate?: (d: FinanzDaten) => void) {
	const d = beispielDaten();
	mutate?.(d);
	const sz = d.szenarien[0];
	return { sz, sim: simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente ?? null) };
}

describe('kontenVerteilung', () => {
	it('verteilt jede Einnahme: Konten plus Sparkonto ergeben die Einnahmen', () => {
		const { sz, sim } = plan();
		for (const r of sim.horizon) {
			const v = kontenVerteilung(sim, sz.posten, r.mi)!;
			expect(v.verteilt + v.aufsSpar).toBeCloseTo(r.ein + r.pausch + r.korr, 6);
			expect(v.konten.has(SPARKONTO)).toBe(false);
		}
	});

	it('bezahlt Ausgaben mit Konto „Sparkonto“ vom Sparkonto, nicht über die Überweisungen', () => {
		const { sz, sim } = plan((d) => {
			const p = d.szenarien[0].posten.find((x) => x.art === 'ausgabe' && +x.rhythmus === 1)!;
			p.konto = SPARKONTO;
		});
		const v = kontenVerteilung(sim, sz.posten, sim.horizon[0].mi)!;
		expect(v.vomSpar.length).toBeGreaterThan(0);
		expect(v.vomSparSum).toBeGreaterThan(0);
	});

	it('kennt keinen Monat außerhalb der Berechnung', () => {
		const { sz, sim } = plan();
		expect(kontenVerteilung(sim, sz.posten, sim.horizon[0].mi - 1)).toBeNull();
	});
});

describe('personenVerteilung', () => {
	it('teilt gemeinsame Ausgaben im Verhältnis der Gehälter', () => {
		const { sz, sim } = plan((d) => {
			const ein = d.szenarien[0].posten.filter((x) => x.art === 'einnahme' && +x.rhythmus === 1);
			ein[0].person = '1';
			if (ein[1]) ein[1].person = '2';
		});
		const v = personenVerteilung(sim, sz.posten, sim.horizon[0].mi)!;
		expect(v).not.toBeNull();
		expect(v.P[1].anteil + v.P[2].anteil).toBeCloseTo(1, 9);
		for (const w of [1, 2] as const) {
			const x = v.P[w];
			// salary = transfers (accounts and savings account) + personal money
			expect(x.ueberweist + x.eigenSum).toBeCloseTo(x.ein, 6);
		}
		// both together carry exactly the shared expenses (personal accounts come on top)
		const gemeinsam = [...v.P[1].konten.values(), ...v.P[2].konten.values()].reduce((s, b) => s + b, 0);
		expect(gemeinsam).toBeGreaterThanOrEqual(v.J - 1e-6);
	});

	it('gibt ohne Gehälter mit Person nichts zurück', () => {
		const { sz, sim } = plan((d) => {
			for (const p of d.szenarien[0].posten) p.person = '';
		});
		expect(personenVerteilung(sim, sz.posten, sim.horizon[0].mi)).toBeNull();
	});
});

describe('privatGeld', () => {
	const privat: PrivatAusgabe[] = [
		{ id: 'a', person: '1', name: 'Handy', betrag: 25, rhythmus: 1 },
		{ id: 'b', person: '2', name: 'Fitnessstudio', betrag: 35, rhythmus: 1 },
		{ id: 'c', person: '1', name: 'Streaming', betrag: 90, rhythmus: 12 },
		{ id: 'd', person: '1', name: 'Haftpflicht', betrag: 30, rhythmus: 3 },
	];

	it('zieht die privaten Ausgaben einer Person vom persönlichen Geld ab, seltene anteilig je Monat', () => {
		const g = privatGeld(privat, 1, 400);
		expect(g.zeilen.map((z) => z.name)).toEqual(['Handy', 'Streaming', 'Haftpflicht']);
		expect(g.zeilen.map((z) => z.monatlich)).toEqual([25, 7.5, 10]);
		expect(g.fest).toBeCloseTo(42.5, 9);
		expect(g.frei).toBeCloseTo(357.5, 9);
		expect(privatGeld(privat, 2, 400).frei).toBeCloseTo(365, 9);
	});

	it('meldet, wenn das persönliche Geld nicht reicht, und kommt ohne Liste aus', () => {
		expect(privatGeld(privat, 1, 30).frei).toBeCloseTo(-12.5, 9);
		expect(privatGeld(undefined, 1, 300)).toEqual({ geld: 300, zeilen: [], fest: 0, frei: 300 });
	});

	it('rechnet mit dem persönlichen Geld aus den Überweisungen', () => {
		const { sz, sim } = plan((d) => {
			const s = d.szenarien[0];
			s.posten.find((x) => x.art === 'einnahme' && +x.rhythmus === 1)!.person = '1';
			s.posten.push({ ...s.posten.find((x) => x.art === 'ausgabe' && +x.rhythmus === 1)!, id: 'tg', name: 'Taschengeld', betrag: 300, konto: EIGENES_KONTO, person: '1', ende: null });
		});
		const pv = personenVerteilung(sim, sz.posten, sim.horizon[0].mi)!;
		expect(pv.P[1].eigenSum).toBeCloseTo(300, 9);
		expect(privatGeld(privat, 1, pv.P[1].eigenSum).frei).toBeCloseTo(257.5, 9);
	});
});
