/**
 * Sentences about the range (fluctuating investment account, bandbreite in simulate.ts) for overview, goals and pension.
 * "In X von 100 Verläufen", rounded to whole runs.
 */
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { monthLong } from '$lib/financePlan/format';
import type { Band, EtappenErgebnis, RenteErgebnis } from '$lib/financePlan/simulate';
import { letzterMonat } from './renteText';

export const von100 = (anteil: number) => Math.round(anteil * 100);

/** Short, for a goal: "in 72 von 100 Verläufen erreicht", for retirement "reicht in …"; empty without data */
export function bandEtappe(band: Band | null, e: EtappenErgebnis): string {
	if (!band) return '';
	if (e.auto) return band.rente ? t`reicht in ${von100(band.rente.reicht)} von 100 Verläufen` : '';
	const a = band.etappen.get(e.nr);
	return a === undefined ? '' : t`in ${von100(a)} von 100 Verläufen erreicht`;
}

/** Sentence about retirement in the pension tab, null without a range */
export function bandRente(band: Band | null, R: RenteErgebnis, name: (w: number | string) => string): ReactNode {
	const x = band?.rente;
	if (!x) return null;
	const { schwankung } = band, reicht = von100(x.reicht), ende = monthLong(R.endeMi);
	return (
		<>
			<Trans>
				Mit schwankendem Depot ({schwankung} % im Jahr) reicht das Geld in <b>{reicht} von 100</b> Verläufen bis {ende}.
			</Trans>{' '}
			{x.knapp10 !== null ? t`Im schlechtesten von zehn Verläufen nur bis ${letzterMonat(R.rp, x.knapp10, name)}.` : t`Auch im schlechtesten von zehn Verläufen reicht es.`}
		</>
	);
}
