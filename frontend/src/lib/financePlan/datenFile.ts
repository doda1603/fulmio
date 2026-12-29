/**
 * Finance plan: the daten.js file of the standalone app. It remains the format for
 * "Stand als daten.js herunterladen" and "Daten importieren", so states can be carried back and forth between
 * Fulmio and the standalone app.
 */

import { t } from '@lingui/core/macro';

/** Part of the format, the same in every language */
export const DATEI_KOPF =
	// eslint-disable-next-line lingui/no-unlocalized-strings -- written into the file
	'/* Finanzplan: Datenbank.\n   Diese Datei wird von Finanzplan.html automatisch geschrieben und gelesen.\n   Bitte nur bearbeiten, wenn du genau weißt, was du tust. */\n';

export const serialize = (d: unknown): string => DATEI_KOPF + 'window.FINANZPLAN_DATEN = ' + JSON.stringify(d, null, 2) + ';\n';

/** Reads daten.js (or plain JSON) */
export function parseDatenText(text: string): unknown {
	const s = String(text).trim();
	if (s.startsWith('{') || s === 'null') return JSON.parse(s);
	const m = s.match(/FINANZPLAN_DATEN\s*=\s*/);
	if (!m) throw new Error(t`In der Datei wurden keine Finanzplan-Daten gefunden.`);
	return JSON.parse(s.slice((m.index as number) + m[0].length).trim().replace(/;\s*$/, ''));
}

/** Time of the last change, 0 if unknown */
export const stamp = (d: { geaendert?: string } | null | undefined): number => (d && d.geaendert ? Date.parse(d.geaendert) || 0 : 0);
