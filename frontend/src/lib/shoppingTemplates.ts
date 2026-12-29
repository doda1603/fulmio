/** Templates for the shopping list: "Lasagne" puts everything for it on the list at once. */
import type { ShoppingListItem } from './shoppingListService';
import { normalizeForSearch, parseItemInput, splitItemInput } from './shoppingInput';

export interface TemplateItem {
	name: string;
	quantity?: string | null;
}

export interface ShoppingTemplate {
	id: string;
	name: string;
	items: TemplateItem[];
}

/** Limits of the server. */
export const MAX_TEMPLATE_NAME = 80;
export const MAX_TEMPLATE_ITEMS = 80;

/** To start from while a list has no templates. Nothing of it is saved until the user does. */
export const TEMPLATE_EXAMPLES: Omit<ShoppingTemplate, 'id'>[] = [
	{
		name: 'Lasagne',
		items: [
			{ name: 'Hackfleisch', quantity: '500g' },
			{ name: 'Lasagneplatten', quantity: '1 Packung' },
			{ name: 'Passierte Tomaten', quantity: '500g' },
			{ name: 'Tomatenmark' },
			{ name: 'Zwiebeln', quantity: '2' },
			{ name: 'Möhren', quantity: '2' },
			{ name: 'Milch', quantity: '500ml' },
			{ name: 'Butter' },
			{ name: 'Mehl' },
			{ name: 'Geriebener Käse', quantity: '200g' }
		]
	},
	{
		name: 'Grillen',
		items: [
			{ name: 'Bratwürste', quantity: '8' },
			{ name: 'Grillkäse', quantity: '2' },
			{ name: 'Maiskolben', quantity: '4' },
			{ name: 'Baguette', quantity: '2' },
			{ name: 'Kräuterbutter' },
			{ name: 'Kartoffelsalat' },
			{ name: 'Ketchup' },
			{ name: 'Senf' },
			{ name: 'Grillkohle' }
		]
	},
	{
		name: 'Frühstück',
		items: [
			{ name: 'Brötchen', quantity: '8' },
			{ name: 'Eier', quantity: '6' },
			{ name: 'Butter' },
			{ name: 'Käse' },
			{ name: 'Aufschnitt' },
			{ name: 'Marmelade' },
			{ name: 'Orangensaft' },
			{ name: 'Kaffee' }
		]
	}
];

const nameKey = (name: string) => normalizeForSearch(name.trim());

const AMOUNT = /^(\d+(?:[.,]\d+)?)\s*(\p{L}*)$/u;

/** "300g" and "500g" are "800g"; what does not add up stands side by side: "1 Glas + 200g". */
export function addQuantities(a: string, b: string): string {
	const [x, y] = [AMOUNT.exec(a.trim()), AMOUNT.exec(b.trim())];
	if (x && y && x[2].toLocaleLowerCase('de-DE') === y[2].toLocaleLowerCase('de-DE')) {
		const sum = Math.round((Number(x[1].replace(',', '.')) + Number(y[1].replace(',', '.'))) * 1000) / 1000;
		const gap = /\d\s+\p{L}/u.test(a) ? ' ' : '';
		return `${String(sum).replace('.', ',')}${gap}${x[2]}`;
	}
	return `${a.trim()} + ${b.trim()}`;
}

/** Reads the ingredients as typed: one per line or separated by commas. The same one twice adds up. */
export function parseTemplateText(text: string): TemplateItem[] {
	const byName = new Map<string, TemplateItem>();
	for (const { name, quantity } of splitItemInput(text).map(parseItemInput)) {
		if (!name) continue;
		const known = byName.get(nameKey(name));
		if (!known) byName.set(nameKey(name), { name, quantity });
		else if (quantity) known.quantity = known.quantity ? addQuantities(known.quantity, quantity) : quantity;
	}
	return [...byName.values()];
}

/** The ingredients as text for the editor, one per line, the way parseTemplateText reads them back. */
export function templateText(items: TemplateItem[]): string {
	return items.map(({ name, quantity }) => {
		if (!quantity) return name;
		const line = `${quantity} ${name}`;
		const read = parseItemInput(line);
		// "Mehl: 1 + 200g" cannot be typed in front, after a colon anything goes
		return read.name === name && read.quantity === quantity ? line : `${name}: ${quantity}`;
	}).join('\n');
}

export interface PlannedItem {
	name: string;
	/** What the list will say, null leaves the quantity as it is. */
	quantity: string | null;
	/** Quantity on the list now, if the item is on it. */
	onList: string | null;
	/** new: comes on the list. more: is on it, the quantity grows. there: is on it, nothing to do. */
	state: 'new' | 'more' | 'there';
}

/** What a template would change on the list as it is. */
export function planTemplate(template: Pick<ShoppingTemplate, 'items'>, items: ShoppingListItem[]): PlannedItem[] {
	const open = new Map(items.filter((item) => !item.is_purchased).map((item) => [nameKey(item.name), item]));
	return template.items.map(({ name, quantity }) => {
		const wanted = quantity?.trim() || null;
		const existing = open.get(nameKey(name));
		if (!existing) return { name, quantity: wanted, onList: null, state: 'new' };
		const onList = existing.quantity?.trim() || null;
		if (!wanted) return { name: existing.name, quantity: null, onList, state: 'there' };
		return { name: existing.name, quantity: onList ? addQuantities(onList, wanted) : wanted, onList, state: 'more' };
	});
}

/** Templates whose name starts like what is being typed, for the add bar. */
export function matchTemplates(query: string, templates: ShoppingTemplate[], limit = 2): ShoppingTemplate[] {
	const wanted = nameKey(query);
	if (wanted.length < 2) return [];
	return templates.filter((template) => nameKey(template.name).split(/\s+/).some((word, index, words) => words.slice(index).join(' ').startsWith(wanted))).slice(0, limit);
}
