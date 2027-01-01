// What runs once per visit, outside of the components. Imported first in app.tsx: every
// request to our own API gets its time limit before anything asks for something.
import { config } from '$lib/config';
import { installApiTimeout } from '$lib/net/apiTimeout';
import { initOfflineDetection, syncPendingMutations } from '$lib/offlineService';
import { authService } from '$lib/authService';
import { startAppUpdates, type AppUpdates } from '$lib/pwa/appUpdate';
import { ownPath, type WorkerMessage } from '$lib/pwa/pushWorker';
import { inApp } from '$lib/native/shell';
import { watchInstall } from '$lib/installPrompt';

installApiTimeout(config.apiBaseUrl);
watchInstall();

/**
 * Starts what works in the background. `show` changes to another page without loading the app anew.
 * Returns what it wants to know about page changes.
 */
export function startApp(show: (url: string) => void): Pick<AppUpdates, 'pageChanged'> {
	initOfflineDetection();

	// Changes to the shopping list that did not get through in the store
	void import('$lib/shoppingSync').then((sync) => sync.startShoppingSync());

	window.addEventListener('online', () => void syncPendingMutations());
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible' && navigator.onLine) void syncPendingMutations();
	});

	// Push on this device: gets a lost subscription back, and ends it when signing out
	void Promise.all([import('$lib/push/pushHere'), import('$lib/push/notices')]).then(([{ pushHere, watchPush }, { notices, watchNotices }]) => {
		authService.beforeLogout = () => Promise.all([pushHere.release(), notices.clear()]);
		watchPush();
		watchNotices();
	});

	if ('serviceWorker' in navigator) {
		// Tapped on a message. Loading the address would end a running call and throw away what is open.
		navigator.serviceWorker.addEventListener('message', ({ data, ports }: MessageEvent<WorkerMessage>) => {
			if (data?.type !== 'OPEN') return;
			ports[0]?.postMessage(true);
			show(ownPath(data.url));
		});
	}

	// `caches` only exists on https and localhost
	void import('$lib/pwa/leftovers').then(({ clearLeftovers }) => clearLeftovers(window.localStorage, window.caches));

	// The apps bring their files along and get new ones from the store
	// (written out like this, the build for the web leaves the file behind the import() away)
	if (import.meta.env.MODE === 'app') void import('$lib/native/appVersion').then(({ watchAppVersion }) => watchAppVersion());
	if (import.meta.env.DEV || inApp) return { pageChanged() {} };
	if ('serviceWorker' in navigator) {
		// After `load`, so that filling its cache does not slow down the first page
		window.addEventListener('load', () => void navigator.serviceWorker.register('/service-worker.js'));
	}
	return startAppUpdates(document.querySelector<HTMLMetaElement>('meta[name=build]')!.content);
}
