// Which languages there are and which one the app starts in. The server knows the same list
// (backend/internal/models/language.go), a test compares both.

/** `locale` decides how numbers and dates look. British English: 24 hours, day before month, week from Monday. */
export const LANGUAGES = {
	de: { name: 'Deutsch', locale: 'de-DE' },
	en: { name: 'English', locale: 'en-GB' }
} as const;

export type Language = keyof typeof LANGUAGES;

/** The texts in the code are in this language, everything missing in another one falls back to it. */
export const SOURCE_LANGUAGE: Language = 'de';

/**
 * False until every module is translated: only admins get the choice, and nobody else ends up in an
 * app that is half German. Devices then go by the language of their browser as well.
 */
export const OPEN_TO_ALL: boolean = false;

export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && Object.hasOwn(LANGUAGES, value);

/**
 * @param stored What was chosen on this device or came with an account
 * @param preferred Languages of the browser, the favourite first ("de-AT", "en")
 */
export function startLanguage(stored: string | null, preferred: readonly string[], open = OPEN_TO_ALL): Language {
	if (isLanguage(stored)) return stored;
	if (!open) return SOURCE_LANGUAGE;
	return preferred.map((tag) => tag.split('-')[0].toLowerCase()).find(isLanguage) ?? 'en';
}
