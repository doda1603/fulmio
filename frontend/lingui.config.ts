import { defineConfig } from '@lingui/cli';
import { formatter } from '@lingui/format-po';
import { LANGUAGES, SOURCE_LANGUAGE } from './src/lib/i18n/languages.ts';

// The German texts stay in the code. `npm run texts` collects them into src/locales, one file per
// language, and there they are translated. A module that is translated gets files of its own.
export default defineConfig({
	sourceLocale: SOURCE_LANGUAGE,
	locales: Object.keys(LANGUAGES),
	fallbackLocales: { default: SOURCE_LANGUAGE },
	catalogs: [{ path: '<rootDir>/src/locales/{locale}/app', include: ['<rootDir>/src'], exclude: ['**/*.test.ts'] }],
	// Without line numbers and dates: otherwise every change moves half of the file
	format: formatter({ lineNumbers: false }),
	orderBy: 'message'
});
