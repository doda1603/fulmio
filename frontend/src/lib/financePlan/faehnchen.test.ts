import { describe, expect, it } from 'vitest';
import { fahnen, type Fahne, type Platz } from './faehnchen';

/** Two flags in one row must not touch, no pole may go through another flag */
function pruefe(liste: Fahne[], plaetze: (Platz | null)[], x0: number, x1: number) {
	const da = plaetze.map((p, i) => p && { ...p, x: liste[i].x }).filter((p): p is Platz & { x: number } => !!p);
	for (const p of da) {
		expect(p.x0).toBeGreaterThanOrEqual(x0);
		expect(p.x1).toBeLessThanOrEqual(x1);
		for (const q of da) {
			if (p === q) continue;
			if (p.zeile === q.zeile) expect(p.x1 < q.x0 || q.x1 < p.x0).toBe(true);
			// q hangs lower: the pole of p passes by q
			if (p.zeile < q.zeile && p.x !== q.x) expect(p.x < q.x0 || p.x > q.x1).toBe(true);
		}
	}
}

describe('fahnen', () => {
	it('nebeneinander in einer Zeile, bei wenig Platz eine Zeile tiefer', () => {
		expect(fahnen([{ x: 10, w: 80 }, { x: 200, w: 80 }], 0, 500, 3).map((p) => p!.zeile)).toEqual([0, 0]);
		const l = [{ x: 10, w: 80 }, { x: 40, w: 80 }, { x: 60, w: 80 }];
		const p = fahnen(l, 0, 500, 3);
		expect(p.map((x) => x!.zeile)).toEqual([0, 1, 2]);
		pruefe(l, p, 0, 500);
	});
	it('am rechten Rand weht es nach links', () => {
		const [p] = fahnen([{ x: 480, w: 80 }], 0, 500, 3);
		expect(p).toEqual({ zeile: 0, links: true, x0: 400, x1: 480 });
	});
	it('ohne Platz bleibt der Name weg, der erste behält ihn', () => {
		const l = [{ x: 20, w: 100 }, { x: 24, w: 100 }, { x: 28, w: 100 }];
		const p = fahnen(l, 20, 130, 1);
		expect(p[0]).not.toBeNull();
		expect(p.slice(1)).toEqual([null, null]);
		expect(fahnen([{ x: 50, w: 400 }], 0, 200, 3)).toEqual([null]);
	});
	it('zwei im selben Monat stehen untereinander am selben Mast', () => {
		const l = [{ x: 100, w: 60 }, { x: 100, w: 90 }];
		expect(fahnen(l, 0, 500, 3).map((p) => p!.zeile)).toEqual([0, 1]);
	});
	it('hält die Regeln bei beliebigen Lagen', () => {
		let s = 7;
		const zufall = () => (s = (s * 16807) % 2147483647) / 2147483647;
		for (let i = 0; i < 400; i++) {
			const l = Array.from({ length: 1 + Math.floor(zufall() * 9) }, () => ({ x: Math.round(60 + zufall() * 440), w: Math.round(30 + zufall() * 130) }));
			if (i % 2) l.sort((a, b) => a.x - b.x);
			pruefe(l, fahnen(l, 60, 500, 1 + (i % 4)), 60, 500);
		}
	});
});
