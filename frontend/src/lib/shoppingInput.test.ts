import { describe, expect, it } from 'vitest';
import { frequentItems, matchScore, parseItemInput, parseItemInputIn, rankSuggestions, splitItemInput } from './shoppingInput';

describe('parseItemInput', () => {
	it.each([
		['Milch', 'Milch', null],
		['milch', 'Milch', null],
		['2 Milch', 'Milch', '2'],
		['2x Milch', 'Milch', '2'],
		['2 x Milch', 'Milch', '2'],
		['500g Hack', 'Hack', '500g'],
		['500 G Hack', 'Hack', '500g'],
		['1,5 Liter Cola', 'Cola', '1,5l'],
		['2 Packungen Nudeln', 'Nudeln', '2 Packungen'],
		['zwei Gurken', 'Gurken', '2'],
		['eine Gurke', 'Gurke', '1'],
		['Milch 2', 'Milch', '2'],
		['Milch 2x', 'Milch', '2'],
		['Milch x2', 'Milch', '2'],
		['Cola 1,5l', 'Cola', '1,5l'],
		['Eier 10 Stück', 'Eier', '10 Stück'],
		['Coca Cola Zero', 'Coca Cola Zero', null],
		['7up', '7up', null],
		['Einkaufstasche', 'Einkaufstasche', null],
		['  rote   Paprika  ', 'Rote Paprika', null],
		// Ranges and rough amounts
		['2-3 Paprika', 'Paprika', '2-3'],
		['2 bis 3 Paprika', 'Paprika', '2-3'],
		['zwei oder drei Paprika', 'Paprika', '2-3'],
		['Paprika 2-3', 'Paprika', '2-3'],
		['ca. 500g Hack', 'Hack', 'ca. 500g'],
		['ca 500 g Hack', 'Hack', 'ca. 500g'],
		['etwa 1 kg Kartoffeln', 'Kartoffeln', 'ca. 1kg'],
		['Hack ca. 500g', 'Hack', 'ca. 500g'],
		['ein paar Äpfel', 'Äpfel', 'ein paar'],
		['etwas Petersilie', 'Petersilie', 'etwas'],
		['ein Paar Wiener', 'Wiener', '1 Paar'],
		// Packs and sizes
		['6er Pack Eier', 'Eier', '6er Pack'],
		['Eier 10er', 'Eier', '10er'],
		['2 6er-Pack Bier', 'Bier', '2x 6er Pack'],
		['2x 500g Hack', 'Hack', '2x 500g'],
		['6x1,5l Wasser', 'Wasser', '6x 1,5l'],
		['Wasser 6x1,5l', 'Wasser', '6x 1,5l'],
		['2 Cola 1,5l', 'Cola', '2x 1,5l'],
		['3 Dosen à 400g Tomaten', 'Tomaten', '3 Dosen à 400g'],
		['2 Flaschen Cola 1,5l', 'Cola', '2 Flaschen à 1,5l'],
		// Fractions
		['1/2 Brot', 'Brot', '½'],
		['1 1/2 l Milch', 'Milch', '1½l'],
		['eine halbe Gurke', 'Gurke', '½'],
		['anderthalb Liter Milch', 'Milch', '1½l'],
		// Recipes and pasted lists
		['2 EL Olivenöl', 'Olivenöl', '2 EL'],
		['3 Zehen Knoblauch', 'Knoblauch', '3 Zehen'],
		['Hack (500g)', 'Hack', '500g'],
		['Milch: 2', 'Milch', '2'],
		['- 2 Milch', 'Milch', '2'],
		['[ ] Butter', 'Butter', null],
		// Numbers that belong to the name
		['Milch 3,5%', 'Milch 3,5%', null],
		['2x Milch 1,5%', 'Milch 1,5%', '2'],
		['1 kg Mehl Type 405', 'Mehl Type 405', '1kg'],
		['Mehl 550', 'Mehl 550', null],
		['Windeln Größe 4', 'Windeln Größe 4', null],
		['Spülmaschinentabs 3 in 1', 'Spülmaschinentabs 3 in 1', null],
		['Sonnencreme LSF 50', 'Sonnencreme LSF 50', null],
		['2 Gläser', 'Gläser', '2'],
		['Energy Drink', 'Energy Drink', null],
		['Einweghandschuhe', 'Einweghandschuhe', null]
	])('%s', (input, name, quantity) => {
		expect(parseItemInput(input)).toEqual({ name, quantity });
	});
});

describe('splitItemInput', () => {
	it('splits on commas, semicolons and line breaks', () => {
		expect(splitItemInput('Brot, Butter;Käse\nEier')).toEqual(['Brot', 'Butter', 'Käse', 'Eier']);
	});
	it('keeps decimal commas', () => {
		expect(splitItemInput('1,5l Cola, Brot')).toEqual(['1,5l Cola', 'Brot']);
	});
	it('keeps ranges and rough amounts together', () => {
		expect(splitItemInput('2-3 Paprika, ca. 500g Hack')).toEqual(['2-3 Paprika', 'ca. 500g Hack']);
	});
	it('drops empty parts', () => {
		expect(splitItemInput('Brot,, ,')).toEqual(['Brot']);
	});
});

describe('matchScore', () => {
	it('prefers exact and prefix matches', () => {
		expect(matchScore('milch', 'Milch')).toBeGreaterThan(matchScore('milch', 'Milchreis'));
		expect(matchScore('milch', 'Milchreis')).toBeGreaterThan(matchScore('milch', 'Hafermilch'));
	});
	it('ignores umlaut spelling', () => {
		expect(matchScore('kaese', 'Käse')).toBe(100);
	});
	it('tolerates small typos', () => {
		expect(matchScore('joghut', 'Joghurt')).toBeGreaterThan(0);
		expect(matchScore('tomaen', 'Tomaten')).toBeGreaterThan(0);
	});
	it('rejects unrelated words', () => {
		expect(matchScore('brot', 'Milch')).toBe(0);
	});
});

describe('rankSuggestions', () => {
	const now = new Date().toISOString();
	const items = [
		{ name: 'Hafermilch', purchase_count: 1, updated_at: now },
		{ name: 'Milch', purchase_count: 20, updated_at: now },
		{ name: 'Brot', purchase_count: 50, updated_at: now }
	];
	it('ranks better matches first and drops non-matches', () => {
		expect(rankSuggestions('mil', items, 5).map((i) => i.name)).toEqual(['Milch', 'Hafermilch']);
	});
	it('frequentItems puts often bought items first', () => {
		expect(frequentItems(items, 2).map((i) => i.name)).toEqual(['Brot', 'Milch']);
	});
});

describe('parseItemInput in English', () => {
	it.each([
		['2 milk', 'Milk', '2'],
		['two milk', 'Milk', '2'],
		['500g mince', 'Mince', '500g'],
		['about 500 g mince', 'Mince', 'approx. 500g'],
		['eggs 10', 'Eggs', '10'],
		['2 tins of tomatoes', 'Tomatoes', '2 tins'],
		['a loaf of bread', 'Bread', '1 loaf'],
		['half a cucumber', 'Cucumber', '½'],
		['one and a half pounds of beef', 'Beef', '1½ pounds'],
		['a dozen eggs', 'Eggs', '1 dozen'],
		['a few apples', 'Apples', 'a few'],
		['a couple of lemons', 'Lemons', 'a couple'],
		['2x 500g pasta', 'Pasta', '2x 500g'],
		['3 cans of 400g beans', 'Beans', '3 cans x 400g'],
		['6 pack cola', 'Cola', '6-pack'],
		['pack of 6 eggs', 'Eggs', '6-pack'],
		['2 coke 1.5l', 'Coke', '2x 1.5l'],
		['1.5 litres milk', 'Milk', '1.5l'],
		['2-3 onions', 'Onions', '2-3'],
		['2 or 3 onions', 'Onions', '2-3'],
		['1/2 lb butter', 'Butter', '½ lb'],
		['Nappies size 4', 'Nappies size 4', null],
		['Sun cream factor 50', 'Sun cream factor 50', null],
		['Bread rolls', 'Bread rolls', null],
		['Apples', 'Apples', null],
		['Anchovies', 'Anchovies', null],
		['- butter', 'Butter', null]
	])('%s', (raw, name, quantity) => {
		expect(parseItemInputIn('en', raw)).toEqual({ name, quantity });
	});
});
