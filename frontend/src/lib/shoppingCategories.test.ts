import { describe, expect, it } from 'vitest';
import { categoryIdFor, guessCategory } from './shoppingCategories';

describe('guessCategory', () => {
	it.each([
		['Bananen', 'obst'],
		['Vollkornbrot', 'backwaren'],
		['Milch', 'kuehlregal'],
		['Erdbeerjoghurt', 'kuehlregal'],
		['Erdnussbutter', 'vorrat'],
		['Kartoffelchips', 'snacks'],
		['Rinderhack', 'fleisch'],
		['Sucuk', 'fleisch'],
		['Reis', 'vorrat'],
		['Milchreis', 'vorrat'],
		['Vanilleeis', 'tiefkuehl'],
		['Eistee', 'getraenke'],
		['Pfefferminztee', 'fruehstueck'],
		['Steak', 'fleisch'],
		['Tomaten', 'obst'],
		['Tomatenmark', 'vorrat'],
		['Olivenöl', 'vorrat'],
		['Zahnpasta', 'drogerie'],
		['Spülmittel', 'haushalt'],
		['TK Spinat', 'tiefkuehl'],
		['Eierlikör', 'getraenke'],
		['Schweinefilet', 'fleisch'],
		['Weintrauben', 'obst'],
		['Irgendwas', 'sonstiges']
	])('%s → %s', (name, expected) => {
		expect(guessCategory(name)).toBe(expected);
	});

	it('uses a stored category over the guess', () => {
		expect(categoryIdFor({ name: 'Milch', category: 'getraenke' })).toBe('getraenke');
		expect(categoryIdFor({ name: 'Milch', category: 'unbekannt' })).toBe('kuehlregal');
	});
});
