import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { formatter } from '@lingui/format-po';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, SOURCE_LANGUAGE, startLanguage } from './languages';
import { SERVER_TEXTS, serverText } from './serverText';

const SRC = join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

/** Every file `entry` loads with it, without those behind import() */
function loadedWith(entry: string): string[] {
	const seen = new Set<string>();
	const visit = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		for (const [, spec] of read(file).matchAll(/^(?:import|export)\s(?!type\b)(?:[^'"]*?\sfrom\s)?['"]([^'"]+)['"]/gm)) {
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

	for (const language of Object.keys(LANGUAGES).filter((l) => l !== SOURCE_LANGUAGE)) {
		const messages = await parse(read(`locales/${language}/app.po`), { locale: language, sourceLocale: SOURCE_LANGUAGE, filename: 'app.po' });

		it(`${language}: nothing is missing`, () => {
			expect(Object.values(messages).filter((m) => !m.translation).map((m) => m.message)).toEqual([]);
		});

		it(`${language}: the same values and links as in German`, () => {
			const different = Object.values(messages).filter((m) => !/, plural,/.test(m.message!) && idsIn(m.message!).join() !== idsIn(m.translation!).join());
			// "8 Uhr" is "8:00", and nothing else may lose a value
			expect(different.map((m) => m.message)).toEqual([]);
		});

		it(`${language}: German quotes stay in German`, () => {
			expect(Object.values(messages).filter((m) => /„/.test(m.translation!)).map((m) => m.translation)).toEqual([]);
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
		const sent = ['auth', 'account', 'ai_consent', 'invite', 'push'].flatMap((name) => {
			const source = readFileSync(join(api, `${name}_handler.go`), 'utf8');
			return [...source.matchAll(/refuse\(c, http\.\w+, "(\w+)"|internalErrorAs\(c, err, "(\w+)"|UserRateLimit\([^\n]*, "(\w+)"\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
		});
		expect(Object.keys(SERVER_TEXTS).sort()).toEqual([...new Set(sent)].sort());
	});

	it('takes the German sentence of the server only in German', () => {
		expect(serverText({ code: 'wrong_login', error: 'egal' }, 'Fallback')).toBe('Benutzername oder Passwort stimmt nicht.');
		expect(serverText({ error: 'Liste ist voll' }, 'Fallback', 'de')).toBe('Liste ist voll');
		expect(serverText({ error: 'Liste ist voll' }, 'Fallback', 'en')).toBe('Fallback');
		expect(serverText(null, 'Fallback')).toBe('Fallback');
	});
});
