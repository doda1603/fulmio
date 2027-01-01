import type { InstallPromptEvent } from './authForm';
import { writable } from './store';

/**
 * The browser's own dialog for installing Fulmio, as Chrome, Edge and their relatives offer it. They do so
 * once per visit and whenever they like, often before the page with the button is there. Null elsewhere.
 */
export const installPrompt = writable<InstallPromptEvent | null>(null);

/** Somebody has just installed it, no matter which way. */
export const justInstalled = writable(false);

export function watchInstall(): void {
	window.addEventListener('beforeinstallprompt', (event) => installPrompt.set(event as InstallPromptEvent));
	window.addEventListener('appinstalled', () => {
		installPrompt.set(null);
		justInstalled.set(true);
	});
}

/** Straight in the click, the browser opens it only then. It works once: whoever closes it goes by the steps. */
export async function openInstallPrompt(event: InstallPromptEvent): Promise<void> {
	installPrompt.set(null);
	// Another button may have used it up already
	await event.prompt().catch(() => undefined);
}
