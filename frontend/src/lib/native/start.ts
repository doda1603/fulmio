/**
 * Runs before the page is drawn, only in the apps for iOS and Android (see main.tsx). What the web view
 * does not have or does badly gets the same name it has in the browser, so the rest of the code does
 * not have to know where it runs.
 */
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { WEB_ORIGIN } from '../addresses';
import { config } from '../config';
import { goBack } from './back';
import { fulmio } from './bridge';
import { withOfflineCopies } from './offlineCopies';
import { pushNames } from './push';
import { createShare } from './sharing';
import { followGround } from './statusBar';

/** `navigator` only has getters for most of this */
const put = (name: keyof Navigator, value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true });

function locate(done: PositionCallback, failed?: PositionErrorCallback | null, { enableHighAccuracy = false, timeout = 30_000, maximumAge = 0 }: PositionOptions = {}): void {
	fulmio.locate({ precise: enableHighAccuracy, timeout: Math.min(timeout, 60_000), maximumAge: Math.min(maximumAge, 24 * 60 * 60_000) }).then(
		({ timestamp, ...coords }) => done({ coords, timestamp } as unknown as GeolocationPosition),
		(error: { code?: string; message?: string }) => {
			const code = error.code === 'DENIED' ? 1 : error.code === 'TIMEOUT' ? 3 : 2;
			failed?.({ code, message: error.message ?? '', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
		}
	);
}

/** Wake Lock as the page knows it. Every request holds the screen on until it is released. */
function createWakeLock() {
	let held = 0;
	const tell = () => void fulmio.keepAwake({ on: held > 0 });
	return {
		async request(): Promise<WakeLockSentinel> {
			held++;
			tell();
			const target = new EventTarget();
			let released = false;
			return Object.assign(target, {
				type: 'screen' as const,
				get released() {
					return released;
				},
				onrelease: null,
				async release() {
					if (released) return;
					released = true;
					held--;
					tell();
					target.dispatchEvent(new Event('release'));
				}
			}) as WakeLockSentinel;
		}
	};
}

/** Links to pages of Fulmio in a new tab open on the web: the system cannot open an address inside of the app. */
function openOutside(event: MouseEvent): void {
	const link = (event.target as Element | null)?.closest?.('a[target="_blank"]');
	if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin) return;
	event.preventDefault();
	window.open(`${WEB_ORIGIN}${link.pathname}${link.search}${link.hash}`, '_blank');
}

export async function startNative(): Promise<void> {
	globalThis.fetch = withOfflineCopies(globalThis.fetch.bind(globalThis), config.apiBaseUrl);
	put('share', createShare(fulmio));
	put('canShare', () => true);
	document.addEventListener('click', openOutside, true);

	if (Capacitor.getPlatform() === 'ios') {
		// Without anybody listening at the window the web view also handles a tap itself. A field that moves out of the
		// way of the keyboard (ShoppingComposer.tsx, focusField in Crew) then had the page scrolled to its old place.
		window.addEventListener('touchstart', () => {}, { passive: true });
		put('geolocation', { getCurrentPosition: locate });
		put('wakeLock', createWakeLock());
		put('setAppBadge', (count: number) => fulmio.setBadge({ count }));
		put('clearAppBadge', () => fulmio.setBadge({ count: 0 }));
	} else {
		void App.addListener('backButton', ({ canGoBack }) =>
			goBack({
				dialogOpen: () => document.querySelector('[role="dialog"], [role="menu"], dialog[open]') !== null,
				escape: () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
				pageBack: () => {
					if (canGoBack) history.back();
					return canGoBack;
				},
				leave: () => void App.minimizeApp()
			})
		);
	}
	followGround();

	const push = await pushNames(fulmio, (returned) => document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && returned()));
	if (push) {
		Object.assign(globalThis, { Notification: push.Notification, PushManager: push.PushManager });
		put('serviceWorker', push.serviceWorker);
	}
}
