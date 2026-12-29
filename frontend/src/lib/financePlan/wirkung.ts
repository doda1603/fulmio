/**
 * Finance plan: what a change has caused. It compares the shown scenario before and after the change
 * (or the undo): capital at the end of the plan and the verdicts that flip because of it (going negative, retirement,
 * earliest start of the pension, goals). Nothing is saved; `meldungen.tsx` shows the result as a card with a mini chart.
 */
import { t } from '@lingui/core/macro';
import { eur, monthLong, monthShort } from './format';
import type { Sim } from './simulate';
import { vermoegen, type Auswertung } from './vergleich';

export type Ton = 'gut' | 'schlecht' | 'neutral';
export interface WirkungSatz {
	text: string;
	ton: Ton;
}
export interface Wirkung {
	/** Month at whose end the comparison is made: the end of the plan, or the earlier one if the duration changed */
	mi: number;
	vorher: number;
	nachher: number;
	d: number;
	/** the most important verdicts that have changed, at most `MAX_SAETZE` */
	saetze: WirkungSatz[];
	/** this many more exist */
	weitere: number;
}

const MAX_SAETZE = 3;
const planEnde = (s: Sim) => s.start + s.n - 1;
const tonVon = (besser: boolean): Ton => (besser ? 'gut' : 'schlecht');

/** Capital at the start of the plan and at every month end of the plan, for the mini chart */
export function verlauf(sim: Sim): number[] {
	return [sim.startkapital, ...sim.horizon.map((r) => r.saldo)];
}

/** What the change from `alt` to `neu` changed in the shown scenario; null if nothing visible */
export function wirkung(alt: Auswertung, neu: Auswertung): Wirkung | null {
	const a = alt.sim, b = neu.sim;
	const mi = Math.min(planEnde(a), planEnde(b));
	const x = vermoegen(a, mi, 'kapital'), y = vermoegen(b, mi, 'kapital');
	if (x === null || y === null) return null;
	const saetze: (WirkungSatz & { rang: number })[] = [];
	const satz = (rang: number, text: string, ton: Ton) => saetze.push({ rang, text, ton });

	// Retirement: is it still enough, and how much buffer remains
	if (alt.rente && neu.rente) {
		const p = alt.rente, r = neu.rente;
		if (p.ok !== r.ok) satz(0, r.ok ? t`Das Geld im Ruhestand reicht jetzt.` : t`Das Geld im Ruhestand reicht nicht mehr, es fehlen ${eur(-r.puffer)}.`, tonVon(r.ok));
		else if (Math.abs(r.puffer - p.puffer) >= 100)
			satz(4, r.ok ? t`Im Ruhestand ${eur(r.puffer)} Puffer statt ${eur(p.puffer)}.` : t`Im Ruhestand fehlen ${eur(-r.puffer)} statt ${eur(-p.puffer)}.`, tonVon(r.puffer > p.puffer));
	}

	// Going negative: first month in the plan with negative capital
	const minus = (s: Sim) => s.horizon.find((r) => r.saldo < -0.5)?.mi ?? null;
	const ma = minus(a), mb = minus(b);
	if (ma === null && mb !== null) satz(1, t`Das Kapital rutscht im ${monthLong(mb)} ins Minus.`, 'schlecht');
	else if (ma !== null && mb === null) satz(1, t`Das Kapital bleibt jetzt immer im Plus.`, 'gut');
	else if (ma !== null && mb !== null && ma !== mb) satz(1, mb < ma ? t`Ins Minus schon im ${monthLong(mb)} statt ${monthLong(ma)}.` : t`Ins Minus erst im ${monthLong(mb)} statt ${monthLong(ma)}.`, tonVon(mb > ma));

	// Goals that flip (retirement has its own sentences)
	const vorher = new Map(alt.etappen.filter((e) => !e.auto).map((e) => [e.e.id, e]));
	for (const e of neu.etappen) {
		const v = !e.auto && vorher.get(e.e.id);
		if (!v || !!v.ok === !!e.ok) continue;
		satz(2, e.ok ? t`„${e.e.name}“ jetzt auf Kurs.` : t`„${e.e.name}“ jetzt knapp, es fehlen ${eur(e.luecke ?? -(e.puffer ?? 0))}.`, tonVon(!!e.ok));
	}

	// Earliest start of the pension
	if (alt.frueh && neu.frueh) {
		const m = (f: NonNullable<Auswertung['frueh']>) => ('nie' in f ? Infinity : f.mi);
		const fa = m(alt.frueh), fb = m(neu.frueh);
		if (fa !== fb) {
			if (fb === Infinity) satz(3, t`Selbst ein späterer Rentenbeginn reicht jetzt nicht mehr bis zum Lebensende.`, 'schlecht');
			else if (fa === Infinity) satz(3, t`Frühestens in Rente ab ${monthShort(fb)}, vorher ging es gar nicht.`, 'gut');
			else satz(3, t`Frühestens in Rente: ${monthShort(fb)} statt ${monthShort(fa)}.`, tonVon(fb < fa));
		}
	}

	if (planEnde(a) !== planEnde(b)) satz(5, t`Der Plan reicht jetzt bis ${monthShort(planEnde(b))} statt ${monthShort(planEnde(a))}.`, 'neutral');

	const d = y - x;
	if (Math.abs(d) < 1 && !saetze.length) return null;
	const sortiert = saetze.sort((s, z) => s.rang - z.rang).map(({ text, ton }) => ({ text, ton }));
	return { mi, vorher: x, nachher: y, d, saetze: sortiert.slice(0, MAX_SAETZE), weitere: Math.max(0, sortiert.length - MAX_SAETZE) };
}
