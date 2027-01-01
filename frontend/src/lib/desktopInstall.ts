// How Fulmio gets a window and a symbol of its own on a computer. Every browser hides that
// somewhere else, and some cannot do it at all.
import { t } from '@lingui/core/macro';
import { browserOf, type Step } from './push/way';

export type Computer = 'windows' | 'mac' | 'linux';

export interface DesktopWay {
	/** `switch`: the browser in hand cannot do it, the steps lead to one that can */
	kind: 'chrome' | 'edge' | 'safari' | 'switch';
	steps: Step[];
	/** If the first step finds nothing */
	hint?: string;
}

/** Whatever is neither Windows nor a Mac looks like Linux to us, Chromebooks as well. */
export function computerOf(userAgent: string): Computer {
	if (/Windows/.test(userAgent)) return 'windows';
	return /Macintosh/.test(userAgent) ? 'mac' : 'linux';
}

export function whereItIs(computer: Computer): string {
	return computer === 'windows' ? t`Du findest es ab jetzt im Startmenü.` : t`Du findest es ab jetzt bei deinen Programmen.`;
}

/** Opera calls itself Chrome but installs nothing. Safari can only do it from 17 on. */
function kindOf(userAgent: string): DesktopWay['kind'] {
	const browser = browserOf(userAgent);
	if (browser === 'edge') return 'edge';
	if (browser === 'chrome') return /OPR\//.test(userAgent) ? 'switch' : 'chrome';
	return browser === 'safari' && Number(/Version\/(\d+)/.exec(userAgent)?.[1]) >= 17 ? 'safari' : 'switch';
}

/** `address`: where this page is, for typing it into another browser */
export function desktopWay(userAgent: string, address: string): DesktopWay {
	const kind = kindOf(userAgent);
	const computer = computerOf(userAgent);
	const window: Step = { text: `${t`Fulmio öffnet sich in einem eigenen Fenster.`} ${whereItIs(computer)}` };

	if (kind === 'chrome') {
		return {
			kind,
			steps: [
				{ text: t`Klicke rechts in der Adressleiste auf dieses Symbol`, cap: { icon: 'download-simple', label: t`Installieren` } },
				{ text: t`Bestätige mit „Installieren“` },
				window
			],
			hint: t`Kein Symbol da? Öffne oben rechts das Menü mit den drei Punkten, dann „Streamen, speichern und teilen“. Dort steht ein Eintrag mit „installieren“.`
		};
	}
	if (kind === 'edge') {
		return {
			kind,
			steps: [
				{ text: t`Klicke rechts in der Adressleiste auf dieses Symbol`, cap: { icon: 'squares-four', label: t`App verfügbar` } },
				{ text: t`Bestätige mit „Installieren“. Fragt Edge danach, was Fulmio darf, klicke auf „Zulassen“` },
				window
			],
			hint: t`Kein Symbol da? Öffne oben rechts das Menü mit den drei Punkten, dann „Weitere Tools“ und „Apps“. Dort steht ein Eintrag mit „installieren“.`
		};
	}
	if (kind === 'safari') {
		return {
			kind,
			steps: [
				{ text: t`Klicke ganz oben am Bildschirm auf „Ablage“` },
				{ text: t`Wähle „Zum Dock hinzufügen“ und bestätige mit „Hinzufügen“` },
				{ text: t`Öffne Fulmio im Dock und melde dich dort einmal an` }
			],
			hint: t`Der Eintrag fehlt? Dann ist dein macOS älter als Version 14. Mit Chrome geht es trotzdem.`
		};
	}
	// Each of them is on the computer already or easy to get. An old Safari means an old macOS, the next one would not help.
	const open = {
		windows: t`Öffne Edge, das ist bei Windows schon dabei`,
		mac: browserOf(userAgent) === 'safari' ? t`Öffne Chrome, dein Safari ist dafür zu alt` : t`Öffne Safari`,
		linux: t`Öffne Chrome oder Chromium`
	}[computer];
	return { kind, steps: [{ text: open }, { text: t`Gib dort oben in die Adressleiste ein: ${address}` }, { text: t`Dort zeigen wir dir, wie es weitergeht` }] };
}
