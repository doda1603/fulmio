import { t } from '@lingui/core/macro';
import { language } from './i18n/language';
import type { Language } from './i18n/languages';
import type { IconName } from './icons/glyphs';
import { editDistance, normalizeForSearch } from './shoppingInput';
import { de } from './shoppingWords/de';
import { en } from './shoppingWords/en';
import type { AisleId, AisleWords } from './shoppingWords/types';

/**
 * Supermarket aisles in typical walking order. Items are assigned automatically by keyword (shoppingWords/),
 * a category stored on the item (chosen by the user) always wins.
 */
export interface ShoppingCategory {
	id: string;
	label: string;
	icon: IconName;
}

export const SHOPPING_CATEGORIES: ShoppingCategory[] = [
	{ id: 'obst', label: t`Obst & Gemüse`, icon: 'carrot' },
	{ id: 'backwaren', label: t`Brot & Backwaren`, icon: 'bread' },
	{ id: 'kuehlregal', label: t`Milch, Käse & Eier`, icon: 'cheese' },
	{ id: 'fleisch', label: t`Fleisch, Wurst & Fisch`, icon: 'cow' },
	{ id: 'vorrat', label: t`Vorrat & Konserven`, icon: 'jar' },
	{ id: 'snacks', label: t`Süßes & Snacks`, icon: 'cookie' },
	{ id: 'fruehstueck', label: t`Kaffee & Tee`, icon: 'coffee' },
	{ id: 'tiefkuehl', label: t`Tiefkühl`, icon: 'snowflake' },
	{ id: 'getraenke', label: t`Getränke`, icon: 'beer-bottle' },
	{ id: 'drogerie', label: t`Drogerie & Hygiene`, icon: 'hand-soap' },
	{ id: 'haushalt', label: t`Haushalt`, icon: 'broom' },
	{ id: 'sonstiges', label: t`Sonstiges`, icon: 'basket' }
];

export const FALLBACK_CATEGORY_ID = 'sonstiges';

const byId = new Map(SHOPPING_CATEGORIES.map((c) => [c.id, c]));

export function getCategory(id: string | null | undefined): ShoppingCategory {
	return byId.get(id ?? '') ?? byId.get(FALLBACK_CATEGORY_ID)!;
}

// ---------- Guessing the aisle ----------

/** Lower case, "ä" and "ae" alike, no accents: "Crème fraîche" is "creme fraiche", "Kaese" is "Käse". */
function plain(text: string): string {
	return normalizeForSearch(text)
		.normalize('NFD')
		.replace(/\p{M}/gu, '');
}

interface Keyword {
	id: string;
	text: string;
	/** Several words, looked for in the whole name. */
	phrase: boolean;
	/** Only as a word of its own ("Rum", not "Zentrum"). */
	exact: boolean;
}

interface Words extends Omit<AisleWords, 'keywords'> {
	list: Keyword[];
}

const wordsOf = ({ keywords, ...rules }: AisleWords): Words => ({
	...rules,
	list: (Object.keys(keywords) as AisleId[]).flatMap((id) =>
		keywords[id].map((keyword) => {
			const text = plain(keyword.replace(/^=/, ''));
			return { id, text, phrase: /[ -]/.test(text), exact: keyword.startsWith('=') };
		})
	)
});

const WORDS: Record<Language, Words> = { de: wordsOf(de), en: wordsOf(en) };

// Short keywords like "eis" or "öl" would match inside unrelated words (not "Steak" for "tee"),
// so they only count as a whole word or as the end of a compound word.
const SHORT_KEYWORD_MAX_LENGTH = 3;

/** End index of the last match of the keyword in a word, or -1. */
function matchEnd(word: string, { text, exact }: Keyword, compounds: boolean): number {
	if (exact) return word === text ? word.length : -1;
	if (!compounds || text.length <= SHORT_KEYWORD_MAX_LENGTH) return word.endsWith(text) ? word.length : -1;
	const index = word.lastIndexOf(text);
	return index === -1 ? -1 : index + text.length;
}

/**
 * German compounds are decided by their last part ("Kartoffelchips" are snacks, "Erdbeerjoghurt"
 * is dairy), so the match ending last wins, and among those the longest ("Erdnussbutter" over "Butter").
 */
function guessWord(typed: string, { list, compounds, forms }: Words): string | null {
	for (const word of [typed, ...(forms?.(typed) ?? [])]) {
		let best: { id: string; end: number; length: number } | null = null;
		for (const keyword of list) {
			if (keyword.phrase) continue;
			const end = matchEnd(word, keyword, compounds);
			if (end === -1) continue;
			const length = keyword.text.length;
			if (!best || end > best.end || (end === best.end && length > best.length)) best = { id: keyword.id, end, length };
		}
		if (best) return best.id;
	}
	return null;
}

/** What things are made of or taste of. In "Pizza Salami" and "Eistee Pfirsich" the other word decides. */
const INGREDIENT_AISLES = new Set(['obst', 'fleisch']);

function guessWords(text: string, words: Words): string | null {
	const { list, asides, forms } = words;
	const parts = text.split(/[^\p{L}\p{N}&]+/u);
	// The list has "baked bean", people write "baked beans"
	const variants = [text, ...(forms ? [0, 1, 2, 3].map((form) => parts.map((word) => forms(word)[form] ?? word).join(' ')) : [])];
	let phrase: Keyword | null = null;
	for (const keyword of list) {
		if (keyword.phrase && keyword.text.length > (phrase?.text.length ?? 0) && variants.some((variant) => ` ${variant}`.includes(` ${keyword.text}`))) phrase = keyword;
	}
	if (phrase) return phrase.id;
	const guess = (word: string) => guessWord(word, words);
	const main = parts.filter((word) => !asides.test(word));
	const found = (main.some(guess) ? main : parts).map(guess).filter((id): id is string => id !== null);
	return found.findLast((id) => !INGREDIENT_AISLES.has(id)) ?? found.at(-1) ?? null;
}

/** Null if nothing in the words of this language says where it is. */
function guessIn(text: string, words: Words): string | null {
	// An explicit frozen marker beats the product ("TK Spinat" is in the freezer, not with the vegetables)
	if (words.frozen.test(text)) return 'tiefkuehl';
	if (words.freshHerb.test(text)) return 'obst';
	// "Joghurt mit Erdbeeren", "Wasser ohne Kohlensäure": what comes first is the product
	const head = text.split(words.linkWords)[0];
	const id = guessWords(head, words) ?? guessWords(text, words) ?? guessTypo(text, words);
	if (words.preserved.test(text) && (id === 'obst' || id === 'fleisch' || id === 'snacks' || id === null)) return 'vorrat';
	return id;
}

/** "Brokoli", "Mozzarela": only when nothing else was found, and only for longer words. */
function guessTypo(text: string, { list }: Words): string | null {
	for (const word of text.split(/[^\p{L}]+/u)) {
		if (word.length < 6) continue;
		const near = list.find(
			({ text: keyword, phrase, exact }) =>
				!phrase && !exact && keyword.length >= 6 && Math.abs(keyword.length - word.length) <= 1 && editDistance(word, keyword) === 1
		);
		if (near) return near.id;
	}
	return null;
}

/** On a shared list people may write in different languages: the own one goes first, then the others. */
export function guessUncached(name: string, own: Language = language): string {
	const text = plain(name);
	for (const words of new Set([WORDS[own], ...Object.values(WORDS)])) {
		const id = guessIn(text, words);
		if (id) return id;
	}
	return FALLBACK_CATEGORY_ID;
}

// The statistics ask for every purchase ever made, again after each check-off
const MAX_REMEMBERED = 3_000;
const remembered = new Map<string, string>();

/** Guesses the aisle for an item name. */
export function guessCategory(name: string): string {
	let id = remembered.get(name);
	if (id === undefined) {
		id = guessUncached(name);
		if (remembered.size >= MAX_REMEMBERED) remembered.clear();
		remembered.set(name, id);
	}
	return id;
}

export function categoryIdFor(item: { name: string; category?: string | null }): string {
	return item.category && byId.has(item.category) ? item.category : guessCategory(item.name);
}
