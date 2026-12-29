/**
 * Finance plan: annual summary in the overview. Long periods are shown in five-year steps that can be expanded into
 * their years. A row spanning several years shows the average per year and the balance at the end, so its
 * numbers stay comparable with those of the single years.
 */
import { yearOf } from './format';
import type { SimRow } from './simulate';

/** Payments of a period (amounts of the year, or average per year) and the balance at its end */
export interface JahrZahlen {
	zu: number;
	ab: number;
	ue: number;
	zins: number;
	steuer: number;
	insDepot: number;
	end: number;
	depot: number;
	schuld: number;
}
export interface Jahr extends JahrZahlen {
	y: number;
	/** months of this year within the period */
	n: number;
}
export interface JahrBlock {
	von: number;
	bis: number;
	jahre: Jahr[];
	/** average per year, null for a single year */
	schnitt: JahrZahlen | null;
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- keys
const FLUSS = ['zu', 'ab', 'ue', 'zins', 'steuer', 'insDepot'] as const;
/** This many years are shown without steps */
export const OHNE_SCHRITTE = 8;
const SCHRITT = 5;

export function jahresSummen(rows: SimRow[]): Jahr[] {
	const by = new Map<number, Jahr>();
	for (const r of rows) {
		const y = yearOf(r.mi);
		if (!by.has(y)) by.set(y, { y, n: 0, zu: 0, ab: 0, ue: 0, zins: 0, steuer: 0, insDepot: 0, end: 0, depot: 0, schuld: 0 });
		const o = by.get(y)!;
		o.n++;
		o.zu += r.zu;
		o.ab += r.ab;
		o.ue += r.ueberschuss;
		o.zins += r.zins;
		o.steuer += r.steuer;
		o.insDepot += r.depotZu - r.depotVerkauf;
		o.end = r.saldo;
		o.depot = r.depot;
		o.schuld = r.schuld;
	}
	return [...by.values()];
}

/** Five-year steps on round years (2026–2029, 2030–2034, …); null if the list is short enough */
export function inSchritten(jahre: Jahr[]): JahrBlock[] | null {
	if (jahre.length <= OHNE_SCHRITTE) return null;
	const by = new Map<number, Jahr[]>();
	for (const j of jahre) {
		const s = Math.floor(j.y / SCHRITT);
		by.set(s, [...(by.get(s) ?? []), j]);
	}
	return [...by.values()].map((js) => {
		const letztes = js[js.length - 1], monate = js.reduce((s, j) => s + j.n, 0);
		const schnitt = { end: letztes.end, depot: letztes.depot, schuld: letztes.schuld } as JahrZahlen;
		// Partial years count by their months, otherwise they would pull the average down
		for (const k of FLUSS) schnitt[k] = (js.reduce((s, j) => s + j[k], 0) / monate) * 12;
		return { von: js[0].y, bis: letztes.y, jahre: js, schnitt: js.length > 1 ? schnitt : null };
	});
}
