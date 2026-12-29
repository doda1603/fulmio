/**
 * Finance plan: lifeline (overview, below the capital chart). For each person the phases of their income, as the
 * monthly calculation pays it: per month the person's largest monthly income without the pension, identical ones in
 * a row as one phase (salary, parental allowance, part time …), gaps after the first income as "Ohne Einkommen",
 * plus retirement until the end of life. One row below holds loans (until the last payment) and assets (until the
 * sale), overlapping ones in separate lanes. Nothing is saved.
 */
import { t } from '@lingui/core/macro';
import { eur, monthShort, ymToIdx } from './format';
import { kreditPlan } from './kredit';
import type { Szenario } from './model';
import type { Sim } from './simulate';
import { istGehalt } from './vorlagen';

export type PhasenArt = 'arbeit' | 'einnahme' | 'pause' | 'ruhestand' | 'kredit' | 'wert';
export interface Phase {
	art: PhasenArt;
	name: string;
	/** first and last month (inclusive) */
	von: number;
	bis: number;
	/** amount in the first month: income, installment, value */
	betrag?: number;
	/** a sentence about it for the tooltip */
	detail?: string;
	/** lane in the row (overlapping loans and assets) */
	spur: number;
}
export interface LebensZeile {
	key: string;
	name: string;
	/** person 1 or 2; missing for loans and assets */
	w?: number;
	/** birth month, if known (for the age) */
	geb?: number;
	phasen: Phase[];
	spuren: number;
}

type Name = (w: number) => string;

/** Age at the end of month `mi` for birth month `geb` */
export const alterAm = (geb: number, mi: number): number => Math.floor((mi - geb) / 12);

export function lebenslinie(sim: Sim, name: Name = (w) => t`Person ${w}`): LebensZeile[] {
	const sz: Szenario = sim.sz, rows = sim.horizon;
	if (!rows.length) return [];
	const ende = rows[rows.length - 1].mi;
	const posten = new Map(sz.posten.map((p) => [p.id, p]));
	const zeilen: LebensZeile[] = [];

	for (const w of [1, 2]) {
		const x = sim.rp?.byW[String(w)];
		const bisArbeit = x ? Math.min(x.ab - 1, ende) : ende;
		const phasen: Phase[] = [];
		let erstes = false;
		for (const r of rows) {
			if (r.mi > bisArbeit) break;
			// The person's largest monthly income, without the pension
			let best: { name: string; betrag: number; gehalt: boolean } | null = null;
			for (const it of r.items) {
				if (it.art !== 'einnahme' || it.auto || it.r !== 1) continue;
				const p = posten.get(it.id);
				if ((p?.person ?? it.person) !== String(w)) continue;
				if (!best || it.betrag > best.betrag) best = { name: it.name, betrag: it.betrag, gehalt: p ? istGehalt(p) : false };
			}
			const l = phasen[phasen.length - 1];
			if (best) {
				erstes = true;
				if (l && l.art !== 'pause' && l.name === best.name && l.bis === r.mi - 1) l.bis = r.mi;
				else phasen.push({ art: best.gehalt ? 'arbeit' : 'einnahme', name: best.name, von: r.mi, bis: r.mi, betrag: best.betrag, spur: 0 });
			} else if (erstes) {
				if (l && l.art === 'pause' && l.bis === r.mi - 1) l.bis = r.mi;
				else phasen.push({ art: 'pause', name: t`Ohne Einkommen`, von: r.mi, bis: r.mi, spur: 0 });
			}
		}
		if (x && x.ab <= ende) {
			const bis = Math.min(x.ende, ende);
			const rente = x.renteAb > x.ab ? t`Rente ab ${monthShort(x.renteAb)}, bis dahin vom Ersparten` : t`Rente ${eur(x.rente)} im Monat in heutigem Geld`;
			if (bis >= x.ab) phasen.push({ art: 'ruhestand', name: t`Ruhestand`, von: Math.max(x.ab, sim.start), bis, betrag: x.rente, detail: rente, spur: 0 });
		}
		if (phasen.length) zeilen.push({ key: `p${w}`, name: name(w), w, geb: x?.geb, phasen: phasen.filter((p) => p.bis >= sim.start), spuren: 1 });
	}

	// Loans and assets, overlapping ones in separate lanes
	const gemeinsam: Phase[] = [];
	for (const k of (sz.kredite ?? []).filter((k) => k.aktiv)) {
		const plan = kreditPlan(k, ende);
		const von = ymToIdx(k.start), betrag = eur(k.betrag), rate = eur(k.rate);
		const detail = plan.ende === null ? t`${betrag} Kredit, Rate ${rate}, bis zum Planende nicht getilgt` : t`${betrag} Kredit, Rate ${rate}`;
		gemeinsam.push({ art: 'kredit', name: k.name, von, bis: plan.ende ?? ende, betrag: k.rate, detail, spur: 0 });
	}
	for (const v of (sz.werte ?? []).filter((v) => v.aktiv)) {
		const von = ymToIdx(v.monat), wert = eur(v.wert);
		const detail = v.verkauf ? t`Wert ${wert}, Verkauf ${monthShort(ymToIdx(v.verkauf))}` : t`Wert ${wert}`;
		gemeinsam.push({ art: 'wert', name: v.name, von, bis: v.verkauf ? ymToIdx(v.verkauf) - 1 : ende, betrag: v.wert, detail, spur: 0 });
	}
	const sichtbar = gemeinsam.filter((p) => p.bis >= sim.start && p.von <= ende).sort((a, b) => a.von - b.von);
	const spurEnde: number[] = [];
	for (const p of sichtbar) {
		let s = spurEnde.findIndex((e) => e < p.von);
		if (s < 0) s = spurEnde.push(0) - 1;
		spurEnde[s] = p.bis;
		p.spur = s;
	}
	if (sichtbar.length) zeilen.push({ key: 'gemeinsam', name: t`Kredite und Werte`, phasen: sichtbar, spuren: spurEnde.length });
	return zeilen;
}
