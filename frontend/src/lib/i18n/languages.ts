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

export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && Object.hasOwn(LANGUAGES, value);

/**
 * @param known What was chosen on this device or came with an account
 * @param preferred Languages of the browser, the favourite first ("de-AT", "en")
 */
export function startLanguage(known: string | null, preferred: readonly string[]): Language {
	if (isLanguage(known)) return known;
	return preferred.map((tag) => tag.split('-')[0].toLowerCase()).find(isLanguage) ?? 'en';
}
