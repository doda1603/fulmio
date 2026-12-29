/**
 * Finance plan: planned vs. actual comparison. Every entered actual balance (real account balance at month end)
 * is compared with the plan:
 * - `soll`: what the plan without actual balances expects for this month, `diff` the deviation since plan start.
 * - `sollAbVorher`: what the plan would have expected from the previous actual balance on, `diffAbVorher` the
 *   deviation in this time only (`monate` months). This shows whether things went better or worse recently.
 * "Planned" is the plan as it is now: changing it also changes the comparison retroactively.
 */
import type { Buchung, RentePerson, Szenario } from './model';
import { simulate, type SimOptions } from './simulate';

export interface SollIstPunkt {
	mi: number;
	ist: number;
	soll: number;
	diff: number;
	sollAbVorher: number;
	diffAbVorher: number;
	monate: number;
}

export interface SollIst {
	punkte: SollIstPunkt[];
	/** latest actual balance */
	letzter: SollIstPunkt | null;
	/** Deviation of the latest actual balance, spread over the months since plan start */
	proMonat: number | null;
	/** Month of the plan start */
	start: number;
}

export function sollIst(
	sz: Szenario,
	ist: Record<string, number>,
	buchungen: Buchung[] = [],
	rg: { personen: RentePerson[] } | null | undefined = null,
	opts: SimOptions = {},
): SollIst {
	const mit = (istAnpassen: boolean) => simulate({ ...sz, grund: { ...sz.grund, istAnpassen } }, ist, buchungen, rg, { ...opts, light: true });
	const plan = mit(false),
		stufen = mit(true);
	const punkte: SollIstPunkt[] = [];
	let vorher = plan.start - 1;
	plan.rows.forEach((r, k) => {
		if (r.ist === null) return;
		const sollAbVorher = stufen.rows[k].vor - stufen.rows[k].entnahme;
		punkte.push({ mi: r.mi, ist: r.ist, soll: r.saldo, diff: r.ist - r.saldo, sollAbVorher, diffAbVorher: r.ist - sollAbVorher, monate: r.mi - vorher });
		vorher = r.mi;
	});
	const letzter = punkte.length ? punkte[punkte.length - 1] : null;
	return { punkte, letzter, proMonat: letzter ? letzter.diff / (letzter.mi - plan.start + 1) : null, start: plan.start };
}

export interface Abweichungen {
	von: number;
	bis: number;
	/** one slot per month, null without an actual balance */
	plaetze: (SollIstPunkt | null)[];
	/** Actual balances before that, which the chart does not show */
	aeltere: number;
}

/** Deviations from the plan for the bar chart: the last three years up to the latest actual balance, at least one year
    wide (that leaves room on the right for the coming months). Below two actual balances there is nothing to compare */
export function abweichungen(si: SollIst | null, monate = 36): Abweichungen | null {
	if (!si || !si.letzter || si.punkte.length < 2) return null;
	const von = Math.max(si.punkte[0].mi, si.letzter.mi - monate + 1), bis = Math.max(si.letzter.mi, von + 11);
	const da = new Map(si.punkte.map((p) => [p.mi, p]));
	return {
		von,
		bis,
		plaetze: Array.from({ length: bis - von + 1 }, (_, i) => da.get(von + i) ?? null),
		aeltere: si.punkte.filter((p) => p.mi < von).length,
	};
}
