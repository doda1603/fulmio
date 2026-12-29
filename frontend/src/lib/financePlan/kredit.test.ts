import { describe, expect, it } from 'vitest';
import { DATASET_FULL } from './__tests__/fixtures';
import { ymToIdx } from './format';
import { kontenVerteilung, kontoPosten } from './konten';
import { anfangsTilgung, kreditPlan, rateFuerTilgung, schlussBetrag, schlussMonatFuer } from './kredit';
import { newScenario, normalize, type Kredit } from './model';
import { simulate } from './simulate';

const kredit = (x: Partial<Kredit> = {}): Kredit => ({
	id: 'k1', name: 'Haus', betrag: 100000, zins: 3.6, rate: 600, start: '2027-06', aufsKonto: false, sonder: 0,
	zinsbindung: null, konto: 'Fixkostenkonto', notiz: '', aktiv: true, ...x,
});

describe('kreditPlan', () => {
	it('rechnet Zins und Tilgung je Monat und die letzte Rate passend', () => {
		const p = kreditPlan(kredit());
		const erster = p.monate.get(ymToIdx('2027-07'))!;
		expect(erster.zins).toBeCloseTo(300, 6); // 100.000 × 3,6 % / 12
		expect(erster.tilgung).toBeCloseTo(300, 6);
		expect(erster.rest).toBeCloseTo(99700, 6);
		expect(p.monate.has(ymToIdx('2027-06'))).toBe(false); // first installment in the month after the payout
		expect(p.ende).not.toBeNull();
		const letzte = p.monate.get(p.ende!)!;
		expect(letzte.rest).toBe(0);
		expect(letzte.rate).toBeLessThanOrEqual(600);
		// Paid = principal + interest
		const gezahlt = [...p.monate.values()].reduce((s, m) => s + m.rate, 0);
		expect(gezahlt).toBeCloseTo(100000 + p.zinsen, 4);
	});

	it('Restschuld: vor dem Start 0, im Startmonat die Summe, nach dem Ende 0', () => {
		const p = kreditPlan(kredit());
		expect(p.restAm(ymToIdx('2027-05'))).toBe(0);
		expect(p.restAm(ymToIdx('2027-06'))).toBe(100000);
		expect(p.restAm(p.ende! + 5)).toBe(0);
	});

	it('Sondertilgung verkürzt die Laufzeit und spart Zinsen', () => {
		const ohne = kreditPlan(kredit()),
			mit = kreditPlan(kredit({ sonder: 5000 }));
		expect(mit.ende!).toBeLessThan(ohne.ende!);
		expect(mit.zinsen).toBeLessThan(ohne.zinsen);
		expect(mit.monate.get(ymToIdx('2028-06'))!.sonder).toBe(5000); // one year after the payout
		expect(mit.monate.get(ymToIdx('2028-05'))!.sonder).toBe(0);
	});

	it('merkt, wenn die Rate nicht einmal die Zinsen deckt', () => {
		const p = kreditPlan(kredit({ rate: 250 }), ymToIdx('2030-01'));
		expect(p.waechst).toBe(true);
		expect(p.ende).toBeNull();
		expect(p.restAm(ymToIdx('2030-01'))).toBeGreaterThan(100000);
	});

	it('Tilgung und Rate lassen sich ineinander umrechnen', () => {
		expect(rateFuerTilgung(320000, 3.5, 2)).toBeCloseTo(1466.67, 2);
		expect(anfangsTilgung({ betrag: 320000, zins: 3.5, rate: 1466.67 })).toBeCloseTo(2, 2);
	});
});

describe('Schlussrate', () => {
	/* Car loan: 30,000 € at 3.99 %, 48 months at 350 €. Outstanding after n installments: S·qⁿ − R·(qⁿ − 1)/i */
	const auto = (x: Partial<Kredit> = {}) => kredit({ name: 'Auto', betrag: 30000, zins: 3.99, rate: 350, start: '2027-03', ...x });
	const i = 0.0399 / 12;
	const offenNach = (n: number) => 30000 * Math.pow(1 + i, n) - (350 * (Math.pow(1 + i, n) - 1)) / i;
	const M48 = ymToIdx('2031-03');
	const bezahlt = (p: ReturnType<typeof kreditPlan>) => [...p.monate.values()].reduce((s, m) => s + m.rate + m.sonder + m.schluss, 0);

	it('„48 Raten und eine Schlussrate“: Beide gehen im letzten Monat ab, danach ist nichts mehr offen', () => {
		const vertrag = Math.round(offenNach(48) * 100) / 100;
		const p = kreditPlan(auto({ schluss: vertrag, schlussMonat: '2031-03' }));
		expect(p.ende).toBe(M48);
		expect(p.schluss).toMatchObject({ mi: M48, betrag: vertrag, rate: 350, passt: true });
		expect(p.monate.size).toBe(48);
		expect(p.restAm(M48 - 1)).toBeCloseTo(offenNach(47), 6);
		expect([p.restAm(M48), p.restAm(M48 + 1)]).toEqual([0, 0]);
		expect(bezahlt(p)).toBeCloseTo(48 * 350 + vertrag, 6);
		expect(bezahlt(p)).toBeCloseTo(30000 + p.zinsen, 6);
	});

	it('„47 Raten und eine Schlussrate“: Sie tritt an die Stelle der letzten Rate', () => {
		const vertrag = Math.round(offenNach(47) * (1 + i) * 100) / 100;
		const p = kreditPlan(auto({ schluss: vertrag, schlussMonat: '2031-03' }));
		expect(p.schluss).toMatchObject({ betrag: vertrag, rate: 0, passt: true });
		expect(bezahlt(p)).toBeCloseTo(47 * 350 + vertrag, 6);
	});

	it('kleine Abweichungen zum Vertrag zählen als Zinsen, bezahlt wird der Vertrag', () => {
		const p = kreditPlan(auto({ schluss: 17000, schlussMonat: '2031-03' }));
		expect(Math.abs(offenNach(48) - 17000)).toBeLessThan(175); // about 17,010 € are outstanding
		expect(p.schluss).toMatchObject({ betrag: 17000, rate: 350, passt: true });
		expect(bezahlt(p)).toBeCloseTo(30000 + p.zinsen, 6);
	});

	it('passt der Betrag nicht zu Summe, Zins und Rate, zählt, was wirklich offen ist', () => {
		for (const schluss of [1700, 25000]) {
			const p = kreditPlan(auto({ schluss, schlussMonat: '2031-03' }));
			expect(p.schluss!.passt).toBe(false);
			expect(p.schluss!.betrag).toBeCloseTo(offenNach(48), 6);
			expect(p.restAm(M48)).toBe(0);
		}
	});

	it('Sondertilgungen verkleinern die Schlussrate oder lassen sie entfallen', () => {
		const vertrag = offenNach(48);
		const p = kreditPlan(auto({ schluss: vertrag, schlussMonat: '2031-03', sonder: 2000 }));
		expect(p.schluss!.betrag).toBeLessThan(vertrag - 5900); // three extra repayments before, including the interest saved
		expect(p.monate.get(M48)!.sonder).toBe(0);
		expect(bezahlt(p)).toBeCloseTo(30000 + p.zinsen, 6);
		const frueher = kreditPlan(auto({ schluss: vertrag, schlussMonat: '2031-03', sonder: 12000 }));
		expect(frueher.schluss).toBeNull();
		expect(frueher.ende!).toBeLessThan(M48);
	});

	it('endfällig: Die Rate deckt nur die Zinsen, am Ende kommt die ganze Summe', () => {
		const p = kreditPlan(kredit({ betrag: 100000, zins: 3.6, rate: 300, start: '2027-01', schluss: 100000, schlussMonat: '2037-01' }));
		expect(p.schluss).toMatchObject({ betrag: 100000, rate: 300, passt: true });
		expect(p.zinsen).toBeCloseTo(120 * 300, 6);
	});

	it('Betrag und Monat lassen sich auseinander ausrechnen', () => {
		expect(schlussBetrag(auto(), '2031-03')).toBeCloseTo(offenNach(48), 6);
		expect(schlussMonatFuer(auto(), Math.round(offenNach(48)))).toBe(M48);
		expect(schlussMonatFuer(auto(), 17000)).toBe(M48);
		expect(schlussMonatFuer(auto(), 90000)).toBeNull(); // more than the principal
		// a value already entered does not interfere
		expect(schlussBetrag(auto({ schluss: 5, schlussMonat: '2028-01' }), '2031-03')).toBeCloseTo(offenNach(48), 6);
	});

	it('im Plan: Ausgabe vom Sparkonto, mindert die Sparrate nicht, steht als einmalige Zahlung da', () => {
		const sz = newScenario('T', { startkapital: 40000, startmonat: '2027-01', jahre: 6, rendite: 0, inflation: 0 });
		sz.posten = [{ id: 'g', art: 'einnahme', name: 'Gehalt', betrag: 1000, rhythmus: 1, start: '2027-01', ende: null, steigerung: 0, wieInflation: false, kategorie: '', konto: '', person: '', notiz: '', aktiv: true }];
		sz.depot = { start: 0, rendite: 0, plaene: [{ id: 'p', von: '2027-01', bis: null, anteil: 50 }] };
		sz.kredite = [auto({ schluss: 17000, schlussMonat: '2031-03' })];
		const sim = simulate(sz, {});
		const zeile = (mi: number) => sim.rows.find((r) => r.mi === mi)!;
		const r = zeile(M48);
		expect(r.aus).toBe(17350);
		expect(r.items.filter((x) => x.art === 'ausgabe').map((x) => [x.id, x.name, x.betrag, x.r])).toEqual([['k1', 'Auto', 350, 1], ['k1:schluss', 'Schlussrate Auto', 17000, 0]]);
		expect(r.sparrate).toBe(650); // 1,000 € minus the installment, as in every other month
		expect(r.depotZu).toBe(325);
		expect(r.cats['Kredite']).toBe(17350);
		expect([zeile(M48 - 1).schuld > 17000, r.schuld, zeile(M48 + 1).aus]).toEqual([true, 0, 0]);
		const v = kontenVerteilung(sim, kontoPosten(sz), M48)!;
		expect(v.vomSpar.map((x) => [x.name, x.betrag])).toEqual([['Schlussrate Auto', 17000]]);
		expect(v.aufsSpar).toBe(650);
	});

	it('weiterfinanziert mit einem zweiten Kredit bleibt das Kapital im Monat der Schlussrate gleich', () => {
		const rechne = (kredite: Kredit[]) => {
			const sz = newScenario('T', { startkapital: 40000, startmonat: '2027-01', jahre: 8, rendite: 0, inflation: 0 });
			sz.kredite = kredite;
			return simulate(sz, {}).rows.find((r) => r.mi === M48)!;
		};
		const erster = auto({ schluss: 17000, schlussMonat: '2031-03' });
		const ohne = rechne([erster]),
			mit = rechne([erster, kredit({ id: 'k2', betrag: 17000, zins: 5, rate: 400, start: '2031-03', aufsKonto: true })]);
		expect(mit.saldo - ohne.saldo).toBeCloseTo(17000, 6);
		expect(mit.schuld).toBe(17000);
	});

	it('normalize nimmt sie nur vollständig und nach der Auszahlung', () => {
		const lies = (x: Record<string, unknown>) => {
			const d = normalize({ szenarien: [{ id: 's', kredite: [{ ...auto(), ...x }] }] });
			const { schluss, schlussMonat } = d.szenarien[0].kredite![0];
			return { felder: 'schluss' in d.szenarien[0].kredite![0], schluss, schlussMonat };
		};
		expect(lies({ schluss: '17000', schlussMonat: '2031-03' })).toEqual({ felder: true, schluss: 17000, schlussMonat: '2031-03' });
		// Without a final payment the fields are missing, the data stays as before
		for (const x of [{}, { schluss: 17000 }, { schlussMonat: '2031-03' }, { schluss: 0, schlussMonat: '2031-03' }, { schluss: 17000, schlussMonat: '2027-03' }, { schluss: 'x', schlussMonat: '2031-13' }]) {
			expect(lies(x).felder).toBe(false);
		}
	});
});

describe('Kredit im Plan', () => {
	const plan = () => normalize(structuredClone(DATASET_FULL));
	const rechne = (kredite?: Kredit[]) => {
		const d = plan();
		const sz = d.szenarien[0];
		if (kredite) sz.kredite = kredite;
		return simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente, { heute: ymToIdx('2026-12') });
	};

	it('ändert nichts, solange es keinen Kredit gibt', () => {
		const ohne = rechne(),
			leer = rechne([]);
		expect(leer.rows.map((r) => r.saldo)).toEqual(ohne.rows.map((r) => r.saldo));
		expect(ohne.rows.every((r) => r.schuld === 0)).toBe(true);
	});

	it('Raten mindern das Kapital, die Restschuld steht je Monat dabei', () => {
		const ohne = rechne(),
			mit = rechne([kredit()]);
		const mi = ymToIdx('2027-09');
		const row = mit.rows.find((r) => r.mi === mi)!;
		expect(row.schuld).toBeCloseTo(kreditPlan(kredit()).restAm(mi), 6);
		expect(row.items.find((i) => i.id === 'k1')!.betrag).toBe(600);
		expect(row.cats['Kredite']).toBe(600);
		expect(mit.rows.find((r) => r.mi === ymToIdx('2027-06'))!.saldo).toBeCloseTo(ohne.rows.find((r) => r.mi === ymToIdx('2027-06'))!.saldo, 6);
		expect(row.saldo).toBeLessThan(ohne.rows.find((r) => r.mi === mi)!.saldo);
	});

	it('eine Auszahlung aufs Sparkonto erhöht das Kapital im Startmonat', () => {
		const ohne = rechne(),
			mit = rechne([kredit({ aufsKonto: true })]);
		const mi = ymToIdx('2027-06');
		const a = ohne.rows.find((r) => r.mi === mi)!,
			b = mit.rows.find((r) => r.mi === mi)!;
		expect(b.saldo - a.saldo).toBeCloseTo(100000, 4);
		expect(b.items.find((i) => i.id === 'k1:auszahlung')).toMatchObject({ art: 'einnahme', betrag: 100000, r: 0 });
	});

	it('Umschulden: Was der neue Kredit sofort an Schlussraten bezahlt, ändert den Überschuss nicht', () => {
		const alt = kredit({ id: 'alt', betrag: 20000, zins: 0, rate: 200, start: '2026-12', schluss: 18800, schlussMonat: '2027-06' });
		const neu = kredit({ id: 'neu', betrag: 19000, zins: 0, rate: 150, start: '2027-06', aufsKonto: true });
		const ohne = rechne(), mit = rechne([alt, neu]);
		const mi = ymToIdx('2027-06');
		const a = ohne.rows.find((r) => r.mi === mi)!, b = mit.rows.find((r) => r.mi === mi)!;
		expect(b.kreditEin).toBe(19000);
		expect(b.umgeschuldet).toBeCloseTo(18800, 6);
		// The last old installment remains; the 200 € extra that the new loan brings are not a surplus
		expect(b.regulaer - b.kreditEin + b.umgeschuldet).toBeCloseTo(a.regulaer - 200, 6);
		expect(rechne([kredit({ aufsKonto: true })]).rows.every((r) => r.umgeschuldet === 0)).toBe(true);
	});

	it('merkt sich die Auszahlung je Monat, damit Kennzahlen sie herausrechnen können', () => {
		const mit = rechne([kredit({ aufsKonto: true })]);
		expect(mit.rows.find((r) => r.mi === ymToIdx('2027-06'))!.kreditEin).toBe(100000);
		expect(mit.rows.filter((r) => r.kreditEin !== 0)).toHaveLength(1);
		expect(rechne([kredit()]).rows.every((r) => r.kreditEin === 0)).toBe(true);
	});

	it('eine Rate vom Sparkonto mindert die Sparrate nicht (wie in „Überweisungen“)', () => {
		const vomFix = rechne([kredit()]),
			vomSpar = rechne([kredit({ konto: 'Sparkonto' })]);
		const mi = ymToIdx('2027-09');
		const a = vomFix.rows.find((r) => r.mi === mi)!,
			b = vomSpar.rows.find((r) => r.mi === mi)!;
		expect(b.sparrate - a.sparrate).toBeCloseTo(600, 6);
		expect(b.saldo).toBeCloseTo(a.saldo, 6); // the capital is the same, only the savings rate for the investment account changes
	});

	it('ein ausgeschalteter Kredit zählt nicht', () => {
		expect(rechne([kredit({ aktiv: false })]).rows.map((r) => r.saldo)).toEqual(rechne().rows.map((r) => r.saldo));
	});

	it('normalize liest Kredite und ergänzt fehlende Angaben', () => {
		const d = plan() as unknown as { szenarien: Record<string, unknown>[] };
		d.szenarien[0].kredite = [{ name: 'Auto', betrag: '-20000', zins: '4', rate: 400, start: 'kaputt', zinsbindung: '2030-13' }, null];
		const n = normalize(d);
		expect(n.szenarien[0].kredite).toEqual([
			expect.objectContaining({ name: 'Auto', betrag: 20000, zins: 4, rate: 400, start: '2027-01', zinsbindung: null, aufsKonto: false, sonder: 0, aktiv: true }),
		]);
		expect('kredite' in n.szenarien[1]).toBe(false); // Scenarios without a loan stay as in the original
	});
});

describe('Anschlussfinanzierung', () => {
	// 100,000 € at 3.6 %, installment 600 €, paid out in June 2027, fixed-interest period until May 2037
	const zb = ymToIdx('2037-05');
	const mitAnschluss = (x: Partial<Kredit> = {}) => kredit({ zinsbindung: '2037-05', anschlussZins: 5, ...x });
	const gezahlt = (p: ReturnType<typeof kreditPlan>) => [...p.monate.values()].reduce((s, m) => s + m.rate + m.sonder + m.schluss, 0);

	it('ohne Anschlusszins rechnet der Plan mit dem bisherigen Zins weiter, wie vorher', () => {
		const ohne = kreditPlan(kredit()),
			nurBindung = kreditPlan(kredit({ zinsbindung: '2037-05' }));
		expect([...nurBindung.monate.values()]).toEqual([...ohne.monate.values()]);
		expect(nurBindung.anschluss).toBeNull();
	});

	it('bis zum Ende der Zinsbindung wie bisher, danach der neue Zins auf die Restschuld', () => {
		const vorher = kreditPlan(kredit()),
			p = kreditPlan(mitAnschluss());
		expect(p.monate.get(zb)).toEqual(vorher.monate.get(zb));
		const rest = vorher.restAm(zb);
		const erster = p.monate.get(zb + 1)!;
		expect(erster.zins).toBeCloseTo((rest * 5) / 1200, 6);
		expect(erster.rate).toBe(600); // without a new installment it stays
		expect(p.anschluss).toMatchObject({ ab: zb + 1, zins: 5, rate: 600, waechst: false });
		expect(p.anschluss!.rest).toBeCloseTo(rest, 6);
		expect(p.ende!).toBeGreaterThan(vorher.ende!); // higher interest, same installment: longer
		expect(p.zinsen).toBeGreaterThan(vorher.zinsen);
		expect(gezahlt(p)).toBeCloseTo(100000 + p.zinsen, 4);
	});

	it('mit neuer Rate', () => {
		const p = kreditPlan(mitAnschluss({ anschlussRate: 900 }));
		expect(p.monate.get(zb)!.rate).toBe(600);
		expect(p.monate.get(zb + 1)!.rate).toBe(900);
		expect(p.anschluss!.rate).toBe(900);
		expect(p.ende!).toBeLessThan(kreditPlan(mitAnschluss()).ende!);
		expect(gezahlt(p)).toBeCloseTo(100000 + p.zinsen, 4);
	});

	it('merkt, wenn die Rate danach nicht einmal die Zinsen deckt', () => {
		const p = kreditPlan(mitAnschluss({ anschlussZins: 9, anschlussRate: 300 }));
		expect(p.anschluss!.waechst).toBe(true);
		expect(p.ende).toBeNull();
		expect(p.waechst).toBe(false); // it worked until the end of the fixed-interest period
	});

	it('eine Schlussrate nach der Zinsbindung rechnet mit dem neuen Zins', () => {
		const zuvor = kreditPlan(kredit({ zinsbindung: '2037-05', schluss: 20000, schlussMonat: '2040-06' })),
			p = kreditPlan(mitAnschluss({ schluss: 20000, schlussMonat: '2040-06' }));
		expect(p.schluss!.offen).toBeGreaterThan(zuvor.schluss!.offen);
		expect(p.anschluss!.waechst).toBe(false);
		expect(gezahlt(p)).toBeCloseTo(100000 + p.zinsen, 4);
	});

	it('ist der Kredit vorher getilgt oder die Schlussrate vorher fällig, gibt es keine', () => {
		expect(kreditPlan(mitAnschluss({ rate: 5000 })).anschluss).toBeNull();
		expect(kreditPlan(mitAnschluss({ schluss: 40000, schlussMonat: '2036-06' })).anschluss).toBeNull();
	});

	it('Schlussrate ausrechnen nimmt den Anschlusszins mit', () => {
		expect(schlussBetrag(mitAnschluss(), '2040-06')).toBeCloseTo(kreditPlan(mitAnschluss()).restAm(ymToIdx('2040-06')), 6);
		expect(schlussBetrag(mitAnschluss(), '2040-06')).toBeGreaterThan(schlussBetrag(kredit(), '2040-06'));
	});

	it('im Plan: neue Rate ab dem Monat nach der Zinsbindung, Restschuld wie im Zahlungsplan', () => {
		const d = normalize(structuredClone(DATASET_FULL));
		const sz = d.szenarien[0];
		sz.grund.jahre = 15;
		sz.kredite = [mitAnschluss({ anschlussRate: 900 })];
		const sim = simulate(sz, d.ist, d.ruecklagen.buchungen, d.rente, { heute: ymToIdx('2026-12') });
		const rate = (mi: number) => sim.rows.find((r) => r.mi === mi)!.items.find((i) => i.id === 'k1')!.betrag;
		expect(rate(zb)).toBe(600);
		expect(rate(zb + 1)).toBe(900);
		const r = sim.rows.find((x) => x.mi === zb + 6)!;
		expect(r.schuld).toBeCloseTo(kreditPlan(sz.kredite[0]).restAm(zb + 6), 6);
	});

	it('normalize: nur mit Zinsbindung und Zins, die Rate nur, wenn sie sich ändert', () => {
		const lies = (k: Record<string, unknown>) => {
			const d = normalize(structuredClone(DATASET_FULL)) as unknown as { szenarien: Record<string, unknown>[] };
			d.szenarien[0].kredite = [{ name: 'Haus', betrag: 100000, zins: 3.6, rate: 600, start: '2027-06', ...k }];
			return normalize(d).szenarien[0].kredite![0];
		};
		expect(lies({ zinsbindung: '2037-05', anschlussZins: '4.5', anschlussRate: 0 })).toMatchObject({ anschlussZins: 4.5 });
		expect(lies({ zinsbindung: '2037-05', anschlussZins: 4.5, anschlussRate: 0 })).not.toHaveProperty('anschlussRate');
		expect(lies({ zinsbindung: '2037-05', anschlussZins: 0, anschlussRate: 700 })).toMatchObject({ anschlussZins: 0, anschlussRate: 700 });
		expect(lies({ zinsbindung: null, anschlussZins: 4.5 })).not.toHaveProperty('anschlussZins');
		expect(lies({ zinsbindung: '2037-05', anschlussZins: '' })).not.toHaveProperty('anschlussZins');
		expect(lies({ zinsbindung: '2037-05' })).not.toHaveProperty('anschlussZins');
	});
});
