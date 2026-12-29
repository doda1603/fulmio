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
 * For everybody nobody knows yet, whatever their browser says: the first page is the same for all, and
 * the other languages stand next to the form (LanguageSelect).
 */
export const FIRST_LANGUAGE: Language = 'en';

/** @param known What was chosen on this device or came with an account */
export const startLanguage = (known: string | null): Language => (isLanguage(known) ? known : FIRST_LANGUAGE);
