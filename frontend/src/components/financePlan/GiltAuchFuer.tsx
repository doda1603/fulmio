import { t } from '@lingui/core/macro';
import { useState, type ReactNode } from 'react';
import { giltStand, type Aenderung, type GiltStand } from '$lib/financePlan/gilt';
import type { Szenario } from '$lib/financePlan/model';
import { Haken } from './Panel';
import { useUi } from './ui';

/**
 * "Gilt auch für" row in a panel: one checkbox per other scenario, preselected by the rule "same stays the same",
 * next to it what is there. `aenderung` is what the panel would save, or null as long as the input does not fit.
 * `ohne` removes the entry from a scenario (null for a new one): that way the row shows before the first change where
 * it is the same. `ziele` are the scenarios the change should also go into.
 */
export function useGiltAuchFuer(aenderung: Aenderung | null, ohne: ((s: Szenario) => void) | null): { feld: ReactNode; ziele: string[] } {
	const { App, S, personName } = useUi();
	const sz = S(), data = App.data!;
	/** Checkboxes someone has set themselves */
	const [wahl, setWahl] = useState<Record<string, boolean>>({});
	const [letzter, setLetzter] = useState<GiltStand | null>(null);
	const andere = data.szenarien.filter((s) => s.id !== sz.id);
	const jetzt = andere.length ? giltStand(data, sz, aenderung, ohne, { personName }) : null;
	if (jetzt === null && andere.length && letzter === null) return { feld: null, ziele: [] };
	if (jetzt && !gleich(jetzt, letzter)) setLetzter(jetzt);
	const stand = jetzt ?? letzter;
	if (!stand) return { feld: null, ziele: [] };

	const zeilen = andere.map((s) => {
		const z = stand.je.get(s.id)!, schon = !stand.leer && z.stand === 'schon';
		return { s, hinweis: z.hinweis, schon, an: schon || (wahl[s.id] ?? z.vor) };
	});
	const alle = (an: boolean) => setWahl(Object.fromEntries(zeilen.map((z) => [z.s.id, z.schon ? z.an : an])));
	return {
		ziele: zeilen.filter((z) => z.an && !z.schon).map((z) => z.s.id),
		feld: (
			<div className="field sa-gilt">
				<span className="field-label">{t`Gilt auch für`}</span>
				<div className="sa-gilt-liste">
					{zeilen.map((z) => (
						<Haken key={z.s.id} an={z.an} disabled={z.schon} hinweis={z.hinweis} onAn={(an) => setWahl((alt) => ({ ...alt, [z.s.id]: an }))}>
							{z.s.name}
						</Haken>
					))}
				</div>
				{andere.length > 1 && (
					<span className="hint">
						<button type="button" className="sa-link" onClick={() => alle(true)}>
							{t`Alle`}
						</button>{' '}
						·{' '}
						<button type="button" className="sa-link" onClick={() => alle(false)}>
							{t({ message: 'Keins', context: 'no scenario' })}
						</button>
					</span>
				)}
			</div>
		),
	};
}

const gleich = (a: GiltStand, b: GiltStand | null): boolean => !!b && a.leer === b.leer && JSON.stringify([...a.je]) === JSON.stringify([...b.je]);
