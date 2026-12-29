import { t } from '@lingui/core/macro';
import type { FinanzDaten, Szenario } from './model';
import { vorschlag, type Einheit, type Optionen, type Stand } from './uebernahme';

/** A change to the plan, as `commit` carries it out */
export type Aenderung = (d: FinanzDaten) => void;

export interface GiltZiel {
	stand: Stand;
	/** what is there ("dort 300 €", "gibt es dort nicht") */
	hinweis: string;
	/** preselected following "Gleiches bleibt gleich" */
	vor: boolean;
}

export interface GiltStand {
	/** nothing in the input has changed yet, so this shows where the entry is the same */
	leer: boolean;
	je: Map<string, GiltZiel>;
}

const kopie = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The parts of one change for one scenario in one sentence: the most divergent one determines it */
function zusammen(es: Einheit[], id: string): GiltZiel {
	const zs = es.map((e) => e.ziele.find((z) => z.id === id)).filter((z) => z !== undefined);
	const offen = zs.filter((z) => z.stand !== 'schon');
	if (!offen.length) return { stand: 'schon', hinweis: zs.length ? t`schon so` : '', vor: true };
	const rang: Stand[] = ['anders', 'doppelt', 'fehlt', 'gleich'];
	const z = offen.slice().sort((a, b) => rang.indexOf(a.stand) - rang.indexOf(b.stand))[0];
	return { stand: z.stand, hinweis: z.hinweis, vor: offen.every((y) => y.vor) };
}

/**
 * The "Gilt auch für" line in a panel: for each other scenario, what is there and whether it is preselected. The
 * change is applied tentatively to a copy of the plan (null as long as the input is not valid). As long as nothing
 * has changed, the line shows where the entry is the same (`ohne` removes it from a copy of the scenario).
 * The result is null if the change could not be applied: then whatever was there stays.
 */
export function giltStand(daten: FinanzDaten, sz: Szenario, aenderung: Aenderung | null, ohne: ((s: Szenario) => void) | null, opts: Optionen = {}): GiltStand | null {
	const andere = daten.szenarien.filter((s) => s.id !== sz.id);
	let es: Einheit[] = [];
	if (aenderung) {
		const probe = kopie(daten);
		try {
			aenderung(probe);
		} catch {
			return null;
		}
		const n = probe.szenarien.find((s) => s.id === sz.id);
		if (n) es = vorschlag(sz, n, probe.szenarien.filter((s) => s.id !== sz.id), opts);
	}
	if (es.length) return { leer: false, je: new Map(andere.map((s) => [s.id, zusammen(es, s.id)])) };
	if (!ohne) return { leer: true, je: new Map(andere.map((s) => [s.id, { stand: 'gleich', hinweis: '', vor: true }])) };
	const v0 = kopie(sz);
	ohne(v0);
	const vs = vorschlag(v0, sz, andere, opts);
	return {
		leer: true,
		je: new Map(
			andere.map((s): [string, GiltZiel] => {
				const z = zusammen(vs, s.id);
				if (z.stand === 'schon') return [s.id, { stand: 'gleich', hinweis: '', vor: true }];
				if (z.stand === 'gleich') return [s.id, { stand: 'fehlt', hinweis: t`gibt es dort nicht`, vor: false }];
				return [s.id, { stand: 'anders', hinweis: z.stand === 'doppelt' ? t`dort mit anderen Werten` : z.hinweis, vor: false }];
			})
		),
	};
}
