import { describe, expect, it } from 'vitest';
import { formatDollars, pricePerMillion, readNumber, searchModels, type AdminModel } from './adminApi';

const model = (id: string, name: string, completion_price: number): AdminModel => ({ id, name, prompt_price: 0, completion_price, context_length: 0, images: false, user_choice: false, score: 0, top_score: 0, sentence_ms: 0, expires: '', gone: false });

describe('Verwaltung von Crew', () => {
	it('zeigt kleine Beträge genau genug', () => {
		expect(formatDollars(0)).toBe('0,00 $');
		expect(formatDollars(0.00069)).toBe('0,0007 $');
		expect(formatDollars(12.5)).toBe('12,50 $');
		expect(pricePerMillion(0.0000005)).toBe('0,50 $');
	});

	it('liest Zahlen mit Komma und lehnt Unsinn ab', () => {
		expect(readNumber(' 0,25 ')).toBe(0.25);
		expect(readNumber('0')).toBe(0);
		for (const text of ['', 'abc', '-1', '1,2,3']) expect(readNumber(text), text).toBeNull();
	});

	it('findet Modelle nach allen Wörtern, günstige zuerst, ohne die vorhandenen', () => {
		const catalog = [model('a/gross-2', 'A: Gross 2', 9), model('a/klein-2', 'A: Klein 2', 1), model('b/klein', 'B: Klein', 0.5)];
		expect(searchModels(catalog, 'a: 2', new Set()).map((m) => m.id)).toEqual(['a/klein-2', 'a/gross-2']);
		expect(searchModels(catalog, 'KLEIN', new Set(['b/klein'])).map((m) => m.id)).toEqual(['a/klein-2']);
		expect(searchModels(catalog, '  ', new Set())).toEqual([]);
	});
});
