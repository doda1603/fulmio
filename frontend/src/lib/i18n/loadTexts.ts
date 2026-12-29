import { i18n, type Messages } from '@lingui/core';
import type { Area } from './areas';
import { language } from './language';

// A file per language and area, so that nobody loads the other ones
const TEXTS = import.meta.glob<{ messages: Messages }>('../../locales/*/*.po');

const loaded = new Map<Area, Promise<void>>();

async function load(area: Area): Promise<void> {
	const { messages } = await TEXTS[`../../locales/${language}/${area}.po`]();
	// Adds to what is there
	i18n.loadAndActivate({ locale: language, messages: { ...i18n.messages, ...messages } });
}

/** Has to be done before the first file with a text of the area is imported, see main.tsx and router.tsx. */
export function loadTexts(area: Area): Promise<void> {
	let done = loaded.get(area);
	if (!done) {
		done = load(area);
		loaded.set(area, done);
		// Without a connection: the next try asks again
		done.catch(() => loaded.delete(area));
	}
	return done;
}
