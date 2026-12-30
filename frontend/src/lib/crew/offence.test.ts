import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFilter } from './offence';

const models = resolve(process.cwd(), '../backend/internal/models');
const list = readFileSync(`${models}/crew_words.txt`, 'utf8')
	.split('\n')
	.map((line) => line.trim())
	.filter((line) => line && !line.startsWith('#'));
/** The server checks itself with the same ones (crew_filter_test.go) */
const examples = JSON.parse(readFileSync(`${models}/testdata/crew_filter.json`, 'utf8')) as {
	finds: Record<string, string>;
	leaves: string[];
	own: { add: string[]; allow: string[]; texts: Record<string, boolean> };
};

describe('Filter auf dem Gerät', () => {
	const offence = createFilter({ list, add: [], allow: [] });

	it('findet dasselbe wie der Server', () => {
		expect(Object.fromEntries(Object.keys(examples.finds).map((text) => [text, offence(text)]))).toEqual(examples.finds);
	});

	it('lässt dieselben Sätze in Ruhe', () => {
		expect(examples.leaves.filter((text) => offence(text))).toEqual([]);
	});

	it('kennt die eigenen Wörter des Superadmins', () => {
		const { add, allow, texts } = examples.own;
		const own = createFilter({ list, add, allow });
		expect(Object.fromEntries(Object.keys(texts).map((text) => [text, own(text) !== '']))).toEqual(texts);
	});

	it('bleibt auch bei langen Texten schnell', () => {
		const text = 'Morgen um acht treffen wir uns am Bahnhof, bringst du die Karten mit? '.repeat(57).slice(0, 4000);
		const begin = performance.now();
		for (let i = 0; i < 20; i++) offence(text);
		expect((performance.now() - begin) / 20).toBeLessThan(25);
	});
});
