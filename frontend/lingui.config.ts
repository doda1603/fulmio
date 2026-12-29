import { defineConfig } from '@lingui/cli';
import { formatter } from '@lingui/format-po';
import { AREAS } from './src/lib/i18n/areas.ts';
import { LANGUAGES, SOURCE_LANGUAGE } from './src/lib/i18n/languages.ts';

// The German texts stay in the code. `npm run texts` collects them into src/locales, one file per
// language and area, and there they are translated.
const tests = '**/*.test.ts';
const filesOf = (patterns: readonly string[]) => patterns.map((pattern) => `<rootDir>/src/${pattern}`);
const catalog = (area: string, include: string[], exclude: string[]) => ({ path: `<rootDir>/src/locales/{locale}/${area}`, include, exclude });

export default defineConfig({
	sourceLocale: SOURCE_LANGUAGE,
	locales: Object.keys(LANGUAGES),
	fallbackLocales: { default: SOURCE_LANGUAGE },
	catalogs: [
		catalog('app', filesOf(['**/*.{ts,tsx}']), [tests, ...filesOf(Object.values(AREAS).flat())]),
		...Object.entries(AREAS).map(([area, patterns]) => catalog(area, filesOf(patterns), [tests]))
	],
	// Without line numbers and dates: otherwise every change moves half of the file
	format: formatter({ lineNumbers: false }),
	orderBy: 'message'
});
