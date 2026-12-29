import { afterHolds } from '../pwa/appUpdate';
import { keepLanguage, language, storeLanguage } from './language';
import { isLanguage, type Language } from './languages';

const reload = () => window.location.reload();

/**
 * Starts the app anew in another language, at once or when nothing holds the page any more (a running call).
 * `waiting`: it comes later. `failed`: this device keeps nothing, the language stays.
 */
export function switchLanguage(next: Language): 'now' | 'waiting' | 'failed' {
	if (!storeLanguage(next)) return 'failed';
	// Back to the one on screen: nothing to load, and what was waiting is off
	return afterHolds(next === language ? null : reload) ? 'now' : 'waiting';
}

/** Signing in: the account brings its language along. True if the page loads anew for it. */
export function takeAccountLanguage(of: string | undefined): boolean {
	if (!isLanguage(of)) return false;
	if (of !== language) return switchLanguage(of) === 'now';
	keepLanguage(of);
	return false;
}

/**
 * The language was changed on another device. A page nobody has touched yet follows at once,
 * any other one keeps what is being typed and changes with the next start.
 */
export function followAccountLanguage(of: string | undefined): void {
	if (!isLanguage(of)) return;
	if (of === language) return keepLanguage(of);
	if (!storeLanguage(of)) return;
	if (navigator.userActivation?.hasBeenActive === false) afterHolds(reload);
}
