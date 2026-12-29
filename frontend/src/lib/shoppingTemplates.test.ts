import { describe, expect, it } from 'vitest';
import type { ShoppingListItem } from './shoppingListService';
import { TEMPLATE_EXAMPLES, addQuantities, matchTemplates, parseTemplateText, planTemplate, templateText, type TemplateItem } from './shoppingTemplates';

const item = (name: string, quantity: string | null = null, is_purchased = false): ShoppingListItem => ({
	id: name, name, quantity, is_purchased, sort_order: 0, created_at: '', updated_at: ''
});

describe('addQuantities', () => {
	it.each([
		['300g', '500g', '800g'],
		['2', '3', '5'],
		['1,5 l', '1 l', '2,5 l'],
		['0,1kg', '0,2kg', '0,3kg'],
		['1 Glas', '200g', '1 Glas + 200g'],
		['2-3', '2', '2-3 + 2'],
		['ca. 500g', '500g', 'ca. 500g + 500g']
	])('%s und %s', (a, b, sum) => expect(addQuantities(a, b)).toBe(sum));
});

describe('Text einer Vorlage', () => {
	it('liest Zeilen und Kommas und zählt Doppeltes zusammen', () => {
		expect(parseTemplateText('500g Hack\n2 Zwiebeln, Butter\n\n- 250g hack')).toEqual([
			{ name: 'Hack', quantity: '750g' },
			{ name: 'Zwiebeln', quantity: '2' },
			{ name: 'Butter', quantity: null }
		]);
	});
	it('kommt aus dem Editor unverändert zurück', () => {
		const items: TemplateItem[] = [
			...TEMPLATE_EXAMPLES.flatMap((example) => example.items.slice(0, 6)),
			{ name: 'Cola', quantity: '2x 1,5l' },
			{ name: 'Hefe', quantity: 'ca. 40g' },
			{ name: 'Mehl Type 405', quantity: '1kg' }
		].filter((entry, index, all) => all.findIndex((other) => other.name === entry.name) === index);
		expect(parseTemplateText(templateText(items))).toEqual(items.map(({ name, quantity }) => ({ name, quantity: quantity ?? null })));
	});
});

describe('planTemplate', () => {
	const lasagne = { items: [{ name: 'Hack', quantity: '500g' }, { name: 'Milch', quantity: '500ml' }, { name: 'butter' }, { name: 'Käse', quantity: '200g' }] };
	it('sagt je Zutat, was auf der Liste passiert', () => {
		expect(planTemplate(lasagne, [item('hack', '300g'), item('Butter', '1'), item('Käse'), item('Milch', '2', true)])).toEqual([
			{ name: 'hack', quantity: '800g', onList: '300g', state: 'more' },
			{ name: 'Milch', quantity: '500ml', onList: null, state: 'new' },
			{ name: 'Butter', quantity: null, onList: '1', state: 'there' },
			{ name: 'Käse', quantity: '200g', onList: null, state: 'more' }
		]);
	});
});

describe('matchTemplates', () => {
	const templates = ['Lasagne', 'Vegane Lasagne', 'Grillen'].map((name) => ({ id: name, name, items: [] }));
	it('findet am Wortanfang, ab zwei Buchstaben', () => {
		expect(matchTemplates('las', templates).map((t) => t.name)).toEqual(['Lasagne', 'Vegane Lasagne']);
		expect(matchTemplates('l', templates)).toEqual([]);
		expect(matchTemplates('agne', templates)).toEqual([]);
		expect(matchTemplates('Vegane L', templates).map((t) => t.name)).toEqual(['Vegane Lasagne']);
	});
});
