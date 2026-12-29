import { createContext, use } from 'react';
import { MAX_SZENARIEN } from '$lib/financePlan/model';
import type { Ansicht } from '$lib/financePlan/sitzung';
import type { Aktionen } from './aktionen';

/**
 * What the finance plan's components get: the state with everything that can be read from it
 * ($lib/financePlan/sitzung), and `tun` with every action. After each change it is a new object.
 */
export interface FpUi extends Ansicht {
	tun: Aktionen;
	/** error while saving, as long as it should be shown */
	speicherFehler: string | null;
}

export const UiContext = createContext<FpUi | null>(null);
/** For panels, dialogs and everything that does not get `ui` as a prop */
export function useUi(): FpUi {
	return use(UiContext)!;
}

export type { FpApp, ViewName, RenteStand, Anzeige, VergleichAnsicht } from '$lib/financePlan/sitzung';

/** Line color of a scenario (finanzplan.css) */
export const szColor = (sz: { farbe: number }): string => `var(--s${(sz.farbe % MAX_SZENARIEN) + 1})`;
