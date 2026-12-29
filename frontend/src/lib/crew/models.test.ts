import { describe, expect, it } from 'vitest';
import { answerCents, answersPerDay, describeModel, endOf, formatCents, isQuick, nameParts, sentenceSeconds, sortModels, tempoCandidates, topModels } from './models';
import type { ModelFacts } from './types';

const model = (id: string, part: Partial<ModelFacts> = {}): ModelFacts => ({
	id, name: `Firma: ${id}`, prompt_price: 1e-7, completion_price: 5e-7, images: false, score: 0, top_score: 59, sentence_ms: 0, expires: '', gone: false, ...part
});
const price = (cents: number): Partial<ModelFacts> => ({ prompt_price: cents / 100 / 3000, completion_price: cents / 100 / 3000 });

// Numbers from December 27, 2026
const haiku = model('haiku', { score: 34, sentence_ms: 780 });
const sonnet = model('sonnet', { score: 59, prompt_price: 2e-6, completion_price: 1e-5, sentence_ms: 2400 });
const deepseek = model('deepseek', { score: 40, ...price(0.01), sentence_ms: 1090 });
const winzig = model('winzig', { score: 19, ...price(0.005), sentence_ms: 300 });
const neu = model('neu', { ...price(0.02) });
const all = [haiku, sonnet, deepseek, winzig, neu];
const ids = (list: ModelFacts[]) => list.map((m) => m.id).join(' ');

describe('Modellwahl', () => {
	it('rechnet Preis und Tempo in etwas Vorstellbares um', () => {
		expect(answerCents(haiku)).toBeCloseTo(0.05);
		expect(answerCents(sonnet)).toBeCloseTo(1);
		expect([0, 0.004, 0.05, 0.355, 1, 2.25].map(formatCents)).toEqual(['kostenlos', 'unter 0,01 ct', '0,05 ct', '0,36 ct', '1 ct', '2,3 ct']);
		expect(sentenceSeconds(haiku)).toBeCloseTo(0.78, 2);
		expect(sentenceSeconds(neu)).toBeNull();
		expect([haiku, deepseek, neu].map(isQuick)).toEqual([true, false, false]);
	});

	it('sagt, wie weit das Tagesbudget reicht, und verspricht nicht zu viel', () => {
		expect(answersPerDay(haiku, 0.2)).toBe('rund 400 am Tag');
		expect(answersPerDay(sonnet, 0.2)).toBe('rund 20 am Tag');
		expect(answersPerDay(model('x', price(0.033)), 0.2)).toBe('rund 600 am Tag');
		expect(answersPerDay(model('x', price(0.01)), 1)).toBe('rund 10.000 am Tag');
		expect(answersPerDay(model('x', price(3)), 0.2)).toBe('rund 6 am Tag');
		expect(answersPerDay(model('x', price(30)), 0.2)).toContain('reicht nicht');
		expect(answersPerDay(haiku, 0)).toBeNull();
	});

	it('sortiert, ohne etwas wegzulassen: nicht Vergleichbares steht hinten', () => {
		expect(ids(sortModels(all, 'value'))).toBe('deepseek haiku sonnet winzig neu');
		expect(ids(sortModels(all, 'strong'))).toBe('sonnet deepseek haiku winzig neu');
		expect(ids(sortModels(all, 'quick'))).toBe('winzig haiku deepseek sonnet neu');
		expect(ids(sortModels(all, 'cheap'))).toBe('winzig deepseek neu haiku sonnet');
	});

	it('empfiehlt in den Top 10 nichts Schwaches, Unbewertetes oder Abgeschaltetes', () => {
		expect(ids(topModels(all, 'value'))).toBe('deepseek haiku sonnet');
		expect(ids(topModels(all, 'quick'))).toBe('haiku deepseek sonnet');
		expect(ids(topModels([neu, { ...sonnet, sentence_ms: 0 }], 'quick'))).toBe('');
		expect(ids(topModels(all, 'strong'))).toBe('sonnet deepseek haiku winzig');
		expect(ids(topModels([...all, { ...sonnet, id: 'weg', gone: true }], 'strong', 2))).toBe('sonnet deepseek');
	});

	it('misst zuerst, was schon da ist, dann die mit gutem Preis', () => {
		expect(ids(tempoCandidates(all, new Set(['neu']), 3))).toBe('neu deepseek haiku');
	});

	it('ordnet jedes Modell in einem Satz ein', () => {
		expect([sonnet, deepseek, haiku, winzig, neu].map(describeModel)).toEqual([
			'Für knifflige Aufgaben, kostet dafür mehr.', 'Guter Allrounder für den Alltag, günstig.', 'Guter Allrounder für den Alltag, günstig.',
			'Für einfache Aufgaben, dafür günstig.', 'Günstig, aber noch nicht unabhängig bewertet.'
		]);
		expect(describeModel(model('x', { score: 50, ...price(0.2) }))).toBe('Sehr stark für seinen Preis.');
		expect(describeModel(model('x', { score: 32, ...price(0.6) }))).toContain('gibt es Stärkeres');
	});

	it('warnt rechtzeitig vor dem Ende', () => {
		const now = new Date('2026-12-27T10:00');
		expect(endOf(model('x', { expires: '2027-02-09' }), now)).toBe('Wird am 9. Februar 2027 abgeschaltet');
		expect(endOf(model('x', { expires: '2027-12-09' }), now)).toBeNull();
		expect(endOf(model('x', { expires: '2026-12-01' }), now)).toBe('Ist abgeschaltet');
		expect(endOf(model('x', { gone: true }), now)).toBe('Wird nicht mehr angeboten');
		expect(endOf(haiku, now)).toBeNull();
	});

	it('trennt Anbieter und Namen', () => {
		expect(nameParts('Anthropic: Claude Haiku 5.5')).toEqual({ maker: 'Anthropic', short: 'Claude Haiku 5.5' });
		expect(nameParts('Ohne')).toEqual({ maker: '', short: 'Ohne' });
	});
});
