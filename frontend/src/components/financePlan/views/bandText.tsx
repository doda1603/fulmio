/**
 * Sentences about the range (fluctuating investment account, bandbreite in simulate.ts) for overview, goals and pension.
 * "In X von 100 Verläufen", rounded to whole runs.
 */
import type { ReactNode } from 'react';
import { monthLong } from '$lib/financePlan/format';
import type { Band, EtappenErgebnis, RenteErgebnis } from '$lib/financePlan/simulate';
import { alterDann } from './renteText';

export const von100 = (anteil: number) => Math.round(anteil * 100);

/** Short, for a goal: "in 72 von 100 Verläufen erreicht", for retirement "reicht in …"; empty without data */
export function bandEtappe(band: Band | null, e: EtappenErgebnis): string {
	if (!band) return '';
	if (e.auto) return band.rente ? `reicht in ${von100(band.rente.reicht)} von 100 Verläufen` : '';
	const a = band.etappen.get(e.nr);
	return a === undefined ? '' : `in ${von100(a)} von 100 Verläufen erreicht`;
}

/** Sentence about retirement in the pension tab, null without a range */
export function bandRente(band: Band | null, R: RenteErgebnis, name: (w: number | string) => string): ReactNode {
	const x = band?.rente;
	if (!x) return null;
	return (
		<>
			Mit schwankendem Depot ({band.schwankung} % im Jahr) reicht das Geld in <b>{von100(x.reicht)} von 100</b> Verläufen bis {monthLong(R.endeMi)}.{' '}
			{x.knapp10 !== null
				? `Im schlechtesten von zehn Verläufen nur bis ${monthLong(x.knapp10 - 1)}${alterDann(R.rp, x.knapp10, name)}.`
				: 'Auch im schlechtesten von zehn Verläufen reicht es.'}
		</>
	);
}
