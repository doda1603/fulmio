import { describe, expect, it } from 'vitest';
import { categoryIdFor, guessCategory, guessUncached } from './shoppingCategories';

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

describe('guessCategory in English', () => {
	it.each([
		['Bananas', 'obst'], ['Strawberries', 'obst'], ['Tomatoes', 'obst'], ['Sweet potatoes', 'obst'], ['Red peppers', 'obst'], ['Green beans', 'obst'],
		['Butternut squash', 'obst'], ['Fresh thyme', 'obst'], ['Cherries', 'obst'], ['Spring onions', 'obst'], ['Loaf of bread', 'backwaren'], ['Bread rolls', 'backwaren'],
		['Hamburger buns', 'backwaren'], ['Apple pie', 'backwaren'], ['Cheesecake', 'backwaren'], ['Milk', 'kuehlregal'], ['Oat milk', 'kuehlregal'], ['Eggs', 'kuehlregal'],
		['Cream cheese', 'kuehlregal'], ['Salted butter', 'kuehlregal'], ['Greek yogurt', 'kuehlregal'], ['Yoghurt vanilla', 'kuehlregal'], ['Chicken breast', 'fleisch'],
		['Minced beef', 'fleisch'], ['Sausages', 'fleisch'], ['Salmon fillets', 'fleisch'], ['Peanut butter', 'vorrat'], ['Black pepper', 'vorrat'], ['Baked beans', 'vorrat'],
		['Tin of tomatoes', 'vorrat'], ['Chopped tomatoes', 'vorrat'], ['Chicken soup', 'vorrat'], ['Olive oil', 'vorrat'], ['Strawberry jam', 'vorrat'], ['Coconut milk', 'vorrat'],
		['Corn flakes', 'vorrat'], ['Soy sauce', 'vorrat'], ['Tuna in olive oil', 'vorrat'], ['Crisps', 'snacks'], ['Cookies', 'snacks'], ['Dark chocolate', 'snacks'],
		['Mixed nuts', 'snacks'], ['Tortilla chips', 'snacks'], ['Coffee beans', 'fruehstueck'], ['Peppermint tea', 'fruehstueck'], ['Tea bags', 'fruehstueck'], ['Vanilla ice cream', 'tiefkuehl'],
		['Fish fingers', 'tiefkuehl'], ['Frozen peas', 'tiefkuehl'], ['Pepperoni pizza', 'tiefkuehl'], ['Oven chips', 'tiefkuehl'], ['Orange juice', 'getraenke'], ['Sparkling water', 'getraenke'],
		['Ginger beer', 'getraenke'], ['Red wine', 'getraenke'], ['Can of coke', 'getraenke'], ['Toilet rolls', 'drogerie'], ['Sun cream', 'drogerie'], ['Nappies', 'drogerie'], ['Toothpaste', 'drogerie'],
		['Bin bags', 'haushalt'], ['Kitchen roll', 'haushalt'], ['Washing-up liquid', 'haushalt'], ['Batteries', 'haushalt'], ['Cat food', 'haushalt'], ['Tea towels', 'haushalt'],
		['Brocoli', 'obst'], ['Something', 'sonstiges']
	])('%s → %s', (name, expected) => {
		expect(guessUncached(name, 'en')).toBe(expected);
	});

	it('knows the words of the others on a shared list', () => {
		expect(guessUncached('Brötchen', 'en')).toBe('backwaren');
		expect(guessUncached('Klopapier', 'en')).toBe('drogerie');
		expect(guessUncached('Strawberries', 'de')).toBe('obst');
	});
});
