/**
 * Finance plan: the daten.js file of the standalone app. It remains the format for
 * "Stand als daten.js herunterladen" and "Daten importieren", so states can be carried back and forth between
 * Fulmio and the standalone app.
 */

export const DATEI_KOPF =
	'/* Finanzplan: Datenbank.\n   Diese Datei wird von Finanzplan.html automatisch geschrieben und gelesen.\n   Bitte nur bearbeiten, wenn du genau weißt, was du tust. */\n';

export const serialize = (d: unknown): string => DATEI_KOPF + 'window.FINANZPLAN_DATEN = ' + JSON.stringify(d, null, 2) + ';\n';

/** Reads daten.js (or plain JSON) */
export function parseDatenText(text: string): unknown {
	const t = String(text).trim();
	if (t.startsWith('{') || t === 'null') return JSON.parse(t);
	const m = t.match(/FINANZPLAN_DATEN\s*=\s*/);
	if (!m) throw new Error('In der Datei wurden keine Finanzplan-Daten gefunden.');
	return JSON.parse(t.slice((m.index as number) + m[0].length).trim().replace(/;\s*$/, ''));
}

/** Time of the last change, 0 if unknown */
export const stamp = (d: { geaendert?: string } | null | undefined): number => (d && d.geaendert ? Date.parse(d.geaendert) || 0 : 0);
