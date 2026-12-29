import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, matchesGlob, normalize } from 'node:path';
import { formatter } from '@lingui/format-po';
import { describe, expect, it } from 'vitest';
import { AREAS } from './areas';
import { LANGUAGES, SOURCE_LANGUAGE, startLanguage } from './languages';
import { SERVER_TEXTS, serverText } from './serverText';

const SRC = join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

/** Every file `entry` loads with it, with `later` also those behind import() */
function loadedWith(entry: string, later = false): string[] {
	const seen = new Set<string>();
	const visit = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		const source = read(file);
		const specs = [...source.matchAll(/^(?:import|export)\s(?!type\b)(?:[^'"]*?\sfrom\s)?['"]([^'"]+)['"]/gm)];
		// The router names the pages, they are looked at one by one
		if (later && file !== 'router.tsx') specs.push(...source.matchAll(/\bimport\(['"]([^'"]+)['"]\)/g));
		for (const [, spec] of specs) {
			const path = spec.startsWith('$lib/') ? spec.replace('$lib/', 'lib/') : spec.startsWith('.') ? normalize(join(dirname(file), spec)) : null;
			const found = path && [path, `${path}.ts`, `${path}.tsx`].find((p) => /\.tsx?$/.test(p) && existsSync(join(SRC, p)));
			if (found) visit(found);
		}
	};
	visit(entry);
	return [...seen];
}
const withTexts = (files: string[]) => files.filter((file) => /@lingui\/(core|react)\/macro/.test(read(file)));

describe('translations', async () => {
	const { parse } = formatter();
	const idsIn = (text: string) => [...text.matchAll(/\{(\w+)|<\/?(\d+)\/?>/g)].map(([hit]) => hit).sort();

	const others = Object.keys(LANGUAGES).filter((l) => l !== SOURCE_LANGUAGE);
	const said = new Map<string, string | undefined>();
	for (const [lang, area] of others.flatMap((l) => ['app', ...Object.keys(AREAS)].map((a) => [l, a]))) {
		const language = `${lang}/${area}`;
		const messages = await parse(read(`locales/${language}.po`), { locale: lang, sourceLocale: SOURCE_LANGUAGE, filename: `${area}.po` });

		it(`${language}: nothing is missing`, () => {
			expect(Object.values(messages).filter((m) => !m.translation).map((m) => m.message)).toEqual([]);
		});

		it(`${language}: the same values and links as in German`, () => {
			const different = Object.values(messages).filter((m) => m.translation && !/, plural,/.test(m.message!) && idsIn(m.message!).join() !== idsIn(m.translation!).join());
			expect(different.map((m) => m.message)).toEqual([]);
		});

		it(`${language}: German quotes stay in German`, () => {
			expect(Object.values(messages).filter((m) => /„/.test(m.translation ?? '')).map((m) => m.translation)).toEqual([]);
		});

		// A module's texts come on top of those of the app, the same key would change what the app says.
		// Two meanings of one German word need a context: t({ message: 'Offen', context: 'still to buy' })
		it(`${language}: a text of several files reads the same in all of them`, () => {
			const clashes = Object.entries(messages).filter(([id, m]) => said.has(`${lang} ${id}`) && said.get(`${lang} ${id}`) !== m.translation);
			expect(clashes.map(([, m]) => m.message)).toEqual([]);
			for (const [id, m] of Object.entries(messages)) said.set(`${lang} ${id}`, m.translation);
		});
	}
});

describe('order of loading', () => {
	it('finds the files at all', () => {
		expect(withTexts(loadedWith('app.tsx')).length).toBeGreaterThan(10);
	});

	it('main.tsx imports no text before there is a language', () => {
		expect(withTexts(loadedWith('main.tsx'))).toEqual([]);
	});

	it('the texts of a module are there before its files, and nobody else needs them', () => {
		const areaOf = (file: string) => Object.entries(AREAS).find(([, patterns]) => patterns.some((pattern) => matchesGlob(file, pattern)))?.[0];
		const pages = [...read('router.tsx').matchAll(/'(\/[^']*)': (?:inArea\('(\w+)', )?\(\) => import\('\.\/([^']+)'\)/g)];
		expect(pages.length).toBeGreaterThan(15);
		const entries = [...pages.map(([, path, area, file]) => ({ path, area, file: `${file}.tsx` })), { path: 'start', area: undefined, file: 'app.tsx' }];
		const wrong = entries.flatMap(({ path, area, file }) =>
			withTexts(loadedWith(file, true))
				.filter((used) => areaOf(used) && areaOf(used) !== area)
				.map((used) => `${path} needs ${used} of ${areaOf(used)}`)
		);
		expect(wrong).toEqual([]);
	});

	it('the service worker has no language and no texts', () => {
		expect(withTexts(loadedWith('service-worker.ts'))).toEqual([]);
	});
});

describe('startLanguage', () => {
	it('stays German until it is open to all, unless something is stored', () => {
		expect(startLanguage(null, ['en-US'], false)).toBe('de');
		expect(startLanguage('en', ['de'], false)).toBe('en');
	});

	it('goes by the browser, and is English for everybody else', () => {
		expect(startLanguage(null, ['de-AT', 'en'], true)).toBe('de');
		expect(startLanguage(null, ['fr', 'de'], true)).toBe('de');
		expect(startLanguage(null, ['fr-FR'], true)).toBe('en');
		expect(startLanguage(null, [], true)).toBe('en');
		expect(startLanguage('xx', ['en'], true)).toBe('en');
	});
});

describe('serverText', () => {
	it('knows every code of the backend, and none besides', () => {
		const api = join(SRC, '../../backend/internal/api');
		const sent = ['auth', 'account', 'ai_consent', 'invite', 'push', 'shopping_list', 'shopping_together', 'consumption'].flatMap((name) => {
			const source = readFileSync(join(api, `${name}_handler.go`), 'utf8');
			return [...source.matchAll(/refuse(?:Over)?\(c, (?:http\.\w+, )?"(\w+)"|internalErrorAs\(c, err, "(\w+)"|UserRateLimit\([^\n]*, "(\w+)"\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
		});
		// What is wrong with a template, the model says
		const templates = readFileSync(join(api, '../models/shopping_together.go'), 'utf8');
		sent.push(...[...templates.matchAll(/&TemplateError\{(?:Code: )?"(\w+)"/g)].map((m) => m[1]));
		expect(Object.keys(SERVER_TEXTS).sort()).toEqual([...new Set(sent)].sort());
	});

	it('takes the sentence of the server only if it is in the language on screen', () => {
		expect(serverText({ error: 'The list is full', lang: 'en' }, 'Fallback', 'en')).toBe('The list is full');
		expect(serverText({ error: 'The list is full', lang: 'en' }, 'Fallback', 'de')).toBe('Fallback');
		expect(serverText({ error: 'Liste ist voll', lang: 'de' }, 'Fallback', 'de')).toBe('Liste ist voll');
		expect(serverText({ code: 'wrong_login', error: 'egal' }, 'Fallback')).toBe('Benutzername oder Passwort stimmt nicht.');
		expect(serverText({ error: 'Liste ist voll' }, 'Fallback', 'de')).toBe('Liste ist voll');
		expect(serverText({ error: 'Liste ist voll' }, 'Fallback', 'en')).toBe('Fallback');
		expect(serverText(null, 'Fallback')).toBe('Fallback');
	});
});
