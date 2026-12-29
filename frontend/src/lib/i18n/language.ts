// The language of this page. It stays the same until the page is loaded anew: many texts are made once,
// when their file is imported, and the React Compiler keeps what it has drawn. Switching without a reload
// leaves both in the old language (tried out in December 2026).
import { LANGUAGES, OPEN_TO_ALL, startLanguage, type Language } from './languages';

const KEY = 'language';

function stored(): string | null {
	try {
		return localStorage.getItem(KEY);
	} catch {
		// The service worker has no localStorage, some private windows refuse it
		return null;
	}
}

export const language: Language = startLanguage(stored(), typeof navigator === 'undefined' ? [] : navigator.languages);

/** For Intl and toLocaleString, never a fixed 'de-DE' */
export const locale = LANGUAGES[language].locale;

/** Until it is open to all: admins, and devices one of them has already switched. So signing in and registering can be tried out there. */
export const mayChooseLanguage = (admin = false): boolean => OPEN_TO_ALL || admin || stored() !== null;

/** Remembers the language for the next start. False if the device does not keep it: a reload would change nothing then. */
export function storeLanguage(next: Language): boolean {
	try {
		localStorage.setItem(KEY, next);
	} catch {
		return false;
	}
	return stored() === next;
}
