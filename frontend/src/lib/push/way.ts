// What push takes on the device in hand: one click, installing the app first, or lifting a
// block. The page only shows the way that leads there, never a button that cannot work.
import { installPlatform, type InstallPlatform } from '$lib/authForm';
import type { IconName } from '$lib/icons/glyphs';
import { inApp, runsAsApp } from '$lib/native/shell';

/**
 * `off`: a click is enough. `install`: iPhone and iPad only know push for apps on the home screen.
 * `app`: the apps from the stores need another kind of push, which is not there yet.
 */
export type PushWay = 'on' | 'off' | 'blocked' | 'install' | 'unsupported' | 'app';

export type Browser = 'chrome' | 'edge' | 'firefox' | 'safari' | 'samsung' | 'other';

export interface PushEnvironment {
	supported: boolean;
	permission: NotificationPermission;
	/** Runs as an app of its own, not in a tab */
	standalone: boolean;
	/** … and that is one of those in mobile/ */
	app: boolean;
	platform: InstallPlatform;
	browser: Browser;
	mac: boolean;
}

export interface Step {
	text: string;
	/** What to tap, as it looks there */
	cap?: { icon: IconName; label: string };
}

/** On iOS all of them are Safari inside, but the way to the home screen is another one. */
export function browserOf(userAgent: string): Browser {
	if (/Edg(e|A|iOS)?\//.test(userAgent)) return 'edge';
	if (/SamsungBrowser\//.test(userAgent)) return 'samsung';
	if (/Firefox\/|FxiOS\//.test(userAgent)) return 'firefox';
	if (/Chrome\/|CriOS\//.test(userAgent)) return 'chrome';
	return /Safari\//.test(userAgent) || /iPhone|iPad/.test(userAgent) ? 'safari' : 'other';
}

export function readEnvironment(): PushEnvironment {
	const { userAgent, maxTouchPoints } = navigator;
	return {
		supported: 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window,
		permission: 'Notification' in window ? Notification.permission : 'default',
		standalone: runsAsApp(),
		app: inApp,
		platform: installPlatform(userAgent, maxTouchPoints),
		browser: browserOf(userAgent),
		mac: /Macintosh/.test(userAgent)
	};
}

/** `subscribed`: this browser holds a subscription the server knows. */
export function wayFor(env: PushEnvironment, subscribed: boolean): PushWay {
	if (env.app) return 'app';
	if (env.platform === 'ios' && !env.standalone) return 'install';
	if (!env.supported) return 'unsupported';
	if (env.permission === 'denied') return 'blocked';
	return subscribed && env.permission === 'granted' ? 'on' : 'off';
}

/** Why it cannot be switched on here, null if it can. */
export function hurdleOf(way: PushWay): string | null {
	if (way === 'install') return 'Auf iPhone und iPad kommen Meldungen nur in der App auf dem Home-Bildschirm an. Wie das geht, steht im Menü von Fulmio unter „Benachrichtigungen“.';
	if (way === 'app') return 'In der App gibt es noch keine Meldungen.';
	if (way === 'unsupported') return 'Dieser Browser kann keine Meldungen empfangen.';
	return null;
}

/** iPhone and iPad: onto the home screen. As it is in iOS 27.2, before iOS 26 Safari has the button for sharing at the bottom. */
export function installSteps(browser: Browser): Step[] {
	const share: Step[] =
		browser === 'safari'
			? [
					{ text: 'In Safari links in der Adressleiste das Seitenmenü öffnen', cap: { icon: 'list', label: 'Seitenmenü' } },
					{ text: 'Dort auf Teilen tippen', cap: { icon: 'export', label: 'Teilen' } }
				]
			: [{ text: 'Im Browser auf Teilen tippen', cap: { icon: 'export', label: 'Teilen' } }];
	return [
		...share,
		{ text: 'Liste aufklappen', cap: { icon: 'caret-down', label: 'Mehr anzeigen' } },
		{ text: 'Eintrag wählen', cap: { icon: 'plus', label: 'Zum Home-Bildschirm' } },
		{ text: 'Oben rechts auf „Hinzufügen“ tippen' }
	];
}

/** The same, and what comes after it. The app on the home screen starts without what is stored in the browser. */
export function homeScreenSteps(browser: Browser): Step[] {
	return [
		...installSteps(browser),
		{ text: 'Fulmio vom Home-Bildschirm öffnen und dort einmal anmelden' },
		{ text: 'Meldungen dort einschalten, an derselben Stelle wie hier' }
	];
}

/** Where a block is lifted. The browser does not ask a second time, only its settings help. */
export function unblockSteps({ platform, browser, standalone, mac }: PushEnvironment): Step[] {
	const back = { text: 'Danach hierher zurückkommen' };
	if (platform === 'ios') {
		return [{ text: 'Die Einstellungen des iPhones öffnen' }, { text: '„Mitteilungen“ und dann „Fulmio“ wählen' }, { text: '„Mitteilungen erlauben“ einschalten' }, back];
	}
	if (platform === 'android') {
		return standalone
			? [{ text: 'Das App-Symbol von Fulmio lange drücken und „App-Info“ wählen' }, { text: '„Benachrichtigungen“ erlauben' }, back]
			: [{ text: 'Links neben der Adresse auf das Symbol tippen', cap: { icon: 'sliders-horizontal', label: 'Website' } }, { text: '„Berechtigungen“ und dann „Benachrichtigungen“ erlauben' }, back];
	}
	if (browser === 'safari') {
		return [{ text: 'Oben im Menü „Safari“ die „Einstellungen“ öffnen' }, { text: '„Websites“ und links „Mitteilungen“ wählen' }, { text: 'Bei dieser Seite „Erlauben“ einstellen' }, back];
	}
	if (browser === 'firefox') {
		return [{ text: 'Links neben der Adresse auf das Schloss klicken', cap: { icon: 'lock-simple', label: 'Schloss' } }, { text: 'Bei „Benachrichtigungen senden“ die Blockierung aufheben' }, back];
	}
	return [
		{ text: standalone ? `Oben im Fenster das Menü öffnen` : 'Links neben der Adresse auf das Symbol klicken', cap: standalone ? { icon: 'dots-three-vertical', label: 'Menü' } : { icon: 'sliders-horizontal', label: 'Website' } },
		{ text: '„Benachrichtigungen“ auf „Zulassen“ stellen' },
		...(mac ? [{ text: 'Fehlt der Eintrag: Systemeinstellungen, „Mitteilungen“, dort den Browser erlauben' }] : []),
		back
	];
}

/** The push service has taken the message, but nothing shows: then the system holds it back. */
export function silentHints({ platform, mac, standalone, browser }: PushEnvironment): string[] {
	const name = standalone ? 'Fulmio' : { chrome: 'Google Chrome', edge: 'Microsoft Edge', firefox: 'Firefox', safari: 'Safari', samsung: 'Samsung Internet', other: 'deinen Browser' }[browser];
	if (platform === 'ios') return ['Ist ein Fokus wie „Nicht stören“ an? Dann warten Meldungen in der Mitteilungszentrale.', 'Einstellungen, „Mitteilungen“, „Fulmio“: Sind Töne und Banner an?'];
	if (platform === 'android') return ['Ist „Bitte nicht stören“ an?', `Einstellungen, „Apps“, „${name}“: Sind Benachrichtigungen erlaubt und der Akku nicht eingeschränkt?`];
	if (mac) return ['Ist ein Fokus wie „Nicht stören“ an?', `Systemeinstellungen, „Mitteilungen“, „${name}“: Sind sie dort erlaubt?`];
	return ['Ist „Nicht stören“ an?', `Einstellungen, „System“, „Benachrichtigungen“: Sind sie für ${name} an?`];
}

/** Name of another device for the list: "iPhone, App" or "Chrome auf dem Mac" */
export function deviceName(userAgent: string | null | undefined): string {
	if (!userAgent) return 'Unbekanntes Gerät';
	const names = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', samsung: 'Samsung Internet', other: 'Browser' };
	// Only the app on the home screen gets push there
	if (/iPhone/.test(userAgent)) return 'iPhone';
	if (/iPad/.test(userAgent)) return 'iPad';
	const where = /Android/.test(userAgent) ? 'unter Android' : /Windows/.test(userAgent) ? 'unter Windows' : /Macintosh/.test(userAgent) ? 'auf dem Mac' : /CrOS/.test(userAgent) ? 'auf dem Chromebook' : /Linux/.test(userAgent) ? 'unter Linux' : '';
	return [names[browserOf(userAgent)], where].filter(Boolean).join(' ');
}
