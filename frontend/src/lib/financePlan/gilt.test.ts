import { describe, expect, it } from 'vitest';
import { giltStand } from './gilt';
import { beispielDaten, normalize, type FinanzDaten } from './model';

/** Three scenarios: "gleich" like the one shown, "anders" with a different amount, "ohne" without the item */
function plan(): { d: FinanzDaten; id: string } {
	const roh = beispielDaten(), eins = roh.szenarien[0], id = eins.posten[0].id;
	const kopie = (neu: string) => ({ ...(JSON.parse(JSON.stringify(eins)) as typeof eins), id: neu, name: neu });
	roh.szenarien = [eins, kopie('gleich'), kopie('anders'), kopie('ohne')];
	roh.szenarien[2].posten[0].betrag += 50;
	roh.szenarien[3].posten.shift();
	return { d: normalize(roh), id };
}
const stand = (r: ReturnType<typeof giltStand>) => Object.fromEntries([...r!.je].map(([id, z]) => [id, [z.stand, z.vor]]));

describe('Gilt auch für', () => {
	const { d, id } = plan(), sz = d.szenarien[0];
	const ohne = (s: FinanzDaten['szenarien'][number]) => void (s.posten = s.posten.filter((p) => p.id !== id));
	const betrag = (v: number) => (x: FinanzDaten) => void (x.szenarien[0].posten.find((p) => p.id === id)!.betrag = v);

	it('wählt bei einer Änderung die Szenarien vor, in denen dasselbe stand', () => {
		const r = giltStand(d, sz, betrag(1), ohne);
		expect(r!.leer).toBe(false);
		expect(stand(r)).toEqual({ gleich: ['gleich', true], anders: ['anders', false], ohne: ['fehlt', false] });
	});

	it('zeigt ohne Änderung, wo der Eintrag gleich ist', () => {
		const r = giltStand(d, sz, betrag(sz.posten[0].betrag), ohne);
		expect(r!.leer).toBe(true);
		expect(stand(r)).toEqual({ gleich: ['gleich', true], anders: ['anders', false], ohne: ['fehlt', false] });
	});

	it('wählt einen neuen Eintrag überall vor', () => {
		const neu = (x: FinanzDaten) => void x.szenarien[0].posten.push({ ...x.szenarien[0].posten[0], id: 'neu', name: 'Ganz neu' });
		expect(Object.values(stand(giltStand(d, sz, neu, null))).every(([, vor]) => vor)).toBe(true);
	});

	it('lässt den Plan in Ruhe und verträgt halbe Eingaben', () => {
		const vorher = JSON.stringify(d);
		giltStand(d, sz, betrag(1), ohne);
		expect(JSON.stringify(d)).toBe(vorher);
		expect(giltStand(d, sz, () => { throw new Error('halb'); }, ohne)).toBeNull();
	});
});
