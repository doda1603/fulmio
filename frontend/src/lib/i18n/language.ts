// The language of this page. It stays the same until the page is loaded anew: many texts are made once,
// when their file is imported, and the React Compiler keeps what it has drawn. Switching without a reload
// leaves both in the old language (tried out in December 2026).
import { LANGUAGES, SOURCE_LANGUAGE, startLanguage, type Language } from './languages';

const KEY = 'language';

function stored(): string | null {
	try {
		return localStorage.getItem(KEY);
	} catch {
		// The service worker has no localStorage, some private windows refuse it
		return null;
	}
}

/**
 * The language of the account that is signed in here. A device that never switched has nothing stored of
 * its own, and must not start in the language of its browser first. Accounts without one are from before
 * there was a choice, when everything was German.
 */
function ofAccount(): string | null {
	try {
		const account = localStorage.getItem('current_user');
		return account && ((JSON.parse(account) as { language?: string }).language ?? SOURCE_LANGUAGE);
	} catch {
		return null;
	}
}

export const language: Language = startLanguage(stored() ?? ofAccount(), typeof navigator === 'undefined' ? [] : navigator.languages);

/** For Intl and toLocaleString, never a fixed 'de-DE' */
export const locale = LANGUAGES[language].locale;

/** Remembers the language for the next start. False if the device does not keep it: a reload would change nothing then. */
export function storeLanguage(next: Language): boolean {
	try {
		localStorage.setItem(KEY, next);
	} catch {
		return false;
	}
	return stored() === next;
}

/** Keeps the language of the account for after signing out, unless something was already chosen here */
export function keepLanguage(of: Language): void {
	if (stored() === null) storeLanguage(of);
}
