import { i18n, type Messages } from '@lingui/core';
import { language } from './language';
import type { Language } from './languages';

// A file per language, so that nobody loads the other ones
const TEXTS: Record<Language, () => Promise<{ messages: Messages }>> = {
	de: () => import('../../locales/de/app.po'),
	en: () => import('../../locales/en/app.po')
};

/** Has to be done before the first file with a text in it is imported, see main.tsx. */
export async function loadTexts(): Promise<void> {
	const { messages } = await TEXTS[language]();
	i18n.loadAndActivate({ locale: language, messages });
	document.documentElement.lang = language;
}
